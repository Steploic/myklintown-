-- =============================================================================
-- MyKlinTown — Stock d'étiquettes QR génériques, imprimées à l'avance
-- =============================================================================
-- Demande de Steploïc du 12/12/2026 : pouvoir imprimer un STOCK TAMPON
-- d'étiquettes pour inscrire vite les foyers. Une étiquette du stock ne porte
-- que son code, la bannière et les contacts de MyKlinTown : ni le nom de
-- l'abonné, ni celui du précollecteur. Elle est rattachée à la fiche quand le
-- foyer s'inscrit.
--
-- Modèle validé le 12/12/2026 :
--   1. Lots de codes émis à l'avance (`etiquettes_lots`, `etiquettes`), par
--      l'équipe MyKlinTown (stock central, puis confié à un précollecteur) ET
--      par le gérant pour sa propre entreprise (dossier validé).
--   2. Un code ne se rattache qu'UNE fois, et seulement par le gérant ou un
--      agent de l'entreprise qui DÉTIENT le lot. Un lot du stock central ne
--      sert à personne tant qu'il n'est pas confié.
--   3. Le gérant colle une étiquette du stock en créant une fiche, ou sur une
--      fiche existante (étiquette perdue, client importé) : le code de la fiche
--      change, l'ancienne étiquette ne sert plus. Le compte de l'abonné reste
--      rattaché.
--   4. L'agent inscrit un foyer au portail (`inscrire_foyer_portail`) : fiche
--      courte, avec l'étiquette du stock ; le gérant fixe ensuite le tarif.
--   5. Le code d'une fiche ne change plus depuis l'application (colonne
--      système), et les codes du format du stock (MKT-G… à MKT-Z…) ne se
--      posent que par ces fonctions. Les codes générés à la création restent
--      en hexadécimal (MKT-0… à MKT-F…) : les deux familles ne se croisent pas.
--   6. Un code émis mais pas encore rattaché n'est sur aucune fiche :
--      `rattacher_mon_compte` (l'abonné) ne le trouve pas. Rien à changer.
--
-- Le QR reste du texte seul (le code), sans adresse web.
--
-- Additive et rejouable. À jouer APRÈS 20261130000035 ; « OK » sur les lignes
-- 1 à 5 du contrôle.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Migrations préalables
-- =============================================================================
do $$
begin
  if to_regprocedure('public.precollecteur_verifie(uuid)') is null
     or to_regprocedure('public.est_agent(uuid)') is null
     or to_regprocedure('public.clients_zone_du_precollecteur()') is null
     or to_regclass('public.pieces_identite') is null then
    raise exception 'Migration à jouer d''abord : 20261130000035_cni_interrupteur (et les précédentes)'
      using hint = 'Rien n''a été modifié. Contrôle complet : supabase/EMPREINTE_SCHEMA.sql';
  end if;
end $$;

-- =============================================================================
-- 1. Lots et étiquettes
-- =============================================================================
create table if not exists public.etiquettes_lots (
  id uuid primary key default gen_random_uuid(),
  numero int generated always as identity unique,
  quantite int not null check (quantite between 1 and 10000),
  -- NULL = stock central de MyKlinTown (personne ne s'en sert).
  entreprise_id uuid references public.entreprises(id) on delete cascade,
  libelle text check (libelle is null or char_length(libelle) <= 80),
  emis_par uuid references public.profiles(id) on delete set null,
  emis_par_equipe boolean not null default false,
  confie_le timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists etiquettes_lots_entreprise_idx on public.etiquettes_lots (entreprise_id);

comment on table public.etiquettes_lots is
  'Lots d''étiquettes QR génériques imprimées à l''avance (20261212000036). entreprise_id NULL = stock central de MyKlinTown.';

create table if not exists public.etiquettes (
  code text primary key check (code ~ '^MKT-[GHJKMNPQRTUVWXY][ACDEFGHJKMNPQRTUVWXY34679]{7}$'),
  lot_id uuid not null references public.etiquettes_lots(id) on delete cascade,
  -- La fiche qui porte (ou a porté) l'étiquette ; NULL si elle est libre, ou si
  -- la fiche a été supprimée (l'étiquette reste « utilisée »).
  client_id uuid references public.clients(id) on delete set null,
  rattachee_le timestamptz,
  rattachee_par uuid references public.profiles(id) on delete set null,
  -- Remplacée par une autre étiquette sur la même fiche : elle ne sert plus.
  retiree_le timestamptz,
  check (retiree_le is null or rattachee_le is not null),
  check (client_id is null or rattachee_le is not null)
);
create index if not exists etiquettes_lot_idx on public.etiquettes (lot_id);
create index if not exists etiquettes_client_idx on public.etiquettes (client_id);

comment on table public.etiquettes is
  'Codes des étiquettes du stock (20261212000036). Libre : rattachee_le NULL. Posée : rattachee_le renseignée. Remplacée : retiree_le renseignée.';

-- Lecture : l'équipe MyKlinTown, et le gérant pour les lots de son entreprise.
-- Aucune écriture directe : seules les fonctions ci-dessous écrivent.
alter table public.etiquettes_lots enable row level security;
alter table public.etiquettes enable row level security;
revoke all on public.etiquettes_lots from anon;
revoke all on public.etiquettes from anon;
revoke insert, update, delete, truncate on public.etiquettes_lots from authenticated;
revoke insert, update, delete, truncate on public.etiquettes from authenticated;

drop policy if exists etiquettes_lots_lecture on public.etiquettes_lots;
create policy etiquettes_lots_lecture on public.etiquettes_lots for select to authenticated
  using (public.est_admin() or (entreprise_id is not null and public.est_gerant(entreprise_id)));

drop policy if exists etiquettes_lecture on public.etiquettes;
create policy etiquettes_lecture on public.etiquettes for select to authenticated
  using (public.est_admin()
         or exists (select 1 from public.etiquettes_lots l
                     where l.id = lot_id and l.entreprise_id is not null and public.est_gerant(l.entreprise_id)));

-- État de chaque lot (droits de lecture des deux tables ci-dessus).
create or replace view public.etiquettes_lots_etat with (security_invoker = true) as
select l.id, l.numero, l.quantite, l.entreprise_id, l.libelle, l.emis_par_equipe, l.confie_le, l.created_at,
       (select count(*) from public.etiquettes e
         where e.lot_id = l.id and e.rattachee_le is null)::int as libres,
       (select count(*) from public.etiquettes e
         where e.lot_id = l.id and e.rattachee_le is not null and e.retiree_le is null)::int as posees,
       (select count(*) from public.etiquettes e
         where e.lot_id = l.id and e.retiree_le is not null)::int as remplacees
  from public.etiquettes_lots l;

revoke all on public.etiquettes_lots_etat from anon;
grant select on public.etiquettes_lots_etat to authenticated;

-- =============================================================================
-- 2. Un code neuf du format du stock
-- =============================================================================
-- MKT- puis 8 caractères lisibles à la main (ni 0/O, ni 1/I/L, ni 2/Z, ni 5/S,
-- ni 8/B). Le premier n'est jamais un chiffre hexadécimal : un code du stock ne
-- peut pas être celui qu'une fiche reçoit à sa création (MKT- + 8 hexadécimaux).
-- Hasard : 8 octets aléatoires d'un UUID v4 (ni la version, ni la variante).
create or replace function public.code_etiquette_neuf() returns text
language sql volatile set search_path = public as $$
  select 'MKT-'
         || substr('GHJKMNPQRTUVWXY', get_byte(o, 0) % 15 + 1, 1)
         || string_agg(substr('ACDEFGHJKMNPQRTUVWXY34679', get_byte(o, i) % 25 + 1, 1), '' order by i)
    from (select uuid_send(gen_random_uuid()) as o) b,
         unnest(array[1, 2, 3, 4, 5, 7, 9]) as i
   group by o
$$;

revoke all on function public.code_etiquette_neuf() from public, anon, authenticated;

-- =============================================================================
-- 3. Émettre un lot
-- =============================================================================
-- L'équipe MyKlinTown : jusqu'à 10 000 codes par lot, au stock central
-- (p_entreprise NULL) ou confiés d'emblée à un précollecteur vérifié.
-- Le gérant : pour son entreprise seulement, dossier validé, 5 000 codes par
-- lot au plus et 20 000 étiquettes libres en stock au plus.
create or replace function public.emettre_lot_etiquettes(p_quantite int, p_entreprise uuid default null, p_libelle text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_admin  boolean := public.est_admin();
  v_lot    uuid;
  v_reste  int;
  v_n      int;
  v_tours  int := 0;
  v_libre  int;
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if p_quantite is null or p_quantite < 1 then
    raise exception 'Indiquez le nombre d''étiquettes à émettre (au moins 1).';
  end if;

  if v_admin then
    if p_quantite > 10000 then
      raise exception '10 000 étiquettes au plus par lot : émettez plusieurs lots.';
    end if;
    if p_entreprise is not null and not public.precollecteur_verifie(p_entreprise) then
      raise exception 'Ce précollecteur n''a pas de dossier validé : émettez le lot au stock central, puis confiez-le après la validation.';
    end if;
  else
    if p_entreprise is null or not public.est_gerant(p_entreprise) then
      raise exception 'Seuls l''équipe MyKlinTown et le gérant de l''entreprise émettent des étiquettes.' using errcode = '42501';
    end if;
    if not public.precollecteur_verifie(p_entreprise) then
      raise exception 'Votre dossier doit être validé par l''équipe MyKlinTown avant d''émettre des étiquettes.' using errcode = '42501';
    end if;
    if p_quantite > 5000 then
      raise exception '5 000 étiquettes au plus par lot.';
    end if;
    select count(*) into v_libre
      from public.etiquettes e join public.etiquettes_lots l on l.id = e.lot_id
     where l.entreprise_id = p_entreprise and e.rattachee_le is null;
    if v_libre + p_quantite > 20000 then
      raise exception 'Vous avez déjà % étiquettes libres en stock : 20 000 au plus. Utilisez-les d''abord.', v_libre;
    end if;
  end if;

  insert into public.etiquettes_lots (quantite, entreprise_id, libelle, emis_par, emis_par_equipe, confie_le)
  values (p_quantite, p_entreprise, nullif(left(btrim(coalesce(p_libelle, '')), 80), ''), auth.uid(), v_admin,
          case when p_entreprise is not null then now() end)
  returning id into v_lot;

  -- Un code déjà pris est simplement retiré, puis remplacé au tour suivant.
  v_reste := p_quantite;
  while v_reste > 0 loop
    v_tours := v_tours + 1;
    if v_tours > 20 then raise exception 'Codes introuvables : réessayez.'; end if;
    insert into public.etiquettes (code, lot_id)
    select public.code_etiquette_neuf(), v_lot from generate_series(1, v_reste)
    on conflict (code) do nothing;
    get diagnostics v_n = row_count;
    v_reste := v_reste - v_n;
  end loop;
  return v_lot;
end $$;

revoke all on function public.emettre_lot_etiquettes(int, uuid, text) from public, anon;
grant execute on function public.emettre_lot_etiquettes(int, uuid, text) to authenticated;

-- =============================================================================
-- 4. Confier un lot (équipe MyKlinTown)
-- =============================================================================
-- À un précollecteur vérifié, ou de retour au stock central (p_entreprise
-- NULL). Seulement tant qu'aucune étiquette du lot n'a servi.
create or replace function public.confier_lot_etiquettes(p_lot uuid, p_entreprise uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.est_admin() then
    raise exception 'Réservé à l''équipe MyKlinTown.' using errcode = '42501';
  end if;
  perform 1 from public.etiquettes_lots where id = p_lot for update;
  if not found then raise exception 'Lot introuvable.'; end if;
  if p_entreprise is not null and not public.precollecteur_verifie(p_entreprise) then
    raise exception 'Ce précollecteur n''a pas de dossier validé.';
  end if;
  if exists (select 1 from public.etiquettes where lot_id = p_lot and rattachee_le is not null) then
    raise exception 'Des étiquettes de ce lot sont déjà posées : il reste à son précollecteur.';
  end if;
  update public.etiquettes_lots
     set entreprise_id = p_entreprise,
         confie_le = case when p_entreprise is not null then now() end
   where id = p_lot;
end $$;

revoke all on function public.confier_lot_etiquettes(uuid, uuid) from public, anon;
grant execute on function public.confier_lot_etiquettes(uuid, uuid) to authenticated;

-- =============================================================================
-- 5. Prendre une étiquette libre du stock d'une entreprise (interne)
-- =============================================================================
-- Même message pour un code inconnu, du stock central ou d'une autre
-- entreprise : on ne dit pas à qui appartient un code.
create or replace function public.prendre_etiquette(p_entreprise uuid, p_code text, p_client uuid)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_code  text := substring(upper(coalesce(p_code, '')) from 'MKT-[A-Z0-9]+');
  v_lot   uuid;
  v_pris  timestamptz;
begin
  select e.lot_id, e.rattachee_le into v_lot, v_pris
    from public.etiquettes e
    join public.etiquettes_lots l on l.id = e.lot_id
   where e.code = v_code and l.entreprise_id = p_entreprise
   for update of e;
  if v_lot is null then
    raise exception 'L''étiquette % ne fait pas partie du stock de votre entreprise.', coalesce(v_code, '(code illisible)');
  end if;
  if v_pris is not null then
    raise exception 'L''étiquette % est déjà posée chez un abonné : prenez-en une autre.', v_code;
  end if;
  update public.etiquettes
     set client_id = p_client, rattachee_le = now(), rattachee_par = auth.uid()
   where code = v_code;
  return v_code;
end $$;

revoke all on function public.prendre_etiquette(uuid, text, uuid) from public, anon, authenticated;

-- =============================================================================
-- 6. Coller une étiquette du stock sur une fiche (gérant)
-- =============================================================================
-- À la création de la fiche, ou plus tard (étiquette perdue, client importé) :
-- le code de la fiche devient celui de l'étiquette. L'ancienne étiquette du
-- stock, s'il y en avait une, est marquée remplacée.
create or replace function public.rattacher_etiquette(p_client uuid, p_code text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_ent    uuid;
  v_statut text;
  v_ancien text;
  v_code   text;
begin
  select entreprise_id, statut, code into v_ent, v_statut, v_ancien
    from public.clients where id = p_client for update;
  if v_ent is null or not public.est_gerant(v_ent) then
    raise exception 'Fiche introuvable.' using errcode = '42501';
  end if;
  if v_statut = 'resilie' then
    raise exception 'Cette fiche est résiliée : on n''y pose plus d''étiquette.';
  end if;

  v_code := public.prendre_etiquette(v_ent, p_code, p_client);

  update public.etiquettes set retiree_le = now()
   where code = v_ancien and retiree_le is null;
  update public.clients set code = v_code where id = p_client;
  return v_code;
end $$;

revoke all on function public.rattacher_etiquette(uuid, text) from public, anon;
grant execute on function public.rattacher_etiquette(uuid, text) to authenticated;

-- =============================================================================
-- 7. Inscrire un foyer au portail (agent ou gérant)
-- =============================================================================
-- Fiche courte, avec l'étiquette du stock collée au portail. Sans tarif : le
-- gérant le fixe depuis la fiche (pas de facture avant). La zone se déduit de
-- la position (déclencheur de 20261126000027).
create or replace function public.inscrire_foyer_portail(
  p_entreprise uuid, p_code text, p_nom text, p_telephone text,
  p_quartier text default null, p_adresse text default null,
  p_lat double precision default null, p_lng double precision default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_nom  text := left(btrim(coalesce(p_nom, '')), 120);
  v_tel  text := regexp_replace(coalesce(p_telephone, ''), '[^\d+]', '', 'g');
  v_id   uuid;
  v_code text;
begin
  if p_entreprise is null or not (public.est_agent(p_entreprise) or public.est_gerant(p_entreprise)) then
    raise exception 'Réservé à l''équipe de l''entreprise.' using errcode = '42501';
  end if;
  if v_nom = '' then raise exception 'Le nom du foyer est obligatoire.'; end if;
  if char_length(regexp_replace(v_tel, '\D', '', 'g')) < 9 or char_length(v_tel) > 16 then
    raise exception 'Le téléphone du foyer est obligatoire (9 chiffres) : c''est avec lui que l''abonné rattachera son compte.';
  end if;
  if (p_lat is null) <> (p_lng is null)
     or (p_lat is not null and (p_lat not between -90 and 90 or p_lng not between -180 and 180)) then
    raise exception 'Position GPS illisible : reprenez-la, ou laissez-la vide.';
  end if;

  v_id := gen_random_uuid();
  v_code := public.prendre_etiquette(p_entreprise, p_code, null);

  insert into public.clients (id, entreprise_id, code, nom, telephone, quartier, adresse, lat, lng, statut)
  values (v_id, p_entreprise, v_code, v_nom, v_tel,
          nullif(left(btrim(coalesce(p_quartier, '')), 80), ''),
          nullif(left(btrim(coalesce(p_adresse, '')), 300), ''),
          p_lat, p_lng, 'actif');
  update public.etiquettes set client_id = v_id where code = v_code;
  return v_id;
end $$;

revoke all on function public.inscrire_foyer_portail(uuid, text, text, text, text, text, double precision, double precision) from public, anon;
grant execute on function public.inscrire_foyer_portail(uuid, text, text, text, text, text, double precision, double precision) to authenticated;

-- =============================================================================
-- 8. Le code d'une fiche ne change que par ces fonctions
-- =============================================================================
-- Colonne système (garde de 20261011000009) : plus de modification depuis
-- l'application, sauf par l'équipe MyKlinTown.
drop trigger if exists clients_colonnes_systeme on public.clients;
create trigger clients_colonnes_systeme before update on public.clients
  for each row execute function public.garde_colonnes_systeme('user_id', 'est_demo', 'code');

-- Et un code du FORMAT DU STOCK ne se pose sur une fiche que par
-- `rattacher_etiquette` ou `inscrire_foyer_portail`, équipe MyKlinTown comprise
-- (sinon l'étiquette ne serait pas comptée comme posée).
create or replace function public.clients_code_du_stock() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.code ~ '^MKT-[G-Z]'
     and (tg_op = 'INSERT' or new.code is distinct from old.code)
     and current_user in ('anon', 'authenticated') then
    raise exception 'Ce code est celui d''une étiquette du stock : collez-la depuis la fiche du client.'
      using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.clients_code_du_stock() from public, anon;

drop trigger if exists clients_code_du_stock on public.clients;
create trigger clients_code_du_stock before insert or update of code on public.clients
  for each row execute function public.clients_code_du_stock();

commit;

-- =============================================================================
-- Contrôle (à lire dans le résultat) : « OK » sur les lignes 1 à 5.
-- =============================================================================
select controle, case when ok is null then 'INFO' when ok then 'OK' else 'À VÉRIFIER' end as resultat, detail
from (
  select 1 as n, 'Tables du stock d''étiquettes en place, protégées (RLS)' as controle,
         coalesce((select bool_and(c.relrowsecurity) from pg_class c
                    where c.oid in ('public.etiquettes_lots'::regclass, 'public.etiquettes'::regclass)), false)
         and not has_table_privilege('anon', 'public.etiquettes', 'select')
         and not has_table_privilege('authenticated', 'public.etiquettes', 'insert') as ok,
         'lecture : équipe MyKlinTown et gérant du lot ; écriture : fonctions seulement' as detail
  union all
  select 2, 'Codes du stock : format lisible, jamais hexadécimal',
         public.code_etiquette_neuf() ~ '^MKT-[GHJKMNPQRTUVWXY][ACDEFGHJKMNPQRTUVWXY34679]{7}$',
         'exemple : ' || public.code_etiquette_neuf()
  union all
  select 3, 'Émission, confiage, rattachement et inscription au portail fermés aux visiteurs',
         not has_function_privilege('anon', 'public.emettre_lot_etiquettes(int, uuid, text)', 'execute')
         and not has_function_privilege('anon', 'public.rattacher_etiquette(uuid, text)', 'execute')
         and not has_function_privilege('anon', 'public.inscrire_foyer_portail(uuid, text, text, text, text, text, double precision, double precision)', 'execute')
         and not has_function_privilege('authenticated', 'public.prendre_etiquette(uuid, text, uuid)', 'execute')
         and has_function_privilege('authenticated', 'public.confier_lot_etiquettes(uuid, uuid)', 'execute'),
         'un code ne se rattache qu''une fois, par l''entreprise qui détient le lot'
  union all
  select 4, 'Code de la fiche : colonne système',
         exists (select 1 from pg_trigger t where t.tgrelid = 'public.clients'::regclass
                  and t.tgname = 'clients_colonnes_systeme'
                  and encode(t.tgargs, 'escape') like '%code%'),
         'il ne change que par une étiquette du stock (ou l''équipe MyKlinTown)'
  union all
  select 5, 'Codes du format du stock réservés aux étiquettes',
         exists (select 1 from pg_trigger where tgrelid = 'public.clients'::regclass and tgname = 'clients_code_du_stock')
         and not exists (select 1 from public.clients c
                          where c.code ~ '^MKT-[G-Z]'
                            and not exists (select 1 from public.etiquettes e where e.code = c.code)),
         (select count(*) from public.clients where code ~ '^MKT-[G-Z]') || ' fiche(s) au format du stock'
  union all
  select 6, 'Lots émis', null::boolean,
         (select count(*) from public.etiquettes_lots) || ' lot(s), '
           || (select count(*) from public.etiquettes) || ' étiquette(s)'
) x order by n;
