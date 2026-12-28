import { etat, expect, pasDeDebordement, session, test } from './base';

/** Observateur (migrations 20261228000041 et 42) : lire l'administration, sans rien modifier. */
const PAGES: [string, string][] = [
  ['/dashboard', 'Supervision de la précollecte'],
  ['/dashboard/indicateurs', 'Indicateurs du pilote'],
  ['/dashboard/zones', 'Zones de collecte'],
  ['/dashboard/precollecteurs', 'Précollecteurs'],
  ['/dashboard/paiements', 'Paiements'],
  ['/dashboard/parts', 'Parts MyKlinTown'],
  ['/dashboard/accompagnements', 'Accompagnement vers la conformité'],
  ['/dashboard/etiquettes', 'Étiquettes QR du stock'],
  ['/dashboard/incidents', 'Incidents signalés'],
];

test.describe('observateur', () => {
  test.use({ storageState: session('observateur') });

  test('lit chaque page, sans aucun formulaire ni bouton d’action', async ({ page }) => {
    test.skip(!etat().observateurPromu, 'Migration 20261228000041_role_observateur.sql non exécutée');
    for (const [chemin, titre] of PAGES) {
      await page.goto(chemin);
      await expect(page).toHaveURL(new RegExp(`${chemin}$`));
      await expect(page.getByRole('heading', { name: titre, level: 1 })).toBeVisible();
      await expect(page.locator('main form'), chemin).toHaveCount(0);
      await expect(page.locator('main').getByRole('button', { name: /Dessiner|Modifier|Supprimer|Enregistrer|Émettre|Confier|Valider|Refuser|Confirmer|Noter/ }), chemin).toHaveCount(0);
      await expect(page.getByText(/n’a pas pu être lue|Migration à jouer/), chemin).toHaveCount(0);
    }
    await page.goto('/dashboard/precollecteurs');
    await expect(page.getByText('Dossiers des précollecteurs')).toBeVisible();
    await expect(page.getByText(/CNI|Pièces d’identité/)).toHaveCount(0);
    expect((await page.request.get('/dashboard/export')).headers()['content-type']).toContain('text/csv');

    // Une zone s'ouvre, sans rien pouvoir y changer.
    await page.goto('/dashboard/zones');
    await expect(page.getByText(/^Zones \(\d+\)$/)).toBeVisible();

    // Les autres espaces le ramènent à la supervision.
    for (const chemin of ['/dashboard/acces', '/dashboard/documents', '/precollecteur']) {
      await page.goto(chemin);
      await expect(page).toHaveURL(/\/dashboard$/);
    }
  });

  test('sur téléphone, aucune page ne déborde', async ({ page }) => {
    test.skip(!etat().observateurPromu, 'Migration 20261228000041_role_observateur.sql non exécutée');
    await page.setViewportSize({ width: 375, height: 800 });
    for (const chemin of ['/dashboard', '/dashboard/precollecteurs', '/dashboard/parts', '/dashboard/zones']) {
      await page.goto(chemin);
      await pasDeDebordement(page);
    }
  });
});
