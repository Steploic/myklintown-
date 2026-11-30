import { afterEach, describe, expect, it } from 'vitest';
import { compteSemaine, dansLaSemaine, passagesFaitsDansLaSemaine, rangDansLaTournee, semaineDuJour, semaineEnCours } from '@/lib/semaine';

// Le lundi 30 novembre 2026 ouvre la semaine qui finit le dimanche 6 décembre.
const S48 = { lundi: '2026-11-23', dimanche: '2026-11-29' };
const S49 = { lundi: '2026-11-30', dimanche: '2026-12-06' };
const S50 = { lundi: '2026-12-07', dimanche: '2026-12-13' };

describe('semaine du calendrier (lundi → dimanche)', () => {
  it('un lundi ouvre sa semaine, un dimanche la ferme', () => {
    expect(semaineDuJour('2026-11-30')).toEqual(S49);
    expect(semaineDuJour('2026-12-03')).toEqual(S49);
    expect(semaineDuJour('2026-12-06')).toEqual(S49);
    expect(semaineDuJour('2026-11-29')).toEqual(S48);
  });
  it('change de mois et d’année', () => {
    expect(semaineDuJour('2027-01-01')).toEqual({ lundi: '2026-12-28', dimanche: '2027-01-03' });
    expect(semaineDuJour('2028-03-01')).toEqual({ lundi: '2028-02-28', dimanche: '2028-03-05' });
  });
});

describe('semaine en cours, heure de Yaoundé (UTC+1)', () => {
  const fuseauMachine = process.env.TZ;
  afterEach(() => {
    if (fuseauMachine === undefined) delete process.env.TZ;
    else process.env.TZ = fuseauMachine;
  });

  it('lundi 00 h à Yaoundé (dimanche 23 h UTC) : déjà la nouvelle semaine', () => {
    expect(semaineEnCours(new Date('2026-11-29T23:00:00Z'))).toEqual(S49);
    expect(semaineEnCours(new Date('2026-11-30T00:00:00+01:00'))).toEqual(S49);
  });
  it('dimanche 23 h 59 à Yaoundé (22 h 59 UTC) : encore la semaine qui finit', () => {
    expect(semaineEnCours(new Date('2026-11-29T22:59:59Z'))).toEqual(S48);
    expect(semaineEnCours(new Date('2026-12-06T23:59:00+01:00'))).toEqual(S49);
    expect(semaineEnCours(new Date('2026-12-06T23:00:00Z'))).toEqual(S50);
  });
  it('ne dépend pas du fuseau de la machine (Vercel est en UTC)', () => {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Tokyo', 'Africa/Douala']) {
      process.env.TZ = tz;
      expect(semaineEnCours(new Date('2026-11-29T23:00:00Z'))).toEqual(S49);
      expect(semaineEnCours(new Date('2026-11-29T22:59:59Z'))).toEqual(S48);
    }
  });
});

describe('un horodatage est-il dans la semaine ?', () => {
  it('bords : lundi 00 h 00 et dimanche 23 h 59, heure de Yaoundé', () => {
    expect(dansLaSemaine('2026-11-29T23:00:00Z', S49)).toBe(true); // lundi 00 h 00
    expect(dansLaSemaine('2026-11-29T22:59:59Z', S49)).toBe(false); // dimanche 23 h 59 de la semaine d'avant
    expect(dansLaSemaine('2026-12-06T22:59:59Z', S49)).toBe(true); // dimanche 23 h 59
    expect(dansLaSemaine('2026-12-06T23:00:00Z', S49)).toBe(false); // lundi suivant 00 h 00
  });
  it('lit aussi les heures écrites avec leur décalage', () => {
    expect(dansLaSemaine('2026-11-30T00:00:00+01:00', S49)).toBe(true);
    expect(dansLaSemaine('2026-12-06T23:59:59+01:00', S49)).toBe(true);
    expect(dansLaSemaine('2026-12-07T00:00:00+01:00', S49)).toBe(false);
  });
  it('sans horodatage : hors de la semaine', () => {
    expect(dansLaSemaine(null, S49)).toBe(false);
    expect(dansLaSemaine(undefined, S49)).toBe(false);
  });
});

