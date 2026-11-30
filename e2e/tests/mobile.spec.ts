/**
 * Téléphone (Pixel 7) : chaque écran s'affiche sans défilement horizontal,
 * sans erreur, avec la barre d'onglets du bas.
 */
import { clientServiceTest, compte, emailDe, identifiants, iso, passagesFaitsDeTest, plans, type Compte } from '../../apps/web/tests/support/fixtures';
import { semaineEnCours } from '../../apps/web/lib/semaine';
import { etat, expect, pasDeDebordement, RUN, seConnecter, session, test } from './base';

const PUBLIQUES = ['/', '/login', '/signup', '/marque', '/legal', '/legal/charte', '/legal/contrat', '/legal/conditions-precollecteur', '/legal/charte-precollecteur', '/annuaire', '/annuaire?quartier=Nsam', '/acces-mairie', '/rejoindre'];
const PRECOLLECTEUR = [
  '/precollecteur',
  '/precollecteur/clients',
  '/precollecteur/clients/nouveau',
  '/precollecteur/clients/import',
  '/precollecteur/facturation',
  '/precollecteur/facturation?onglet=factures',
  '/precollecteur/facturation?onglet=paiements',
  '/precollecteur/carte',
  '/precollecteur/carte?vue=zones',
  '/precollecteur/demandes',
  '/precollecteur/tournees',
  '/precollecteur/flotte',
  '/precollecteur/incidents',
  '/precollecteur/incidents/nouveau',
  '/precollecteur/dossier',
  '/settings',
];
const MENAGE = ['/citoyen', '/citoyen/collectes', '/citoyen/factures', '/citoyen/qr-code', '/citoyen/signaler', '/citoyen/souscrire'];

test.describe('pages publiques', () => {
  for (const url of PUBLIQUES) {
    test(`${url}`, async ({ page }) => {
      await page.goto(url);
      await pasDeDebordement(page);
    });
  }
});

test.describe('précollecteur', () => {
  test.use({ storageState: session('precoA') });
  for (const url of PRECOLLECTEUR) {
    test(`${url}`, async ({ page }) => {
      await page.goto(url);
      await pasDeDebordement(page);
      await expect(page.getByRole('navigation', { name: 'Navigation rapide' })).toBeVisible();
    });
  }
  test('le menu latéral s’ouvre et mène à la flotte', async ({ page }) => {
    await page.goto('/precollecteur');
    await page.getByRole('button', { name: 'Ouvrir la navigation' }).click();
    await page.getByRole('link', { name: 'Flotte & équipe' }).click();
    await expect(page).toHaveURL(/\/precollecteur\/flotte/);
  });
  test('la fiche client tient sur l’écran', async ({ page }) => {
    await page.goto('/precollecteur/clients');
    await page.locator('a[href^="/precollecteur/clients/"]').filter({ hasText: 'Famille Scan' }).first().click();
    await expect(page.getByText('QR code de l’abonné')).toBeVisible();
    await pasDeDebordement(page);
  });
});

test.describe('ménage', () => {
  test.use({ storageState: session('souscripteur') });
  for (const url of MENAGE) {
    test(`${url}`, async ({ page }) => {
      await page.goto(url);
      await pasDeDebordement(page);
    });
  }
});

