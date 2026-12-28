-- =============================================================================
-- MyKlinTown — rôle « observateur » : consulter l'activité, rien de plus
-- =============================================================================
-- Pour les membres de l'équipe qui suivent l'activité sans administrer. Le rôle
-- ouvre seulement les cinq fonctions d'AGRÉGATS lues par les pages Supervision et
-- Indicateurs du pilote. Aucune politique ne le connaît : ni fiche d'abonné, ni
-- paiement, ni pièce, ni photo, et aucune écriture au nom de l'équipe. Pour tout
-- le reste, un observateur est un compte ordinaire. Il ne voit pas non plus le
-- téléphone des précollecteurs.
--
-- Le rôle se donne côté serveur : select public.promouvoir_utilisateur('…', 'observateur');
-- Les fonctions reprennent leur version en vigueur ; seul le filtre d'accès change.
-- Additive et rejouable. « OK » sur les lignes 1 à 3 du contrôle.
-- =============================================================================

alter type public.user_role add value if not exists 'observateur';

begin;

create or replace function public.est_observateur() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.role_courant() = 'observateur', false)
$$;

revoke all on function public.est_observateur() from public, anon;
grant execute on function public.est_observateur() to authenticated, service_role;

create or replace function public.supervision_zones()
returns table (
  zone_id uuid, zone_nom text, couleur text, contour jsonb, commune text,
  precollecteurs text[], nb_clients bigint, nb_clients_actifs bigint,
  collectes_30j bigint, collectes_realisees_30j bigint, incidents_ouverts bigint
)
language sql stable security definer set search_path = public as $$
  select z.id, z.nom, z.couleur, z.contour, cm.nom,
    coalesce((select array_agg(e.nom order by e.nom) from public.zone_affectations a
              join public.entreprises e on e.id = a.entreprise_id where a.zone_id = z.id), '{}'),
    (select count(*) from public.clients c where c.zone_id = z.id and not c.est_demo),
    (select count(*) from public.clients c where c.zone_id = z.id and c.statut = 'actif' and not c.est_demo),
    (select count(*) from public.collectes co join public.clients c on c.id = co.client_id
      where c.zone_id = z.id and co.date_prevue >= current_date - 30 and not c.est_demo and not co.refus_abonnement),
    (select count(*) from public.collectes co join public.clients c on c.id = co.client_id
      where c.zone_id = z.id and co.statut = 'realisee' and co.date_prevue >= current_date - 30 and not c.est_demo),
    (select count(*) from public.incidents_precollecte i join public.clients c on c.id = i.client_id
      where c.zone_id = z.id and i.statut <> 'resolu')
  from public.zones z
  left join public.communes cm on cm.id = z.commune_id
  where public.est_observateur() or public.supervise_commune(z.commune_id)
  order by z.nom
$$;

create or replace function public.supervision_precollecteurs()
returns table (
  entreprise_id uuid, nom text, telephone text, statut text, zones text[],
  nb_clients bigint, nb_tricycles bigint, nb_employes bigint,
  collectes_30j bigint, collectes_realisees_30j bigint, incidents_ouverts bigint
)
language sql stable security definer set search_path = public as $$
  select e.id, e.nom, case when public.est_observateur() then null else e.telephone end, e.statut,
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

create or replace function public.supervision_demandes()
returns table (quartier text, zone_nom text, nombre bigint, plus_ancienne timestamptz)
language sql stable security definer set search_path = public as $$
  select coalesce(d.quartier, '—'), z.nom, count(*), min(d.created_at)
  from public.demandes_abonnement d
  left join public.zones z on z.id = d.zone_id
  where d.statut = 'en_attente' and (public.est_observateur() or public.supervise_zone(d.zone_id))
  group by 1, 2
  order by 3 desc
$$;

create or replace function public.supervision_activite(p_semaines int default 12)
returns table (semaine date, prevues bigint, realisees bigint, non_realisees bigint)
language sql stable security definer set search_path = public as $$
  select date_trunc('week', co.date_prevue)::date,
         count(*) filter (where not co.refus_abonnement),
         count(*) filter (where co.statut = 'realisee'),
         count(*) filter (where co.statut = 'non_realisee' and not co.refus_abonnement)
  from public.collectes co join public.clients c on c.id = co.client_id
  where (public.est_observateur() or public.est_superviseur()) and not c.est_demo
    and co.entreprise_id in (select e.id from public.entreprises e where public.est_observateur() or public.supervise_entreprise(e.id))
    and co.date_prevue >= current_date - (p_semaines * 7)
  group by 1 order by 1
$$;

