#!/usr/bin/env node
/**
 * Essai de bout en bout, sur une base JETABLE (.github/workflows/essai-sauvegarde.yml).
 *
 *   node essai.mjs preparer  <témoin.json>   avant la sauvegarde : un compte, trois fichiers
 *   node essai.mjs controler <témoin.json>   après la restauration : les retrouve-t-on ?
 *
 * Variables : SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_ANON_KEY (base locale).
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [mode, temoin] = process.argv.slice(2);
const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: cle, SUPABASE_ANON_KEY: anon } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url ?? '')) throw new Error('Essai réservé à une base locale.');

const service = { apikey: cle, authorization: `Bearer ${cle}` };
const json = { 'content-type': 'application/json' };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const objet = (f) => `${url}/storage/v1/object/${f.seau}/${f.chemin.split('/').map(encodeURIComponent).join('/')}`;
const connexion = (email, password) =>
  fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, ...json }, body: JSON.stringify({ email, password }) });

if (mode === 'preparer') {
  const compte = { email: `essai-${Date.now()}@exemple.test`, motDePasse: `Essai-${randomBytes(8).toString('hex')}` };
  const r = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: { ...service, ...json },
    body: JSON.stringify({ email: compte.email, password: compte.motDePasse, email_confirm: true, user_metadata: { nom_complet: 'Essai de sauvegarde', role: 'citoyen' } }),
  });
  assert.equal(r.status, 200, `création du compte : ${r.status}`);
  const fichiers = [
    { seau: 'logos', chemin: 'essai/logo.png', type: 'image/png', taille: 2_000 },
    { seau: 'dossiers', chemin: 'essai/sous-dossier/permis environnemental (1).pdf', type: 'application/pdf', taille: 300_000 },
    { seau: 'identites', chemin: 'essai/recto.jpg', type: 'image/jpeg', taille: 90_000 },
  ];
  for (const f of fichiers) {
    const contenu = randomBytes(f.taille);
    f.sha256 = sha(contenu);
    const e = await fetch(objet(f), { method: 'POST', headers: { ...service, 'content-type': f.type }, body: contenu });
    assert.equal(e.status, 200, `envoi dans ${f.seau} : ${e.status} ${await e.text()}`);
  }
  writeFileSync(temoin, JSON.stringify({ compte, fichiers }));
  console.log('Témoins posés : 1 compte, 3 fichiers.');
} else if (mode === 'controler') {
  const { compte, fichiers } = JSON.parse(readFileSync(temoin, 'utf8'));
  const c = await connexion(compte.email, compte.motDePasse);
  assert.equal(c.status, 200, `le compte ne se connecte plus : ${c.status}`);
  const { access_token: jeton } = await c.json();
  console.log('ok   le compte se connecte avec son ancien mot de passe');

  for (const f of fichiers) {
    const r = await fetch(objet(f), { headers: service });
    assert.equal(sha(Buffer.from(await r.arrayBuffer())), f.sha256, `fichier de ${f.seau} différent`);
    assert.equal(r.headers.get('content-type'), f.type, `type du fichier de ${f.seau}`);
  }
  console.log('ok   les fichiers sont identiques, avec leur type');

  // Les règles d'accès : un abonné ne lit ni une pièce d'identité, ni un dossier.
  for (const f of fichiers.filter((x) => x.seau !== 'logos')) {
    const r = await fetch(objet(f), { headers: { apikey: anon, authorization: `Bearer ${jeton}` } });
    assert.ok(r.status >= 400, `un abonné lit un fichier de ${f.seau}`);
  }
  console.log('ok   un abonné ne lit ni une pièce d’identité, ni un dossier');

  // Le déclencheur d'inscription : un nouveau compte reçoit son profil.
  const email = `nouveau-${Date.now()}@exemple.test`;
  const n = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: { ...service, ...json },
    body: JSON.stringify({ email, password: 'Nouveau-123456', email_confirm: true, user_metadata: { nom_complet: 'Après restauration', role: 'citoyen' } }),
  });
  const { id } = await n.json();
  const p = await (await fetch(`${url}/rest/v1/profiles?select=role,nom_complet&id=eq.${id}`, { headers: service })).json();
  assert.deepEqual(p, [{ role: 'citoyen', nom_complet: 'Après restauration' }], 'le profil n’est pas créé à l’inscription');
  console.log('ok   une nouvelle inscription crée son profil');
} else {
  throw new Error('Usage : node essai.mjs preparer|controler <témoin.json>');
}
