/**
 * Paiement direct au précollecteur (migration 20261217000037), de bout en bout :
 * le gérant indique son code marchand MTN et son numéro Orange (un numéro n'est
 * jamais pris pour un code marchand, ni l'inverse) ; l'abonné, par
 * le lien de paiement (sans compte), trouve le code USSD prérempli et déclare
 * « J'ai payé » avec l'identifiant du SMS ; le gérant valide ; la facture est
 * réglée. Aucun argent ne passe par MyKlinTown, aucun fournisseur n'est appelé.
 *
 * Précollecteur B : le test de l'ancien paiement en ligne utilise A, qui doit
 * rester sans moyen d'encaissement.
 */
import { CLE_SERVICE, clientServiceTest, compte, iso, plans, supprimerClientsDeTest } from '../../apps/web/tests/support/fixtures';
import { etat, expect, RUN, session, test } from './base';

const FOYER = 'Foyer Paiement Direct';
const TELEPHONE = '677000777';
const IDENTIFIANT = `MP${RUN}`;
const service = clientServiceTest;
const RAISON =
  'Paiement direct : migration 20261217000037 et SUPABASE_SECRET_KEY du projet de test (apps/web/.env.test.local) requises';

let migration = false;
let urlLien = '';

test.describe('paiement direct au précollecteur', () => {
  test.describe.configure({ mode: 'serial' });
  const pret = () => migration && !!CLE_SERVICE && !process.env.E2E_BASE_URL;

  test.beforeAll(async () => {
    if (!CLE_SERVICE || process.env.E2E_BASE_URL) return;
    migration = !(await service().from('moyens_encaissement').select('entreprise_id').limit(1)).error;
    if (!migration) return;
    const B = await compte('precoB', 'precollecteur');
    const e = etat().precoB;
    // Point de départ : aucun moyen d'encaissement, une fiche neuve et sa facture de 3 500 FCFA.
    await service().from('moyens_encaissement').delete().eq('entreprise_id', e);
    await supprimerClientsDeTest(B.sb, e, { noms: [FOYER] });
    const [plan] = await plans(B.sb);
    const { data } = await B.sb.from('clients').insert({ entreprise_id: e, nom: FOYER, telephone: TELEPHONE, plan_id: plan!.id }).select('id').single();
    await B.sb.from('factures').insert({
      entreprise_id: e, client_id: (data as { id: string }).id, montant_fcfa: 3500,
      periode_debut: iso(0), periode_fin: iso(29), echeance: iso(7),
    });
  });

  test.afterAll(async () => {
    if (!pret()) return;
    const B = await compte('precoB', 'precollecteur');
    const e = etat().precoB;
    await supprimerClientsDeTest(B.sb, e, { noms: [FOYER] });
    await service().from('moyens_encaissement').delete().eq('entreprise_id', e);
  });

  test.describe('gérant', () => {
    test.use({ storageState: session('precoB') });

    test('indique son code marchand MTN et son numéro Orange', async ({ page }) => {
      test.skip(!pret(), RAISON);
      await page.goto('/precollecteur/facturation');
      await page.getByRole('link', { name: 'Indiquer mes moyens de paiement' }).click();
      await expect(page).toHaveURL(/\/precollecteur\/moyens-paiement$/);

      const mtn = page.locator('section', { hasText: 'MTN Mobile Money' });
      // « Numéro » est coché d'avance : un code tapé tel quel est refusé, avec quoi choisir. La saisie reste.
      await expect(mtn.getByRole('radio', { name: 'Numéro Mobile Money' })).toBeChecked();
      await mtn.getByLabel('Code marchand ou numéro').fill('123 456');
      await mtn.getByRole('button', { name: 'Enregistrer' }).click();
      await expect(mtn.getByRole('alert')).toContainText('choisissez « Code marchand »');
      await expect(mtn.getByLabel('Code marchand ou numéro')).toHaveValue('123 456');
      await mtn.getByRole('radio', { name: 'Code marchand' }).check();
      await mtn.getByRole('button', { name: 'Enregistrer' }).click();
      await expect(page.getByText(/Enregistré : vos abonnés voient ce moyen de paiement/)).toBeVisible();
      await expect(page.getByText('*126*4*123456*1000#')).toBeVisible();

      const orange = page.locator('section', { hasText: 'Orange Money' });
      // Un numéro de téléphone tapé comme code marchand est refusé : rien n'est enregistré.
      await expect(orange.getByRole('radio', { name: 'Numéro Mobile Money' })).toBeChecked();
      await orange.getByRole('radio', { name: 'Code marchand' }).check();
      await orange.getByLabel('Code marchand ou numéro').fill('699 00 11 22');
      await orange.getByLabel('Nom affiché au payeur').fill('Concurrent B');
      await orange.getByRole('button', { name: 'Enregistrer' }).click();
      await expect(orange.getByRole('alert')).toContainText('C’est un numéro de téléphone');
      await expect(orange.getByRole('button', { name: /Retirer Orange Money/ })).toHaveCount(0);
      await orange.getByRole('radio', { name: 'Numéro Mobile Money' }).check();
      await orange.getByRole('button', { name: 'Enregistrer' }).click();
      await expect(orange.getByText(/Enregistré : vos abonnés voient ce moyen de paiement/)).toBeVisible();
      await expect(orange.getByRole('button', { name: /Retirer Orange Money/ })).toBeVisible();

      // Le lien de paiement s'ouvre, sans paiement en ligne.
      await page.goto(`/precollecteur/clients?q=${encodeURIComponent(FOYER)}`);
      await page.getByRole('link', { name: FOYER }).first().click();
      await page.getByRole('button', { name: 'Lien de paiement' }).click();
      const bloc = page.locator('div', { hasText: 'Lien de paiement prêt' }).last();
      await expect(bloc.getByRole('link', { name: 'Envoyer par WhatsApp' })).toHaveAttribute('href', /wa\.me\/237677000777\?text=/);
      urlLien = (await bloc.locator('p').nth(1).innerText()).trim();
      expect(urlLien).toMatch(/\/payer\/[0-9a-f]{32}$/);
    });

    test('l’abonné paie par le code prérempli et déclare « J’ai payé », sans compte', async ({ browser }) => {
      test.skip(!pret() || !urlLien, RAISON);
      const anonyme = await browser.newContext();
      const p = await anonyme.newPage();
      await p.goto(new URL(urlLien).pathname);
      await expect(p.getByRole('heading', { name: 'Payer ma facture' })).toBeVisible();
      // MTN : le paiement marchand complet ; # écrit %23 dans le lien.
      await expect(p.getByRole('link', { name: /par MTN MoMo/ })).toHaveAttribute('href', 'tel:*126*4*123456*3500%23');
      await expect(p.getByTestId('code-mtn')).toHaveText('*126*4*123456*3500#');
      // Orange, simple numéro : le menu, puis le numéro et le montant.
      await expect(p.getByRole('link', { name: /par Orange Money/ })).toHaveAttribute('href', 'tel:%23150%23');
      await expect(p.getByText('Numéro : 699 00 11 22')).toBeVisible();

      await p.getByLabel(/Identifiant de transaction/).fill('12');
      await p.getByRole('button', { name: 'J’ai payé' }).click();
      await expect(p.getByText(/Recopiez l’identifiant de transaction/)).toBeVisible();

      await p.getByLabel(/Identifiant de transaction/).fill(` ${IDENTIFIANT.toLowerCase()} `);
      await p.getByRole('button', { name: 'J’ai payé' }).click();
      await expect(p.getByText(/Paiement déclaré\. Votre précollecteur le valide/)).toBeVisible();
      await p.reload();
      await expect(p.getByRole('heading', { name: 'Paiement en attente de validation' })).toBeVisible();
      await anonyme.close();
    });

    test('le gérant voit la déclaration, la valide : facture réglée', async ({ page, browser }) => {
      test.skip(!pret() || !urlLien, RAISON);
      await page.goto('/precollecteur/facturation');
      const aValider = page.locator('section', { hasText: 'Paiements à valider' });
      const ligne = aValider.locator('li', { hasText: FOYER });
      await expect(ligne.getByText(/déclaré par l’abonné · MTN Mobile Money/)).toBeVisible();
      await expect(ligne.getByText(IDENTIFIANT, { exact: true })).toBeVisible();
      await ligne.getByRole('button', { name: 'Valider' }).click();
      await expect(page.locator('li', { hasText: FOYER }).getByRole('button', { name: 'Valider' })).toHaveCount(0);

      const anonyme = await browser.newContext();
      const p = await anonyme.newPage();
      await p.goto(new URL(urlLien).pathname);
      await expect(p.getByRole('heading', { name: 'Facture réglée' })).toBeVisible();
      await anonyme.close();
    });
  });
});
