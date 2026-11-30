-- =============================================================================
-- MyKlinTown — Paiement en ligne, la suite : reversements aux précollecteurs
-- et remboursements des trop-perçus
-- =============================================================================
-- Depuis le 26/10/2026, l'argent des ménages arrive sur le compte Notch Pay de
-- MyKlinTown (les comptes connectés n'existent plus chez Notch Pay). Il restait
-- à le faire RESSORTIR, sans jamais le faire sortir deux fois :
--
--   1. `comptes_reversement` : le numéro Mobile Money où le précollecteur reçoit
--      ses reversements. Déclaré par le gérant, VÉRIFIÉ par l'équipe MyKlinTown
--      (appel au gérant) avant tout virement ; tout changement de numéro le
--      remet « à vérifier ». Un compte de gérant détourné ne suffit donc pas à
--      détourner l'argent.
--   2. `virements` : chaque sortie d'argent (reversement au précollecteur,
--      remboursement d'un trop-perçu au payeur), avec son état :
--        prepare    → noté ici, pas encore parti chez Notch Pay ;
--        envoye     → accepté par Notch Pay, en cours ;
--        a_verifier → issue inconnue (délai dépassé, erreur du fournisseur) :
--                     JAMAIS renvoyé automatiquement, un humain vérifie chez
--                     Notch Pay puis tranche ;
--        reussi / echoue → terminé. Un reversement échoué libère ses paiements,
--                     qui partent avec le suivant.
--      Un seul reversement en cours par précollecteur ; un seul remboursement
--      (réussi ou en cours) par paiement.
--   3. Un paiement confirmé n'entre que dans UN reversement
--      (`paiements_en_ligne.reversement_id`), et seulement après un délai
--      (`reversement_delai_heures`, 24 h) ; en dessous d'un minimum
--      (`reversement_minimum_fcfa`, 1 000 FCFA), la part attend le suivant.
--   4. Part du précollecteur : ce qui a été imputé sur la facture (montant moins
--      le trop-perçu à rembourser), moins la commission au prorata.
--   5. `soldes_reversement()` : ce que MyKlinTown doit à chaque précollecteur
--      (le gérant lit le sien, l'administrateur tous).
--
-- Écritures : les fonctions ci-dessous seulement. Celles qui font sortir de
-- l'argent ne sont ouvertes qu'au serveur (clé service), qui a d'abord vérifié
-- que l'appel vient de l'équipe MyKlinTown.
--
-- Additive et rejouable. À jouer APRÈS 20261127000029 ; « OK » sur les lignes
-- 1 à 5 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if to_regclass('public.paiements_en_ligne_un_en_cours') is null
     or to_regclass('public.accompagnements') is null then
    raise exception 'Migration à jouer d''abord : 20261127000029_accompagnement_conformite (et les précédentes, dont 20261115000023)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Réglages (modifiables par un administrateur, jamais codés en dur)
-- =============================================================================
insert into public.parametres_plateforme (cle, valeur, description) values
  ('reversement_delai_heures', '24',
   'Heures entre la confirmation d''un paiement en ligne et son reversement au précollecteur (marge pour une erreur ou une contestation).'),
  ('reversement_minimum_fcfa', '1000',
   'Montant minimal d''un reversement par Notch Pay : en dessous, la part attend le suivant (frais de virement).'),
  ('reversement_plafond_fcfa', '500000',
   'Montant maximal d''un virement Notch Pay (plafond du canal Mobile Money, /channels le 29/11/2026) : au-delà, le reste part avec le reversement suivant.')
on conflict (cle) do nothing;

-- =============================================================================
-- 2. Part du précollecteur sur un paiement confirmé
-- =============================================================================
-- Imputé = montant - trop-perçu ; commission au prorata de l'imputé (elle a été
-- calculée sur le montant demandé). Paiement entièrement à rembourser : 0.
create or replace function public.part_precollecteur(p_montant int, p_commission int, p_a_rembourser int)
returns int language sql immutable set search_path = public as $$
  with x as (
    select greatest(coalesce(p_montant, 0), 0) as montant,
           greatest(coalesce(p_commission, 0), 0) as commission,
           least(greatest(coalesce(p_a_rembourser, 0), 0), greatest(coalesce(p_montant, 0), 0)) as rendu
  )
  select case when montant = 0 then 0
              else greatest(0, (montant - rendu) - round(commission::numeric * (montant - rendu) / montant)::int)
         end
    from x
$$;

-- =============================================================================
-- 3. Le numéro de reversement du précollecteur
-- =============================================================================
create table if not exists public.comptes_reversement (
  entreprise_id uuid primary key references public.entreprises(id) on delete cascade,
  canal text not null check (canal in ('cm.mtn', 'cm.orange')),
  telephone text not null check (telephone ~ '^\+2376[0-9]{8}$'),
  titulaire text not null check (char_length(btrim(titulaire)) between 2 and 120),
  statut text not null default 'a_verifier' check (statut in ('a_verifier', 'valide', 'refuse')),
  motif text check (char_length(motif) <= 500),
  -- Identifiant du bénéficiaire chez le fournisseur (posé par le serveur, effacé à chaque changement).
  beneficiaire_fournisseur text,
  declare_par uuid references public.profiles(id) on delete set null,
  declare_at timestamptz not null default now(),
  statue_par uuid references public.profiles(id) on delete set null,
  statue_at timestamptz
);

comment on table public.comptes_reversement is
  'Numéro Mobile Money où le précollecteur reçoit ses reversements. Vérifié par MyKlinTown avant tout virement ; un changement le remet « à vérifier ».';

alter table public.comptes_reversement enable row level security;
drop policy if exists comptes_reversement_lecture on public.comptes_reversement;
create policy comptes_reversement_lecture on public.comptes_reversement for select to authenticated
  using (public.est_gerant(entreprise_id) or public.est_admin());
-- Aucune politique d'écriture : tout passe par les fonctions (et le serveur).

-- Le gérant déclare (ou change) son numéro. Inchangé : rien ne bouge.
create or replace function public.declarer_compte_reversement(p_canal text, p_telephone text, p_titulaire text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_ent uuid := public.mon_entreprise();
  v_chiffres text := regexp_replace(regexp_replace(coalesce(p_telephone, ''), '\D', '', 'g'), '^00', '');
  v_local text := case when char_length(v_chiffres) = 12 and v_chiffres like '237%' then substr(v_chiffres, 4) else v_chiffres end;
  v_tel text;
  v_titulaire text := btrim(coalesce(p_titulaire, ''));
  c public.comptes_reversement;
begin
  if v_ent is null or not public.est_gerant(v_ent) then
    raise exception 'Réservé au gérant de l''entreprise' using errcode = '42501';
  end if;
  if p_canal is null or p_canal not in ('cm.mtn', 'cm.orange') then
    raise exception 'Choisissez MTN Mobile Money ou Orange Money';
  end if;
  if v_local !~ '^6[0-9]{8}$' then
    raise exception 'Numéro Mobile Money invalide : 9 chiffres commençant par 6';
  end if;
  v_tel := '+237' || v_local;
  if char_length(v_titulaire) not between 2 and 120 then
    raise exception 'Indiquez le nom du titulaire du compte Mobile Money';
  end if;

  select * into c from public.comptes_reversement where entreprise_id = v_ent for update;
  if found and c.canal = p_canal and c.telephone = v_tel and c.titulaire = v_titulaire then
    return c.statut;
  end if;
  insert into public.comptes_reversement (entreprise_id, canal, telephone, titulaire, statut, declare_par, declare_at)
  values (v_ent, p_canal, v_tel, v_titulaire, 'a_verifier', auth.uid(), now())
  on conflict (entreprise_id) do update
     set canal = excluded.canal, telephone = excluded.telephone, titulaire = excluded.titulaire,
         statut = 'a_verifier', motif = null, beneficiaire_fournisseur = null,
         declare_par = excluded.declare_par, declare_at = excluded.declare_at,
         statue_par = null, statue_at = null;
  return 'a_verifier';
end $$;

-- L'équipe MyKlinTown valide le numéro (après avoir appelé le gérant) ou le
-- refuse. `p_telephone` : le numéro qu'elle a vérifié ; s'il a changé depuis,
-- rien n'est validé.
create or replace function public.statuer_compte_reversement(
  p_entreprise uuid, p_decision text, p_telephone text default null, p_motif text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.est_admin() then
    raise exception 'Réservé à l''équipe MyKlinTown' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('valide', 'refuse') then raise exception 'Décision inconnue'; end if;
  if p_decision = 'refuse' and coalesce(btrim(p_motif), '') = '' then
    raise exception 'Indiquez le motif du refus : le précollecteur le verra';
  end if;
  update public.comptes_reversement
     set statut = p_decision,
         motif = case when p_decision = 'refuse' then left(btrim(p_motif), 500) end,
         statue_par = auth.uid(), statue_at = now()
   where entreprise_id = p_entreprise
     and (p_decision = 'refuse' or telephone = p_telephone);
  if not found then
    raise exception 'Compte introuvable, ou numéro changé depuis votre vérification : rechargez la page';
  end if;
end $$;

-- =============================================================================
-- 4. Les sorties d'argent
-- =============================================================================
create table if not exists public.virements (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  objet text not null check (objet in ('reversement', 'remboursement')),
  entreprise_id uuid not null references public.entreprises(id) on delete cascade,
  -- Remboursement : le paiement dont le trop-perçu est rendu au payeur.
  paiement_en_ligne_id uuid references public.paiements_en_ligne(id) on delete cascade,
  -- « manuel » : virement fait hors de l'application (tableau de bord Notch Pay,
  -- espèces), noté ici par l'équipe avec sa référence.
  fournisseur text not null check (fournisseur in ('notchpay', 'simulation', 'manuel')),
  -- Destinataire au moment du virement (le numéro peut changer ensuite).
  canal text not null check (canal in ('cm.mtn', 'cm.orange')),
  telephone text not null,
  titulaire text not null,
  montant_fcfa int not null check (montant_fcfa > 0),
  statut text not null default 'prepare' check (statut in ('prepare', 'envoye', 'a_verifier', 'reussi', 'echoue')),
  fournisseur_reference text unique,
  message text check (char_length(message) <= 500),
  cree_par uuid references public.profiles(id) on delete set null,
  termine_par uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  maj_at timestamptz not null default now(),
  termine_at timestamptz,
  constraint virements_objet_paiement check ((objet = 'remboursement') = (paiement_en_ligne_id is not null))
);

comment on table public.virements is
  'Sorties d''argent du compte Notch Pay de MyKlinTown : reversements aux précollecteurs, remboursements des trop-perçus.';

-- Un seul reversement en cours par précollecteur.
create unique index if not exists virements_un_reversement_en_cours
  on public.virements (entreprise_id) where objet = 'reversement' and statut in ('prepare', 'envoye', 'a_verifier');
-- Un seul remboursement réussi ou en cours par paiement.
create unique index if not exists virements_un_remboursement
  on public.virements (paiement_en_ligne_id) where objet = 'remboursement' and statut <> 'echoue';
create index if not exists virements_entreprise_idx on public.virements (entreprise_id, created_at desc);
create index if not exists virements_statut_idx on public.virements (statut, created_at);

alter table public.virements enable row level security;
drop policy if exists virements_lecture on public.virements;
create policy virements_lecture on public.virements for select to authenticated
  using (public.est_gerant(entreprise_id) or public.est_admin());
-- Aucune politique d'écriture : le serveur seul.

-- Un paiement confirmé entre dans un reversement, un seul.
alter table public.paiements_en_ligne
  add column if not exists reversement_id uuid references public.virements(id) on delete set null;
create index if not exists paiements_en_ligne_reversement_idx on public.paiements_en_ligne (reversement_id);
create index if not exists paiements_en_ligne_a_reverser_idx
  on public.paiements_en_ligne (entreprise_id, termine_at) where statut = 'reussi' and reversement_id is null;

-- =============================================================================
-- 5. Préparer un reversement (serveur seulement)
-- =============================================================================
-- Rassemble les paiements confirmés depuis plus du délai, pas encore reversés,
-- et les attache à un virement « prepare ». Rien à reverser (ou moins que le
-- minimum, hors virement manuel) : null.
create or replace function public.preparer_reversement(p_entreprise uuid, p_fournisseur text, p_cree_par uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  e public.entreprises;
  c public.comptes_reversement;
  v_delai int := public.parametre_entier('reversement_delai_heures', 24);
  v_min int := public.parametre_entier('reversement_minimum_fcfa', 1000);
  v_plafond int := public.parametre_entier('reversement_plafond_fcfa', 500000);
  v_ids uuid[];
  v_total int;
  v_du int;
  v_id uuid;
begin
  if p_fournisseur is null or p_fournisseur not in ('notchpay', 'simulation', 'manuel') then
    raise exception 'Fournisseur inconnu : %', coalesce(p_fournisseur, '(vide)');
  end if;
  -- Verrou de l'entreprise : deux préparations simultanées passent l'une après l'autre.
  select * into e from public.entreprises where id = p_entreprise for update;
  if not found then raise exception 'Précollecteur introuvable'; end if;
  if e.statut = 'suspendu' then raise exception 'Entreprise suspendue : ses reversements sont gelés'; end if;
  select * into c from public.comptes_reversement where entreprise_id = p_entreprise;
  if not found or c.statut <> 'valide' then
    raise exception 'Numéro de reversement pas encore vérifié par MyKlinTown';
  end if;
  if exists (select 1 from public.virements
              where entreprise_id = p_entreprise and objet = 'reversement' and statut in ('prepare', 'envoye', 'a_verifier')) then
    raise exception 'Un reversement est déjà en cours pour ce précollecteur';
  end if;

  with l as (
    select t.id, t.termine_at, public.part_precollecteur(t.montant_fcfa, t.commission_fcfa, t.a_rembourser_fcfa) as part
      from public.paiements_en_ligne t
     where t.entreprise_id = p_entreprise
       and t.statut = 'reussi'
       and t.reversement_id is null
       and t.termine_at is not null
       and t.termine_at <= now() - make_interval(hours => v_delai)
       and (p_fournisseur = 'manuel' or t.fournisseur = p_fournisseur)
       for update of t
  ), cumul as (
    -- Les plus anciens d'abord, dans la limite du plafond d'un virement.
    select l.id, l.part, sum(l.part) over (order by l.termine_at, l.id) as cumul
      from l
     where l.part > 0
  )
  select array_agg(id) filter (where cumul <= v_plafond), coalesce(sum(part) filter (where cumul <= v_plafond), 0)::int,
         coalesce(sum(part), 0)::int
    into v_ids, v_total, v_du from cumul;

  -- Un seul paiement au-delà du plafond : il ne partirait jamais, autant le dire.
  if v_total <= 0 and v_du > 0 then
    raise exception 'Un paiement dépasse à lui seul le plafond d''un virement (% FCFA) : versez-le depuis le tableau de bord Notch Pay, ou relevez reversement_plafond_fcfa', v_plafond;
  end if;
  if v_total <= 0 or (p_fournisseur <> 'manuel' and v_total < v_min) then return null; end if;

  insert into public.virements (reference, objet, entreprise_id, fournisseur, canal, telephone, titulaire, montant_fcfa, cree_par)
  values ('MKV' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)), 'reversement', p_entreprise,
          p_fournisseur, c.canal, c.telephone, c.titulaire, v_total, p_cree_par)
  returning id into v_id;
  update public.paiements_en_ligne set reversement_id = v_id where id = any(v_ids);
  return v_id;
end $$;

-- =============================================================================
-- 6. Préparer un remboursement de trop-perçu (serveur seulement)
-- =============================================================================
-- Vers le numéro qui a payé, de la somme non imputée (`a_rembourser_fcfa`).
create or replace function public.preparer_remboursement(p_paiement uuid, p_fournisseur text, p_cree_par uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  t public.paiements_en_ligne;
  v_id uuid;
begin
  if p_fournisseur is null or p_fournisseur not in ('notchpay', 'simulation', 'manuel') then
    raise exception 'Fournisseur inconnu : %', coalesce(p_fournisseur, '(vide)');
  end if;
  select * into t from public.paiements_en_ligne where id = p_paiement for update;
  if not found then raise exception 'Paiement introuvable'; end if;
  if t.statut <> 'reussi' or t.a_rembourser_fcfa <= 0 then raise exception 'Rien à rembourser sur ce paiement'; end if;
  if p_fournisseur <> 'manuel' and t.fournisseur <> p_fournisseur then
    raise exception 'Ce paiement n''a pas été encaissé par ce fournisseur';
  end if;
  if exists (select 1 from public.virements
              where paiement_en_ligne_id = t.id and objet = 'remboursement' and statut <> 'echoue') then
    raise exception 'Ce trop-perçu est déjà remboursé, ou son remboursement est en cours';
  end if;
  insert into public.virements (reference, objet, entreprise_id, paiement_en_ligne_id, fournisseur, canal, telephone, titulaire, montant_fcfa, cree_par)
  values ('MKR' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)), 'remboursement', t.entreprise_id, t.id,
          p_fournisseur, t.canal, t.telephone,
          coalesce((select nullif(btrim(nom), '') from public.clients where id = t.client_id), 'Abonné'),
          t.a_rembourser_fcfa, p_cree_par)
  returning id into v_id;
  return v_id;
