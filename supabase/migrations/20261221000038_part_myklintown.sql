-- =============================================================================
-- MyKlinTown — Paiement direct au précollecteur (2/2 : la part de MyKlinTown)
-- =============================================================================
-- Suite de 20261217000037 : l'abonné paie son précollecteur directement ; le
-- précollecteur verse ensuite à MyKlinTown sa part, sur les numéros Mobile
-- Money de MyKlinTown. Choix de Steploïc (17/12 et 21/12/2026) :
--   • la part (`commission_taux`, 10 %) porte sur TOUS les paiements validés,
--     espèces comprises, à partir du 17/12/2026 (paramètre `part_mykt_depuis`) ;
--     ni la démonstration ni l'ancien paiement en ligne (commission déjà prise
--     à la source) ne comptent ;
--   • versement chaque semaine : une part non versée plus de 7 jours après le
--     paiement s'affiche en retard (`part_mykt_delai_jours`), au précollecteur
--     et à l'équipe. La suspension reste manuelle.
--
--   1. `paiements_clients.part_mykt_fcfa` : la part, FIGÉE à la validation
--      du paiement (le taux du moment), colonne système. Reprise pour les
--      paiements validés depuis le 17/12/2026.
--   2. `moyens_myklintown` : les numéros ou codes marchands où MyKlinTown
--      reçoit ses parts. L'équipe les fixe ; les gérants les lisent.
--   3. `versements_part` : ce que le précollecteur a versé. Le gérant le
--      déclare (`declarer_versement_part`, identifiant de transaction unique),
--      l'équipe le confirme ou le rejette (`traiter_versement_part`), ou note
--      elle-même un versement reçu (`noter_versement_part`).
--   4. `parts_myklintown()` : par précollecteur, le dû, le versé, l'attente,
--      le reste, et depuis quand la plus ancienne part non couverte attend
--      (premier dû, premier couvert). Le gérant voit la sienne ; l'équipe,
--      toutes.
--
-- Additive et rejouable. À jouer APRÈS 20261217000037 ; « OK » sur les lignes 1
-- à 5 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if to_regclass('public.moyens_encaissement') is null
     or to_regprocedure('public.reference_paiement_normalisee(text)') is null then
    raise exception 'Migration à jouer d''abord : 20261217000037_paiement_direct (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Réglages
-- =============================================================================
insert into public.parametres_plateforme (cle, valeur, description) values
  ('part_mykt_depuis', '"2026-12-17"',
   'Part de MyKlinTown sur les paiements des abonnés : due sur les paiements validés à partir de cette date (heure de Yaoundé). Décision de Steploïc du 21/12/2026.'),
  ('part_mykt_delai_jours', '7',
   'Part de MyKlinTown : délai de versement, en jours après la validation du paiement ; au-delà, elle s''affiche en retard. Chaque semaine (décision du 21/12/2026).')
on conflict (cle) do nothing;