describe('passages faits dans la semaine', () => {
  const p = (statut: string, realisee_at: string | null, date_prevue = '2026-11-30') => ({ statut, realisee_at, date_prevue });

  it('compte les passages faits, le jour du geste à Yaoundé', () => {
    const collectes = [
      p('realisee', '2026-11-30T08:15:00Z'), // lundi
      p('realisee', '2026-12-03T10:00:00Z'), // jeudi
      p('realisee', '2026-11-29T22:30:00Z', '2026-11-29'), // dimanche 23 h 30 : semaine d'avant
      p('non_realisee', '2026-12-01T09:00:00Z'),
      p('prevue', null, '2026-12-05'),
    ];
    expect(passagesFaitsDansLaSemaine(collectes, S49)).toBe(2);
    expect(passagesFaitsDansLaSemaine(collectes, S48)).toBe(1);
  });
  it('prévu dimanche, fait lundi 00 h 10 : compte pour la semaine du lundi', () => {
    const collectes = [p('realisee', '2026-11-29T23:10:00Z', '2026-11-29')];
    expect(passagesFaitsDansLaSemaine(collectes, S49)).toBe(1);
    expect(passagesFaitsDansLaSemaine(collectes, S48)).toBe(0);
  });
  it('sans heure du geste (anciens passages), le jour prévu fait foi', () => {
    expect(passagesFaitsDansLaSemaine([p('realisee', null, '2026-12-06')], S49)).toBe(1);
    expect(passagesFaitsDansLaSemaine([p('realisee', null, '2026-12-07')], S49)).toBe(0);
  });
});

describe('libellé montré à l’équipe', () => {
  it('fréquence pas encore atteinte', () => {
    expect(compteSemaine(0, 2)).toEqual({ faits: 0, frequence: 2, atteint: false, libelle: '0 sur 2 cette semaine', court: '0 sur 2' });
    expect(compteSemaine(1, 2)).toEqual({ faits: 1, frequence: 2, atteint: false, libelle: '1 sur 2 cette semaine', court: '1 sur 2' });
  });
  it('fréquence atteinte ou dépassée : « Fait cette semaine »', () => {
    expect(compteSemaine(2, 2)).toMatchObject({ atteint: true, libelle: 'Fait cette semaine (2 sur 2)', court: 'Fait (2 sur 2)' });
    expect(compteSemaine(1, 1)).toMatchObject({ atteint: true, libelle: 'Fait cette semaine (1 sur 1)' });
    expect(compteSemaine(3, 2)).toMatchObject({ atteint: true, libelle: 'Fait cette semaine (3 sur 2)' });
  });
  it('fiche sans fréquence : le nombre seul, jamais « fait »', () => {
    expect(compteSemaine(0, null)).toMatchObject({ atteint: false, frequence: null, libelle: 'Aucun passage cette semaine', court: 'Aucun passage' });
    expect(compteSemaine(1, undefined)).toMatchObject({ atteint: false, libelle: '1 passage cette semaine', court: '1 passage' });
    expect(compteSemaine(2, 0)).toMatchObject({ atteint: false, libelle: '2 passages cette semaine', court: '2 passages' });
  });
});

describe('ordre dans la tournée', () => {
  it('à servir d’abord, tant que la fréquence n’est pas atteinte ailleurs', () => {
    expect(rangDansLaTournee('prevue', 0, 2)).toBe(0);
    expect(rangDansLaTournee('prevue', 1, 2)).toBe(0);
  });
  it('fréquence déjà atteinte par d’autres passages : mis à part', () => {
    expect(rangDansLaTournee('prevue', 2, 2)).toBe(1);
    expect(rangDansLaTournee('prevue', 1, 1)).toBe(1);
    expect(rangDansLaTournee('prevue', 3, 2)).toBe(1);
  });
  it('déjà pointé dans cette tournée : en dernier', () => {
    expect(rangDansLaTournee('realisee', 2, 2)).toBe(2);
    expect(rangDansLaTournee('non_realisee', 0, 2)).toBe(2);
  });
  it('sans compte de la base ni fréquence : rien n’est mis à part', () => {
    expect(rangDansLaTournee('prevue', undefined, 2)).toBe(0);
    expect(rangDansLaTournee('prevue', 5, null)).toBe(0);
  });
});
