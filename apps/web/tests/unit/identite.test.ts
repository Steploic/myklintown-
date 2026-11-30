import { describe, expect, it } from 'vitest';
import {
  cheminIdentite,
  dimensionsReduites,
  DUREE_LIEN_IDENTITE_S,
  etatCni,
  facesParPersonne,
  lienPhotoIdentite,
  texteInformationEmploye,
  texteInformationResponsable,
  verifierPhotoIdentite,
} from '@/lib/identite';
import { CONTACT } from '@/lib/contact';

const ENTREPRISE = '3f1c2b9e-8d4a-4c1e-9a7b-2e5d6f708192';
const EMPLOYE = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
// Même motif que `identite_chemin_valide` (migration 20261130000033).
const formatBase = (employe: string | null, face: string) =>
  new RegExp(`^${ENTREPRISE}/${employe ?? 'responsable'}/${face}-[0-9]{10,16}\\.(jpg|png|webp)$`);

describe('chemin d’une photo de CNI', () => {
  it('responsable ou employé, recto ou verso : au format accepté par la base', () => {
    for (const employe of [null, EMPLOYE]) {
      for (const face of ['recto', 'verso'] as const) {
        for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
          expect(cheminIdentite(ENTREPRISE, employe, face, type)).toMatch(formatBase(employe, face));
        }
      }
    }
  });
  it('l’horodatage et l’extension suivent la photo', () => {
    expect(cheminIdentite(ENTREPRISE, EMPLOYE, 'verso', 'image/webp', 1764500000123)).toBe(`${ENTREPRISE}/${EMPLOYE}/verso-1764500000123.webp`);
  });
  it('un PDF ou un format inconnu est refusé avant l’envoi', () => {
    expect(() => cheminIdentite(ENTREPRISE, null, 'recto', 'application/pdf')).toThrow(/photo/);
    expect(() => cheminIdentite(ENTREPRISE, null, 'recto', 'image/heic')).toThrow(/photo/);
  });
});

describe('photo avant envoi', () => {
  it('photos JPEG, PNG, WebP de 5 Mo au plus', () => {
    expect(verifierPhotoIdentite({ type: 'image/jpeg', size: 400_000 })).toBeNull();
    expect(verifierPhotoIdentite({ type: 'image/webp', size: 5 * 1024 * 1024 })).toBeNull();
    expect(verifierPhotoIdentite({ type: 'image/png', size: 5 * 1024 * 1024 + 1 })).toMatch(/5 Mo/);
    expect(verifierPhotoIdentite({ type: 'application/pdf', size: 1000 })).toMatch(/pas un PDF/);
    expect(verifierPhotoIdentite({ type: 'image/jpeg', size: 0 })).toMatch(/vide/);
  });
  it('réduite à 1 600 px de côté, proportions gardées, jamais agrandie', () => {
    expect(dimensionsReduites(4000, 3000)).toEqual({ largeur: 1600, hauteur: 1200 });
    expect(dimensionsReduites(3000, 4000)).toEqual({ largeur: 1200, hauteur: 1600 });
    expect(dimensionsReduites(800, 600)).toEqual({ largeur: 800, hauteur: 600 });
    expect(dimensionsReduites(1, 1)).toEqual({ largeur: 1, hauteur: 1 });
    expect(dimensionsReduites(0, 600)).toEqual({ largeur: 0, hauteur: 0 });
    expect(dimensionsReduites(Number.NaN, 600)).toEqual({ largeur: 0, hauteur: 0 });
  });
});

describe('état de la CNI d’une personne', () => {
  it('les deux faces, une seule, aucune', () => {
    expect(etatCni(['recto', 'verso'])).toBe('complete');
    expect(etatCni(['verso', 'recto', 'recto'])).toBe('complete');
    expect(etatCni(['recto'])).toBe('partielle');
    expect(etatCni([])).toBe('absente');
    expect(etatCni(['selfie'])).toBe('absente');
  });
  it('faces regroupées par personne', () => {
    const m = facesParPersonne([
      { id: '1', employe_id: null, face: 'recto' },
      { id: '2', employe_id: null, face: 'verso' },
      { id: '3', employe_id: EMPLOYE, face: 'recto' },
    ]);
    expect(m.get('responsable')?.get('verso')).toBe('2');
    expect(m.get(EMPLOYE)?.size).toBe(1);
  });
});

describe('textes d’information (version courte, 30/11/2026)', () => {
  it('l’employé : qui garde la photo, pourquoi, jamais publiée, à qui écrire', () => {
    const t = texteInformationEmploye('Propre SARL');
    expect(t).toContain('MyKlinTown et Propre SARL');
    expect(t).toMatch(/litige/);
    expect(t).toMatch(/jamais publiée/);
    expect(t).toContain(CONTACT.email);
    expect(texteInformationEmploye('  ')).toContain('votre employeur');
  });
  it('le responsable : pour savoir qui inscrit l’entreprise', () => {
    const t = texteInformationResponsable();
    expect(t).toMatch(/qui inscrit l’entreprise/);
    expect(t).toContain(CONTACT.email);
  });
});

describe('ouverture d’une photo', () => {
  it('par le serveur (lien signé créé à la demande), jamais par une adresse du stockage', () => {
    expect(lienPhotoIdentite(EMPLOYE)).toBe(`/api/identite/${EMPLOYE}`);
    expect(lienPhotoIdentite(EMPLOYE)).not.toMatch(/storage|supabase/);
    expect(DUREE_LIEN_IDENTITE_S).toBeLessThanOrEqual(300);
  });
});