// Retour R9 : sur téléphone, « Déconnexion » refermait le menu avant l'envoi
// du formulaire — on restait connecté.
test.describe('déconnexion sur téléphone', () => {
  test('depuis le menu latéral', async ({ page }) => {
    await seConnecter(page, emailDe('deconnexion'), identifiants().motDePasse);
    await expect(page).toHaveURL(/\/citoyen/);
    // Une page enregistrée pour le terrain (service worker) : la déconnexion doit l'effacer.
    await page.evaluate(async () => {
      const cache = await caches.open('mkt-pages-11111111-1111-4111-8111-111111111111');
      await cache.put('/employe', new Response('page enregistrée'));
    });
    await page.getByRole('button', { name: 'Ouvrir la navigation' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Déconnexion' }).click();
    await expect(page).toHaveURL(/\/logout$/);
    await expect(page.getByRole('heading', { name: /À très bientôt/ })).toBeVisible();
    await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('mkt-pages-')).length)).toBe(0);
    // Retour à l'accueil sans clic.
    await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
    await page.goto('/citoyen');
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe('facturation sur téléphone', () => {
  test.use({ storageState: session('precoA') });
  test('les paiements s’affichent en cartes lisibles', async ({ page }) => {
    await page.goto('/precollecteur/facturation?onglet=paiements');
    await expect(page.locator('ul').getByText('Famille Scan').first()).toBeVisible();
    await expect(page.locator('table')).toBeHidden();
    await pasDeDebordement(page);
  });
});

test.describe('changer d’espace sur téléphone', () => {
  test.use({ storageState: session('admin') });
  test('depuis le menu latéral', async ({ page }) => {
    test.skip(!etat().adminPromu, `Compte administrateur de test non promu (${etat().adminEmail})`);
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'Ouvrir la navigation' }).click();
    const menu = page.getByRole('dialog');
    await menu.getByText('Changer d’espace').click();
    await menu.getByRole('link', { name: 'Espace Client' }).click();
    await expect(page).toHaveURL(/\/citoyen/);
    await pasDeDebordement(page);
  });
});

// Espace employé : c'est sur le téléphone que l'équipe s'en sert.
test.describe('espace employé sur téléphone', () => {
  test('les écrans de l’employé tiennent sur l’écran', async ({ page }, testInfo) => {
    test.skip(!etat().migration0007, 'Migration 20261005000007_espace_employe.sql non exécutée');
    const A = await compte('precoA', 'precollecteur');
    const E = await compte('employe', 'citoyen');
    const e = etat().precoA;
    // Compte employé libre (une fiche restée d'un essai interrompu est supprimée, ce qui le libère).
    await A.sb.from('employes').delete().eq('entreprise_id', e).eq('user_id', E.id);
    const { data: emp } = await A.sb.from('employes').insert({ entreprise_id: e, nom: 'Chauffeur Mobile', fonction: 'chauffeur' }).select('id').single();
    const empId = (emp as { id: string }).id;
    let tid = '';
    try {
      const { data: code } = await A.sb.rpc('creer_invitation_employe', { p_employe: empId });
      expect((await E.sb.rpc('rejoindre_entreprise', { p_code: code })).error).toBeNull();
      const { data: t } = await A.sb.from('tournees_precollecte').insert({ entreprise_id: e, date: iso(0), notes: 'mobile' }).select('id').single();
      tid = (t as { id: string }).id;
      await A.sb.from('tournee_equipe').insert({ tournee_id: tid, employe_id: empId, entreprise_id: e });
      await A.sb.from('collectes').insert({ entreprise_id: e, tournee_id: tid, client_id: etat().clientScan, date_prevue: iso(0) });

      await seConnecter(page, emailDe('employe'), identifiants().motDePasse);
      await expect(page).toHaveURL(/\/employe$/);
      await expect(page.getByRole('navigation', { name: 'Navigation rapide' })).toBeVisible();
      await pasDeDebordement(page);
      await page.screenshot({ path: testInfo.outputPath('employe-accueil.png'), fullPage: true });
      await page.goto(`/employe/tournees/${tid}`);
      await expect(page.getByText(/Équipe : Chauffeur Mobile/)).toBeVisible();
      await pasDeDebordement(page);
      await page.screenshot({ path: testInfo.outputPath('employe-tournee.png') });
      for (const url of ['/employe/historique', '/employe/incidents/nouveau']) {
        await page.goto(url);
        await pasDeDebordement(page);
      }
    } finally {
      if (tid) await A.sb.from('tournees_precollecte').delete().eq('id', tid);
      await A.sb.from('employes').delete().eq('id', empId);
    }
  });
});

// Retour de l'équipe (29/11/2026) : un abonné à 2 passages par semaine, déjà
// collecté une fois, ne doit plus avoir l'air d'en attendre deux. Sur un petit
// téléphone (375 px), le compte de la semaine se lit dans la tournée de
// l'agent, hors ligne compris, puis chez le gérant (tournée, fiche, liste).
test.describe('compte de la semaine sur un petit téléphone (375 px)', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({
    viewport: { width: 375, height: 812 },
    // Réseau coupé exprès : le navigateur le signale dans la console.
    erreursAttendues: /ERR_INTERNET_DISCONNECTED|Failed to fetch RSC payload/,
  });
  const nom = `Famille Semaine ${RUN}`;
  let A: Compte;
  let pret = false;
  let empId = '';
  let clientId = '';
  let tid = '';
  let autre = '';

  test.beforeAll(async () => {
    if (!etat().migration0007) return;
    A = await compte('precoA', 'precollecteur');
    const E = await compte('employe', 'citoyen');
    const e = etat().precoA;
    if ((await A.sb.rpc('passages_faits_semaine', { p_clients: [], p_lundi: semaineEnCours().lundi })).error) return;
    await A.sb.from('employes').delete().eq('entreprise_id', e).eq('user_id', E.id);
    const { data: emp } = await A.sb.from('employes').insert({ entreprise_id: e, nom: 'Agent Semaine', fonction: 'collecteur' }).select('id').single();
    empId = (emp as { id: string }).id;
    const { data: code } = await A.sb.rpc('creer_invitation_employe', { p_employe: empId });
    expect((await E.sb.rpc('rejoindre_entreprise', { p_code: code })).error).toBeNull();
    const plan = (await plans(A.sb))[0]!.id;
    const { data: c, error } = await A.sb
      .from('clients')
      .insert({ entreprise_id: e, nom, telephone: '677000375', plan_id: plan, passages_semaine: 2, quartier: 'Nsam' })
      .select('id')
      .single();
    expect(error).toBeNull();
    clientId = (c as { id: string }).id;
    // La tournée de l'agent, avec ce foyer à collecter.
    const { data: t } = await A.sb.from('tournees_precollecte').insert({ entreprise_id: e, date: iso(0), notes: 'semaine' }).select('id').single();
    tid = (t as { id: string }).id;
    await A.sb.from('tournee_equipe').insert({ tournee_id: tid, employe_id: empId, entreprise_id: e });
    await A.sb.from('collectes').insert({ entreprise_id: e, tournee_id: tid, client_id: clientId, date_prevue: iso(0) });
    // Déjà collecté cette semaine par une AUTRE équipe : l'agent ne lit pas ce passage.
    const { data: t2 } = await A.sb.from('tournees_precollecte').insert({ entreprise_id: e, date: iso(0), notes: 'semaine, autre équipe' }).select('id').single();
    autre = (t2 as { id: string }).id;
    await passagesFaitsDeTest([
      { entreprise_id: e, tournee_id: autre, client_id: clientId, date_prevue: iso(0), statut: 'realisee', realisee_at: new Date().toISOString() },
    ]);
    pret = true;
  });

  test.afterAll(async () => {
    // Passages faits : seule la clé du projet de test les efface (migration 0031).
    const service = clientServiceTest();
    const tournees = [tid, autre].filter(Boolean);
    if (tournees.length) await service.from('tournees_precollecte').delete().in('id', tournees);
    if (clientId) await service.from('clients').delete().eq('id', clientId);
    if (empId) await A.sb.from('employes').delete().eq('id', empId);
  });

  test('l’agent lit « 1 sur 2 », puis « Fait cette semaine » sans réseau', async ({ page, context }, testInfo) => {
    test.skip(!pret, 'Migration 20261130000034_passages_semaine.sql non exécutée');
    await seConnecter(page, emailDe('employe'), identifiants().motDePasse);
    await expect(page).toHaveURL(/\/employe$/);
    await page.goto(`/employe/tournees/${tid}`);
    const carte = page.locator('li', { hasText: nom });
    await expect(carte.getByTestId('compte-semaine')).toHaveText('1 sur 2 cette semaine');
    await pasDeDebordement(page);
    await testInfo.attach('agent-1-sur-2.png', { body: await page.screenshot(), contentType: 'image/png' });

    await context.setOffline(true);
    await expect(page.getByTestId('etat-reseau')).toContainText('Hors ligne');
    await carte.getByRole('button', { name: 'Collecté', exact: true }).click();
    await expect(carte.getByTestId('compte-semaine')).toHaveText('Fait cette semaine (2 sur 2)');
    await expect(carte.getByText('En attente d’envoi')).toBeVisible();
    await pasDeDebordement(page);
    await testInfo.attach('agent-hors-ligne-fait.png', { body: await page.screenshot(), contentType: 'image/png' });

    // Le réseau revient : le geste part, et la base compte de même.
    await context.setOffline(false);
    await expect(page.getByTestId('etat-reseau')).toBeHidden({ timeout: 60_000 });
    await page.goto(`/employe/tournees/${tid}`);
    await expect(page.locator('li', { hasText: nom }).getByTestId('compte-semaine')).toHaveText('Fait cette semaine (2 sur 2)');
  });

  test.describe('chez le gérant', () => {
    test.use({ storageState: session('precoA') });
    test('tournée, fiche et liste des clients', async ({ page }, testInfo) => {
      test.skip(!pret, 'Migration 20261130000034_passages_semaine.sql non exécutée');
      await page.goto(`/precollecteur/tournees/${tid}`);
      await expect(page.locator('li', { hasText: nom }).getByTestId('compte-semaine')).toHaveText('Fait cette semaine (2 sur 2)');
      await pasDeDebordement(page);
      await testInfo.attach('gerant-tournee.png', { body: await page.screenshot(), contentType: 'image/png' });

      await page.goto(`/precollecteur/clients/${clientId}`);
      await expect(page.getByTestId('fiche-semaine')).toContainText('Fait (2 sur 2)');
      await pasDeDebordement(page);
      await testInfo.attach('gerant-fiche.png', { body: await page.screenshot(), contentType: 'image/png' });

      await page.goto(`/precollecteur/clients?q=${encodeURIComponent(nom)}`);
      await expect(page.locator('li', { hasText: nom })).toContainText('Fait cette semaine (2 sur 2)');
      await pasDeDebordement(page);
      await testInfo.attach('gerant-liste.png', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
});