create or replace function public.indicateurs_pilote(p_perimetre text default 'pilote') returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_jour date := (now() at time zone 'Africa/Douala')::date;
  v_pilote jsonb;
  v_debut date;
  v_fin date;
  v_m date;
  v_d date;
  v_f date;
  v_rel public.kpi_releves;
  v_mois jsonb := '[]'::jsonb;
begin
  if not (public.est_observateur() or public.est_superviseur()) then
    raise exception 'Réservé à la Mairie et à l''équipe MyKlinTown' using errcode = '42501';
  end if;
  if p_perimetre is null
     or not (p_perimetre in ('pilote', 'yaounde', 'douala')
             or exists (select 1 from public.communes c where c.code = p_perimetre and c.code ~ '^[A-Z0-9]{2,12}$')) then
    raise exception 'Périmètre inconnu : %', p_perimetre;
  end if;
  if not public.est_observateur()
     and not public.supervise_commune((select c.id from public.communes c where c.code = p_perimetre)) then
    if not exists (select 1 from public.mairie_communes mc where mc.user_id = auth.uid()) then
      raise exception 'Votre compte Mairie n''est rattaché à aucune commune : demandez à l''équipe MyKlinTown de l''y rattacher.'
        using errcode = '42501';
    end if;
    raise exception 'Périmètre réservé : un compte Mairie suit les indicateurs de sa commune' using errcode = '42501';
  end if;

  perform public.kpi_releves_a_jour();

  select valeur into v_pilote from public.parametres_plateforme where cle = 'pilote_periode';
  v_debut := (v_pilote ->> 'debut')::date;
  v_fin := (v_pilote ->> 'fin')::date;

  v_m := date_trunc('month', v_debut::timestamp)::date;
  while v_m <= v_fin loop
    v_d := greatest(v_m, v_debut);
    v_f := least((v_m + interval '1 month' - interval '1 day')::date, v_fin);
    v_rel := null;
    select * into v_rel from public.kpi_releves r
     where r.type_periode = 'mois' and r.debut = v_d and r.perimetre = p_perimetre;
    v_mois := v_mois || jsonb_build_array(jsonb_build_object(
      'debut', v_d,
      'fin', v_f,
      'etat', case when v_rel.id is not null then 'clos' when v_d <= v_jour then 'en_cours' else 'a_venir' end,
      'valeurs', coalesce(v_rel.valeurs, case when v_d <= v_jour then public.kpi_calculer(v_d, v_f, p_perimetre, 'mois') end),
      'calcule_at', v_rel.calcule_at,
      'mode', v_rel.mode));
    v_m := (v_m + interval '1 month')::date;
  end loop;

  return jsonb_build_object(
    'perimetre', p_perimetre,
    'aujourdhui', v_jour,
    'pilote', v_pilote,
    'cibles', (select valeur from public.parametres_plateforme where cle = 'kpi_cibles'),
    'releve_planifie', public.kpi_releve_planifie(),
    'mois', v_mois,
    'semaine_en_cours', case when v_jour between v_debut and v_fin then
        public.kpi_calculer(greatest(date_trunc('week', v_jour::timestamp)::date, v_debut), v_jour, p_perimetre, 'semaine') end,
    'semaines', coalesce((
      select jsonb_agg(jsonb_build_object('debut', r.debut, 'fin', r.fin, 'valeurs', r.valeurs,
                                          'calcule_at', r.calcule_at, 'mode', r.mode) order by r.debut)
        from public.kpi_releves r
       where r.type_periode = 'semaine' and r.perimetre = p_perimetre), '[]'::jsonb)
  );
end $$;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 3.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Le rôle observateur existe' as controle,
         exists (select 1 from pg_enum where enumtypid = 'public.user_role'::regtype and enumlabel = 'observateur') as ok,
         'user_role' as detail
  union all
  select 2, 'Les agrégats lui sont ouverts, et eux seuls',
         count(*) = 5 and bool_and(p.proname in ('supervision_zones', 'supervision_precollecteurs', 'supervision_demandes', 'supervision_activite', 'indicateurs_pilote')),
         string_agg(p.proname, ', ' order by p.proname)
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosrc like '%est_observateur()%'
  union all
  select 3, 'Aucune politique ne connaît ce rôle',
         count(*) = 0, coalesce(string_agg(tablename || ' / ' || policyname, ', '), 'aucune')
    from pg_policies
   where coalesce(qual, '') || coalesce(with_check, '') like '%observateur%'
  union all
  select 4, 'Observateurs actuels', null::boolean, count(*)::text
    from public.profiles where role::text = 'observateur'
) x order by n;
