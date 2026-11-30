-- =============================================================================
-- MyKlinTown — Passages faits dans la semaine, face à la fréquence convenue
-- =============================================================================
-- Question de l'équipe après le test du 29/11/2026 : un abonné à 2 passages
-- par semaine a déjà été collecté une fois ; comment l'agent sait-il qu'il ne
-- reste qu'un passage à faire ? L'application affiche « 1 sur 2 cette
-- semaine », puis « Fait cette semaine », dans la tournée, la fiche et la
-- liste des clients.
--
-- Le gérant lit tous les passages de son entreprise. L'agent, lui, ne lit que
-- ceux des tournées de son équipe (`collectes_agent`, 0007) : le passage du
-- lundi fait par une autre équipe lui échappait, et il aurait lu « 0 sur 2 ».
-- La fonction ci-dessous lui donne le NOMBRE de passages faits, abonné par
-- abonné, sans rien d'autre (ni heure, ni agent, ni tournée) et seulement pour
-- les abonnés de son entreprise, qu'il voit déjà (`clients_agent`).
--
-- Semaine : du lundi 00 h au dimanche 23 h 59, heure de Yaoundé. Un passage
-- compte le jour de son geste (`realisee_at`), à défaut le jour prévu ;
-- l'application compte de même (apps/web/lib/semaine.ts).
--
-- Additive et rejouable, sans donnée modifiée. À jouer APRÈS 20261129000031 ;
-- ne dépend d'aucune autre migration (ni 0032 ni 0033). « OK » sur les lignes
-- 1 et 2 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'collectes_garde_passages'
                  and tgrelid = 'public.collectes'::regclass and not tgisinternal) then
    raise exception 'Migration à jouer d''abord : 20261129000031_passages_proteges (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Nombre de passages faits dans la semaine, par abonné
-- =============================================================================
-- p_lundi : premier jour de la semaine (un lundi, heure de Yaoundé).
-- p_sauf_tournee : la tournée affichée, dont l'application compte elle-même
-- les passages (elle les voit changer, même hors ligne).
create or replace function public.passages_faits_semaine(
  p_clients uuid[], p_lundi date, p_sauf_tournee uuid default null
) returns table (client_id uuid, faits int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if p_lundi is null or extract(isodow from p_lundi) <> 1 then
    raise exception 'La semaine commence un lundi';
  end if;
  if cardinality(p_clients) > 1000 then
    raise exception 'Trop d''abonnés dans une seule demande (1 000 au plus)';
  end if;
  return query
    select co.client_id, count(*)::int
      from public.collectes co
     where co.client_id = any (p_clients)
       and co.statut = 'realisee'
       and coalesce((co.realisee_at at time zone 'Africa/Douala')::date, co.date_prevue)
           between p_lundi and p_lundi + 6
       and (p_sauf_tournee is null or co.tournee_id is distinct from p_sauf_tournee)
       and (public.est_gerant(co.entreprise_id) or public.est_agent(co.entreprise_id) or public.est_admin())
     group by co.client_id;
end $$;

comment on function public.passages_faits_semaine(uuid[], date, uuid) is
  'Passages faits du lundi au dimanche (heure de Yaoundé), par abonné : le nombre seul, pour le gérant, ses agents et l''administrateur.';

revoke all on function public.passages_faits_semaine(uuid[], date, uuid) from public, anon;
grant execute on function public.passages_faits_semaine(uuid[], date, uuid) to authenticated;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 et 2.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Compte de la semaine : fonction en place' as controle,
         exists (select 1 from pg_proc where proname = 'passages_faits_semaine'
                  and pronamespace = 'public'::regnamespace and prosecdef) as ok,
         'passages_faits_semaine(uuid[], date, uuid)' as detail
  union all
  select 2, 'Compte de la semaine : fermé aux visiteurs non connectés',
         not has_function_privilege('anon', 'public.passages_faits_semaine(uuid[], date, uuid)', 'execute'),
         'anon sans droit d''exécution'
  union all
  select 3, 'Passages faits cette semaine (toutes entreprises)',
         null::boolean,
         (select count(*) || ' passages' from public.collectes
           where statut = 'realisee'
             and coalesce((realisee_at at time zone 'Africa/Douala')::date, date_prevue)
                 between date_trunc('week', (now() at time zone 'Africa/Douala'))::date
                     and date_trunc('week', (now() at time zone 'Africa/Douala'))::date + 6)
) x order by n;
