-- =============================================================================
-- MyKlinTown — suivi des tâches planifiées, pour être prévenu quand l'une s'arrête
-- =============================================================================
-- Une tâche qui échoue, ou que personne ne lance plus, ne prévenait personne.
-- Chaque tâche de Vercel (vercel.json) note désormais son passage ici ;
-- `etat_taches()` dit lesquelles vont bien, et y ajoute le relevé des
-- indicateurs, lancé par pg_cron. La page /api/sante/complet la lit, et la
-- surveillance (.github/workflows/surveillance.yml) lit la page.
--
-- États : ok ; en_attente (pas encore passée, dans les délais) ; echec (dernier
-- passage raté) ; retard (aucun succès depuis trop longtemps) ; absente.
--
-- Serveur seulement (clé service) : ni visiteur, ni compte connecté.
-- Additive et rejouable. « OK » sur les lignes 1 à 3 du contrôle.
-- =============================================================================

begin;

create table if not exists public.taches_suivies (
  tache          text primary key,
  delai          interval not null check (delai > interval '0'),
  suivie_depuis  timestamptz not null default now(),
  dernier_passage timestamptz,
  dernier_succes timestamptz,
  reussi         boolean
);
comment on table public.taches_suivies is
  'Dernier passage de chaque tâche planifiée de Vercel. Écrite par noter_tache(), lue par etat_taches().';

alter table public.taches_suivies enable row level security;
revoke all on table public.taches_suivies from public, anon, authenticated;

-- Délai = rythme de vercel.json + marge (Vercel lance à l'heure près).
insert into public.taches_suivies (tache, delai) values
  ('identites',     interval '27 hours'),
  ('rapprochement', interval '27 hours'),
  ('reversements',  interval '7 days 3 hours')
on conflict (tache) do update set delai = excluded.delai;

create or replace function public.noter_tache(p_tache text, p_reussi boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.taches_suivies
     set dernier_passage = now(),
         reussi = coalesce(p_reussi, false),
         dernier_succes = case when p_reussi then now() else dernier_succes end
   where tache = p_tache;
  if not found then
    raise exception 'Tâche inconnue : %', p_tache using errcode = '22023';
  end if;
end $$;

create or replace function public.etat_taches() returns table (tache text, etat text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_statut text;
  v_debut  timestamptz;
begin
  return query
    select t.tache,
           case
             when t.reussi is false then 'echec'
             when coalesce(t.dernier_succes, t.suivie_depuis) < now() - t.delai then 'retard'
             when t.dernier_succes is null then 'en_attente'
             else 'ok'
           end
      from public.taches_suivies t
     order by t.tache;

  -- Relevé des indicateurs : pg_cron tient déjà son propre journal.
  tache := 'indicateurs';
  begin
    if not exists (select 1 from cron.job j where j.jobname = 'mkt-releves-indicateurs' and j.active) then
      etat := 'absente';
    else
      select d.status, d.start_time into v_statut, v_debut
        from cron.job_run_details d
        join cron.job j on j.jobid = d.jobid
       where j.jobname = 'mkt-releves-indicateurs' and d.status in ('succeeded', 'failed')
       order by d.start_time desc
       limit 1;
      etat := case
                when v_statut = 'failed' then 'echec'
                when v_debut is null or v_debut < now() - interval '27 hours' then 'retard'
                else 'ok'
              end;
    end if;
  exception when others then
    -- pg_cron absent ou illisible : on ne sait pas, donc on le signale.
    etat := 'absente';
  end;
  return next;
end $$;

revoke all on function public.noter_tache(text, boolean) from public, anon, authenticated;
revoke all on function public.etat_taches() from public, anon, authenticated;
grant execute on function public.noter_tache(text, boolean) to service_role;
grant execute on function public.etat_taches() to service_role;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 3.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Les trois tâches de Vercel sont suivies' as controle,
         count(*) = 3 as ok, string_agg(tache, ', ' order by tache) as detail
    from public.taches_suivies
  union all
  select 2, 'Table et fonctions fermées aux visiteurs et aux comptes',
         not has_table_privilege('anon', 'public.taches_suivies', 'select')
         and not has_table_privilege('authenticated', 'public.taches_suivies', 'select')
         and not has_function_privilege('anon', 'public.etat_taches()', 'execute')
         and not has_function_privilege('authenticated', 'public.etat_taches()', 'execute')
         and not has_function_privilege('anon', 'public.noter_tache(text, boolean)', 'execute')
         and not has_function_privilege('authenticated', 'public.noter_tache(text, boolean)', 'execute'),
         'taches_suivies, etat_taches, noter_tache'
  union all
  select 3, 'Le serveur peut lire et noter',
         has_function_privilege('service_role', 'public.etat_taches()', 'execute')
         and has_function_privilege('service_role', 'public.noter_tache(text, boolean)', 'execute'),
         'service_role'
  union all
  select 4, 'État des tâches', null::boolean, (select string_agg(e.tache || ' : ' || e.etat, ', ') from public.etat_taches() e)
) x order by n;
