/**
 * Stock d'étiquettes QR imprimées à l'avance (migration 20261212000036),
 * contre la base de test : lot émis par le gérant, étiquette posée à la
 * création d'une fiche, inscription au portail par un agent, étiquette d'un
 * autre précollecteur refusée, code pas encore posé inutilisable par un abonné.
 * Ignorés sans la clé de service (le dossier doit être validé) ou sans la
 * migration.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FORMAT_CODE_STOCK } from '@/lib/etiquettes';
import { CLE_SERVICE, clientAnonyme, clientServiceTest, compte, precollecteur, type Compte, type Precollecteur } from '../support/fixtures';

let A: Precollecteur;
let B: Precollecteur;
let E: Compte;
let menage: Compte;
let service: SupabaseClient;
let pret = false;
let codesA: string[] = [];
let codesB: string[] = [];
const fiches: string[] = [];

beforeAll(async () => {
  if (!CLE_SERVICE) {
    console.warn('\n⚠️  Tests « étiquettes du stock » IGNORÉS : clé de service de la base de test absente\n');
    return;
  }
  service = clientServiceTest();
  A = await precollecteur('stockA', 'Test Stock A');
  B = await precollecteur('stockB', 'Test Stock B');
  E = await compte('agentstock', 'citoyen');
  menage = await compte('menagestock', 'citoyen');
  if ((await A.sb.from('etiquettes_lots').select('id').limit(1)).error) {
    console.warn('\n⚠️  Tests « étiquettes du stock » IGNORÉS : exécuter supabase/migrations/20261212000036_etiquettes_stock.sql\n');
    return;
  }
  await service.from('entreprises').update({ dossier_statut: 'valide' }).in('id', [A.entrepriseId, B.entrepriseId]);

  // L'agent rejoint A (une fois : l'invitation est rejouée sans effet ensuite).
  const { data: membre } = await E.sb.from('entreprise_membres').select('entreprise_id').eq('user_id', E.id).maybeSingle();
  if (!membre) {
    const emp = await A.sb.from('employes').insert({ entreprise_id: A.entrepriseId, nom: 'Agent du stock', fonction: 'collecteur' }).select('id').single();
    const invitation = await A.sb.rpc('creer_invitation_employe', { p_employe: (emp.data as { id: string }).id });
    const r = await E.sb.rpc('rejoindre_entreprise', { p_code: invitation.data as string });
    if (r.error) throw r.error;
  }

  for (const [P, cible] of [[A, 'A'], [B, 'B']] as const) {
    const lot = await P.sb.rpc('emettre_lot_etiquettes', { p_quantite: 4, p_entreprise: P.entrepriseId, p_libelle: 'Intégration' });
    if (lot.error) throw lot.error;
    const { data } = await P.sb.from('etiquettes').select('code').eq('lot_id', lot.data as string).order('code');
    const codes = (data as { code: string }[]).map((x) => x.code);
    if (cible === 'A') codesA = codes;
    else codesB = codes;
  }
  pret = true;
});

afterAll(async () => {
  if (!pret) return;
  if (fiches.length) await service.from('clients').delete().in('id', fiches);
  await service.from('entreprises').update({ dossier_statut: 'incomplet' }).in('id', [A.entrepriseId, B.entrepriseId]);
});

describe('étiquettes du stock', () => {
  it('un lot émis par le gérant : 4 codes au format du stock, lus par lui seul', async ({ skip }) => {
    if (!pret) skip();
    expect(codesA).toHaveLength(4);
    expect(codesA.every((c) => FORMAT_CODE_STOCK.test(c))).toBe(true);
    const { data } = await B.sb.from('etiquettes').select('code').in('code', codesA);
    expect(data ?? []).toEqual([]);
    const lu = await E.sb.from('etiquettes').select('code').in('code', codesA);
    expect(lu.data ?? []).toEqual([]);
  });

  it('posée à la création d’une fiche : le code de la fiche devient celui de l’étiquette', async ({ skip }) => {
    if (!pret) skip();
    const c = await A.sb.from('clients').insert({ entreprise_id: A.entrepriseId, nom: 'Foyer étiqueté', telephone: '677000920', tarif_fcfa: 3000 }).select('id').single();
    const id = (c.data as { id: string }).id;
    fiches.push(id);
    const { data, error } = await A.sb.rpc('rattacher_etiquette', { p_client: id, p_code: codesA[0]!.toLowerCase() });
    expect(error).toBeNull();
    expect(data).toBe(codesA[0]);
    const { data: f } = await A.sb.from('clients').select('code').eq('id', id).single();
    expect((f as { code: string }).code).toBe(codesA[0]);
    // Une seule pose par code.
    const encore = await A.sb.rpc('rattacher_etiquette', { p_client: id, p_code: codesA[0] });
    expect(encore.error?.message).toMatch(/déjà posée/);
  });

  it('l’agent inscrit un foyer au portail ; la fiche attend son tarif', async ({ skip }) => {
    if (!pret) skip();
    const { data, error } = await E.sb.rpc('inscrire_foyer_portail', {
      p_entreprise: A.entrepriseId, p_code: codesA[1], p_nom: 'Famille Portail', p_telephone: '677000921',
      p_quartier: 'Nsam', p_adresse: null, p_lat: null, p_lng: null,
    });
    expect(error).toBeNull();
    fiches.push(data as string);
    const { data: f } = await A.sb.from('clients').select('code, tarif_fcfa, plan_id').eq('id', data as string).single();
    expect(f).toEqual({ code: codesA[1], tarif_fcfa: null, plan_id: null });
  });

  it('refusé : étiquette d’un autre précollecteur, compte abonné, code écrit à la main', async ({ skip }) => {
    if (!pret) skip();
    const c = await A.sb.from('clients').insert({ entreprise_id: A.entrepriseId, nom: 'Foyer protégé', telephone: '677000922' }).select('id').single();
    const id = (c.data as { id: string }).id;
    fiches.push(id);
    expect((await A.sb.rpc('rattacher_etiquette', { p_client: id, p_code: codesB[0] })).error?.message).toMatch(/ne fait pas partie du stock/);
    expect((await E.sb.rpc('inscrire_foyer_portail', { p_entreprise: B.entrepriseId, p_code: codesB[0], p_nom: 'x', p_telephone: '677000923' })).error).toBeTruthy();
    expect((await menage.sb.rpc('rattacher_etiquette', { p_client: id, p_code: codesA[2] })).error).toBeTruthy();
    expect((await clientAnonyme().rpc('emettre_lot_etiquettes', { p_quantite: 1 })).error).toBeTruthy();
    expect((await A.sb.from('clients').update({ code: codesA[2] }).eq('id', id).select('id')).error).toBeTruthy();
    const { data } = await A.sb.from('clients').select('code').eq('id', id).single();
    expect((data as { code: string }).code).not.toBe(codesA[2]);
  });

  it('un code pas encore posé ne rattache aucun compte', async ({ skip }) => {
    if (!pret) skip();
    const { data, error } = await menage.sb.rpc('rattacher_mon_compte', { p_code: codesA[3], p_telephone: '677000924' });
    expect(error).toBeNull();
    expect(data).toBeNull();
  });
});
