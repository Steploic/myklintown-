-- =============================================================================
-- MyKlinTown — Photos de la carte nationale d'identité (recto et verso)
-- =============================================================================
-- Demande de l'équipe après le test du 29/11/2026, décisions de Steploïc du
-- 30/11/2026 :
--
--   1. Le RESPONSABLE de la structure (le gérant qui inscrit l'entreprise)
--      dépose le recto et le verso de sa CNI dans son dossier : MyKlinTown sait
--      à qui il a affaire, même pour une inscription à distance. Sans elle, le
--      dossier ne peut pas être validé. La remplacer sur un dossier validé le
--      renvoie en vérification.
--   2. Pour chaque EMPLOYÉ, le gérant peut photographier sa CNI depuis la flotte
--      (identification en cas de litige grave). Demandée, jamais bloquante. Le
--      gérant coche d'abord qu'il a lu le texte d'information à la personne.
--   3. Qui voit : le gérant de l'entreprise et l'équipe MyKlinTown, rien que
--      ça. Ni un autre précollecteur, ni un employé (même pour ses collègues),
--      ni un abonné, ni une Mairie, ni un visiteur. Seau de stockage PRIVÉ
--      `identites` ; l'application n'ouvre une photo que par un lien signé de
--      60 secondes, créé à la demande.
--   4. Conservation : la CNI d'un employé est effacée 3 ans après son départ
--      (fiche désactivée) ; une réactivation avant l'échéance annule
--      l'effacement. Celle du responsable est gardée tant que l'entreprise est
--      inscrite. Une photo remplacée est effacée par le serveur aussitôt.
--      L'effacement passe par l'API de stockage, avec la clé service (tâche
--      quotidienne) : aucun compte ne supprime ni ne modifie une photo.
--   5. Photos seulement (JPEG, PNG, WebP), 5 Mo au plus ; 60 dépôts par jour
--      et par entreprise au plus.
--
--   Loi n° 2024/017 du 23 décembre 2024 relative à la protection des données à
--   caractère personnel au Cameroun.
--
-- Les dossiers déjà validés sans CNI du responsable le restent (la ligne 5 du
-- contrôle les compte) : la CNI leur est demandée sur leur page Dossier.
--
-- Additive et rejouable. À jouer APRÈS 20261127000029 ; « OK » sur les lignes 1
-- à 4 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if to_regclass('public.accompagnements') is null
     or pg_get_functiondef('public.pieces_manquantes(uuid)'::regprocedure) not like '%autorisation_path is null%' then
    raise exception 'Migration à jouer d''abord : 20261127000029_accompagnement_conformite (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Seau de stockage privé
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('identites', 'identites', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- =============================================================================
-- 2. Les photos enregistrées
-- =============================================================================
create table if not exists public.pieces_identite (
  id uuid primary key default gen_random_uuid(),
  entreprise_id uuid not null references public.entreprises(id) on delete cascade,
  -- null : le responsable de la structure (le gérant) ; sinon l'employé photographié.
  employe_id uuid references public.employes(id) on delete cascade,
  face text not null check (face in ('recto', 'verso')),
  -- Dans le seau `identites` : {entreprise}/{responsable|employé}/{face}-{horodatage}.{ext}
  chemin text not null unique,
  -- Employé : le gérant a lu le texte d'information à la personne photographiée.
  information_lue_at timestamptz,
  depose_par uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  -- Départ de l'employé (fiche désactivée) : effacée à cette date, sauf réactivation.
  effacer_apres timestamptz,
  constraint pieces_identite_information check (employe_id is null or information_lue_at is not null)
);

comment on table public.pieces_identite is
  'Photos du recto et du verso de la CNI du responsable (employe_id null) et des employés. Lecture : le gérant et l''équipe MyKlinTown. Écriture : fonctions seulement.';
comment on column public.pieces_identite.effacer_apres is
  'Fixée au départ de l''employé (fiche désactivée) : la tâche quotidienne efface la photo à cette date. Remise à vide si l''employé est réactivé.';

create unique index if not exists pieces_identite_une_par_face
  on public.pieces_identite (entreprise_id, coalesce(employe_id, '00000000-0000-0000-0000-000000000000'::uuid), face);
create index if not exists pieces_identite_employe_idx on public.pieces_identite (employe_id) where employe_id is not null;
create index if not exists pieces_identite_effacement_idx on public.pieces_identite (effacer_apres) where effacer_apres is not null;

alter table public.pieces_identite enable row level security;

drop policy if exists pieces_identite_lecture on public.pieces_identite;
create policy pieces_identite_lecture on public.pieces_identite for select to authenticated
  using (public.est_gerant(entreprise_id) or public.est_admin());
-- Aucune politique d'écriture : tout passe par les fonctions ci-dessous. Droits
-- retirés en plus de la RLS : rien ne s'écrit par l'API, même par erreur de politique.
revoke all on public.pieces_identite from anon;
revoke insert, update, delete, truncate on public.pieces_identite from authenticated;

-- =============================================================================
-- 3. Chemin d'une photo et droit de dépôt
-- =============================================================================
create or replace function public.identite_chemin_valide(p_chemin text, p_entreprise uuid, p_employe uuid, p_face text)
returns boolean language sql immutable set search_path = public as $$
  select p_chemin is not null and p_entreprise is not null and p_face in ('recto', 'verso')
     and p_chemin ~ ('^' || p_entreprise::text || '/' || coalesce(p_employe::text, 'responsable') || '/'
                     || p_face || '-[0-9]{10,16}\.(jpg|png|webp)$')
$$;

-- Dépôt dans le seau : le gérant, dans le dossier de SON entreprise, pour lui
-- (« responsable ») ou pour un de SES employés ; chemin au bon format ; 60
-- dépôts par jour et par entreprise au plus (les fichiers non enregistrés
-- sont effacés le lendemain par la tâche quotidienne).
create or replace function public.identite_depot_permis(p_nom text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_ent uuid := public.dossier_entreprise(p_nom);
  v_qui text := split_part(p_nom, '/', 2);
  v_employe uuid;
begin
  if v_ent is null or not public.est_gerant(v_ent) then return false; end if;
  if v_qui <> 'responsable' then
    if v_qui !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
    v_employe := v_qui::uuid;
    if not exists (select 1 from public.employes e where e.id = v_employe and e.entreprise_id = v_ent) then return false; end if;
  end if;
  if not public.identite_chemin_valide(p_nom, v_ent, v_employe, split_part(split_part(p_nom, '/', 3), '-', 1)) then
    return false;
  end if;
  return (select count(*) from storage.objects o
           where o.bucket_id = 'identites' and o.name like v_ent::text || '/%'
             and o.created_at > now() - interval '24 hours') < 60;
end $$;

drop policy if exists identites_depot on storage.objects;
create policy identites_depot on storage.objects for insert to authenticated
  with check (bucket_id = 'identites' and public.identite_depot_permis(name));

drop policy if exists identites_lecture on storage.objects;
create policy identites_lecture on storage.objects for select to authenticated
  using (bucket_id = 'identites' and (public.est_gerant(public.dossier_entreprise(name)) or public.est_admin()));
-- Ni remplacement ni suppression par un compte : le serveur efface (clé service).

-- =============================================================================
-- 4. Le gérant enregistre une photo déjà déposée
-- =============================================================================
-- Renvoie le chemin de la photo remplacée (à effacer du stockage par le
-- serveur), ou null.
create or replace function public.enregistrer_piece_identite(
  p_employe uuid, p_face text, p_chemin text, p_information_lue boolean default false
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_ent uuid := public.mon_entreprise();
  e public.employes;
  v_id uuid;
  v_ancien text;
begin
  if v_ent is null or not public.est_gerant(v_ent) then
    raise exception 'Réservé au gérant de l''entreprise' using errcode = '42501';
  end if;
  if p_face is null or p_face not in ('recto', 'verso') then
    raise exception 'Face inconnue : %', coalesce(p_face, '(vide)');
  end if;
  if p_employe is not null then
    select * into e from public.employes where id = p_employe and entreprise_id = v_ent;
    if not found then raise exception 'Employé introuvable' using errcode = '42501'; end if;
    if not e.actif then raise exception 'Réactivez d''abord cet employé'; end if;
    if not coalesce(p_information_lue, false) then
      raise exception 'Cochez la case : lisez d''abord le texte d''information à %', e.nom;
    end if;
  end if;
  if not public.identite_chemin_valide(p_chemin, v_ent, p_employe, p_face) then
    raise exception 'Fichier hors du dossier de l''entreprise' using errcode = '42501';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'identites' and o.name = p_chemin) then
    raise exception 'Photo introuvable : envoyez-la de nouveau';
  end if;
  if exists (select 1 from public.pieces_identite where chemin = p_chemin) then
    raise exception 'Cette photo est déjà enregistrée';
  end if;

  select id, chemin into v_id, v_ancien from public.pieces_identite
   where entreprise_id = v_ent and employe_id is not distinct from p_employe and face = p_face
   for update;
  if v_id is null then
    insert into public.pieces_identite (entreprise_id, employe_id, face, chemin, information_lue_at, depose_par)
    values (v_ent, p_employe, p_face, p_chemin, case when p_employe is not null then now() end, auth.uid());
  else
    update public.pieces_identite
       set chemin = p_chemin,
           information_lue_at = case when p_employe is not null then now() end,
           depose_par = auth.uid(),
           created_at = now(),
           effacer_apres = null
     where id = v_id;
  end if;

  -- L'identité du responsable change sur un dossier validé : nouvelle vérification.
  if p_employe is null then
    update public.entreprises set dossier_statut = 'soumis', dossier_soumis_at = now()
     where id = v_ent and dossier_statut = 'valide';
  end if;
  return v_ancien;
end $$;

-- =============================================================================
-- 5. Départ d'un employé : effacement dans 3 ans, sauf réactivation
-- =============================================================================
-- Durée réglable sans migration : parametres_plateforme « identite_conservation_mois ».
create or replace function public.conservation_identite() returns interval
language sql stable set search_path = public as $$
  select make_interval(months => greatest(public.parametre_entier('identite_conservation_mois', 36), 0))
$$;

create or replace function public.identite_depart_employe() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.actif is distinct from old.actif then
    update public.pieces_identite
       set effacer_apres = case when new.actif then null else now() + public.conservation_identite() end
     where employe_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists employes_identite_depart on public.employes;
create trigger employes_identite_depart after update of actif on public.employes
  for each row execute function public.identite_depart_employe();

-- Photos à effacer, pour la tâche quotidienne (clé service seulement) :
-- échues (départ il y a plus de 3 ans), ou fichiers du seau qui ne sont plus
-- enregistrés depuis un jour (photo remplacée, dépôt abandonné, entreprise ou
-- employé supprimé).
create or replace function public.identites_a_effacer(p_limite integer default 500)
returns table (chemin text, motif text)
language sql stable security definer set search_path = public as $$
  (select p.chemin, 'echue'::text from public.pieces_identite p
    where p.effacer_apres is not null and p.effacer_apres <= now()
    order by p.effacer_apres)
  union all
  (select o.name, 'orpheline'::text from storage.objects o
    where o.bucket_id = 'identites' and o.created_at < now() - interval '1 day'
      and not exists (select 1 from public.pieces_identite p where p.chemin = o.name)
    order by o.created_at)
  limit greatest(least(coalesce(p_limite, 500), 1000), 1)
$$;

-- =============================================================================
-- 6. Dossier complet : la CNI du responsable, recto et verso
-- =============================================================================
create or replace function public.pieces_manquantes(p_entreprise uuid) returns text[]
language sql stable set search_path = public as $$
  select array_remove(array[
    case when coalesce(btrim(e.niu), '') = '' then 'le NIU' end,
    case when coalesce(btrim(e.siege), '') = '' then 'l''adresse du siège social' end,
    case when not exists (select 1 from public.entreprise_communes ec where ec.entreprise_id = e.id)
         then 'au moins une commune d''activité' end,
    case when exists (select 1 from public.entreprise_communes ec
                       where ec.entreprise_id = e.id and ec.autorisation_path is null)
         then 'l''autorisation territoriale de chaque commune' end,
    case when e.permis_env_path is null then 'le permis environnemental' end,
    case when (select count(distinct p.face) from public.pieces_identite p
                where p.entreprise_id = e.id and p.employe_id is null) < 2
         then 'la CNI du responsable (recto et verso)' end
  ], null)
  from public.entreprises e
  where e.id = p_entreprise
    and (public.est_membre(e.id) or public.est_admin())
$$;

-- =============================================================================
-- 7. Droits
-- =============================================================================
revoke all on function public.identite_depot_permis(text) from public, anon;
revoke all on function public.enregistrer_piece_identite(uuid, text, text, boolean) from public, anon;
revoke all on function public.identite_depart_employe() from public, anon, authenticated;
revoke all on function public.identites_a_effacer(integer) from public, anon, authenticated;
grant execute on function public.identite_depot_permis(text) to authenticated;
grant execute on function public.enregistrer_piece_identite(uuid, text, text, boolean) to authenticated;
grant execute on function public.identites_a_effacer(integer) to service_role;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 4.
-- =============================================================================
select controle, case when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Seau « identites » privé : photos seulement, 5 Mo au plus' as controle,
         exists (select 1 from storage.buckets b
                  where b.id = 'identites' and not b.public and b.file_size_limit <= 5242880
                    and b.allowed_mime_types <@ array['image/jpeg', 'image/png', 'image/webp']) as ok,
         'jamais d''adresse publique : lien signé de 60 s' as detail
  union all
  select 2, 'Photos lisibles par le gérant et l''équipe MyKlinTown, jamais écrites par un compte',
         (select c.relrowsecurity from pg_class c where c.oid = 'public.pieces_identite'::regclass)
         and not exists (select 1 from pg_policies p
                          where p.schemaname = 'public' and p.tablename = 'pieces_identite' and p.cmd <> 'SELECT')
         and not exists (select 1 from pg_policies p
                          where p.schemaname = 'storage' and p.tablename = 'objects' and p.cmd in ('UPDATE', 'DELETE', 'ALL')
                            and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%identites%')
         and not has_table_privilege('authenticated', 'public.pieces_identite', 'insert,update,delete'),
         'ni autre précollecteur, ni employé, ni abonné, ni Mairie'
  union all
  select 3, 'Dossier validable seulement avec la CNI du responsable',
         pg_get_functiondef('public.pieces_manquantes(uuid)'::regprocedure) like '%pieces_identite%',
         'recto et verso'
  union all
  select 4, 'Départ d''un employé : effacement dans ' || extract(year from public.conservation_identite())::int || ' an(s), par le serveur seulement',
         exists (select 1 from pg_trigger where tgrelid = 'public.employes'::regclass and tgname = 'employes_identite_depart')
         and not has_function_privilege('authenticated', 'public.identites_a_effacer(integer)', 'execute')
         and not has_function_privilege('anon', 'public.enregistrer_piece_identite(uuid, text, text, boolean)', 'execute'),
         'réactivé avant l''échéance : rien n''est effacé'
  union all
  select 5, 'Dossiers validés sans CNI du responsable (gardés validés)', true,
         (select count(*) from public.entreprises e
           where e.dossier_statut = 'valide'
             and (select count(distinct p.face) from public.pieces_identite p
                   where p.entreprise_id = e.id and p.employe_id is null) < 2) || ' dossier(s) : la CNI leur est demandée'
) x order by n;