end $$;

-- =============================================================================
-- 7. Faire avancer un virement (serveur seulement)
-- =============================================================================
-- Terminé (réussi, échoué) : plus rien ne bouge. La référence du fournisseur
-- notée une fois n'est jamais remplacée. Un reversement échoué libère ses
-- paiements. Un virement manuel « réussi » exige sa référence.
create or replace function public.maj_virement(
  p_reference text, p_statut text, p_fournisseur_reference text default null, p_message text default null, p_par uuid default null
) returns text language plpgsql security definer set search_path = public as $$
declare
  v public.virements;
  v_ref text := nullif(btrim(coalesce(p_fournisseur_reference, '')), '');
  v_final boolean := p_statut in ('reussi', 'echoue');
begin
  select * into v from public.virements where reference = p_reference for update;
  if not found then raise exception 'Virement inconnu'; end if;
  if p_statut is null or p_statut not in ('envoye', 'a_verifier', 'reussi', 'echoue') then
    raise exception 'Statut de virement inconnu : %', coalesce(p_statut, '(vide)');
  end if;
  if v.statut = p_statut then
    update public.virements
       set fournisseur_reference = coalesce(fournisseur_reference, v_ref), maj_at = now()
     where id = v.id;
    return v.statut;
  end if;
  if v.statut in ('reussi', 'echoue') then
    raise exception 'Virement déjà terminé (%) : rien ne change', v.statut;
  end if;
  if v.fournisseur = 'manuel' and p_statut = 'reussi' and coalesce(v.fournisseur_reference, v_ref) is null then
    raise exception 'Indiquez la référence du virement fait hors de l''application';
  end if;
  update public.virements
     set statut = p_statut,
         fournisseur_reference = coalesce(fournisseur_reference, v_ref),
         message = nullif(left(btrim(coalesce(p_message, '')), 500), ''),
         maj_at = now(),
         termine_at = case when v_final then now() end,
         termine_par = case when v_final then p_par end
   where id = v.id;
  if p_statut = 'echoue' and v.objet = 'reversement' then
    update public.paiements_en_ligne set reversement_id = null where reversement_id = v.id;
  end if;
  return p_statut;
