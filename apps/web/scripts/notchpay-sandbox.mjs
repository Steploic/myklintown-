#!/usr/bin/env node
// Essai des VIREMENTS Notch Pay en sandbox (clés de test seulement) : affiche
// les réponses brutes de Notch Pay, pour vérifier que les champs attendus par
// lib/paiement/fournisseur.ts sont bien ceux que l'API renvoie.
//
//   NOTCHPAY_PUBLIC_KEY=pk_test.… NOTCHPAY_PRIVATE_KEY=sk_test.… \
//     node scripts/notchpay-sandbox.mjs 6XXXXXXXX [cm.mtn|cm.orange] [montant]
//
// Refuse toute clé réelle : aucun argent réel ne peut partir d'ici.

const [, , numero, canal = 'cm.mtn', montantSaisi = '100'] = process.argv;
const pk = process.env.NOTCHPAY_PUBLIC_KEY ?? '';
const sk = process.env.NOTCHPAY_PRIVATE_KEY ?? '';
const test = (c) => /_test[._]/.test(c);

if (!test(pk) || !test(sk)) {
  console.error('Clés de TEST exigées (pk_test… et sk_test…) dans NOTCHPAY_PUBLIC_KEY et NOTCHPAY_PRIVATE_KEY.');
  process.exit(1);
}
const local = String(numero ?? '').replace(/\D/g, '').replace(/^(00)?237/, '');
if (!/^6\d{8}$/.test(local) || !['cm.mtn', 'cm.orange'].includes(canal)) {
  console.error('Usage : node scripts/notchpay-sandbox.mjs 6XXXXXXXX [cm.mtn|cm.orange] [montant]');
  process.exit(1);
}
const telephone = `+237${local}`;
const montant = Number(montantSaisi);

async function appel(methode, chemin, corps) {
  const r = await fetch(`https://api.notchpay.co${chemin}`, {
    method: methode,
    headers: { Authorization: pk, 'X-Grant': sk, Accept: 'application/json', ...(corps ? { 'Content-Type': 'application/json' } : {}) },
    body: corps ? JSON.stringify(corps) : undefined,
    signal: AbortSignal.timeout(25_000),
  });
  const json = await r.json().catch(() => null);
  console.log(`\n${methode} ${chemin} → ${r.status}\n${JSON.stringify(json, null, 2)}`);
  return json;
}

const reference = `MKVSANDBOX${Date.now()}`;
const b = await appel('POST', '/recipients', {
  name: 'Essai MyKlinTown',
  phone: telephone,
  account_number: telephone,
  channel: canal,
  country: 'CM',
  description: 'Essai sandbox MyKlinTown',
});
const id = b?.beneficiary?.id ?? b?.recipient?.id ?? b?.data?.id;
if (!id) {
  console.error('\nPas d’identifiant de bénéficiaire (beneficiary.id) : adapter idBeneficiaire() dans lib/paiement/fournisseur.ts.');
  process.exit(2);
}
const t = await appel('POST', '/transfers', {
  amount: montant,
  currency: 'XAF',
  description: 'Essai sandbox MyKlinTown',
  reference,
  channel: canal,
  recipient: id,
  beneficiary: id,
});
const ref = t?.transfer?.reference;
if (!ref) {
  console.error('\nPas de transfer.reference : adapter notchPay.virer() dans lib/paiement/fournisseur.ts.');
  process.exit(2);
}
await new Promise((r) => setTimeout(r, 5_000));
await appel('GET', `/transfers/${encodeURIComponent(ref)}`);
console.log(`\nÀ vérifier : transfer.status (attendu : pending, sent, complete, failed…), et que notre référence ${reference} apparaît (trxref ?).`);
