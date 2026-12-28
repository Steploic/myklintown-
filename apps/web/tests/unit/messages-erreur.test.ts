/**
 * Messages d'erreur montrés à l'utilisateur (revue du 10/11/2026) :
 * W7 — jamais de message technique de la base ; W6 — jamais de texte lu
 * dans l'adresse (un lien fabriqué ailleurs n'affiche rien).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGE_MOT_DE_PASSE_FACILE, MESSAGE_RESEAU, messageLisible } from '@/lib/format';

const etat = vi.hoisted(() => ({ cookies: new Map<string, { value: string; options: Record<string, unknown> }>(), redirigeVers: '' }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nom: string) => (etat.cookies.has(nom) ? { name: nom, value: etat.cookies.get(nom)!.value } : undefined),
    set: (nom: string, value: string, options: Record<string, unknown>) => etat.cookies.set(nom, { value, options }),
  }),
}));
const majMotDePasse = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server', () => ({
  getSupabase: async () => ({ auth: { updateUser: majMotDePasse } }),
  rpc: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    etat.redirigeVers = url;
    throw new Error('NEXT_REDIRECT');
  },
}));

const { lireErreur, redirigerAvecErreur } = await import('@/lib/erreur-flash');

describe('messageLisible (W7)', () => {
  it('garde les messages français levés par nos fonctions SQL', () => {
    expect(messageLisible({ message: 'Montant invalide : il reste 3500 FCFA à encaisser sur la facture F001', code: 'P0001' }))
      .toBe('Montant invalide : il reste 3500 FCFA à encaisser sur la facture F001');
    expect(messageLisible({ message: 'Réservé au gérant de l’entreprise', code: '42501' })).toBe('Réservé au gérant de l’entreprise');
  });

  it('cache les messages techniques de Postgres et de PostgREST', () => {
    expect(messageLisible({ message: 'new row violates row-level security policy for table "clients"', code: '42501' }))
      .toBe('Action refusée : vos droits ne le permettent pas.');
    expect(messageLisible({ message: 'duplicate key value violates unique constraint "clients_code_key"', code: '23505' }))
      .toBe('Cet élément existe déjà.');
    expect(messageLisible({ message: 'update or delete on table "factures" violates foreign key constraint "paiements_facture_fkey"' }))
      .toBe('Cet élément est encore utilisé ailleurs.');
    expect(messageLisible({ message: 'new row for relation "collectes" violates check constraint "collectes_statut_check"' }))
      .toBe('Valeur refusée : vérifiez la saisie.');
    expect(messageLisible({ message: 'null value in column "nom" of relation "clients" violates not-null constraint' }))
      .toBe('Un champ obligatoire est vide.');
    for (const technique of [
      { message: 'column clients.foo does not exist', code: '42703' },
      { message: 'Could not find the function public.inconnue without parameters in the schema cache', code: 'PGRST202' },
      { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' },
      { message: 'JWT expired', code: 'PGRST301' },
      { message: 'operator does not exist: uuid = text' },
    ]) {
      const m = messageLisible(technique);
      expect(m).toMatch(/n’a pas pu aboutir/);
      expect(m).not.toMatch(/clients|schema|JWT|uuid/);
    }
    // Délai dépassé côté base : « réessayez », comme une coupure (règle réseau existante).
    expect(messageLisible({ message: 'canceling statement due to statement timeout' })).toBe(MESSAGE_RESEAU);
  });

  it('coupure réseau, message vide, simple texte', () => {
    expect(messageLisible({ message: 'TypeError: fetch failed' })).toBe(MESSAGE_RESEAU);
    expect(messageLisible(null)).toBe('Une erreur est survenue.');
    expect(messageLisible({ message: '  ' })).toBe('Une erreur est survenue.');
    expect(messageLisible('Facture introuvable')).toBe('Facture introuvable');
  });
});

describe('mot de passe refusé par Supabase Auth', () => {
  const refus = { message: 'Password is known to be weak and easy to guess, please choose a different one.', code: 'weak_password', status: 422 };

  it('le refus est expliqué en français, par le code comme par le texte', () => {
    expect(messageLisible(refus)).toBe(MESSAGE_MOT_DE_PASSE_FACILE);
    expect(messageLisible({ code: 'weak_password', message: 'Password should contain at least one character of each.' })).toBe(MESSAGE_MOT_DE_PASSE_FACILE);
    expect(messageLisible({ message: refus.message })).toBe(MESSAGE_MOT_DE_PASSE_FACILE);
  });

  it('changer de mot de passe : ne pas confondre avec « différent de l’actuel »', async () => {
    const { changerMotDePasseAction } = await import('@/lib/compte-actions');
    const fd = new FormData();
    fd.set('password', 'password123');
    fd.set('confirmation', 'password123');
    majMotDePasse.mockResolvedValueOnce({ error: refus });
    expect(await changerMotDePasseAction({}, fd)).toEqual({ error: MESSAGE_MOT_DE_PASSE_FACILE });
    majMotDePasse.mockResolvedValueOnce({ error: { message: 'New password should be different from the old password.', code: 'same_password' } });
    expect(await changerMotDePasseAction({}, fd)).toEqual({ error: 'Choisissez un mot de passe différent de l’actuel.' });
  });
});

describe('message d’erreur après redirection (W6)', () => {
  beforeEach(() => {
    etat.cookies.clear();
    etat.redirigeVers = '';
  });

  it('le texte part dans un cookie du site ; l’adresse ne porte qu’un identifiant', async () => {
    await expect(redirigerAvecErreur('/precollecteur/flotte#employe-42', 'Invitation impossible.')).rejects.toThrow('NEXT_REDIRECT');
    const m = etat.redirigeVers.match(/^\/precollecteur\/flotte\?erreur=([0-9a-f]{12})#employe-42$/);
    expect(m).not.toBeNull();
    expect(etat.redirigeVers).not.toMatch(/Invitation/);
    const c = etat.cookies.get('mkt_erreur')!;
    expect(c.options).toMatchObject({ httpOnly: true, sameSite: 'lax', maxAge: 60, path: '/' });
    expect(await lireErreur(m![1])).toBe('Invitation impossible.');
  });

  it('une adresse qui a déjà des paramètres reçoit « &erreur= »', async () => {
    await expect(redirigerAvecErreur('/citoyen?onglet=factures', 'Refusé.')).rejects.toThrow('NEXT_REDIRECT');
    expect(etat.redirigeVers).toMatch(/^\/citoyen\?onglet=factures&erreur=[0-9a-f]{12}$/);
  });

  it('un lien fabriqué ailleurs n’affiche rien : texte libre, identifiant inventé, ou sans cookie', async () => {
    expect(await lireErreur('Votre compte est suspendu, appelez le 6 99 00 00 00')).toBeNull();
    expect(await lireErreur('0123456789ab')).toBeNull(); // pas de cookie
    await expect(redirigerAvecErreur('/citoyen', 'Vrai message.')).rejects.toThrow('NEXT_REDIRECT');
    expect(await lireErreur('0123456789ab')).toBeNull(); // cookie, mais pas cet identifiant
    expect(await lireErreur(undefined)).toBeNull();
    expect(await lireErreur(['a', 'b'])).toBeNull();
  });

  it('cookie abîmé : rien, sans erreur', async () => {
    etat.cookies.set('mkt_erreur', { value: '{pas du json', options: {} });
    expect(await lireErreur('0123456789ab')).toBeNull();
  });
});
