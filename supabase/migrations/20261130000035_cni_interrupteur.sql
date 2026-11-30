-- =============================================================================
-- MyKlinTown — CNI du responsable : interrupteur, et premier dépôt sans retour
-- en vérification
-- =============================================================================
-- Décision de Steploïc du 30/11/2026, juste après 20261130000033 : rendre la
-- CNI du responsable obligatoire tout de suite gênait les tests de l'équipe.
--
--   1. Interrupteur `cni_responsable_obligatoire` (0 = facultative, posé par
--      cette migration ; 1 = exigée pour soumettre et valider un dossier). Tant
--      qu'il est fermé, la CNI reste DEMANDÉE sur la page Dossier, sans bloquer.
--      À rouvrir au lancement :
--        update public.parametres_plateforme set valeur = '1' where cle = 'cni_responsable_obligatoire';
--   2. Le PREMIER dépôt d'une face de la CNI du responsable ne retire plus la
--      validation d'un dossier validé (PROPRE SARL, validée pour le test du
--      paiement, aurait perdu son paiement en ligne et sa place dans
--      l'annuaire). Seul un REMPLACEMENT (l'identité change) renvoie le
--      dossier en vérification, comme avant. L'équipe voit la CNI déposée dans
--      Administration → Précollecteurs.
--
-- Additive et rejouable. À jouer APRÈS 20261130000033 ; « OK » sur les lignes 1
-- à 3 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if to_regclass('public.pieces_identite') is null
     or pg_get_functiondef('public.pieces_manquantes(uuid)'::regprocedure) not like '%pieces_identite%' then
    raise exception 'Migration à jouer d''abord : 20261130000033_pieces_identite (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Interrupteur
-- =============================================================================
insert into public.parametres_plateforme (cle, valeur, description) values
  ('cni_responsable_obligatoire', '0',
   'CNI du responsable (recto et verso) : 1 = exigée pour soumettre et valider un dossier, 0 = demandée sans bloquer. Fermé le 30/11/2026 pendant les tests de l''équipe ; à rouvrir au lancement.')
on conflict (cle) do nothing;

-- =============================================================================
-- 2. Pièces manquantes : la CNI ne compte que si l'interrupteur est ouvert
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
    case when public.parametre_entier('cni_responsable_obligatoire', 1) = 1
              and (select count(distinct p.face) from public.pieces_identite p
                    where p.entreprise_id = e.id and p.employe_id is null) < 2
         then 'la CNI du responsable (recto et verso)' end
  ], null)
  from public.entreprises e
  where e.id = p_entreprise
    and (public.est_membre(e.id) or public.est_admin())
$$;

-- =============================================================================
-- 3. Enregistrer une photo : seul un remplacement renvoie en vérification
-- =============================================================================
-- Identique à 20261130000033, sauf la dernière condition (v_id : une photo de
-- cette face existait déjà).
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

  -- L'identité du responsable CHANGE sur un dossier validé (une face déjà
  -- déposée est remplacée) : nouvelle vérification. Un premier dépôt complète
  -- le dossier sans retirer la validation.
  if p_employe is null and v_id is not null then
    update public.entreprises set dossier_statut = 'soumis', dossier_soumis_at = now()
     where id = v_ent and dossier_statut = 'valide';
  end if;
  return v_ancien;
end $$;

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 3.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Interrupteur « cni_responsable_obligatoire » en place' as controle,
         exists (select 1 from public.parametres_plateforme where cle = 'cni_responsable_obligatoire') as ok,
         'valeur : ' || coalesce((select valeur::text from public.parametres_plateforme where cle = 'cni_responsable_obligatoire'), '?')
           || ' (0 = demandée sans bloquer, 1 = exigée)' as detail
  union all
  select 2, 'Pièces manquantes : la CNI ne bloque que si l''interrupteur est ouvert',
         pg_get_functiondef('public.pieces_manquantes(uuid)'::regprocedure) like '%cni_responsable_obligatoire%',
         'recto et verso, quand la valeur est 1'
  union all
  select 3, 'Premier dépôt de la CNI : le dossier validé le reste ; un remplacement le renvoie en vérification',
         pg_get_functiondef('public.enregistrer_piece_identite(uuid, text, text, boolean)'::regprocedure) like '%p_employe is null and v_id is not null%'
         and not has_function_privilege('anon', 'public.enregistrer_piece_identite(uuid, text, text, boolean)', 'execute'),
         'droits inchangés : gérant seulement'
  union all
  select 4, 'Dossiers validés sans CNI du responsable', null::boolean,
         (select count(*) from public.entreprises e
           where e.dossier_statut = 'valide'
             and (select count(distinct p.face) from public.pieces_identite p
                   where p.entreprise_id = e.id and p.employe_id is null) < 2) || ' dossier(s) : ils restent validés'
) x order by n;
