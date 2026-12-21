-- =============================================================================
-- MyKlinTown — Paiement direct au précollecteur (1/2 : l'abonné paie)
-- =============================================================================
-- Décision de Steploïc du 17/12/2026 : l'argent des abonnés ne passe plus par
-- MyKlinTown. L'abonné paie son précollecteur directement, sur le code marchand
-- ou le numéro Mobile Money de celui-ci ; l'application prépare le paiement
-- (code USSD prérempli), en garde la preuve et tient les comptes. Le
-- précollecteur versera ensuite sa part à MyKlinTown (migration suivante).
--
--   1. Interrupteur `paiement_en_ligne_ouvert` (0 = fermé, posé ici). Le
--      paiement en ligne Notch Pay (l'argent arrive chez MyKlinTown) est fermé
--      à tous : les entreprises où il était « actif » passent « inactif »,
--      aucune ne se rouvre et aucune demande de paiement en ligne n'est créée
--      tant que l'interrupteur est fermé. Les paiements déjà lancés suivent
--      leur cours (notification, rapprochement), et les reversements déjà dus
--      restent à faire. Le code est gardé. Rouvrir :
--        update public.parametres_plateforme set valeur = '1' where cle = 'paiement_en_ligne_ouvert';
--   2. Moyens d'encaissement du précollecteur (`moyens_encaissement`) : un par
--      opérateur (MTN, Orange), code marchand ou numéro, et le nom du
--      titulaire tel que l'opérateur l'affiche au payeur. Le gérant seul les
--      fixe ; ses membres, ses abonnés et l'équipe MyKlinTown les lisent.
--   3. « J'ai payé » : l'abonné déclare un paiement Mobile Money fait à son
--      précollecteur, avec l'identifiant de transaction du SMS, depuis son
--      espace (`declarer_paiement`) ou depuis le lien de paiement, sans compte
--      (`declarer_paiement_par_lien`, appelée par le serveur seulement). Le
--      paiement reste « à valider » : le gérant le valide (`valider_paiement`)
--      après l'avoir vu arriver sur son téléphone. Jamais plus que le reste dû,
--      et trois déclarations en attente au plus par facture.
--   4. Un identifiant de transaction ne sert qu'UNE fois par opérateur, quel
--      que soit le précollecteur (paiements rejetés exceptés) : un même reçu
--      ne règle pas deux factures. Les références « DEMO-… » du jeu de
--      démonstration (les mêmes pour chaque entreprise) n'en sont pas : elles
--      restent hors de cette règle, et un abonné ne peut pas en déclarer.
--
-- Additive et rejouable. À jouer APRÈS 20261212000036 ; « OK » sur les lignes 1
-- à 5 du contrôle. Si un même identifiant de transaction est DÉJÀ enregistré
-- deux fois, elle s'arrête sans rien modifier et donne la requête qui les
-- retrouve.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables, identifiants déjà en double
-- =============================================================================
do $$
begin
  if to_regclass('public.etiquettes') is null then
    raise exception 'Migration à jouer d''abord : 20261212000036_etiquettes_stock (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- Identifiant de transaction comparable : sans espaces, en majuscules.
create or replace function public.reference_paiement_normalisee(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '\s', '', 'g')), '')
$$;

do $$
declare v_doublons int;
begin
  select count(*) into v_doublons
    from (select methode, public.reference_paiement_normalisee(reference)
            from public.paiements_clients
           where methode in ('mtn_momo', 'orange_money') and statut <> 'rejete'
             and char_length(public.reference_paiement_normalisee(reference)) >= 6
             and public.reference_paiement_normalisee(reference) not like 'DEMO-%'
           group by 1, 2 having count(*) > 1) x;
  if v_doublons > 0 then
    raise exception '% identifiant(s) de transaction sont déjà enregistrés sur plusieurs paiements : corrigez-les, puis rejouez cette migration', v_doublons
      using hint = 'Rien n''a été modifié. Les retrouver : select p.methode, p.reference, p.montant_fcfa, p.statut, p.created_at, c.nom, e.nom as precollecteur from public.paiements_clients p join public.clients c on c.id = p.client_id join public.entreprises e on e.id = p.entreprise_id where p.methode in (''mtn_momo'', ''orange_money'') and p.statut <> ''rejete'' and (p.methode, public.reference_paiement_normalisee(p.reference)) in (select methode, public.reference_paiement_normalisee(reference) from public.paiements_clients where methode in (''mtn_momo'', ''orange_money'') and statut <> ''rejete'' and char_length(public.reference_paiement_normalisee(reference)) >= 6 and public.reference_paiement_normalisee(reference) not like ''DEMO-%'' group by 1, 2 having count(*) > 1) order by p.reference, p.created_at;';
  end if;
