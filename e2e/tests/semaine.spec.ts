/**
 * Tournée : les foyers dont la fréquence de la semaine est déjà atteinte
 * (passages faits par une autre tournée) sont mis à part, sous « Déjà servis
 * cette semaine ». Petit téléphone (375 px), comme sur le terrain.
 */
import { clientServiceTest, compte, iso, passagesFaitsDeTest, plans } from '../../apps/web/tests/support/fixtures';
import { semaineEnCours } from '../../apps/web/lib/semaine';
import { etat, expect, pasDeDebordement, RUN, session, test } from './base';

test.describe('foyers déjà servis cette semaine', () => {
  test.use({ storageState: session('precoA'), viewport: { width: 375, height: 812 } });

  test('mis à part dans la tournée, puis remis avec les passages pointés', async ({ page }, testInfo) => {
    const A = await compte('precoA', 'precollecteur');
    const e = etat().precoA;
    test.skip(
      !!(await A.sb.rpc('passages_faits_semaine', { p_clients: [], p_lundi: semaineEnCours().lundi })).error,
      'Migration 20261130000034_passages_semaine.sql non exécutée',
    );
    const aServir = `Foyer À servir ${RUN}`;
    const servi = `Foyer Servi ${RUN}`;
    const plan = (await plans(A.sb))[0]!.id;
    const service = clientServiceTest();
    const clients: string[] = [];
    const tournees: string[] = [];
    try {
      for (const [nom, frequence] of [[aServir, 2], [servi, 1]] as const) {
        const { data, error } = await A.sb
          .from('clients')
          .insert({ entreprise_id: e, nom, telephone: '677000376', plan_id: plan, passages_semaine: frequence, quartier: 'Nsam' })
          .select('id')
          .single();
        expect(error).toBeNull();
        clients.push((data as { id: string }).id);
      }
      const [idAServir, idServi] = clients as [string, string];
      // La tournée du jour, avec les deux foyers à collecter.
      const { data: t } = await A.sb.from('tournees_precollecte').insert({ entreprise_id: e, date: iso(0), notes: 'déjà servis' }).select('id').single();
      const tid = (t as { id: string }).id;
      tournees.push(tid);
      await A.sb.from('collectes').insert([
        { entreprise_id: e, tournee_id: tid, client_id: idAServir, date_prevue: iso(0) },
        { entreprise_id: e, tournee_id: tid, client_id: idServi, date_prevue: iso(0) },
      ]);
      // Le foyer à 1 passage par semaine a déjà été collecté par une autre tournée.
      const { data: t2 } = await A.sb.from('tournees_precollecte').insert({ entreprise_id: e, date: iso(0), notes: 'déjà servis, autre tournée' }).select('id').single();
      tournees.push((t2 as { id: string }).id);
      await passagesFaitsDeTest([
        { entreprise_id: e, tournee_id: tournees[1], client_id: idServi, date_prevue: iso(0), statut: 'realisee', realisee_at: new Date().toISOString() },
      ]);

      await page.goto(`/precollecteur/tournees/${tid}`);
      await expect(page.getByTestId('resume-deja-servis')).toHaveText('1 foyer a déjà eu ses passages de la semaine : en bas de la liste.');
      const titre = page.getByTestId('titre-deja-servis');
      await expect(titre).toContainText('Déjà servis cette semaine (1)');
      // Ordre : le foyer à servir, puis le titre, puis le foyer déjà servi.
      const lignes = await page.locator('ul > li').allInnerTexts();
      const rang = (texte: string) => lignes.findIndex((l) => l.includes(texte));
      expect(rang(aServir)).toBeGreaterThanOrEqual(0);
      expect(rang(aServir)).toBeLessThan(rang('Déjà servis cette semaine'));
      expect(rang('Déjà servis cette semaine')).toBeLessThan(rang(servi));
      await expect(page.locator('li', { hasText: servi }).getByTestId('compte-semaine')).toHaveText('Fait cette semaine (1 sur 1)');
      await expect(page.locator('li', { hasText: aServir }).getByTestId('compte-semaine')).toHaveText('0 sur 2 cette semaine');
      await pasDeDebordement(page);
      await testInfo.attach('deja-servis-375.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

      // Le foyer reçoit quand même son passage : il rejoint les passages pointés, le titre disparaît.
      await page.locator('li', { hasText: servi }).getByRole('button', { name: 'Collecté', exact: true }).click();
      await expect(page.locator('li', { hasText: servi }).getByTestId('compte-semaine')).toHaveText('Fait cette semaine (2 sur 1)');
      await expect(titre).toHaveCount(0);
      await expect(page.getByTestId('resume-deja-servis')).toHaveCount(0);
    } finally {
      // Passages faits : seule la clé du projet de test les efface (migration 0031).
      if (tournees.length) await service.from('tournees_precollecte').delete().in('id', tournees);
      if (clients.length) await service.from('clients').delete().in('id', clients);
    }
  });
});
