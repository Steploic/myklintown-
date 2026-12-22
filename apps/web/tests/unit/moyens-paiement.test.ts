/**
 * Moyens de paiement (précollecteur) et numéros de MyKlinTown (équipe) : un
 * numéro de téléphone tapé comme code marchand, ou l'inverse, ne part jamais
 * vers la base. Elle accepterait un numéro Orange comme code marchand (4 à 12
 * chiffres), et l'abonné serait envoyé vers le mauvais menu.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const faux = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server', () => ({
  // Un administrateur connecté : l'action de l'équipe vérifie ce rôle.
  getSupabase: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' } }) }) }) }),
  }),
  utilisateurCourant: async () => ({ id: 'utilisateur-1' }),
  row: (d: unknown) => d ?? null,
  rows: (d: unknown) => (Array.isArray(d) ? d : []),
  parametre: async () => 0.1,
  rpc: (_client: unknown, nom: string, args: unknown) => faux.rpc(nom, args),
}));

const { definirMoyenEncaissementAction } = await import('@/lib/paiement/actions');
const { definirMoyenMyklintownAction } = await import('@/lib/paiement/part-actions');

function saisie(operateur: string, type: string, valeur: string): FormData {
  const fd = new FormData();
  for (const [cle, v] of Object.entries({ operateur, type, valeur, titulaire: 'Propreté A' })) fd.set(cle, v);
  return fd;
}

beforeEach(() => {
  faux.rpc.mockReset();
  faux.rpc.mockResolvedValue({ data: null, error: null });
});

describe.each([
  ['précollecteur', definirMoyenEncaissementAction, 'definir_moyen_encaissement'],
  ['équipe MyKlinTown', definirMoyenMyklintownAction, 'definir_moyen_myklintown'],
])('%s', (_qui, action, fonction) => {
  it.each(['orange', 'mtn'])('%s : un numéro de téléphone tapé comme code marchand est refusé avant la base', async (operateur) => {
    const r = await action({}, saisie(operateur, 'code_marchand', '699 12 34 56'));
    expect(r.error).toMatch(/choisissez « Numéro Mobile Money »/);
    expect(r.ok).toBeUndefined();
    expect(faux.rpc).not.toHaveBeenCalled();
  });

  it('un code marchand tapé comme numéro : le message dit quoi choisir', async () => {
    const r = await action({}, saisie('mtn', 'numero', '123456'));
    expect(r.error).toMatch(/choisissez « Code marchand »/);
    expect(faux.rpc).not.toHaveBeenCalled();
  });

  it('un choix cohérent part tel quel vers la base', async () => {
    expect((await action({}, saisie('orange', 'numero', '699 12 34 56'))).ok).toMatch(/^Enregistré/);
    expect((await action({}, saisie('mtn', 'code_marchand', '123456'))).ok).toMatch(/^Enregistré/);
    expect(faux.rpc.mock.calls).toEqual([
      [fonction, { p_operateur: 'orange', p_type: 'numero', p_valeur: '699 12 34 56', p_titulaire: 'Propreté A' }],
      [fonction, { p_operateur: 'mtn', p_type: 'code_marchand', p_valeur: '123456', p_titulaire: 'Propreté A' }],
    ]);
  });
});
