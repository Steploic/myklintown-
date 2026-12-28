import { etat, expect, pasDeDebordement, session, test } from './base';

/** Observateur (migration 20261228000041) : consulter l'activité, rien de plus. */
test.describe('observateur', () => {
  test.use({ storageState: session('observateur') });

  test('voit la supervision et les indicateurs, sans aucune action de gestion', async ({ page }) => {
    test.skip(!etat().observateurPromu, 'Migration 20261228000041_role_observateur.sql non exécutée');
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'Supervision de la précollecte' })).toBeVisible();
    await expect(page.getByText('Consultation').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Gérer les zones' })).toHaveCount(0);
    const menu = page.getByRole('navigation', { name: 'Navigation principale' });
    await expect(menu.getByRole('link')).toHaveText(['Supervision', 'Indicateurs du pilote']);
    expect((await page.request.get('/dashboard/export')).headers()['content-type']).toContain('text/csv');

    await menu.getByRole('link', { name: 'Indicateurs du pilote' }).click();
    await expect(page.getByRole('heading', { name: 'Suivi mensuel' })).toBeVisible();

    // Les pages de gestion le ramènent à la supervision.
    for (const chemin of ['/dashboard/zones', '/dashboard/precollecteurs', '/dashboard/paiements', '/precollecteur']) {
      await page.goto(chemin);
      await expect(page).toHaveURL(/\/dashboard$/);
    }

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/dashboard');
    await pasDeDebordement(page);
  });
});
