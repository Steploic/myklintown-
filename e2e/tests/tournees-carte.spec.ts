/**
 * Planifier une tournée sur la carte (migration 20261130000032) : le gérant
 * choisit ses clients par un secteur tracé et par quartier, puis planifie.
 * Les clients de la mise en place : « Famille Scan » (Nsam, avec position),
 * « Famille Retard » (avec position, sans quartier), « Foyer Lien » (sans
 * position ni quartier : jamais choisi ici).
 */
import { iso } from '../../apps/web/tests/support/fixtures';
import { expect, pasDeDebordement, session, test } from './base';

test.describe('tournée choisie sur la carte', () => {
  test.use({ storageState: session('precoA') });

  test('tracer un secteur, ajouter un quartier, planifier : seuls ces clients ont un passage', async ({ page }) => {
    await page.goto('/precollecteur/tournees');
    await page.getByText('Sur la carte', { exact: true }).click();
    const carte = page.locator('.leaflet-container');
    await expect(carte).toBeVisible();
    await expect(page.getByText('Aucun client choisi')).toBeVisible();

    // La carte est cadrée sur les clients qui ont une position ; deux crans de
    // recul les rassemblent au centre, qu'un secteur central couvre alors.
    for (let i = 0; i < 2; i++) {
      await page.locator('.leaflet-control-zoom-out').click();
      await page.waitForTimeout(400);
    }
    await page.getByRole('button', { name: 'Tracer un secteur' }).click();
    const boite = (await carte.boundingBox())!;
    const [l, h] = [boite.width, boite.height];
    for (const [x, y] of [[l * 0.2, h * 0.2], [l * 0.8, h * 0.2], [l * 0.8, h * 0.8], [l * 0.2, h * 0.8]]) {
      await carte.click({ position: { x, y } });
    }
    await expect(page.getByText(/\(4 points, trois au moins\)/)).toBeVisible();
    await page.getByRole('button', { name: /^Ajouter \d+ clients?$/ }).click();
    await expect(page.getByText(/^\d+ clients? choisis?/)).toBeVisible();

    // Le quartier de « Famille Scan » en entier (fiches sans position comprises).
    const nsam = page.getByRole('group', { name: 'Quartiers' }).getByRole('button', { name: /^Nsam/ });
    if ((await nsam.getAttribute('aria-pressed')) !== 'true') await nsam.click();
    await expect(nsam).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Voir la liste' }).click();
    await expect(page.getByRole('checkbox', { name: /Famille Scan/ })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Famille Retard/ })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Foyer Lien/ })).toHaveCount(0);

    // Demain : la tournée ne gêne pas celles du jour des autres tests.
    await page.getByLabel('Date').fill(iso(1));
    await page.getByRole('button', { name: 'Planifier' }).click();
    await expect(page).toHaveURL(/\/precollecteur\/tournees\/[0-9a-f-]+$/);
    await expect(page.getByText(/Quartiers? .*Nsam|Choix sur la carte/).first()).toBeVisible();
    await expect(page.locator('li', { hasText: 'Famille Scan' }).first()).toBeVisible();
    await expect(page.locator('li', { hasText: 'Famille Retard' }).first()).toBeVisible();
    await expect(page.locator('li', { hasText: 'Foyer Lien' })).toHaveCount(0);

    // L'historique dit comment les clients ont été choisis.
    await page.goto('/precollecteur/tournees');
    await expect(page.getByText(/Quartiers? .*Nsam|Choix sur la carte/).first()).toBeVisible();
  });

  test('sans client choisi, la planification est refusée avec la raison', async ({ page }) => {
    await page.goto('/precollecteur/tournees');
    await page.getByText('Sur la carte', { exact: true }).click();
    await expect(page.getByText('Aucun client choisi')).toBeVisible();
    await page.getByRole('button', { name: 'Planifier' }).click();
    await expect(page.getByText(/Choisissez au moins un client sur la carte/)).toBeVisible();
    await expect(page).toHaveURL(/\/precollecteur\/tournees$/);
  });

  test.describe('téléphone (375 px)', () => {
    test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

    test('le choix sur la carte tient dans l’écran', async ({ page }) => {
      await page.goto('/precollecteur/tournees');
      await page.getByText('Sur la carte', { exact: true }).click();
      await expect(page.locator('.leaflet-container')).toBeVisible();
      await expect(page.getByRole('group', { name: 'Quartiers' })).toBeVisible();
      await pasDeDebordement(page);
      const boite = (await page.locator('.leaflet-container').boundingBox())!;
      expect(boite.width).toBeLessThanOrEqual(375);
      expect(boite.width).toBeGreaterThan(280);
    });
  });
});

test.describe('« Carte & zones » : un seul menu', () => {
  test.use({ storageState: session('precoA') });

  test('l’ancienne adresse des zones mène à l’onglet, et les deux onglets répondent', async ({ page }) => {
    await page.goto('/precollecteur/zones');
    await expect(page).toHaveURL(/\/precollecteur\/carte\?vue=zones$/);
    await expect(page.getByRole('heading', { name: 'Mes zones' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dessiner une zone' })).toBeVisible();
    const onglets = page.getByRole('navigation', { name: 'Onglets de la carte' });
    await onglets.getByRole('link', { name: 'Clients' }).click();
    await expect(page).toHaveURL(/\/precollecteur\/carte$/);
    await expect(page.getByRole('heading', { name: 'Carte des clients' })).toBeVisible();
    // Un seul lien dans le menu, plus de « Mes zones » à côté de « Carte ».
    const menu = page.getByRole('navigation', { name: 'Navigation principale' });
    await expect(menu.getByRole('link', { name: 'Carte & zones' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Mes zones' })).toHaveCount(0);
  });
});
