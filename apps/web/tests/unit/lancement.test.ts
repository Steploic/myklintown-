import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const RACINE = join(__dirname, '..', '..');

/** Lignes du site qui annoncent le lancement avec une année écrite en dur. */
function datesEnDur(): string[] {
  const trouvees: string[] = [];
  for (const dossier of ['app', 'components', 'lib']) {
    for (const f of readdirSync(join(RACINE, dossier), { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(f) || f === 'lancement.ts') continue;
      const lignes = readFileSync(join(RACINE, dossier, f), 'utf8').split('\n');
      lignes.forEach((l, i) => {
        if (/lancement officiel.{0,40}\b20\d\d\b/i.test(l)) trouvees.push(`${dossier}/${f}:${i + 1}`);
      });
    }
  }
  return trouvees;
}

describe('date de lancement', () => {
  it('n’est écrite qu’à un seul endroit (lib/lancement.ts)', () => {
    expect(datesEnDur()).toEqual([]);
  });
});
