-- =============================================================================
-- MyKlinTown — Les passages ne se déclarent, ne se modifient et ne s'effacent
-- plus en direct
-- =============================================================================
-- Troisième passe de sécurité (24/11/2026), point T1. La politique
-- `collectes_membres` (0007) donne au gérant tous les droits sur ses passages :
-- par l'API, il pouvait les marquer « réalisés », les antidater (au-delà des
-- 48 h des fonctions de terrain), et effacer un passage contesté par un ménage,
-- contestation comprise, directement ou en supprimant la tournée. Le taux
-- d'exécution que lisent la Mairie et le Technipole devenait déclaratif.
--
--   1. Passages (`collectes`), depuis l'API :
--      • création : « prévu » seulement, sans heure ni motif (la planification) ;
--      • modification : statut, heures, motif, agent, abonné, tournée, date et
--        entreprise ne bougent plus ; ils se déclarent sur le terrain (scan,
--        pointage), par les fonctions qui contrôlent l'heure et la tournée ;
--      • suppression : seulement un passage encore « prévu » et non contesté.
--      Les abonnés de démonstration (`est_demo`) restent libres.
--   2. Une tournée ou une fiche d'abonné qui porte des passages enregistrés
--      (ou contestés) ne se supprime plus : la suppression en cascade les
--      emportait.
--   3. Un signalement ne se détache plus du passage, de l'abonné ou de la
--      tournée qu'il vise.
--   (`clients.est_demo`, qui sort un abonné des indicateurs, ne se coche déjà
--   plus après coup depuis 0014 : l'exception « démonstration » ci-dessous ne
--   s'ouvre donc pas sur un vrai abonné.)
--   Les fonctions de terrain et de planification (security definer) et
--   l'administrateur ne sont pas concernés.
--
-- Additive et rejouable. À jouer APRÈS 20261129000030 ; « OK » sur les lignes 1
-- à 3 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if to_regclass('public.virements') is null then
    raise exception 'Migration à jouer d''abord : 20261129000030_reversements_remboursements (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Les passages
-- =============================================================================
create or replace function public.garde_passages() returns trigger
language plpgsql set search_path = public as $$
declare
  v_demo boolean;
  v_ligne public.collectes := case when tg_op = 'DELETE' then old else new end;
begin
  -- Fonctions de terrain et de planification (security definer), clé service,
  -- suppression en cascade : rien à garder ici.
  if current_user not in ('anon', 'authenticated') or public.est_admin() then
    return v_ligne;
  end if;
  select c.est_demo into v_demo from public.clients c where c.id = v_ligne.client_id;
  if coalesce(v_demo, false) then
    return v_ligne;   -- démonstration
  end if;

  if tg_op = 'INSERT' then
    if new.statut <> 'prevue' or new.realisee_at is not null or new.enregistre_at is not null or new.motif is not null then
      raise exception 'Un passage se crée « prévu » ; il se déclare ensuite sur le terrain (scan ou pointage).'
        using errcode = '42501';
    end if;
  elsif tg_op = 'UPDATE' then
    if (new.statut, new.realisee_at, new.enregistre_at, new.motif, new.employe_id,
        new.client_id, new.tournee_id, new.date_prevue, new.entreprise_id)
       is distinct from
       (old.statut, old.realisee_at, old.enregistre_at, old.motif, old.employe_id,
        old.client_id, old.tournee_id, old.date_prevue, old.entreprise_id) then
      raise exception 'Un passage ne se modifie pas depuis l''application : il se déclare sur le terrain (scan ou pointage).'
        using errcode = '42501';
    end if;
  elsif old.statut <> 'prevue' or old.confirmation_client is not null then
    raise exception 'Un passage enregistré ou contesté ne se supprime pas : il compte pour le suivi du service.'
      using errcode = '42501';
  end if;
  return v_ligne;
end $$;

revoke all on function public.garde_passages() from public, anon;

drop trigger if exists collectes_garde_passages on public.collectes;
create trigger collectes_garde_passages before insert or update or delete on public.collectes
  for each row execute function public.garde_passages();

-- =============================================================================
-- 2. Tournées et fiches qui portent des passages enregistrés
-- =============================================================================
-- La suppression en cascade s'exécute sous le propriétaire de la table : la
-- garde des passages ne la voit pas. On garde donc la ligne de départ.
create or replace function public.garde_suppression_avec_passages() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('anon', 'authenticated') or public.est_admin() then
    return old;
  end if;
  if tg_table_name = 'tournees_precollecte' then
    if exists (select 1 from public.collectes co
                 join public.clients c on c.id = co.client_id
                where co.tournee_id = old.id and not c.est_demo
                  and (co.statut <> 'prevue' or co.confirmation_client is not null)) then
      raise exception 'Cette tournée porte des passages enregistrés : elle ne se supprime plus (ils comptent pour le suivi du service).'
        using errcode = '42501';
    end if;
  elsif not old.est_demo
        and exists (select 1 from public.collectes co
                     where co.client_id = old.id
                       and (co.statut <> 'prevue' or co.confirmation_client is not null)) then
    raise exception 'Cet abonné a des passages enregistrés : sa fiche ne se supprime plus. Résiliez son abonnement à la place.'
      using errcode = '42501';
  end if;
  return old;
end $$;

revoke all on function public.garde_suppression_avec_passages() from public, anon;

drop trigger if exists tournees_garde_passages on public.tournees_precollecte;
create trigger tournees_garde_passages before delete on public.tournees_precollecte
  for each row execute function public.garde_suppression_avec_passages();

drop trigger if exists clients_garde_passages on public.clients;
create trigger clients_garde_passages before delete on public.clients
  for each row execute function public.garde_suppression_avec_passages();

-- =============================================================================
-- 3. Un signalement reste attaché à ce qu'il vise
-- =============================================================================
drop trigger if exists incidents_liens_systeme on public.incidents_precollecte;
create trigger incidents_liens_systeme before update on public.incidents_precollecte
  for each row execute function public.garde_colonnes_systeme('collecte_id', 'client_id', 'tournee_id');

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 3.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Passages : création « prévu », ni modification ni suppression en direct' as controle,
         exists (select 1 from pg_trigger where tgname = 'collectes_garde_passages'
                  and tgrelid = 'public.collectes'::regclass and not tgisinternal) as ok,
         'collectes_garde_passages' as detail
  union all
  select 2, 'Tournée ou fiche avec passages enregistrés : non supprimable',
         (select count(*) = 2 from pg_trigger where not tgisinternal and tgname in ('tournees_garde_passages', 'clients_garde_passages')),
         'tournees_garde_passages, clients_garde_passages'
  union all
  select 3, 'Signalement attaché à son passage',
         exists (select 1 from pg_trigger where tgname = 'incidents_liens_systeme'
                  and tgrelid = 'public.incidents_precollecte'::regclass and not tgisinternal),
         'collecte_id, client_id, tournee_id'
  union all
  select 4, 'Passages réalisés ; dont saisis il y a plus de 48 h après la date prévue (à regarder)',
         null::boolean,
         (select count(*) filter (where statut = 'realisee') || ' réalisés ; '
                 || count(*) filter (where statut = 'realisee' and realisee_at > date_prevue + interval '3 days') || ' tardifs'
            from public.collectes)
) x order by n;
