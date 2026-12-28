import {
  AlertTriangle,
  BadgeCheck,
  BarChart3,
  Camera,
  Home,
  LayoutDashboard,
  Map as MapIcon,
  QrCode,
  Receipt,
  Route,
  Truck,
  Users,
  Wallet,
  Bike,
  FileText,
  GraduationCap,
  CalendarCheck,
  Shapes,
  Inbox,
  KeyRound,
  History,
  ScanLine,
  ScrollText,
  Sun,
  UserPlus,
  Percent,
  type LucideIcon,
} from 'lucide-react';
import { canAccessPath } from './roles';

export interface PortalNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: string | number;
  /** Libellé court pour la barre d'onglets mobile. */
  court?: string;
  /** Réservé à certains rôles (absent = visible par tous ceux du portail). */
  roles?: string[];
}

export const PRECOLLECTEUR_NAV: PortalNavItem[] = [
  { href: '/precollecteur', label: 'Tableau de bord', icon: LayoutDashboard, court: 'Accueil' },
  { href: '/precollecteur/clients', label: 'Clients', icon: Users },
  { href: '/precollecteur/facturation', label: 'Factures & relances', icon: Receipt, court: 'Factures' },
  { href: '/precollecteur/tournees', label: 'Tournées', icon: Route },
  // Carte des clients et zones tracées : un seul menu (retour du 29/11/2026) ; /precollecteur/zones y mène.
  { href: '/precollecteur/carte', label: 'Carte & zones', icon: MapIcon, court: 'Carte' },
  { href: '/precollecteur/demandes', label: 'Demandes de devis', icon: Inbox, court: 'Devis' },
  { href: '/precollecteur/flotte', label: 'Flotte & équipe', icon: Bike },
  { href: '/precollecteur/incidents', label: 'Incidents', icon: Camera },
  { href: '/precollecteur/charges', label: 'Charges du mois', icon: Wallet, court: 'Charges' },
  // Paiement direct (20261221000038) : la part versée chaque semaine à MyKlinTown.
  { href: '/precollecteur/part-myklintown', label: 'Part MyKlinTown', icon: Percent, court: 'Part' },
  { href: '/precollecteur/dossier', label: 'Dossier & vitrine', icon: BadgeCheck, court: 'Dossier' },
];

/** Employé (chauffeur, ramasseur) : le terrain, rien d'autre (proposition de Pie). */
export const EMPLOYE_NAV: PortalNavItem[] = [
  { href: '/employe', label: 'Aujourd’hui', icon: Sun },
  { href: '/employe/scan', label: 'Scanner', icon: ScanLine },
  { href: '/employe/incidents/nouveau', label: 'Déclarer un incident', icon: Camera, court: 'Incident' },
  // Étiquette du stock collée au portail (20261212000036) : il faut du réseau.
  { href: '/employe/inscrire', label: 'Inscrire un foyer', icon: UserPlus, court: 'Inscrire' },
  { href: '/employe/historique', label: 'Historique', icon: History },
];

export const CITOYEN_NAV: PortalNavItem[] = [
  { href: '/citoyen', label: 'Mon abonnement', icon: Home, court: 'Accueil' },
  { href: '/citoyen/collectes', label: 'Mes collectes', icon: CalendarCheck, court: 'Collectes' },
  { href: '/citoyen/factures', label: 'Mes factures', icon: FileText, court: 'Factures' },
  { href: '/citoyen/qr-code', label: 'Mon QR code', icon: QrCode, court: 'QR code' },
  { href: '/citoyen/signaler', label: 'Signaler un problème', icon: AlertTriangle },
];

export const DASHBOARD_NAV: PortalNavItem[] = [
  { href: '/dashboard', label: 'Supervision', icon: LayoutDashboard },
  { href: '/dashboard/indicateurs', label: 'Indicateurs du pilote', icon: BarChart3, court: 'Indicateurs' },
  { href: '/dashboard/zones', label: 'Zones de collecte', icon: Shapes, court: 'Zones' },
  { href: '/dashboard/precollecteurs', label: 'Précollecteurs', icon: Truck },
  { href: '/dashboard/paiements', label: 'Paiements', icon: Wallet, roles: ['admin'] },
  { href: '/dashboard/parts', label: 'Parts MyKlinTown', icon: Percent, court: 'Parts', roles: ['admin'] },
  { href: '/dashboard/accompagnements', label: 'Accompagnements', icon: GraduationCap, court: 'Accompagner', roles: ['admin'] },
  { href: '/dashboard/etiquettes', label: 'Étiquettes QR', icon: QrCode, court: 'Étiquettes', roles: ['admin'] },
  { href: '/dashboard/incidents', label: 'Incidents', icon: AlertTriangle },
  { href: '/dashboard/acces', label: 'Demandes d’accès', icon: KeyRound, roles: ['admin'] },
  { href: '/dashboard/documents', label: 'Textes à accepter', icon: ScrollText, court: 'Textes', roles: ['admin'] },
];

export type PortalKey = 'precollecteur' | 'employe' | 'citoyen' | 'mairie';

export const PORTALS = {
  precollecteur: {
    name: 'Mon entreprise',
    role: 'Espace Précollecteur',
    nav: PRECOLLECTEUR_NAV,
  },
  employe: {
    name: 'Mon équipe',
    role: 'Espace Employé',
    nav: EMPLOYE_NAV,
  },
  citoyen: {
    name: 'Mon espace',
    role: 'Espace Client',
    nav: CITOYEN_NAV,
  },
  mairie: {
    name: 'Service d’hygiène',
    role: 'Espace Mairie',
    nav: DASHBOARD_NAV,
  },
} as const;

/**
 * Libellé de l'espace. Le tableau de bord sert à l'équipe MyKlinTown
 * (« Administration ») et, si on rouvre leurs accès, aux Mairies.
 */
export function libelleEspace(portalKey: PortalKey, role: string | null | undefined): string {
  if (portalKey === 'mairie' && role === 'admin') return 'Administration';
  if (portalKey === 'mairie' && role === 'observateur') return 'Consultation';
  return PORTALS[portalKey].role;
}

/** Entrées de navigation visibles pour ce rôle. */
export function navPourRole(nav: PortalNavItem[], role: string | null | undefined): PortalNavItem[] {
  if (role === 'observateur') return nav.filter((i) => canAccessPath(role, i.href));
  return nav.filter((i) => !i.roles || (role != null && i.roles.includes(role)));
}