create or replace function public.part_mykt_depuis() returns date
language sql stable set search_path = public as $$
  select coalesce((select (valeur #>> '{}')::date from public.parametres_plateforme where cle = 'part_mykt_depuis'),
                  date '2026-12-17')
$$;

create or replace function public.taux_part_mykt() returns numeric
language sql stable set search_path = public as $$
  select coalesce((select (valeur #>> '{}')::numeric from public.parametres_plateforme where cle = 'commission_taux'), 0.1)
$$;

revoke all on function public.part_mykt_depuis() from public, anon;
grant execute on function public.part_mykt_depuis() to authenticated, service_role;
revoke all on function public.taux_part_mykt() from public, anon;
grant execute on function public.taux_part_mykt() to authenticated, service_role;

-- =============================================================================
-- 2. La part de chaque paiement, figée à la validation
-- =============================================================================
alter table public.paiements_clients add column if not exists part_mykt_fcfa int
  check (part_mykt_fcfa is null or part_mykt_fcfa >= 0);

-- Un paiement compte s'il est validé à partir de la date de départ, hors
-- démonstration, et s'il ne vient pas de l'ancien paiement en ligne (sa
-- commission a été prise à la source). Au moment où `enregistrer_paiement_en_ligne`
-- l'insère, la transaction en ligne porte déjà sa référence : c'est elle qui le signale.
create or replace function public.part_mykt_due(p public.paiements_clients) returns boolean
language sql stable set search_path = public as $$
  select p.statut = 'valide'
     and (coalesce(p.valide_at, now()) at time zone 'Africa/Douala')::date >= public.part_mykt_depuis()
     and not exists (select 1 from public.clients c where c.id = p.client_id and c.est_demo)
     and not exists (select 1 from public.paiements_en_ligne pel
                      where pel.facture_id = p.facture_id
                        and (pel.paiement_id = p.id or pel.reference = p.reference
                             or pel.fournisseur_reference = p.reference))
$$;

revoke all on function public.part_mykt_due(public.paiements_clients) from public, anon, authenticated;

-- Après les gardes de colonnes (déclencheurs « …_colonnes_systeme » et
-- « …_insertion_systeme », qui passent avant dans l'ordre alphabétique).
create or replace function public.paiements_clients_part_mykt() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.part_mykt_fcfa is null and public.part_mykt_due(new) then
    new.part_mykt_fcfa := round(new.montant_fcfa * public.taux_part_mykt())::int;
  end if;
  return new;
end $$;

revoke all on function public.paiements_clients_part_mykt() from public, anon, authenticated;

drop trigger if exists paiements_clients_part_mykt on public.paiements_clients;
create trigger paiements_clients_part_mykt before insert or update of statut on public.paiements_clients
  for each row execute function public.paiements_clients_part_mykt();

-- Colonne système : seul le déclencheur la pose.
drop trigger if exists paiements_clients_insertion_systeme on public.paiements_clients;
create trigger paiements_clients_insertion_systeme before insert on public.paiements_clients
  for each row execute function public.garde_insertion_systeme('valide_par', 'valide_at', 'declare_par_abonne', 'part_mykt_fcfa');

drop trigger if exists paiements_clients_colonnes_systeme on public.paiements_clients;
create trigger paiements_clients_colonnes_systeme before update on public.paiements_clients
  for each row execute function public.garde_colonnes_systeme(
    'statut', 'valide_par', 'valide_at', 'montant_fcfa', 'facture_id', 'declare_par_abonne', 'part_mykt_fcfa');

-- Reprise : les paiements déjà validés depuis la date de départ (aucun en
-- production le 21/12/2026).
update public.paiements_clients p
   set part_mykt_fcfa = round(p.montant_fcfa * public.taux_part_mykt())::int
 where p.part_mykt_fcfa is null and public.part_mykt_due(p);

-- =============================================================================
-- 3. Où MyKlinTown reçoit ses parts
-- =============================================================================
create table if not exists public.moyens_myklintown (
  operateur text primary key check (operateur in ('mtn', 'orange')),
  type text not null check (type in ('code_marchand', 'numero')),
  valeur text not null,
  titulaire text not null check (char_length(btrim(titulaire)) between 2 and 80),
  maj_par uuid references public.profiles(id) on delete set null,
  maj_at timestamptz not null default now(),
  constraint moyens_myklintown_valeur_check check (
    (type = 'numero' and valeur ~ '^6[0-9]{8}$')
    or (type = 'code_marchand' and operateur = 'mtn' and valeur ~ '^[0-9]{6}$')
    or (type = 'code_marchand' and operateur = 'orange' and valeur ~ '^[0-9]{4,12}$')
  )
);

alter table public.moyens_myklintown enable row level security;

-- Lecture : les gérants (ils y versent) et l'équipe. Écriture : par les
-- fonctions de l'équipe seulement.
drop policy if exists moyens_myklintown_lecture on public.moyens_myklintown;
create policy moyens_myklintown_lecture on public.moyens_myklintown for select to authenticated
  using (public.est_admin()
         or exists (select 1 from public.entreprise_membres m where m.user_id = auth.uid() and m.role_membre = 'gerant'));

create or replace function public.definir_moyen_myklintown(
  p_operateur text, p_type text, p_valeur text, p_titulaire text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_valeur text := regexp_replace(coalesce(p_valeur, ''), '\D', '', 'g');
  v_titulaire text := btrim(regexp_replace(coalesce(p_titulaire, ''), '\s+', ' ', 'g'));
begin
  if not public.est_admin() then
    raise exception 'Réservé à l''équipe MyKlinTown' using errcode = '42501';
  end if;
  if p_operateur not in ('mtn', 'orange') then raise exception 'Choisissez MTN ou Orange'; end if;
  if p_type not in ('code_marchand', 'numero') then raise exception 'Choisissez un code marchand ou un numéro'; end if;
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
  insert into public.moyens_myklintown (operateur, type, valeur, titulaire, maj_par, maj_at)
  values (p_operateur, p_type, v_valeur, v_titulaire, auth.uid(), now())
  on conflict (operateur) do update
     set type = excluded.type, valeur = excluded.valeur, titulaire = excluded.titulaire,
         maj_par = excluded.maj_par, maj_at = excluded.maj_at;
end $$;

create or replace function public.retirer_moyen_myklintown(p_operateur text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.est_admin() then
    raise exception 'Réservé à l''équipe MyKlinTown' using errcode = '42501';
  end if;
  delete from public.moyens_myklintown where operateur = p_operateur;
end $$;

revoke all on function public.definir_moyen_myklintown(text, text, text, text) from public, anon;
grant execute on function public.definir_moyen_myklintown(text, text, text, text) to authenticated;
revoke all on function public.retirer_moyen_myklintown(text) from public, anon;
grant execute on function public.retirer_moyen_myklintown(text) to authenticated;

-- =============================================================================
-- 4. Les versements du précollecteur
-- =============================================================================
create table if not exists public.versements_part (
  id uuid primary key default gen_random_uuid(),
  entreprise_id uuid not null references public.entreprises(id) on delete cascade,
  montant_fcfa int not null check (montant_fcfa > 0),
  methode text not null check (methode in ('mtn_momo', 'orange_money', 'especes', 'virement')),
  reference text check (reference is null or char_length(reference) <= 60),
  statut text not null default 'declare' check (statut in ('declare', 'confirme', 'rejete')),
  declare_par uuid references public.profiles(id) on delete set null,
  declare_at timestamptz not null default now(),
  traite_par uuid references public.profiles(id) on delete set null,
  traite_at timestamptz,
  motif text check (motif is null or char_length(motif) <= 300)
);

create index if not exists versements_part_entreprise_idx on public.versements_part (entreprise_id, declare_at desc);

-- Un reçu MTN ou Orange ne couvre qu'un versement (rejetés exceptés).
create unique index if not exists versements_part_reference_unique
  on public.versements_part (methode, public.reference_paiement_normalisee(reference))
  where methode in ('mtn_momo', 'orange_money') and statut <> 'rejete' and reference is not null;

alter table public.versements_part enable row level security;

-- Lecture : le gérant de l'entreprise et l'équipe. Écriture : par les fonctions.
drop policy if exists versements_part_lecture on public.versements_part;
create policy versements_part_lecture on public.versements_part for select to authenticated
  using (public.est_gerant(entreprise_id) or public.est_admin());

-- Le dû, le versé et l'attente d'une entreprise (sans contrôle d'accès : à
-- n'appeler que depuis les fonctions ci-dessous).
create or replace function public.solde_part_mykt(p_entreprise uuid)
returns table (du_fcfa bigint, verse_fcfa bigint, en_attente_fcfa bigint)
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(p.part_mykt_fcfa) from public.paiements_clients p
                    where p.entreprise_id = p_entreprise and p.statut = 'valide' and p.part_mykt_fcfa is not null), 0),
         coalesce((select sum(v.montant_fcfa) from public.versements_part v
                    where v.entreprise_id = p_entreprise and v.statut = 'confirme'), 0),
         coalesce((select sum(v.montant_fcfa) from public.versements_part v
                    where v.entreprise_id = p_entreprise and v.statut = 'declare'), 0)
$$;

revoke all on function public.solde_part_mykt(uuid) from public, anon, authenticated;

-- Contrôles communs d'un versement (méthode, identifiant, montant).
create or replace function public.verifier_versement_part(
  p_entreprise uuid, p_methode text, p_reference text, p_montant int
) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_ref text := public.reference_paiement_normalisee(p_reference);
  s record;
begin
  if p_methode is null or p_methode not in ('mtn_momo', 'orange_money', 'especes', 'virement') then
    raise exception 'Moyen de versement inconnu';
  end if;
  if p_methode in ('mtn_momo', 'orange_money') then
    if v_ref is null or v_ref !~ '^[A-Z0-9][A-Z0-9.-]{5,39}$' or v_ref like 'DEMO-%' then
      raise exception 'Identifiant de transaction invalide : recopiez celui du SMS de confirmation (6 caractères au moins)';
    end if;
    if exists (select 1 from public.versements_part v
                where v.methode = p_methode and v.statut <> 'rejete'
                  and public.reference_paiement_normalisee(v.reference) = v_ref) then
      raise exception 'Cet identifiant de transaction a déjà été déclaré pour un versement';
    end if;
  end if;
  if p_montant is null or p_montant <= 0 then
    raise exception 'Montant invalide';
  end if;
  select * into s from public.solde_part_mykt(p_entreprise);
  if p_montant > s.du_fcfa - s.verse_fcfa - s.en_attente_fcfa then
    raise exception 'Montant supérieur à la part restant à verser : % FCFA', greatest(s.du_fcfa - s.verse_fcfa - s.en_attente_fcfa, 0);
  end if;
  return v_ref;
end $$;

revoke all on function public.verifier_versement_part(uuid, text, text, int) from public, anon, authenticated;

-- Le gérant déclare un versement fait sur un numéro de MyKlinTown.
create or replace function public.declarer_versement_part(p_methode text, p_reference text, p_montant int) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_ent uuid := public.mon_entreprise();
  v_ref text;
  v_id uuid;
begin
  if v_ent is null or not public.est_gerant(v_ent) then
    raise exception 'Réservé au gérant de l''entreprise' using errcode = '42501';
  end if;
  if p_methode not in ('mtn_momo', 'orange_money') then
    raise exception 'Versez par MTN Mobile Money ou Orange Money (pour des espèces, voyez l''équipe MyKlinTown)';
  end if;
  -- Verrou sur l'entreprise : deux déclarations simultanées ne dépassent pas le reste.
  perform 1 from public.entreprises where id = v_ent for update;
  if (select count(*) from public.versements_part where entreprise_id = v_ent and statut = 'declare') >= 5 then
    raise exception 'Cinq versements attendent déjà la confirmation de MyKlinTown';
  end if;
  v_ref := public.verifier_versement_part(v_ent, p_methode, p_reference, p_montant);
  insert into public.versements_part (entreprise_id, montant_fcfa, methode, reference, statut, declare_par)
  values (v_ent, p_montant, p_methode, v_ref, 'declare', auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- L'équipe confirme (argent reçu sur le numéro de MyKlinTown) ou rejette.
create or replace function public.traiter_versement_part(p_versement uuid, p_confirmer boolean, p_motif text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v public.versements_part;
begin
  if not public.est_admin() then
    raise exception 'Réservé à l''équipe MyKlinTown' using errcode = '42501';
  end if;
  select * into v from public.versements_part where id = p_versement for update;
  if not found then raise exception 'Versement introuvable'; end if;
  if v.statut <> 'declare' then raise exception 'Ce versement a déjà été traité'; end if;
  if not p_confirmer and char_length(btrim(coalesce(p_motif, ''))) < 3 then
    raise exception 'Indiquez le motif du rejet (le gérant le voit)';
  end if;
  update public.versements_part
     set statut = case when p_confirmer then 'confirme' else 'rejete' end,
         traite_par = auth.uid(), traite_at = now(),
         motif = case when p_confirmer then null else left(btrim(p_motif), 300) end
   where id = v.id;
end $$;

-- L'équipe note un versement reçu (espèces au bureau, virement, ou Mobile
-- Money sans déclaration) : confirmé tout de suite.
create or replace function public.noter_versement_part(
  p_entreprise uuid, p_methode text, p_reference text, p_montant int
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_ref text;
  v_id uuid;
begin
  if not public.est_admin() then
    raise exception 'Réservé à l''équipe MyKlinTown' using errcode = '42501';
  end if;
  perform 1 from public.entreprises where id = p_entreprise for update;
  if not found then raise exception 'Précollecteur introuvable'; end if;
  v_ref := public.verifier_versement_part(p_entreprise, p_methode, p_reference, p_montant);
  insert into public.versements_part
    (entreprise_id, montant_fcfa, methode, reference, statut, declare_par, traite_par, traite_at)
  values (p_entreprise, p_montant, p_methode,
          case when p_methode in ('mtn_momo', 'orange_money') then v_ref else nullif(left(btrim(coalesce(p_reference, '')), 60), '') end,
          'confirme', auth.uid(), auth.uid(), now())
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.declarer_versement_part(text, text, int) from public, anon;
grant execute on function public.declarer_versement_part(text, text, int) to authenticated;
revoke all on function public.traiter_versement_part(uuid, boolean, text) from public, anon;
grant execute on function public.traiter_versement_part(uuid, boolean, text) to authenticated;
revoke all on function public.noter_versement_part(uuid, text, text, int) from public, anon;
grant execute on function public.noter_versement_part(uuid, text, text, int) to authenticated;

-- =============================================================================
-- 5. Ce que chaque précollecteur doit à MyKlinTown
-- =============================================================================
-- « Premier dû, premier couvert » : les versements confirmés couvrent les parts
-- dans l'ordre de validation ; la plus ancienne part non couverte donne le
-- retard (au-delà de `part_mykt_delai_jours`).
create or replace function public.parts_myklintown()
returns table (
  entreprise_id uuid, nom text, du_fcfa bigint, verse_fcfa bigint, en_attente_fcfa bigint, reste_fcfa bigint,
  plus_ancienne_part date, jours_retard int, delai_jours int
)
language sql stable security definer set search_path = public as $$
  with ents as (
    select e.id, e.nom from public.entreprises e
     where public.est_admin() or public.est_gerant(e.id)
  ),
  parts as (
    select p.entreprise_id, p.id, p.part_mykt_fcfa,
           (coalesce(p.valide_at, p.created_at) at time zone 'Africa/Douala')::date as jour,
           sum(p.part_mykt_fcfa) over (partition by p.entreprise_id
                                       order by coalesce(p.valide_at, p.created_at), p.id) as cumul
      from public.paiements_clients p
     where p.statut = 'valide' and p.part_mykt_fcfa > 0 and p.entreprise_id in (select id from ents)
  ),
  soldes as (
    select x.id, x.nom, s.du_fcfa, s.verse_fcfa, s.en_attente_fcfa
      from ents x cross join lateral public.solde_part_mykt(x.id) s
  ),
  delai as (select public.parametre_entier('part_mykt_delai_jours', 7) as jours)
  select s.id, s.nom, s.du_fcfa, s.verse_fcfa, s.en_attente_fcfa,
         greatest(s.du_fcfa - s.verse_fcfa, 0) as reste_fcfa,
         a.jour,
         case when a.jour is null then 0
              else greatest(((now() at time zone 'Africa/Douala')::date - a.jour) - d.jours, 0) end,
         d.jours
    from soldes s
    cross join delai d
    left join lateral (
      select min(p.jour) as jour from parts p
       where p.entreprise_id = s.id and p.cumul > s.verse_fcfa
    ) a on true
   where s.du_fcfa > 0 or s.verse_fcfa > 0 or s.en_attente_fcfa > 0 or public.est_gerant(s.id)
$$;

revoke all on function public.parts_myklintown() from public, anon;
grant execute on function public.parts_myklintown() to authenticated;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 5.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Réglages : départ et délai de versement' as controle,
         exists (select 1 from public.parametres_plateforme where cle = 'part_mykt_depuis')
         and exists (select 1 from public.parametres_plateforme where cle = 'part_mykt_delai_jours') as ok,
         'depuis le ' || to_char(public.part_mykt_depuis(), 'DD/MM/YYYY') || ', '
           || public.parametre_entier('part_mykt_delai_jours', 7) || ' jours, taux ' || public.taux_part_mykt() as detail
  union all
  select 2, 'Part figée à la validation, colonne système',
         exists (select 1 from pg_trigger where not tgisinternal and tgname = 'paiements_clients_part_mykt')
         and pg_get_triggerdef((select oid from pg_trigger where tgname = 'paiements_clients_insertion_systeme')) like '%part_mykt_fcfa%'
         and pg_get_triggerdef((select oid from pg_trigger where tgname = 'paiements_clients_colonnes_systeme')) like '%part_mykt_fcfa%',
         (select count(*) from public.paiements_clients where part_mykt_fcfa is not null) || ' paiement(s) avec une part'
  union all
  select 3, 'Numéros de MyKlinTown : fixés par l''équipe seulement',
         (select relrowsecurity from pg_class where oid = 'public.moyens_myklintown'::regclass)
         and not exists (select 1 from pg_policies where tablename = 'moyens_myklintown' and cmd <> 'SELECT'),
         (select count(*) from public.moyens_myklintown) || ' numéro(s) : à indiquer dans Administration → Parts MyKlinTown'
  union all
  select 4, 'Versements : déclarés par le gérant, confirmés par l''équipe',
         (select relrowsecurity from pg_class where oid = 'public.versements_part'::regclass)
         and not exists (select 1 from pg_policies where tablename = 'versements_part' and cmd <> 'SELECT')
         and to_regclass('public.versements_part_reference_unique') is not null
         and not has_function_privilege('anon', 'public.declarer_versement_part(text, text, integer)', 'execute')
         and not has_function_privilege('authenticated', 'public.solde_part_mykt(uuid)', 'execute'),
         (select count(*) from public.versements_part) || ' versement(s)'
  union all
  select 5, 'Soldes par précollecteur',
         to_regprocedure('public.parts_myklintown()') is not null
         and not has_function_privilege('anon', 'public.parts_myklintown()', 'execute'),
         'le gérant voit le sien, l''équipe tous'
  union all
  select 6, 'Part due à ce jour (tous précollecteurs)', null::boolean,
         coalesce((select sum(part_mykt_fcfa) from public.paiements_clients where statut = 'valide'), 0) || ' FCFA'
) x order by n;
