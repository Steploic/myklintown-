import { NextResponse } from 'next/server';
import { appelPlanifieValide } from '@/lib/paiement/fournisseur';
import { suivreTache } from '@/lib/taches';
import { effacerIdentitesEchues } from '@/lib/identite-effacement';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Effacement quotidien des photos de CNI (tâche planifiée de Vercel, déclarée
 * dans vercel.json) : celles des employés partis depuis 3 ans, et les fichiers
 * du seau qui ne sont plus enregistrés (photo remplacée, envoi abandonné).
 * Migration 20261130000033.
 *
 * Fermé sans la variable CRON_SECRET (Vercel l'envoie en « Authorization:
 * Bearer … » à chaque appel planifié). Sans clé service : rien n'est fait.
 */
export async function GET(request: Request) {
  if (!appelPlanifieValide(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return suivreTache('identites', executer);
}

async function executer() {
  try {
    const bilan = await effacerIdentitesEchues();
    if (!bilan) return NextResponse.json({ ok: true, actif: false });
    // Un effacement inachevé : la tâche paraît en échec dans Vercel, elle reprend demain.
    return NextResponse.json({ ok: bilan.erreurs === 0, actif: true, ...bilan }, { status: bilan.erreurs ? 500 : 200 });
  } catch (e) {
    console.error('Effacement des photos de CNI', e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
