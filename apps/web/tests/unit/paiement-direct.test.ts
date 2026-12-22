/**
 * Paiement direct au précollecteur (migration 20261217000037) : codes USSD,
 * lien `tel:`, identifiant de transaction. Les codes viennent des pages
 * officielles relevées le 17/12/2026 (voir lib/paiement/direct.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  erreurChoixMoyen,
  instructionsPaiement,
  lienTel,
  moyensTries,
  normaliserReference,
  numeroLisible,
  OPERATEURS,
  referenceValide,
  type MoyenEncaissement,
} from '@/lib/paiement/direct';
import { messageLisible } from '@/lib/format';

const mtnCode: MoyenEncaissement = { operateur: 'mtn', type: 'code_marchand', valeur: '123456', titulaire: 'Propreté A' };
const mtnNumero: MoyenEncaissement = { operateur: 'mtn', type: 'numero', valeur: '677123456', titulaire: 'Propreté A' };
const orangeCode: MoyenEncaissement = { operateur: 'orange', type: 'code_marchand', valeur: '45678', titulaire: 'Propreté A' };
const orangeNumero: MoyenEncaissement = { operateur: 'orange', type: 'numero', valeur: '699001122', titulaire: 'Propreté A' };

describe('code USSD', () => {
  it('MTN, code marchand : le paiement marchand complet, montant compris', () => {
    const i = instructionsPaiement(mtnCode, 3500);
    expect(i.code).toBe('*126*4*123456*3500#');
    expect(i.complet).toBe(true);
    expect(i.etapes).toEqual(['Vérifiez que le bénéficiaire est « Propreté A », puis validez avec votre code secret.']);
  });

  it('arrondit le montant au franc, jamais négatif', () => {
    expect(instructionsPaiement(mtnCode, 2499.6).code).toBe('*126*4*123456*2500#');
    expect(instructionsPaiement(mtnCode, -5).code).toBe('*126*4*123456*0#');
  });

  it('Orange, code marchand (OM Asso) : #150*11#, puis le code et le montant dans le menu', () => {
    const i = instructionsPaiement(orangeCode, 2000);
    expect(i.code).toBe('#150*11#');
    expect(i.complet).toBe(false);
    expect(i.etapes.slice(0, 2)).toEqual(['Code marchand : 45678', 'Montant : 2000 FCFA']);
  });

  it('simple numéro : le menu de l’opérateur, le numéro lisible et le montant', () => {
    const m = instructionsPaiement(mtnNumero, 1500);
    expect(m.code).toBe('*126#');
    expect(m.etapes).toContain('Numéro : 677 12 34 56');
    expect(m.etapes).toContain('Montant : 1500 FCFA');
    expect(instructionsPaiement(orangeNumero, 1500).code).toBe('#150#');
  });

  it('chaque instruction finit par la vérification du bénéficiaire', () => {
    for (const m of [mtnCode, mtnNumero, orangeCode, orangeNumero]) {
      expect(instructionsPaiement(m, 1000).etapes.at(-1)).toMatch(/« Propreté A ».*code secret/);
    }
  });
});

describe('lien tel:', () => {
  it('écrit # en %23 (sinon le navigateur coupe le code), garde les *', () => {
    expect(lienTel('*126*4*123456*3500#')).toBe('tel:*126*4*123456*3500%23');
    expect(lienTel('#150*11#')).toBe('tel:%23150*11%23');
    expect(instructionsPaiement(mtnCode, 3500).lien).toBe('tel:*126*4*123456*3500%23');
  });
});

describe('choix « Code marchand / Numéro »', () => {
  it('un numéro de téléphone n’est jamais un code marchand (la base l’accepterait chez Orange)', () => {
    for (const n of ['699123456', '699 12 34 56', '677 12 34 56', '+237 699 12 34 56', '237699123456']) {
      expect(erreurChoixMoyen('code_marchand', n)).toMatch(/numéro de téléphone : choisissez « Numéro Mobile Money »/);
    }
  });

  it('un code court tapé comme numéro : le message propose « Code marchand »', () => {
    for (const n of ['123456', '123 456', '45678', '69912345']) {
      expect(erreurChoixMoyen('numero', n)).toMatch(/choisissez « Code marchand »/);
    }
  });

  it('laisse passer un choix cohérent ; la base garde le dernier mot sur le format', () => {
    for (const code of ['123456', '45678', '123456789012', '512345678']) expect(erreurChoixMoyen('code_marchand', code)).toBeNull();
    for (const n of ['699 12 34 56', '+237 677 12 34 56', '222 12 34 56', '']) expect(erreurChoixMoyen('numero', n)).toBeNull();
    expect(erreurChoixMoyen('', '699123456')).toBeNull();
  });
});

describe('identifiant de transaction', () => {
  it('se compare sans espaces, en majuscules (comme la base)', () => {
    expect(normaliserReference(' mp 261217.1234.x1 ')).toBe('MP261217.1234.X1');
    expect(normaliserReference(null)).toBe('');
  });

  it('6 à 40 caractères : lettres, chiffres, points et tirets', () => {
    expect(referenceValide('1234567890')).toBe(true);
    expect(referenceValide('ci261217.0001.b2')).toBe(true);
    expect(referenceValide('MP-12345')).toBe(true);
    expect(referenceValide('12345')).toBe(false);
    expect(referenceValide('.12345678')).toBe(false);
    expect(referenceValide('MP 1234 / 56')).toBe(false);
    expect(referenceValide('A'.repeat(41))).toBe(false);
    expect(referenceValide('')).toBe(false);
    // Références du jeu de démonstration : jamais un vrai reçu.
    expect(referenceValide('DEMO-1003')).toBe(false);
    expect(referenceValide(' demo-1003 ')).toBe(false);
  });

  it('un identifiant déjà enregistré donne un message clair', () => {
    expect(messageLisible({
      message: 'duplicate key value violates unique constraint "paiements_clients_reference_unique"',
      code: '23505',
    })).toBe('Cet identifiant de transaction est déjà enregistré sur un autre paiement.');
    // Les autres doublons gardent le message général.
    expect(messageLisible({ message: 'duplicate key value violates unique constraint "autre"', code: '23505' })).toBe('Cet élément existe déjà.');
  });
});

describe('affichage', () => {
  it('MTN avant Orange, quel que soit l’ordre lu', () => {
    expect(moyensTries([orangeNumero, mtnCode]).map((m) => m.operateur)).toEqual(['mtn', 'orange']);
  });

  it('numéro groupé, le reste tel quel', () => {
    expect(numeroLisible('677123456')).toBe('677 12 34 56');
    expect(numeroLisible('123456')).toBe('123456');
  });

  it('chaque opérateur a son moyen de paiement de facture', () => {
    expect(OPERATEURS.mtn.methode).toBe('mtn_momo');
    expect(OPERATEURS.orange.methode).toBe('orange_money');
  });
});