end $$;

-- =============================================================================
-- 8. Ce que MyKlinTown doit à chaque précollecteur
-- =============================================================================
-- Le gérant lit sa ligne, l'administrateur toutes. Montants en FCFA :
--   encaisse    imputé sur les factures (trop-perçus exclus)
--   commission  part de MyKlinTown
--   reverse     déjà reversé ; en_cours : dans un reversement pas terminé
--   disponible  à reverser maintenant ; en_delai : confirmé depuis moins du délai
--   a_rembourser trop-perçus pas encore remboursés aux payeurs
create or replace function public.soldes_reversement()
returns table (
  entreprise_id uuid, nom text, encaisse_fcfa bigint, commission_fcfa bigint, part_fcfa bigint,
  reverse_fcfa bigint, en_cours_fcfa bigint, disponible_fcfa bigint, en_delai_fcfa bigint,
  a_rembourser_fcfa bigint, compte_statut text, dernier_reversement_at timestamptz
) language sql stable security definer set search_path = public as $$
  with lignes as (
    select t.entreprise_id,
           t.montant_fcfa - t.a_rembourser_fcfa as encaisse,
           public.part_precollecteur(t.montant_fcfa, t.commission_fcfa, t.a_rembourser_fcfa) as part,
           t.termine_at,
           v.statut as statut_reversement,
           case when t.a_rembourser_fcfa > 0 and not exists (
                  select 1 from public.virements r
                   where r.paiement_en_ligne_id = t.id and r.objet = 'remboursement' and r.statut = 'reussi')
                then t.a_rembourser_fcfa else 0 end as a_rembourser
      from public.paiements_en_ligne t
      left join public.virements v on v.id = t.reversement_id
     where t.statut = 'reussi'
       and (public.est_admin() or public.est_gerant(t.entreprise_id))
  ), seuil as (
    select now() - make_interval(hours => public.parametre_entier('reversement_delai_heures', 24)) as limite
  )
  select e.id, e.nom,
         coalesce(sum(l.encaisse), 0)::bigint,
         coalesce(sum(l.encaisse - l.part), 0)::bigint,
         coalesce(sum(l.part), 0)::bigint,
         coalesce(sum(l.part) filter (where l.statut_reversement = 'reussi'), 0)::bigint,
         coalesce(sum(l.part) filter (where l.statut_reversement in ('prepare', 'envoye', 'a_verifier')), 0)::bigint,
         coalesce(sum(l.part) filter (where l.statut_reversement is null and l.termine_at <= s.limite), 0)::bigint,
         coalesce(sum(l.part) filter (where l.statut_reversement is null and (l.termine_at is null or l.termine_at > s.limite)), 0)::bigint,
         coalesce(sum(l.a_rembourser), 0)::bigint,
         c.statut,
         (select max(v.termine_at) from public.virements v
           where v.entreprise_id = e.id and v.objet = 'reversement' and v.statut = 'reussi')
    from public.entreprises e
    cross join seuil s
    left join lignes l on l.entreprise_id = e.id
    left join public.comptes_reversement c on c.entreprise_id = e.id
   where (public.est_admin() or public.est_gerant(e.id))
     and (l.entreprise_id is not null or c.entreprise_id is not null)
   group by e.id, e.nom, c.statut
   order by e.nom