end $$;

-- =============================================================================
-- 1. Le paiement en ligne (Notch Pay) fermé par un interrupteur
-- =============================================================================
insert into public.parametres_plateforme (cle, valeur, description) values
  ('paiement_en_ligne_ouvert', '0',
   'Paiement en ligne Notch Pay (l''argent arrive chez MyKlinTown, qui reverse) : 1 = ouvert, 0 = fermé. Fermé le 17/12/2026 : les abonnés paient leur précollecteur directement.')
on conflict (cle) do nothing;

create or replace function public.paiement_en_ligne_ouvert() returns boolean
language sql stable set search_path = public as $$
  select public.parametre_entier('paiement_en_ligne_ouvert', 0) = 1
$$;

revoke all on function public.paiement_en_ligne_ouvert() from public, anon;
grant execute on function public.paiement_en_ligne_ouvert() to authenticated, service_role;

-- Fermé : plus aucune entreprise ne reste « actif ».
update public.entreprises
   set paiement_statut = 'inactif', paiement_maj_at = now()
 where paiement_statut = 'actif'
   and not public.paiement_en_ligne_ouvert();

-- Et aucune ne se rouvre (clé service comprise) tant que c'est fermé.
create or replace function public.garde_paiement_en_ligne_ferme() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.paiement_statut = 'actif'
     and (tg_op = 'INSERT' or old.paiement_statut is distinct from 'actif')
     and not public.paiement_en_ligne_ouvert() then
    raise exception 'Le paiement en ligne est fermé par MyKlinTown : vos abonnés vous paient directement (menu « Moyens de paiement »).'
      using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.garde_paiement_en_ligne_ferme() from public, anon, authenticated;

drop trigger if exists entreprises_paiement_ferme on public.entreprises;
create trigger entreprises_paiement_ferme before insert or update of paiement_statut on public.entreprises
  for each row execute function public.garde_paiement_en_ligne_ferme();

-- Aucune nouvelle demande de paiement en ligne. Celles déjà lancées continuent.
create or replace function public.garde_demande_en_ligne_fermee() returns trigger
language plpgsql set search_path = public as $$
begin
  if not public.paiement_en_ligne_ouvert() then
    raise exception 'Le paiement en ligne est fermé par MyKlinTown : réglez votre précollecteur directement.'
      using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.garde_demande_en_ligne_fermee() from public, anon, authenticated;

drop trigger if exists paiements_en_ligne_ferme on public.paiements_en_ligne;
create trigger paiements_en_ligne_ferme before insert on public.paiements_en_ligne
  for each row execute function public.garde_demande_en_ligne_fermee();

-- =============================================================================
-- 2. Moyens d'encaissement du précollecteur
-- =============================================================================
-- MTN : code marchand MoMo Pay à 6 chiffres (`*126*4*code*montant#`) ou numéro.
-- Orange : code marchand (OM Asso, payé par `#150*11#`) ou numéro.
-- Numéro : 9 chiffres commençant par 6, sans l'indicatif 237.
create table if not exists public.moyens_encaissement (
  entreprise_id uuid not null references public.entreprises(id) on delete cascade,
  operateur text not null check (operateur in ('mtn', 'orange')),
  type text not null check (type in ('code_marchand', 'numero')),
  valeur text not null,
  titulaire text not null check (char_length(btrim(titulaire)) between 2 and 80),
  maj_par uuid references public.profiles(id) on delete set null,
  maj_at timestamptz not null default now(),
  primary key (entreprise_id, operateur),
  constraint moyens_encaissement_valeur_check check (
    (type = 'numero' and valeur ~ '^6[0-9]{8}$')
    or (type = 'code_marchand' and operateur = 'mtn' and valeur ~ '^[0-9]{6}$')
    or (type = 'code_marchand' and operateur = 'orange' and valeur ~ '^[0-9]{4,12}$')
  )
);

