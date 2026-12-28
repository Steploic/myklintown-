-- =============================================================================
-- MyKlinTown — préparer le déplacement de PostGIS vers le schéma « extensions »
-- =============================================================================
-- PostGIS est installé dans `public`, un schéma ouvert à l'API : Supabase le
-- signale chaque semaine (`rls_disabled_in_public`, table `spatial_ref_sys`,
-- qui ne contient aucune donnée de MyKlinTown). Le remède est le déplacement de
-- l'extension, fait par le support Supabase.
--
-- Deux anciennes fonctions ne cherchent leurs types et fonctions géographiques
-- que dans `public` : elles casseraient après le déplacement. Cette migration
-- leur ouvre aussi `extensions`, comme toutes les autres. Rien d'autre ne
-- change, avant comme après le déplacement.
--
-- NE JAMAIS jouer `drop extension postgis cascade` : les colonnes
-- géographiques des abonnés, des passages et des zones seraient supprimées.
--
-- Additive et rejouable. « OK » sur les lignes 1 et 2 du contrôle.
-- =============================================================================

begin;

alter function public.create_signalement(public.type_signalement, double precision, double precision, text, text)
  set search_path = public, extensions;
alter function public.create_incident_terrain(public.type_incident_terrain, double precision, double precision, text, text)
  set search_path = public, extensions;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 et 2.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Les deux anciennes fonctions cherchent aussi dans « extensions »' as controle,
         (select count(*) from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('create_signalement', 'create_incident_terrain')
             and p.proconfig @> array['search_path=public, extensions']) = 2 as ok,
         'create_signalement, create_incident_terrain' as detail
  union all
  select 2, 'Toutes nos fonctions géographiques sont prêtes pour le déplacement', count(*) = 0,
         coalesce('à corriger : ' || string_agg(p.proname, ', '), 'aucune fonction à corriger')
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.classid = 'pg_proc'::regclass and d.deptype = 'e')
     and p.prosrc ~* '\mst_[a-z]+\s*\(|\mgeography\M|\mgeometry\M'
     and coalesce(array_to_string(p.proconfig, ';'), '') !~ 'search_path=[^;]*extensions'
  union all
  select 3, 'Schéma actuel de PostGIS', null::boolean,
         (select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'postgis')
           || ' (« extensions » une fois le déplacement fait par le support)'
) x order by n;
