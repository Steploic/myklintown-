-- =============================================================================
-- MyKlinTown — Planifier une tournée sur la carte
-- =============================================================================
-- Retour de l'équipe après le test du 29/11/2026 : pour planifier une tournée,
-- le gérant ne pouvait choisir qu'une zone ou « Tous clients ». Il choisit
-- désormais ses clients sur la carte : un secteur tracé du doigt, des
-- quartiers, des repères touchés un à un.
--
-- Les clients d'une tournée restent ses passages « prévus » (`collectes`, une
-- ligne par tournée et par client, protégée par 0031) : pas de nouvelle table.
-- La tournée garde la façon dont ils ont été choisis, pour l'historique et la
-- page de la tournée :
--   • perimetre : « tous » (tous les clients actifs), « zone » ou « choix » ;
--   • quartiers : les quartiers retenus (choix seulement) ;
--   • contour   : le secteur tracé (choix seulement), GeoJSON borné comme le
--                 contour d'une zone. Il ne range aucun abonné : ce n'est pas
--                 une zone.
-- `planifier_tournee` crée la tournée, son équipe et ses passages en une seule
-- transaction (avant : quatre écritures depuis l'application, et la tournée
-- effacée après coup en cas d'échec), pour les clients ACTIFS de l'entreprise
-- seulement, avec une équipe d'employés actifs de l'entreprise.
--
-- Additive et rejouable. À jouer APRÈS 20261129000031 ; « OK » sur les lignes 1
-- à 3 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if to_regprocedure('public.garde_passages()') is null
     or to_regprocedure('public.contour_zone_valide(jsonb)') is null then
    raise exception 'Migration à jouer d''abord : 20261129000031_passages_proteges (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Comment les clients de la tournée ont été choisis
-- =============================================================================
alter table public.tournees_precollecte
  add column if not exists perimetre text not null default 'tous',
  add column if not exists quartiers text[],
  add column if not exists contour jsonb;

comment on column public.tournees_precollecte.perimetre is
  'Clients de la tournée : tous (clients actifs), zone (zone_id) ou choix (sur la carte). Les clients eux-mêmes sont les passages (collectes).';
comment on column public.tournees_precollecte.quartiers is 'Quartiers retenus pour un choix sur la carte (libellé de la tournée).';
comment on column public.tournees_precollecte.contour is 'Secteur tracé pour un choix sur la carte (GeoJSON) : affichage seulement, ne range aucun abonné.';

-- Reprise : les tournées d'une zone.
update public.tournees_precollecte set perimetre = 'zone' where zone_id is not null and perimetre = 'tous';

alter table public.tournees_precollecte drop constraint if exists tournees_perimetre_valide;
alter table public.tournees_precollecte add constraint tournees_perimetre_valide check (
  perimetre in ('tous', 'zone', 'choix')
  and (perimetre = 'choix' or (quartiers is null and contour is null))
  and (quartiers is null
       or (cardinality(quartiers) between 1 and 50
           and array_position(quartiers, null) is null
           and length(array_to_string(quartiers, '|')) <= 4000))
  and (contour is null or (length(contour::text) <= 50000 and public.contour_zone_valide(contour)))
);

-- =============================================================================
-- 2. Planifier : tournée, équipe et passages, tout ou rien
-- =============================================================================
create or replace function public.planifier_tournee(
  p_entreprise uuid,
  p_date date,
  p_perimetre text default 'tous',
  p_zone uuid default null,
  p_clients uuid[] default null,
  p_quartiers text[] default null,
  p_contour jsonb default null,
  p_tricycle uuid default null,
  p_equipe uuid[] default null,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_tournee uuid;
  v_equipe uuid[];
  v_clients uuid[];
  v_quartiers text[];
  v_etrangers int;
begin
  if auth.uid() is null or p_entreprise is null
     or not (public.est_gerant(p_entreprise) or public.est_admin()) then
    raise exception 'Seul le gérant de l''entreprise planifie ses tournées.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Date de la tournée manquante.' using errcode = '22023';
  end if;
  if p_perimetre is null or p_perimetre not in ('tous', 'zone', 'choix') then
    raise exception 'Clients de la tournée : tous, une zone, ou un choix sur la carte.' using errcode = '22023';
  end if;

  -- Une zone confiée à l'entreprise (tracée par elle ou par l'équipe MyKlinTown).
  if p_perimetre = 'zone'
     and (p_zone is null
          or not exists (select 1 from public.zone_affectations a where a.zone_id = p_zone and a.entreprise_id = p_entreprise)) then
    raise exception 'Cette zone n''est pas l''une des vôtres.' using errcode = '42501';
  end if;

  if p_tricycle is not null
     and not exists (select 1 from public.tricycles t where t.id = p_tricycle and t.entreprise_id = p_entreprise) then
    raise exception 'Ce tricycle n''est pas dans votre flotte.' using errcode = '42501';
  end if;

  -- Équipe, dans l'ordre choisi (le premier est le responsable de la tournée).
  -- Personne de coché : l'équipage du tricycle.
  v_equipe := array(
    select x from unnest(coalesce(p_equipe, '{}'::uuid[])) with ordinality u(x, n)
    where x is not null group by x order by min(n));
  if cardinality(v_equipe) > 0 then
    if exists (select 1 from unnest(v_equipe) x
                where not exists (select 1 from public.employes e
                                   where e.id = x and e.entreprise_id = p_entreprise and e.actif)) then
      raise exception 'Équipe : choisissez des employés actifs de votre entreprise.' using errcode = '42501';
    end if;
  elsif p_tricycle is not null then
    v_equipe := array(
      select e.id from public.tricycle_employes te
      join public.employes e on e.id = te.employe_id and e.entreprise_id = p_entreprise and e.actif
      where te.tricycle_id = p_tricycle
      order by e.nom, e.id);
  end if;

  -- Les clients : actifs, de l'entreprise.
  if p_perimetre = 'choix' then
    if coalesce(cardinality(p_clients), 0) = 0 then
      raise exception 'Choisissez au moins un client sur la carte.' using errcode = '22023';
    end if;
    if cardinality(p_clients) > 20000 then
      raise exception 'Trop de clients d''un coup : 20 000 au plus par tournée.' using errcode = '22023';
    end if;
    select count(*) into v_etrangers
      from (select distinct x from unnest(p_clients) x) u
     where u.x is null
        or not exists (select 1 from public.clients c where c.id = u.x and c.entreprise_id = p_entreprise);
    if v_etrangers > 0 then
      raise exception 'Référence refusée : % client(s) choisi(s) ne sont pas les vôtres.', v_etrangers using errcode = '42501';
    end if;
    v_clients := array(
      select c.id from public.clients c
      where c.id = any(p_clients) and c.entreprise_id = p_entreprise and c.statut = 'actif'
      order by c.id);
    if cardinality(v_clients) = 0 then
      raise exception 'Aucun des clients choisis n''est actif : rien à planifier.' using errcode = '22023';
    end if;
    -- Quartiers : sans blancs ni doublons, dans l'ordre choisi.
    v_quartiers := array(
      select q from (
        select left(btrim(x), 80) q, min(n) n
        from unnest(coalesce(p_quartiers, '{}'::text[])) with ordinality u(x, n)
        where btrim(coalesce(x, '')) <> ''
        group by left(btrim(x), 80)) s
      order by n limit 50);
    if cardinality(v_quartiers) = 0 then
      v_quartiers := null;
    end if;
    if p_contour is not null
       and (length(p_contour::text) > 50000 or not public.contour_zone_valide(p_contour)) then
      raise exception 'Secteur tracé illisible : retracez-le (au moins trois points).' using errcode = '22023';
    end if;
  else
    v_clients := array(
      select c.id from public.clients c
      where c.entreprise_id = p_entreprise and c.statut = 'actif'
        and (p_perimetre = 'tous' or c.zone_id = p_zone)
      order by c.id);
  end if;

  insert into public.tournees_precollecte
    (entreprise_id, date, perimetre, zone_id, quartiers, contour, tricycle_id, employe_id, notes)
  values
    (p_entreprise, p_date, p_perimetre,
     case when p_perimetre = 'zone' then p_zone end,
     case when p_perimetre = 'choix' then v_quartiers end,
     case when p_perimetre = 'choix' then p_contour end,
     p_tricycle, v_equipe[1], left(nullif(btrim(p_notes), ''), 2000))
  returning id into v_tournee;

  insert into public.tournee_equipe (tournee_id, employe_id, entreprise_id)
  select v_tournee, x, p_entreprise from unnest(v_equipe) x;

  insert into public.collectes (entreprise_id, tournee_id, client_id, date_prevue, employe_id)
  select p_entreprise, v_tournee, x, p_date, v_equipe[1] from unnest(v_clients) x;

  return v_tournee;
end $$;

revoke all on function public.planifier_tournee(uuid, date, text, uuid, uuid[], text[], jsonb, uuid, uuid[], text) from public, anon;
grant execute on function public.planifier_tournee(uuid, date, text, uuid, uuid[], text[], jsonb, uuid, uuid[], text) to authenticated;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 3.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Tournées : périmètre, quartiers et secteur tracé, contrôlés' as controle,
         (select count(*) = 3 from information_schema.columns
           where table_schema = 'public' and table_name = 'tournees_precollecte'
             and column_name in ('perimetre', 'quartiers', 'contour'))
         and exists (select 1 from pg_constraint
                      where conrelid = 'public.tournees_precollecte'::regclass and conname = 'tournees_perimetre_valide') as ok,
         'perimetre, quartiers, contour ; tournees_perimetre_valide' as detail
  union all
  select 2, 'Planification en une transaction, réservée aux comptes connectés',
         exists (select 1 from pg_proc where oid = to_regprocedure('public.planifier_tournee(uuid, date, text, uuid, uuid[], text[], jsonb, uuid, uuid[], text)') and prosecdef)
         and not has_function_privilege('anon', 'public.planifier_tournee(uuid, date, text, uuid, uuid[], text[], jsonb, uuid, uuid[], text)', 'execute'),
         'planifier_tournee'
  union all
  select 3, 'Reprise : chaque tournée d''une zone est marquée « zone »',
         not exists (select 1 from public.tournees_precollecte where zone_id is not null and perimetre = 'tous'),
         (select count(*) filter (where perimetre = 'zone') || ' d''une zone, '
                 || count(*) filter (where perimetre = 'tous') || ' sur tous les clients'
            from public.tournees_precollecte)
  union all
  select 4, 'Tournées choisies sur la carte (à regarder)',
         null::boolean,
         (select count(*) filter (where perimetre = 'choix') || ' tournée(s)' from public.tournees_precollecte)
) x order by n;