alter table public.moyens_encaissement enable row level security;

-- Lecture : les membres de l'entreprise, ses abonnés, l'équipe MyKlinTown.
-- Écriture : aucune politique, seulement par les fonctions ci-dessous.
drop policy if exists moyens_encaissement_lecture on public.moyens_encaissement;
create policy moyens_encaissement_lecture on public.moyens_encaissement for select to authenticated
  using (public.est_membre(entreprise_id) or public.est_admin() or public.est_client_de(entreprise_id));

create or replace function public.definir_moyen_encaissement(
  p_operateur text, p_type text, p_valeur text, p_titulaire text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ent uuid := public.mon_entreprise();
  v_valeur text := regexp_replace(coalesce(p_valeur, ''), '\D', '', 'g');
  v_titulaire text := btrim(regexp_replace(coalesce(p_titulaire, ''), '\s+', ' ', 'g'));
begin
  if v_ent is null or not public.est_gerant(v_ent) then
    raise exception 'Réservé au gérant de l''entreprise' using errcode = '42501';
  end if;
  if p_operateur not in ('mtn', 'orange') then
    raise exception 'Choisissez MTN ou Orange';
  end if;
  if p_type not in ('code_marchand', 'numero') then
    raise exception 'Choisissez un code marchand ou un numéro';
  end if;
  if p_type = 'numero' then
    if v_valeur ~ '^2376[0-9]{8}$' then v_valeur := substr(v_valeur, 4); end if;
    if v_valeur !~ '^6[0-9]{8}$' then
      raise exception 'Numéro invalide : 9 chiffres commençant par 6 (exemple : 677 12 34 56)';
    end if;
  elsif p_operateur = 'mtn' and v_valeur !~ '^[0-9]{6}$' then
    raise exception 'Le code marchand MTN MoMo Pay compte 6 chiffres';
  elsif p_operateur = 'orange' and v_valeur !~ '^[0-9]{4,12}$' then
    raise exception 'Code marchand Orange invalide : de 4 à 12 chiffres';
  end if;
  if char_length(v_titulaire) not between 2 and 80 then
    raise exception 'Indiquez le nom du titulaire, tel que l''opérateur l''affiche au payeur';
  end if;

  insert into public.moyens_encaissement (entreprise_id, operateur, type, valeur, titulaire, maj_par, maj_at)
  values (v_ent, p_operateur, p_type, v_valeur, v_titulaire, auth.uid(), now())
  on conflict (entreprise_id, operateur) do update
     set type = excluded.type, valeur = excluded.valeur, titulaire = excluded.titulaire,
         maj_par = excluded.maj_par, maj_at = excluded.maj_at;
end $$;

create or replace function public.retirer_moyen_encaissement(p_operateur text) returns void
language plpgsql security definer set search_path = public as $$
declare v_ent uuid := public.mon_entreprise();
begin
  if v_ent is null or not public.est_gerant(v_ent) then
    raise exception 'Réservé au gérant de l''entreprise' using errcode = '42501';
  end if;
  delete from public.moyens_encaissement where entreprise_id = v_ent and operateur = p_operateur;
end $$;

revoke all on function public.definir_moyen_encaissement(text, text, text, text) from public, anon;
grant execute on function public.definir_moyen_encaissement(text, text, text, text) to authenticated;
revoke all on function public.retirer_moyen_encaissement(text) from public, anon;
grant execute on function public.retirer_moyen_encaissement(text) to authenticated;

-- =============================================================================
-- 3. Paiement déclaré par l'abonné ; un identifiant de transaction, un paiement
-- =============================================================================
alter table public.paiements_clients add column if not exists declare_par_abonne boolean not null default false;

-- Colonne système : posée seulement par les fonctions de déclaration.
drop trigger if exists paiements_clients_insertion_systeme on public.paiements_clients;
create trigger paiements_clients_insertion_systeme before insert on public.paiements_clients
  for each row execute function public.garde_insertion_systeme('valide_par', 'valide_at', 'declare_par_abonne');

drop trigger if exists paiements_clients_colonnes_systeme on public.paiements_clients;
create trigger paiements_clients_colonnes_systeme before update on public.paiements_clients
  for each row execute function public.garde_colonnes_systeme(
    'statut', 'valide_par', 'valide_at', 'montant_fcfa', 'facture_id', 'declare_par_abonne');

-- Un reçu MTN ou Orange ne règle qu'un paiement. Hors de la règle : en dessous
-- de 6 caractères (notes libres des saisies anciennes), et les références
-- « DEMO-… » du jeu de démonstration, les mêmes pour chaque entreprise (14
-- paiements de Pinky Klin et PinkiePropre en production le 21/12/2026).
create unique index if not exists paiements_clients_reference_unique
  on public.paiements_clients (methode, public.reference_paiement_normalisee(reference))
  where methode in ('mtn_momo', 'orange_money') and statut <> 'rejete'
    and char_length(public.reference_paiement_normalisee(reference)) >= 6
    and public.reference_paiement_normalisee(reference) not like 'DEMO-%';

-- Commun aux deux entrées (espace de l'abonné, lien de paiement) : personne ne
-- l'appelle directement.
create or replace function public.enregistrer_declaration_paiement(
  p_facture uuid, p_methode text, p_reference text, p_montant int, p_auteur uuid
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  f public.factures;
  v_ref text := public.reference_paiement_normalisee(p_reference);
  v_deja int;
  v_attente int;
  v_id uuid;
begin
  -- Verrou sur la facture : deux déclarations simultanées ne dépassent pas le reste dû.
  select * into f from public.factures where id = p_facture for update;
  if not found then
    raise exception 'Facture introuvable' using errcode = '42501';
  end if;
  if f.statut <> 'emise' then
    raise exception 'Cette facture n''est plus à régler';
  end if;
  if p_methode is null or p_methode not in ('mtn_momo', 'orange_money') then
    raise exception 'Choisissez MTN Mobile Money ou Orange Money';
  end if;
  if v_ref is null or v_ref !~ '^[A-Z0-9][A-Z0-9.-]{5,39}$' or v_ref like 'DEMO-%' then
    raise exception 'Identifiant de transaction invalide : recopiez celui du SMS de confirmation (6 caractères au moins)';
  end if;
  if p_montant is null or p_montant <= 0 then
    raise exception 'Montant invalide';
  end if;
  select coalesce(sum(montant_fcfa), 0) into v_deja
    from public.paiements_clients
   where facture_id = f.id and statut in ('valide', 'a_valider');
  if v_deja + p_montant > f.montant_fcfa then
    raise exception 'Montant supérieur au reste dû : il reste % FCFA à régler sur cette facture', greatest(f.montant_fcfa - v_deja, 0);
  end if;
  select count(*) into v_attente
    from public.paiements_clients
   where facture_id = f.id and statut = 'a_valider' and declare_par_abonne;
  if v_attente >= 3 then
    raise exception 'Trois paiements déclarés attendent déjà la validation de votre précollecteur';
  end if;
  if exists (select 1 from public.paiements_clients p
              where p.methode = p_methode and p.statut <> 'rejete'
                and public.reference_paiement_normalisee(p.reference) = v_ref) then
    raise exception 'Cet identifiant de transaction a déjà été déclaré';
  end if;

  insert into public.paiements_clients
    (facture_id, entreprise_id, client_id, montant_fcfa, methode, reference, statut, declare_par_abonne, created_by)
  values (f.id, f.entreprise_id, f.client_id, p_montant, p_methode, v_ref, 'a_valider', true, p_auteur)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.enregistrer_declaration_paiement(uuid, text, text, int, uuid) from public, anon, authenticated;

-- L'abonné connecté, sur une facture de SA fiche.
create or replace function public.declarer_paiement(
  p_facture uuid, p_methode text, p_reference text, p_montant int
) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.factures f join public.clients c on c.id = f.client_id
     where f.id = p_facture and c.user_id = auth.uid()
  ) then
    raise exception 'Facture introuvable' using errcode = '42501';
  end if;
  return public.enregistrer_declaration_paiement(p_facture, p_methode, p_reference, p_montant, auth.uid());
end $$;

revoke all on function public.declarer_paiement(uuid, text, text, int) from public, anon;
grant execute on function public.declarer_paiement(uuid, text, text, int) to authenticated;

-- Depuis le lien de paiement envoyé par WhatsApp (sans compte) : le serveur
-- l'appelle avec la clé service ; le jeton du lien désigne la facture.
create or replace function public.declarer_paiement_par_lien(
  p_jeton text, p_methode text, p_reference text, p_montant int
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_facture uuid;
begin
  select facture_id into v_facture
    from public.liens_paiement
   where jeton = p_jeton and expire_at > now();
  if v_facture is null then
    raise exception 'Lien expiré ou inconnu : demandez-en un nouveau à votre précollecteur' using errcode = '42501';
  end if;
  return public.enregistrer_declaration_paiement(v_facture, p_methode, p_reference, p_montant, null);
end $$;

revoke all on function public.declarer_paiement_par_lien(text, text, text, int) from public, anon, authenticated;
grant execute on function public.declarer_paiement_par_lien(text, text, text, int) to service_role;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 5.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Interrupteur « paiement_en_ligne_ouvert » en place' as controle,
         exists (select 1 from public.parametres_plateforme where cle = 'paiement_en_ligne_ouvert') as ok,
         'valeur : ' || coalesce((select valeur::text from public.parametres_plateforme where cle = 'paiement_en_ligne_ouvert'), '?')
           || ' (0 = fermé, 1 = ouvert)' as detail
  union all
  select 2, 'Paiement en ligne fermé : aucune entreprise « actif », ni demande nouvelle',
         (public.paiement_en_ligne_ouvert()
           or not exists (select 1 from public.entreprises where paiement_statut = 'actif'))
         and exists (select 1 from pg_trigger where not tgisinternal and tgname = 'entreprises_paiement_ferme')
         and exists (select 1 from pg_trigger where not tgisinternal and tgname = 'paiements_en_ligne_ferme'),
         (select count(*) from public.paiements_en_ligne where statut in ('initie', 'en_attente'))
           || ' paiement(s) en ligne encore en cours : ils suivent leur cours'
  union all
  select 3, 'Moyens d''encaissement : lecture protégée, écriture par le gérant seulement',
         (select relrowsecurity from pg_class where oid = 'public.moyens_encaissement'::regclass)
         and not exists (select 1 from pg_policies where tablename = 'moyens_encaissement' and cmd <> 'SELECT')
         and not has_function_privilege('anon', 'public.definir_moyen_encaissement(text, text, text, text)', 'execute'),
         (select count(*) from public.moyens_encaissement) || ' moyen(s) enregistré(s)'
  union all
  select 4, '« J''ai payé » : l''abonné depuis son espace, le lien par le serveur seulement',
         has_function_privilege('authenticated', 'public.declarer_paiement(uuid, text, text, integer)', 'execute')
         and not has_function_privilege('anon', 'public.declarer_paiement(uuid, text, text, integer)', 'execute')
         and not has_function_privilege('authenticated', 'public.declarer_paiement_par_lien(text, text, text, integer)', 'execute')
         and not has_function_privilege('anon', 'public.declarer_paiement_par_lien(text, text, text, integer)', 'execute')
         and not has_function_privilege('authenticated', 'public.enregistrer_declaration_paiement(uuid, text, text, integer, uuid)', 'execute'),
         'déclaré « à valider », validé par le gérant'
  union all
  select 5, 'Un identifiant de transaction ne règle qu''un paiement',
         to_regclass('public.paiements_clients_reference_unique') is not null,
         'MTN et Orange, paiements rejetés et références « DEMO-… » de la démonstration exceptés'
  union all
  select 6, 'Reversements encore dus (ancien modèle)', null::boolean,
         (select count(*) from public.paiements_en_ligne where statut = 'reussi') || ' paiement(s) en ligne réussi(s) au total : vérifier dans Administration → Paiements ce qui reste à reverser'
) x order by n;
