-- =============================================================================
-- MyKlinTown — l'observateur lit les pages de l'administration, sans rien modifier
-- =============================================================================
-- Suite de 20261228000041. L'observateur ouvre aussi, en lecture seule :
-- précollecteurs et leurs dossiers, zones, incidents, accompagnements,
-- étiquettes, paiements en ligne et parts de MyKlinTown.
--
-- Uniquement des politiques SELECT, à part des règles existantes : aucune
-- écriture ne lui est ouverte. Toujours fermés pour lui : pièces d'identité,
-- fiches d'abonnés, factures, paiements des abonnés à leur précollecteur,
-- employés, positions, demandes de devis.
-- Fichiers : les preuves des incidents, le permis et les autorisations des
-- dossiers ; ni les photos des passages, ni les pièces d'identité.
--
-- Additive et rejouable. « OK » sur les lignes 1 à 4 du contrôle.
-- =============================================================================

begin;

drop policy if exists entreprises_observateur on public.entreprises;
create policy entreprises_observateur on public.entreprises for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists entreprise_communes_observateur on public.entreprise_communes;
create policy entreprise_communes_observateur on public.entreprise_communes for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists incidents_precollecte_observateur on public.incidents_precollecte;
create policy incidents_precollecte_observateur on public.incidents_precollecte for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists accompagnements_observateur on public.accompagnements;
create policy accompagnements_observateur on public.accompagnements for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists etiquettes_lots_observateur on public.etiquettes_lots;
create policy etiquettes_lots_observateur on public.etiquettes_lots for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists etiquettes_observateur on public.etiquettes;
create policy etiquettes_observateur on public.etiquettes for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists comptes_reversement_observateur on public.comptes_reversement;
create policy comptes_reversement_observateur on public.comptes_reversement for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists virements_observateur on public.virements;
create policy virements_observateur on public.virements for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists paiements_en_ligne_observateur on public.paiements_en_ligne;
create policy paiements_en_ligne_observateur on public.paiements_en_ligne for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists versements_part_observateur on public.versements_part;
create policy versements_part_observateur on public.versements_part for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists moyens_myklintown_observateur on public.moyens_myklintown;
create policy moyens_myklintown_observateur on public.moyens_myklintown for select to authenticated
  using ((select public.est_observateur()));

drop policy if exists preuves_observateur on storage.objects;
create policy preuves_observateur on storage.objects for select to authenticated
  using (bucket_id = 'preuves' and (select public.est_observateur())
         and exists (select 1 from public.incidents_precollecte i where i.media_path = objects.name));

drop policy if exists dossiers_observateur on storage.objects;
create policy dossiers_observateur on storage.objects for select to authenticated
  using (bucket_id = 'dossiers' and (select public.est_observateur())
         and (exists (select 1 from public.entreprises e where e.permis_env_path = objects.name)
              or exists (select 1 from public.entreprise_communes c where c.autorisation_path = objects.name)));

-- Les fonctions reprennent leur version en vigueur ; seul le filtre d'accès change.
create or replace function public.parts_myklintown()
returns table (
  entreprise_id uuid, nom text, du_fcfa bigint, verse_fcfa bigint, en_attente_fcfa bigint, reste_fcfa bigint,
  plus_ancienne_part date, jours_retard int, delai_jours int
)
language sql stable security definer set search_path = public as $$
  with ents as (
    select e.id, e.nom from public.entreprises e
     where public.est_admin() or public.est_observateur() or public.est_gerant(e.id)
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
       and (public.est_admin() or public.est_observateur() or public.est_gerant(t.entreprise_id))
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
   where (public.est_admin() or public.est_observateur() or public.est_gerant(e.id))
     and (l.entreprise_id is not null or c.entreprise_id is not null)
   group by e.id, e.nom, c.statut
   order by e.nom
$$;

-- L'observateur lit désormais la fiche du précollecteur, téléphone compris.
create or replace function public.supervision_precollecteurs()
returns table (
  entreprise_id uuid, nom text, telephone text, statut text, zones text[],
  nb_clients bigint, nb_tricycles bigint, nb_employes bigint,
  collectes_30j bigint, collectes_realisees_30j bigint, incidents_ouverts bigint
)
language sql stable security definer set search_path = public as $$
  select e.id, e.nom, e.telephone, e.statut,
    coalesce((select array_agg(z.nom order by z.nom) from public.zone_affectations a
              join public.zones z on z.id = a.zone_id where a.entreprise_id = e.id), '{}'),
    (select count(*) from public.clients c where c.entreprise_id = e.id and c.statut = 'actif' and not c.est_demo),
    (select count(*) from public.tricycles t where t.entreprise_id = e.id and t.statut = 'actif'),
    (select count(*) from public.employes em where em.entreprise_id = e.id and em.actif),
    (select count(*) from public.collectes co join public.clients c on c.id = co.client_id
      where co.entreprise_id = e.id and co.date_prevue >= current_date - 30 and not c.est_demo and not co.refus_abonnement),
    (select count(*) from public.collectes co join public.clients c on c.id = co.client_id
      where co.entreprise_id = e.id and co.statut = 'realisee' and co.date_prevue >= current_date - 30 and not c.est_demo),
    (select count(*) from public.incidents_precollecte i where i.entreprise_id = e.id and i.statut <> 'resolu')
  from public.entreprises e
  where public.est_observateur() or public.supervise_entreprise(e.id)
  order by e.nom
$$;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 4.
-- =============================================================================
with pol as (
  select schemaname, tablename, policyname, cmd from pg_policies
   where coalesce(qual, '') || coalesce(with_check, '') like '%est_observateur%'
)
select controle, case when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Treize politiques pour l''observateur' as controle, count(*) = 13 as ok, count(*)::text as detail from pol
  union all
  select 2, 'Toutes en lecture seule', coalesce(bool_and(cmd = 'SELECT'), false), string_agg(distinct cmd, ', ') from pol
  union all
  select 3, 'Pièces d''identité, abonnés, factures et employés toujours fermés',
         not exists (select 1 from pol where tablename in ('pieces_identite', 'clients', 'factures', 'paiements_clients', 'employes', 'profiles')), 'pas de politique'
  union all
  select 4, 'Soldes et parts lisibles',
         count(*) = 2, string_agg(proname, ', ' order by proname)
    from pg_proc where pronamespace = 'public'::regnamespace and proname in ('parts_myklintown', 'soldes_reversement') and prosrc like '%est_observateur()%'
) x order by n;
