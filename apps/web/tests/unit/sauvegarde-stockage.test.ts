// Copie des fichiers du stockage (supabase/sauvegarde/stockage.mjs), contre un
// faux Supabase : une coupure se réessaie, un fichier perdu se signale sans faire
// perdre les autres, et un fichier abîmé ne passe pas pour restauré.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, '../../../../supabase/sauvegarde/stockage.mjs');
type Objet = { contenu: Buffer; type?: string; cache?: string };

let dossier: string;
let serveur: Server;
let url: string;
let objets: Map<string, Objet>;
let pannes: Map<string, number>;
let alterer = false;

beforeEach(async () => {
  dossier = mkdtempSync(join(tmpdir(), 'mkt-sauvegarde-'));
  objets = new Map();
  pannes = new Map();
  alterer = false;
  serveur = createServer((req, res) => {
    const chemin = decodeURIComponent(req.url!.replace('/storage/v1/object/', ''));
    if (req.headers.apikey !== 'cle-secrete' || req.headers.authorization !== 'Bearer cle-secrete') return void res.writeHead(403).end();
    const reste = pannes.get(chemin) ?? 0;
    if (reste > 0) {
      pannes.set(chemin, reste - 1);
      return void res.writeHead(503).end();
    }
    if (req.method === 'POST') {
      const morceaux: Buffer[] = [];
      req.on('data', (m) => morceaux.push(m)).on('end', () => {
        if (req.headers['x-upsert'] !== 'true') return void res.writeHead(409).end();
        const contenu = Buffer.concat(morceaux);
        objets.set(chemin, { contenu: alterer ? contenu.subarray(1) : contenu, type: req.headers['content-type'], cache: req.headers['cache-control'] });
        res.writeHead(200).end('{}');
      });
      return;
    }
    const objet = objets.get(chemin);
    if (!objet) return void res.writeHead(404).end();
    res.writeHead(200).end(objet.contenu);
  });
  await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((ok) => serveur.close(ok));
  rmSync(dossier, { recursive: true, force: true });
});

function lancer(...args: string[]) {
  return new Promise<{ code: number | null; journal: string }>((ok) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], { env: { ...process.env, SUPABASE_URL: url, SUPABASE_SECRET_KEY: 'cle-secrete' } });
    let journal = '';
    p.stdout.on('data', (d) => (journal += d));
    p.stderr.on('data', (d) => (journal += d));
    p.on('close', (code) => ok({ code, journal }));
  });
}

const FICHIERS = [
  { seau: 'logos', chemin: 'e1/logo.png', type: 'image/png', cache: 'max-age=3600' },
  { seau: 'dossiers', chemin: 'e1/permis environnemental (1) – copie.pdf', type: 'application/pdf', cache: null },
  { seau: 'preuves', chemin: 'e1/a1/passage', type: null, cache: null },
];

function deposer() {
  FICHIERS.forEach((f, i) => objets.set(`${f.seau}/${f.chemin}`, { contenu: Buffer.from(`contenu ${i} é\0\r\n`.repeat(500 * (i + 1))) }));
  const liste = join(dossier, 'liste.ndjson');
  writeFileSync(liste, FICHIERS.map((f) => JSON.stringify(f)).join('\n') + '\n');
  return liste;
}

describe('sauvegarde des fichiers du stockage', () => {
  it('copie tout, malgré une panne passagère, puis restaure à l’identique', async () => {
    const liste = deposer();
    pannes.set('logos/e1/logo.png', 1);
    const copie = await lancer('copier', liste, join(dossier, 'fichiers'));
    expect(copie).toMatchObject({ code: 0, journal: expect.stringContaining('3 fichier(s) sur 3') });

    const origine = new Map(objets);
    objets.clear();
    expect((await lancer('restaurer', join(dossier, 'fichiers'))).code).toBe(0);
    expect([...objets.keys()].sort()).toEqual([...origine.keys()].sort());
    for (const [nom, o] of origine) expect(objets.get(nom)!.contenu.equals(o.contenu)).toBe(true);
    expect(objets.get('logos/e1/logo.png')).toMatchObject({ type: 'image/png', cache: 'max-age=3600' });
    expect(objets.get('preuves/e1/a1/passage')!.type).toBe('application/octet-stream');
  });

  it('garde les autres fichiers quand l’un manque, le signale, et ne nomme personne', async () => {
    const liste = deposer();
    objets.delete('preuves/e1/a1/passage');
    const { code, journal } = await lancer('copier', liste, join(dossier, 'fichiers'));
    expect(code).toBe(3);
    expect(journal).toContain('2 fichier(s) sur 3');
    expect(journal).toContain('seau preuves');
    expect(journal).not.toMatch(/e1|permis|passage/);
    const index = JSON.parse(readFileSync(join(dossier, 'fichiers', 'INDEX.json'), 'utf8'));
    expect(index.map((f: { manque?: string }) => Boolean(f.manque))).toEqual([false, false, true]);

    objets.clear();
    const retour = await lancer('restaurer', join(dossier, 'fichiers'));
    expect(retour).toMatchObject({ code: 0, journal: expect.stringContaining('1 manquai(en)t déjà') });
    expect(objets.size).toBe(2);
  });

  it('refuse un fichier abîmé dans l’archive', async () => {
    const liste = deposer();
    await lancer('copier', liste, join(dossier, 'fichiers'));
    writeFileSync(join(dossier, 'fichiers', '000002.pdf'), 'tronqué');
    const { code, journal } = await lancer('restaurer', join(dossier, 'fichiers'));
    expect(code).toBe(1);
    expect(journal).toContain('abîmé');
  });

  it('refuse un fichier que le nouveau projet n’a pas gardé à l’identique', async () => {
    const liste = deposer();
    await lancer('copier', liste, join(dossier, 'fichiers'));
    alterer = true;
    const { code, journal } = await lancer('restaurer', join(dossier, 'fichiers'));
    expect(code).toBe(1);
    expect(journal).toContain('différent après l');
  });
});
