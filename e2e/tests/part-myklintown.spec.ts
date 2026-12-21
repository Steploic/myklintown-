/**
 * Part de MyKlinTown (migration 20261221000038), de bout en bout : l'équipe
 * indique le numéro MTN de MyKlinTown ; le gérant voit sa part due (10 % de ses
 * paiements validés), compose le code prérempli et déclare son versement ;
 * l'équipe le confirme ; le précollecteur est à jour.
 *
 * Précollecteur B : ses versements et la fiche de ce test sont effacés avant
 * et après. Les numéros de MyKlinTown de la base de test aussi.
 */
import { CLE_SERVICE, clientServiceTest, compte, iso, supprimerClientsDeTest } from '../../apps/web/tests/support/fixtures';
import { etat, expect, RUN, session, test } from './base';

const FOYER = 'Foyer Part MyKlinTown';
const NOM_B = 'Test Concurrent B';
const IDENTIFIANT = `MP${RUN}V`;
const service = clientServiceTest;
const RAISON = 'Part de MyKlinTown : migration 20261221000038 et SUPABASE_SECRET_KEY du projet de test requises';

let migration = false;

async function nettoyer() {
  const B = await compte('precoB', 'precollecteur');
  const e = etat().precoB;
  await service().from('versements_part').delete().eq('entreprise_id', e);
  await service().from('moyens_myklintown').delete().in('operateur', ['mtn', 'orange']);
  await supprimerClientsDeTest(B.sb, e, { noms: [FOYER] });
  return { B, e };
}

test.describe('part de MyKlinTown', () => {
  test.describe.configure({ mode: 'serial' });
  const pret = () => migration && !!CLE_SERVICE && !process.env.E2E_BASE_URL;

  test.beforeAll(async () => {
    if (!CLE_SERVICE || process.env.E2E_BASE_URL) return;
    migration = !(await service().from('versements_part').select('id').limit(1)).error;
    if (!migration) return;
    const { B, e } = await nettoyer();
    // Un paiement en espèces validé aujourd'hui : 3 500 FCFA, soit 350 FCFA de part.
    const { data: c } = await B.sb.from('clients').insert({ entreprise_id: e, nom: FOYER, telephone: '677000888' }).select('id').single();
    const clientId = (c as { id: string }).id;
    const { data: f } = await B.sb
      .from('factures')
      .insert({ entreprise_id: e, client_id: clientId, montant_fcfa: 3500, periode_debut: iso(0), periode_fin: iso(29), echeance: iso(7) })
      .select('id')
      .single();
    await B.sb.from('paiements_clients').insert({
      facture_id: (f as { id: string }).id, entreprise_id: e, client_id: clientId, montant_fcfa: 3500, methode: 'especes',
    });
  });

  test.afterAll(async () => {
    if (!pret()) return;
    await nettoyer();
  });

  test.describe('équipe MyKlinTown', () => {
    test.use({ storageState: session('admin') });
    test('indique le numéro MTN de MyKlinTown et voit la part due de B', async ({ page }) => {
      test.skip(!pret() || !etat().adminPromu, RAISON);
      await page.goto('/dashboard/parts');
      await expect(page.getByRole('heading', { name: 'Parts MyKlinTown' })).toBeVisible();
      const champ = page.getByLabel('Code marchand ou numéro MTN MoMo');
      await champ.fill('677 00 88 99');
      await champ.locator('xpath=ancestor::form').getByRole('button', { name: 'Enregistrer' }).click();
      await expect(page.getByText(/Enregistré : les précollecteurs versent désormais sur ce moyen/)).toBeVisible();
      const ligne = page.locator('tr', { hasText: NOM_B });
      await expect(ligne.getByText('À verser cette semaine')).toBeVisible();
    });
  });

  test.describe('gérant', () => {
    test.use({ storageState: session('precoB') });
    test('voit sa part, compose le code et déclare son versement', async ({ page }) => {
      test.skip(!pret() || !etat().adminPromu, RAISON);
      await page.goto('/precollecteur/part-myklintown');
      await expect(page.getByRole('heading', { name: 'Part MyKlinTown' })).toBeVisible();
      await expect(page.getByText('Reste à verser')).toBeVisible();
      // Numéro MTN de MyKlinTown : le menu de l'opérateur, puis le numéro.
      await expect(page.getByRole('link', { name: /par MTN MoMo/ })).toHaveAttribute('href', 'tel:*126%23');
      await expect(page.getByText('Numéro : 677 00 88 99')).toBeVisible();
      await page.getByLabel(/Identifiant de transaction/).fill(IDENTIFIANT);
      await page.getByRole('button', { name: 'J’ai payé' }).click();
      await expect(page.getByText(/Versement déclaré\. MyKlinTown le confirme/)).toBeVisible();
      await page.reload();
      await expect(page.getByText('À confirmer par MyKlinTown')).toBeVisible();
    });
  });

  test.describe('confirmation', () => {
    test.use({ storageState: session('admin') });
    test('l’équipe confirme le versement : B est à jour', async ({ page }) => {
      test.skip(!pret() || !etat().adminPromu, RAISON);
      await page.goto('/dashboard/parts');
      // Le versement figure aussi dans « Derniers versements » : on vise la section à confirmer.
      const aConfirmer = page.locator('section', { hasText: 'Versements à confirmer' }).locator('li', { hasText: IDENTIFIANT });
      await expect(aConfirmer).toContainText(NOM_B);
      await aConfirmer.getByRole('button', { name: 'Confirmer' }).click();
      // La page redessinée n'a plus ce versement dans « à confirmer ».
      await expect(page.locator('li', { hasText: IDENTIFIANT }).getByRole('button', { name: 'Confirmer' })).toHaveCount(0);
      await expect(page.locator('tr', { hasText: NOM_B }).getByText('À jour')).toBeVisible();
    });
  });
});
