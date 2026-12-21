/**
 * Part de MyKlinTown (migration 20261221000038) : lecture des soldes calculés
 * par la base, montant à verser, état affiché (à jour, à verser, en retard).
 */
import { describe, expect, it } from 'vitest';
import { aVerser, etatPart, soldePart } from '@/lib/paiement/part';

describe('solde lu depuis la base', () => {
  it('convertit les grands entiers renvoyés en texte, et garde le délai par défaut', () => {
    const s = soldePart({
      entreprise_id: 'e1',
      nom: 'Part SARL',
      du_fcfa: '650' as unknown as number,
      verse_fcfa: '350' as unknown as number,
      en_attente_fcfa: 0,
      reste_fcfa: '300' as unknown as number,
      plus_ancienne_part: '2026-12-11',
      jours_retard: 3,
      delai_jours: 0,
    });
    expect(s).toMatchObject({ du_fcfa: 650, verse_fcfa: 350, reste_fcfa: 300, jours_retard: 3, delai_jours: 7, plus_ancienne_part: '2026-12-11' });
  });

  it('une entreprise sans ligne est à zéro', () => {
    expect(soldePart({ entreprise_id: 'e2' })).toMatchObject({ du_fcfa: 0, reste_fcfa: 0, jours_retard: 0, plus_ancienne_part: null });
  });
});

describe('montant à verser', () => {
  it('le reste, moins ce qui est déjà déclaré et attend la confirmation', () => {
    expect(aVerser({ reste_fcfa: 650, en_attente_fcfa: 300 })).toBe(350);
  });
  it('jamais négatif', () => {
    expect(aVerser({ reste_fcfa: 100, en_attente_fcfa: 300 })).toBe(0);
  });
});

describe('état affiché', () => {
  it('à jour quand rien ne reste', () => {
    expect(etatPart({ reste_fcfa: 0, jours_retard: 12 })).toEqual({ label: 'À jour', chip: 'chip-ok' });
  });
  it('à verser cette semaine, sans retard', () => {
    expect(etatPart({ reste_fcfa: 300, jours_retard: 0 }).label).toBe('À verser cette semaine');
  });
  it('en retard, au singulier et au pluriel', () => {
    expect(etatPart({ reste_fcfa: 300, jours_retard: 1 })).toEqual({ label: 'En retard de 1 jour', chip: 'chip-stop' });
    expect(etatPart({ reste_fcfa: 300, jours_retard: 3 }).label).toBe('En retard de 3 jours');
  });
});
