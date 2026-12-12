/**
 * Stock d'étiquettes QR imprimées à l'avance (migration 20261212000036), dans
 * un vrai navigateur : le gérant émet un lot et imprime des étiquettes sans nom
 * (10 × 15 cm), en colle une en créant une fiche ; l'agent inscrit un foyer au
 * portail ; le gérant retrouve la fiche « tarif à fixer ».
 */
import type { Page } from '@playwright/test';
import { CLE_SERVICE, clientServiceTest, compte, emailDe, identifiants, supprimerClientsDeTest } from '../../apps/web/tests/support/fixtures';
import { CONTACT } from '../../apps/web/lib/contact';
import { etat, expect, RUN, session, test } from './base';

const RAISON = 'Étiquettes du stock : migration 20261212000036 et SUPABASE_SECRET_KEY de la base de test requises';
const LIBELLE = `E2E ${RUN}`;
const FOYER_GERANT = 'Foyer Etiquette Gerant';
const FOYER_AGENT = 'Foyer Etiquette Portail';
const AGENT = 'Agent Etiquettes';
const FORMAT = /MKT-[GHJKMNPQRTUVWXY][ACDEFGHJKMNPQRTUVWXY34679]{7}/g;

/** L'agent se connecte par le formulaire (sa session n'est pas partagée entre les tests). */
async function connecterAgent(page: Page, suite: string) {
  await page.goto(`/login?next=${encodeURIComponent(suite)}`);
  await page.getByLabel('E-mail').fill(emailDe('employe'));
  await page.getByLabel('Mot de passe').fill(identifiants().motDePasse);
  await page.getByRole('button', { name: 'Se connecter' }).click();
}

