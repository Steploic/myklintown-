/**
 * Rôles utilisateur et routage par portail.
 * Partagé entre le middleware (protection des routes) et les Server Actions auth.
 * Doit rester aligné sur l'enum `user_role` de la base (migration init).
 */
export type UserRole = 'citoyen' | 'precollecteur' | 'employe' | 'collecteur' | 'mairie' | 'enterprise' | 'admin' | 'observateur';

/**
 * Rôles des anciens portails de démonstration (Collecteur, Partenaire B2B),
 * retirés le 19/10/2026. Ils restent dans l'enum de la base mais n'ouvrent plus
 * aucun espace : les comptes concernés sont repassés en ménage par la migration
 * 20261019000015. Un compte qui en porterait encore un (migration pas encore
 * jouée, rôle remis à la main) n'a accès qu'à ses paramètres : il y atterrit,
 * sans boucle de redirection.
 */
export const ROLES_RETIRES = ['collecteur', 'enterprise'] as const;

/** Page d'accueil de chaque rôle après connexion. */
export const ROLE_HOME: Record<UserRole, string> = {
  citoyen: '/citoyen',
  precollecteur: '/precollecteur',
  employe: '/employe',
  collecteur: '/settings',
  mairie: '/dashboard',
  enterprise: '/settings',
  admin: '/dashboard',
  observateur: '/dashboard',
};

/**
 * Rôles qu'un visiteur peut s'attribuer lui-même en s'inscrivant.
 *
 * `precollecteur` y figure : il ne donne accès qu'aux données de SA propre
 * entreprise (RLS par appartenance, `est_membre()`), jamais à celles des autres.
 *
 * `employe` n'y figure pas : on le devient en rejoignant une équipe avec le
 * code d'invitation du gérant (`rejoindre_entreprise`).
 *
 * `mairie` et `admin` en sont exclus : ils ouvrent l'accès aux données des
 * ménages, aux tournées et aux encaissements. Ils se promeuvent côté serveur,
 * ils ne se demandent pas. `collecteur` et `enterprise` (portails de
 * démonstration retirés) non plus.
 *
 * ⚠️ Doit rester aligné sur `handle_new_user()` (dernière version :
 * `supabase/migrations/20261019000015_nettoyage_demo_douala.sql`). C'est la
 * base qui fait autorité — cette liste n'est qu'un garde-fou en amont, pour
 * rendre le refus lisible plutôt que silencieux.
 */
export const SELF_SERVICE_ROLES = ['citoyen', 'precollecteur'] as const;

export type SelfServiceRole = (typeof SELF_SERVICE_ROLES)[number];

export function isSelfServiceRole(value: string): value is SelfServiceRole {
  return (SELF_SERVICE_ROLES as readonly string[]).includes(value);
}

/** Préfixes de routes nécessitant une authentification. */
export const PROTECTED_PREFIXES = [
  '/citoyen',
  '/precollecteur',
  '/employe',
  '/dashboard',
  '/settings',
] as const;

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

/**
 * Portails accessibles à chaque rôle.
 *
 * Être connecté ne suffit pas : encore faut-il être connecté *en tant que*.
 * Sans cette table, un ménage authentifié ouvrait le tableau de bord Mairie —
 * la RLS l'aurait empêché de lire quoi que ce soit, mais l'interface s'ouvrait.
 *
 * `/settings` est commun à tous : chacun y gère son propre compte.
 *
 * L'employé garde l'espace abonné (revue du 09/11/2026) : un abonné qui
 * rejoignait l'équipe de son précollecteur perdait l'accès à ses factures et à
 * ses passages. La base ne lui montre là que SA fiche, comme à tout abonné.
 */
export const ROLE_ALLOWED_PREFIXES: Record<UserRole, readonly string[]> = {
  citoyen: ['/citoyen', '/settings'],
  precollecteur: ['/precollecteur', '/settings'],
  employe: ['/employe', '/citoyen', '/settings'],
  collecteur: ['/settings'],
  mairie: ['/dashboard', '/settings'],
  enterprise: ['/settings'],
  admin: ['/citoyen', '/precollecteur', '/dashboard', '/settings'],
  // Ses pages sont listées une à une : voir OBSERVATEUR_PAGES.
  observateur: ['/settings'],
};

/**
 * Observateur (migrations 20261228000041 et 42) : lire l'administration, sans rien
 * modifier. Ni les demandes d'accès, ni les textes, ni les planches à imprimer.
 * Chemins EXACTS, pas des préfixes : une nouvelle page de l'administration ne
 * lui est jamais ouverte par défaut.
 */
export const OBSERVATEUR_PAGES: readonly string[] = [
  '/dashboard',
  '/dashboard/export',
  '/dashboard/indicateurs',
  '/dashboard/indicateurs/export',
  '/dashboard/zones',
  '/dashboard/precollecteurs',
  '/dashboard/paiements',
  '/dashboard/parts',
  '/dashboard/accompagnements',
  '/dashboard/etiquettes',
  '/dashboard/incidents',
];

/** Lit les pages de l'équipe : l'administrateur, et l'observateur (sans aucune action). */
export const consulteAdministration = (role: string | null | undefined) => role === 'admin' || role === 'observateur';

/** Ce rôle a-t-il le droit d'ouvrir ce chemin ? Refuse par défaut. */
export function canAccessPath(role: string | null | undefined, pathname: string): boolean {
  if (!role || !(role in ROLE_ALLOWED_PREFIXES)) return false;
  if (role === 'observateur' && OBSERVATEUR_PAGES.includes(pathname)) return true;
  return ROLE_ALLOWED_PREFIXES[role as UserRole].some(
    (p) => pathname === p || pathname.startsWith(p + '/'),
  );
}

export function homeForRole(role: string | null | undefined): string {
  if (role && role in ROLE_HOME) return ROLE_HOME[role as UserRole];
  return '/citoyen';
}
