-- Inventaire de la base, pour contrôler une restauration. Trois sortes de lignes :
--   table <nom> | <nombre de lignes> | <empreinte du contenu>
--   droits <objet> | <rôle=ce qu'il peut faire> …
--   tache <nom> | <horaire> | <commande>
-- L'empreinte ne dépend pas de l'ordre des lignes. Pour le stockage, le nombre
-- suffit : renvoyer un fichier change ses dates.
-- Aucune donnée n'en sort. À lancer avec psql (\gexec), puis à trier.
set timezone = 'UTC';
set datestyle = 'ISO, YMD';
set extra_float_digits = 1;

select format(
         'select %L || count(*) || '' | '' || %s from %I.%I t',
         'table ' || n.nspname || '.' || c.relname || ' | ',
         case when n.nspname = 'storage' then '''-'''
              else 'coalesce(sum(hashtextextended(t::text, 0)::numeric)::text, ''-'')' end,
         n.nspname, c.relname)
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where c.relkind = 'r'
   and n.nspname !~ '^(pg_|_)'
   and n.nspname not in ('information_schema', 'cron', 'extensions', 'graphql', 'graphql_public', 'net', 'pgbouncer',
                         'realtime', 'restauration', 'supabase_functions', 'supabase_migrations', 'vault')
   and (n.nspname, c.relname) not in (('auth', 'schema_migrations'), ('storage', 'migrations'))
   -- Tables d'une extension (PostGIS).
   and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
\gexec

-- Droits des trois rôles de l'API et du public, sur nos propres schémas. Sans eux,
-- une base restaurée répondrait « permission denied » à tout le monde.
with objets as (
  select c.oid, 'pg_class'::regclass as catalogue, n.nspname, n.nspname || '.' || c.relname as nom,
         coalesce(c.relacl, acldefault((case c.relkind when 'S' then 's' else 'r' end)::"char", c.relowner)) as acl
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p', 'v', 'm', 'S')
  union all
  select c.oid, 'pg_class'::regclass, n.nspname, n.nspname || '.' || c.relname || '.' || a.attname, a.attacl
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
   where a.attacl is not null and not a.attisdropped
  union all
  select p.oid, 'pg_proc'::regclass, n.nspname,
         n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         coalesce(p.proacl, acldefault('f', p.proowner))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  union all
  select n.oid, 'pg_namespace'::regclass, n.nspname, 'schema ' || n.nspname, coalesce(n.nspacl, acldefault('n', n.nspowner))
    from pg_namespace n
)
select 'droits ' || o.nom || ' | ' || coalesce((
         select string_agg(r.qui || '=' || r.quoi, ' ' order by r.qui)
           from (select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as qui,
                        string_agg(a.privilege_type, ',' order by a.privilege_type) as quoi
                   from aclexplode(o.acl) a
                  where pg_get_userbyid(a.grantee) in ('anon', 'authenticated', 'service_role')
                     or a.grantee = 0 and o.catalogue <> 'pg_namespace'::regclass
                  group by 1) r), '-')
  from objets o
 where o.nspname !~ '^(pg_|_)'
   and o.nspname not in ('information_schema', 'auth', 'cron', 'extensions', 'graphql', 'graphql_public', 'net', 'pgbouncer',
                         'realtime', 'restauration', 'storage', 'supabase_functions', 'supabase_migrations', 'vault')
   and not exists (select 1 from pg_depend d where d.classid = o.catalogue and d.objid = o.oid and d.deptype = 'e');

select 'select ''tache '' || jobname || '' | '' || schedule || '' | '' || active || '' | '' || regexp_replace(command, ''\s+'', '' '', ''g'') from cron.job'
 where to_regclass('cron.job') is not null
\gexec