$$;

-- =============================================================================
-- 9. Droits
-- =============================================================================
revoke all on function public.declarer_compte_reversement(text, text, text) from public, anon;
revoke all on function public.statuer_compte_reversement(uuid, text, text, text) from public, anon;
revoke all on function public.soldes_reversement() from public, anon;
grant execute on function public.declarer_compte_reversement(text, text, text) to authenticated;
grant execute on function public.statuer_compte_reversement(uuid, text, text, text) to authenticated;
grant execute on function public.soldes_reversement() to authenticated;

-- L'argent ne sort que par le serveur.
revoke all on function public.preparer_reversement(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.preparer_remboursement(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.maj_virement(text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.preparer_reversement(uuid, text, uuid) to service_role;
grant execute on function public.preparer_remboursement(uuid, text, uuid) to service_role;
grant execute on function public.maj_virement(text, text, text, text, uuid) to service_role;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 5.
-- =============================================================================
select controle, case when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Numéros de reversement et virements : RLS, aucune écriture par les comptes' as controle,
         (select bool_and(c.relrowsecurity) from pg_class c
           where c.oid in ('public.comptes_reversement'::regclass, 'public.virements'::regclass))
         and not exists (select 1 from pg_policies p
                          where p.schemaname = 'public' and p.tablename in ('comptes_reversement', 'virements')
                            and p.cmd <> 'SELECT') as ok,
         'écriture par les fonctions et le serveur seulement' as detail
  union all
  select 2, 'L''argent ne sort que par le serveur',
         not has_function_privilege('authenticated', 'public.preparer_reversement(uuid, text, uuid)', 'execute')
         and not has_function_privilege('authenticated', 'public.preparer_remboursement(uuid, text, uuid)', 'execute')
         and not has_function_privilege('authenticated', 'public.maj_virement(text, text, text, text, uuid)', 'execute')
         and not has_function_privilege('anon', 'public.maj_virement(text, text, text, text, uuid)', 'execute'),
         'preparer_reversement, preparer_remboursement, maj_virement : clé service'
  union all
  select 3, 'Un reversement en cours par précollecteur ; un remboursement par paiement',
         exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'virements_un_reversement_en_cours')
         and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'virements_un_remboursement'),
         'index uniques partiels'
  union all
  select 4, 'Un paiement dans un seul reversement',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'paiements_en_ligne' and column_name = 'reversement_id'),
         'paiements_en_ligne.reversement_id'
  union all
  select 5, 'Réglages du reversement',
         (select count(*) from public.parametres_plateforme
           where cle in ('reversement_delai_heures', 'reversement_minimum_fcfa', 'reversement_plafond_fcfa')) = 3,
         'reversement_delai_heures, reversement_minimum_fcfa, reversement_plafond_fcfa'
) x order by n;