test.describe('étiquettes du stock : imprimées sans nom, posées à l’inscription', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ storageState: session('precoA') });

  let pret = false;
  let dossierAvant = 'incomplet';
  let employeId = '';
  let codes: string[] = [];

  test.beforeAll(async () => {
    if (!CLE_SERVICE || !etat().migration0007) return;
    const A = await compte('precoA', 'precollecteur');
    if ((await A.sb.from('etiquettes_lots').select('id').limit(1)).error) return;
    const e = etat().precoA;
    const service = clientServiceTest();
    const { data } = await service.from('entreprises').select('dossier_statut').eq('id', e).single();
    dossierAvant = (data as { dossier_statut: string }).dossier_statut;
    // Émettre un lot : dossier validé par MyKlinTown.
    await service.from('entreprises').update({ dossier_statut: 'valide' }).eq('id', e);
    await supprimerClientsDeTest(A.sb, e, { noms: [FOYER_GERANT, FOYER_AGENT] });

    // Le compte « employe » devient l'agent de A le temps de ces tests.
    const E = await compte('employe', 'citoyen');
    const { data: relies } = await A.sb.from('employes').select('id').eq('entreprise_id', e).eq('user_id', E.id);
    for (const r of (relies ?? []) as { id: string }[]) await A.sb.rpc('retirer_acces_employe', { p_employe: r.id });
    await A.sb.from('employes').delete().eq('entreprise_id', e).eq('nom', AGENT);
    const emp = await A.sb.from('employes').insert({ entreprise_id: e, nom: AGENT, fonction: 'collecteur' }).select('id').single();
    employeId = (emp.data as { id: string }).id;
    const invitation = await A.sb.rpc('creer_invitation_employe', { p_employe: employeId });
    const r = await E.sb.rpc('rejoindre_entreprise', { p_code: invitation.data as string });
    if (r.error) throw new Error(`L’agent ne rejoint pas A : ${r.error.message}`);
    pret = true;
  });

  test.afterAll(async () => {
    if (!pret) return;
    const A = await compte('precoA', 'precollecteur');
    const e = etat().precoA;
    await A.sb.rpc('retirer_acces_employe', { p_employe: employeId });
    await A.sb.from('employes').delete().eq('id', employeId);
    await supprimerClientsDeTest(A.sb, e, { noms: [FOYER_GERANT, FOYER_AGENT] });
    await clientServiceTest().from('entreprises').update({ dossier_statut: dossierAvant }).eq('id', e);
  });

  test('le gérant émet un lot et imprime des étiquettes sans nom, au format de l’imprimeur', async ({ page }) => {
    test.skip(!pret, RAISON);
    await page.goto('/precollecteur/clients');
    await page.getByRole('link', { name: /Étiquettes du stock/ }).click();
    await expect(page).toHaveURL(/\/precollecteur\/etiquettes$/);
    await page.getByLabel('Nombre *').fill('3');
    await page.getByLabel('Libellé (facultatif)').fill(LIBELLE);
    await page.getByRole('button', { name: 'Émettre le lot' }).click();
    await expect(page.getByText(/3 étiquettes émises/)).toBeVisible();

    const lot = page.locator('li', { hasText: LIBELLE });
    await expect(lot).toContainText('3 libres');
    await lot.getByRole('link', { name: /Planche/ }).click();
    await expect(page).toHaveURL(/\/precollecteur\/etiquettes\/[0-9a-f-]{36}\/planche$/);

    const etiquettes = page.locator('.planche-page article');
    await expect(etiquettes).toHaveCount(3);
    const textes = await etiquettes.allInnerTexts();
    codes = textes.flatMap((t) => t.match(FORMAT) ?? []);
    expect(new Set(codes).size).toBe(3);
    for (const t of textes) {
      expect(t).toContain('Contact MyKlinTown');
      expect(t).toContain(CONTACT.whatsapp);
      expect(t).toContain(CONTACT.email);
      // Ni le précollecteur, ni un abonné.
      expect(t).not.toContain('Collecte assurée par');
      expect(t).not.toContain('Test Propreté A');
    }

    await page.emulateMedia({ media: 'print' });
    const mm = (px: number) => Math.round((px / 96) * 25.4);
    const r = await etiquettes.first().evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
    expect([mm(r.width), mm(r.height)]).toEqual([100, 150]);
    // Joints au rapport Playwright (artefact de la CI) : l'étiquette générique telle qu'imprimée.
    await test.info().attach('etiquette-generique.png', { body: await etiquettes.first().screenshot(), contentType: 'image/png' });
    await test.info().attach('planche-generique.pdf', {
      body: await page.pdf({ preferCSSPageSize: true, printBackground: true }),
      contentType: 'application/pdf',
    });
  });

  test('le gérant colle une étiquette du stock en créant la fiche', async ({ page }) => {
    test.skip(!pret || codes.length < 3, RAISON);
    await page.goto('/precollecteur/clients/nouveau');
    await page.getByLabel('Nom de l’abonné (personne ou structure) *').fill(FOYER_GERANT);
    await page.getByLabel('Téléphone').fill('677 55 66 01');
    await page.getByLabel('Montant de chaque facture (FCFA) *').fill('3000');
    await page.getByLabel('Étiquette du stock').fill(codes[0]!.toLowerCase());
    await page.getByLabel(/Émettre la première facture maintenant/).uncheck();
    await page.getByRole('button', { name: 'Enregistrer le client' }).click();
    await expect(page).toHaveURL(/\/precollecteur\/clients\/[0-9a-f-]{36}\?cree=1/);
    await expect(page.getByText(codes[0]!, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Étiquette du stock \(lot \d+\), posée le/)).toBeVisible();
  });

  test('l’agent inscrit un foyer au portail ; une étiquette ne sert qu’une fois', async ({ browser }) => {
    test.skip(!pret || codes.length < 3, RAISON);
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await connecterAgent(page, '/employe/inscrire');
    await expect(page).toHaveURL(/\/employe\/inscrire/);
    await page.getByLabel('Étiquette du stock *').fill(codes[1]!);
    await page.getByLabel('Nom du foyer (personne ou structure) *').fill(FOYER_AGENT);
    await page.getByLabel('Téléphone *').fill('677556602');
    await page.getByLabel('Quartier').fill('Nsam');
    await page.getByRole('button', { name: 'Inscrire le foyer' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Foyer inscrit avec l’étiquette ${codes[1]}` })).toBeVisible();
    // Formulaire vide pour le foyer suivant.
    await expect(page.getByLabel('Étiquette du stock *')).toHaveValue('');

    // La même étiquette, une seconde fois : refusée.
    await page.getByLabel('Étiquette du stock *').fill(codes[1]!);
    await page.getByLabel('Nom du foyer (personne ou structure) *').fill('Foyer en double');
    await page.getByLabel('Téléphone *').fill('677556603');
    await page.getByRole('button', { name: 'Inscrire le foyer' }).click();
    await expect(page.getByText(/déjà posée chez un abonné/)).toBeVisible();
    await ctx.close();
  });

  test('le gérant retrouve la fiche du portail, tarif à fixer', async ({ page }) => {
    test.skip(!pret || codes.length < 3, RAISON);
    await page.goto('/precollecteur/clients?filtre=tarif');
    await page.getByRole('link', { name: FOYER_AGENT }).first().click();
    await expect(page.getByRole('heading', { name: /Inscrit au portail : tarif à fixer/ })).toBeVisible();
    await expect(page.getByText(new RegExp(`Foyer inscrit par ${AGENT} le`))).toBeVisible();
  });
});
