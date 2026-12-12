import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  erreurCodeEtiquette,
  estCodeStock,
  FORMAT_CODE_STOCK,
  lireCodeEtiquette,
  lireQuantite,
  MAX_LOT_GERANT,
  nomLot,
  PAGES_PAR_TRANCHE,
  trancheDemandee,
  tranches,
} from '@/lib/etiquettes';
import { disposition, FORMAT_IMPRIMEUR } from '@/lib/planche';

const MIGRATIONS = join(__dirname, '../../../../supabase/migrations');
const migration0036 = () => {
  const f = readdirSync(MIGRATIONS).find((x) => x.startsWith('20261212000036'));
  return readFileSync(join(MIGRATIONS, f!), 'utf8');
};

/** Comme la valeur par défaut de `clients.code` : MKT- + 8 hexadécimaux en majuscules. */
const codeDeFiche = () => `MKT-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;

describe('codes des étiquettes du stock', () => {
  it('même format que la contrainte de la base', () => {
    const sql = migration0036();
    const contrainte = sql.match(/code ~ '(\^MKT-[^']+)'\)/)?.[1];
    expect(contrainte).toBe(FORMAT_CODE_STOCK.source);
  });

  it('ne croise jamais un code donné à une fiche à sa création', () => {
    for (let i = 0; i < 5000; i++) expect(estCodeStock(codeDeFiche())).toBe(false);
    // Et la base réserve ce format aux étiquettes (déclencheur de 0036).
    expect(migration0036()).toContain(`new.code ~ '^MKT-[G-Z]'`);
  });

  it('se lit au scanner ou à la main : espaces, minuscules, texte autour', () => {
    expect(lireCodeEtiquette(' mkt-g4kp 7rxa ')).toBe('MKT-G4KP7RXA');
    expect(lireCodeEtiquette('Code : MKT-HACD3469')).toBe('MKT-HACD3469');
    expect(lireCodeEtiquette(null)).toBe('');
  });

  it('message clair pour une saisie à reprendre', () => {
    expect(erreurCodeEtiquette('MKT-G4KP7RXA')).toBeNull();
    expect(erreurCodeEtiquette('')).toMatch(/Scannez/);
    expect(erreurCodeEtiquette('G4KP7RXA')).toMatch(/MKT-/);
    expect(erreurCodeEtiquette('MKT-0A1B2C3D')).toMatch(/fiche/);
    // Caractères qu'on confond (O, I, 1, 0, S…) : absents des codes du stock.
    expect(erreurCodeEtiquette('MKT-GO1SAAAA')).toMatch(/illisible/);
    expect(erreurCodeEtiquette('MKT-G4KP7RX')).toMatch(/illisible/);
  });
});

describe('lots', () => {
  it('quantité dans les bornes', () => {
    expect(lireQuantite('540', MAX_LOT_GERANT)).toEqual({ quantite: 540 });
    expect(lireQuantite('1 080', MAX_LOT_GERANT)).toEqual({ quantite: 1080 });
    expect(lireQuantite('0', MAX_LOT_GERANT)).toHaveProperty('error');
    expect(lireQuantite('2,5', MAX_LOT_GERANT)).toHaveProperty('error');
    const trop = lireQuantite('5001', MAX_LOT_GERANT);
    expect('error' in trop && trop.error).toMatch(/^5\s000 étiquettes au plus par lot\.$/);
  });

  it('plafonds identiques à ceux de la base', () => {
    const sql = migration0036();
    expect(sql).toContain('p_quantite > 10000');
    expect(sql).toContain('p_quantite > 5000');
    expect(sql).toContain('v_libre + p_quantite > 20000');
  });

  it('un lot se nomme par son numéro, et son libellé', () => {
    expect(nomLot({ numero: 12, libelle: null })).toBe('Lot 12');
    expect(nomLot({ numero: 3, libelle: 'Nsam' })).toBe('Lot 3 · Nsam');
  });
});

describe('planche d’un lot, par tranches de 20 m²', () => {
  const parTranche = disposition(FORMAT_IMPRIMEUR).parPage * PAGES_PAR_TRANCHE;

  it('1 080 étiquettes par tranche au format de l’imprimeur', () => {
    expect(parTranche).toBe(1080);
  });

  it('découpe sans trou ni recouvrement', () => {
    expect(tranches(2500, parTranche)).toEqual([
      { numero: 1, de: 1, a: 1080 },
      { numero: 2, de: 1081, a: 2160 },
      { numero: 3, de: 2161, a: 2500 },
    ]);
    expect(tranches(54, parTranche)).toEqual([{ numero: 1, de: 1, a: 54 }]);
    expect(tranches(0, parTranche)).toEqual([]);
  });

  it('tranche demandée par l’adresse, sinon la première', () => {
    const liste = tranches(2500, parTranche);
    expect(trancheDemandee(liste, '2')?.de).toBe(1081);
    expect(trancheDemandee(liste, '9')?.numero).toBe(1);
    expect(trancheDemandee(liste, undefined)?.numero).toBe(1);
    expect(trancheDemandee([], '1')).toBeNull();
  });
});
