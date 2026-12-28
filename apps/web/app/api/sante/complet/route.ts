import { NextResponse } from 'next/server';
import { clientService } from '@/lib/supabase-service';
import { ETATS_SAINS } from '@/lib/taches';

export const dynamic = 'force-dynamic';

/**
 * « Tout marche-t-il ? » — la base répond, et chaque tâche planifiée est passée
 * à l'heure. Lue par la surveillance (.github/workflows/surveillance.yml) :
 * 200 si tout va bien, 503 sinon. Page ouverte : elle ne donne que des états,
 * jamais un message d'erreur, une date ni une donnée. Une bonne réponse est
 * gardée une minute par le CDN, pour que des appels en rafale n'atteignent pas la base.
 */
export async function GET() {
  const repondre = (base: 'ok' | 'panne', taches: Record<string, string>) => {
    const ok = base === 'ok' && Object.keys(taches).length > 0 && Object.values(taches).every((e) => ETATS_SAINS.includes(e));
    return NextResponse.json(
      { ok, base, taches },
      { status: ok ? 200 : 503, headers: { 'cache-control': ok ? 'public, max-age=0, s-maxage=60' : 'no-store' } },
    );
  };
  try {
    const service = clientService();
    if (!service) throw new Error('clé service absente');
    const { data, error } = await service.rpc('etat_taches');
    if (error) throw error;
    return repondre('ok', Object.fromEntries(((data ?? []) as { tache: string; etat: string }[]).map((t) => [t.tache, t.etat])));
  } catch (e) {
    console.error('Contrôle de santé', e);
    return repondre('panne', {});
  }
}
