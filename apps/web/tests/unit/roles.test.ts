import { describe, expect, it } from 'vitest';
import { DASHBOARD_NAV, libelleEspace, navPourRole } from '@/lib/portal-config';
import { canAccessPath, homeForRole, isProtectedPath, isSelfServiceRole, ROLE_HOME, ROLES_RETIRES } from '@/lib/roles';

describe('rôles auto-attribuables à l’inscription', () => {
  it('ménage et précollecteur : oui', () => {
    expect(isSelfServiceRole('citoyen')).toBe(true);
    expect(isSelfServiceRole('precollecteur')).toBe(true);
  });
  it('mairie, admin, collecteur, employé : jamais', () => {
    expect(isSelfServiceRole('mairie')).toBe(false);
    expect(isSelfServiceRole('admin')).toBe(false);
    expect(isSelfServiceRole('collecteur')).toBe(false);
    expect(isSelfServiceRole('employe')).toBe(false);
    expect(isSelfServiceRole('')).toBe(false);
    expect(isSelfServiceRole('ADMIN')).toBe(false);
  });
  it('« enterprise » (portail de démonstration retiré) : plus jamais', () => {
    expect(isSelfServiceRole('enterprise')).toBe(false);
  });
});

describe('page d’accueil par rôle', () => {
  it.each([
    ['citoyen', '/citoyen'],
    ['precollecteur', '/precollecteur'],
    ['mairie', '/dashboard'],
    ['admin', '/dashboard'],
  ])('%s → %s', (r, h) => expect(homeForRole(r)).toBe(h));
  it('rôle inconnu → espace ménage (le moins privilégié)', () => {
    expect(homeForRole('pirate')).toBe('/citoyen');
    expect(homeForRole(null)).toBe('/citoyen');
  });
  it('chaque page d’accueil est bien accessible à son rôle', () => {
    for (const [role, home] of Object.entries(ROLE_HOME)) expect(canAccessPath(role, home)).toBe(true);
  });
});

describe('rôles des portails retirés (collecteur, enterprise)', () => {
  it.each(ROLES_RETIRES.map((r) => [r]))('%s : atterrit sur ses paramètres, et n’ouvre rien d’autre', (role) => {
    expect(homeForRole(role)).toBe('/settings');
    expect(canAccessPath(role, '/settings')).toBe(true);
    for (const chemin of ['/citoyen', '/precollecteur', '/employe', '/dashboard', '/collecteur', '/enterprise']) {
      expect(canAccessPath(role, chemin)).toBe(false);
    }
  });
  it('l’administrateur n’a plus d’accès vers ces anciens portails', () => {
    expect(canAccessPath('admin', '/collecteur')).toBe(false);
    expect(canAccessPath('admin', '/enterprise')).toBe(false);
  });
});

describe('observateur : lire l’administration, sans rien modifier', () => {
  it('ne se demande pas à l’inscription', () => expect(isSelfServiceRole('observateur')).toBe(false));
  it.each(['/dashboard', '/dashboard/export', '/dashboard/indicateurs', '/dashboard/indicateurs/export', '/dashboard/zones',
    '/dashboard/precollecteurs', '/dashboard/paiements', '/dashboard/parts', '/dashboard/accompagnements', '/dashboard/etiquettes', '/dashboard/incidents', '/settings'])(
    'ouvre %s',
    (p) => expect(canAccessPath('observateur', p)).toBe(true),
  );
  it.each([
    '/dashboard/acces', '/dashboard/documents', '/dashboard/page-future', '/dashboard/etiquettes/abc/planche', '/api/identite',
    '/precollecteur', '/citoyen', '/employe',
  ])('n’ouvre pas %s', (p) => expect(canAccessPath('observateur', p)).toBe(false));
  it('son menu ne montre que ses neuf pages', () => {
    expect(navPourRole(DASHBOARD_NAV, 'observateur').map((i) => i.href)).toEqual([
      '/dashboard', '/dashboard/indicateurs', '/dashboard/zones', '/dashboard/precollecteurs', '/dashboard/paiements', '/dashboard/parts',
      '/dashboard/accompagnements', '/dashboard/etiquettes', '/dashboard/incidents',
    ]);
    expect(libelleEspace('mairie', 'observateur')).toBe('Consultation');
  });
});

describe('chemins protégés', () => {
  it.each(['/citoyen', '/precollecteur/clients', '/dashboard/zones', '/settings', '/employe'])(
    '%s est protégé',
    (p) => expect(isProtectedPath(p)).toBe(true),
  );
  it.each(['/', '/login', '/signup', '/marque', '/legal', '/forgot', '/precollecteurx', '/citoyens'])(
    '%s est public',
    (p) => expect(isProtectedPath(p)).toBe(false),
  );
});

describe('matrice d’accès aux espaces', () => {
  const cas: [string, string, boolean][] = [
    ['precollecteur', '/precollecteur', true],
    ['precollecteur', '/precollecteur/clients/abc', true],
    ['precollecteur', '/dashboard', false],
    ['precollecteur', '/dashboard/zones', false],
    ['precollecteur', '/citoyen', false],
    ['citoyen', '/citoyen/factures', true],
    ['citoyen', '/precollecteur', false],
    ['citoyen', '/dashboard', false],
    ['mairie', '/dashboard/zones', true],
    ['mairie', '/precollecteur', false],
    ['mairie', '/citoyen', false],
    // Un employé peut aussi être abonné (revue du 09/11/2026) : il garde l'espace abonné.
    ['employe', '/employe/tournees/abc', true],
    ['employe', '/citoyen/factures', true],
    ['employe', '/precollecteur', false],
    ['employe', '/dashboard', false],
    ['admin', '/precollecteur', true],
    ['admin', '/dashboard', true],
    ['citoyen', '/settings', true],
    ['precollecteur', '/settings', true],
    ['mairie', '/settings', true],
    [null as unknown as string, '/citoyen', false],
    ['pirate', '/citoyen', false],
  ];
  it.each(cas)('%s sur %s → %s', (role, chemin, attendu) => expect(canAccessPath(role, chemin)).toBe(attendu));
  it('un préfixe ressemblant n’ouvre pas l’espace (/precollecteurs ≠ /precollecteur)', () => {
    expect(canAccessPath('precollecteur', '/precollecteurs')).toBe(false);
  });
});
