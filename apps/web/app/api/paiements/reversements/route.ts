import { NextResponse } from 'next/server';
import { appelPlanifieValide } from '@/lib/paiement/fournisseur';
import { suivreTache } from '@/lib/taches';
import { reversementsAutomatiques } from '@/lib/paiement/virements';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Reversements automatiques aux précollecteurs (tâche planifiée de Vercel,
 * hebdomadaire, déclarée dans vercel.json ; production seulement).
 *
 * Double verrou : CRON_SECRET (comme le rapprochement) ET l'interrupteur
 * REVERSEMENTS_AUTOMATIQUES=1. Sans l'interrupteur, rien ne part : l'équipe
 * reverse à la main depuis l'administration (« Paiements »). À n'allumer
 * qu'après quelques reversements manuels réussis (lib/paiement/README.md).
 */
export async function GET(request: Request) {
  if (!appelPlanifieValide(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return suivreTache('reversements', executer);
}

async function executer() {
  if (process.env.REVERSEMENTS_AUTOMATIQUES !== '1') return NextResponse.json({ ok: true, actif: false });
  try {
    const bilan = await reversementsAutomatiques();
    if (!bilan) return NextResponse.json({ ok: true, actif: false });
    // Un virement à vérifier ou échoué : la tâche paraît en échec dans Vercel, l'équipe regarde.
    const alerte = bilan.a_verifier + bilan.echoues > 0;
    return NextResponse.json({ ok: !alerte, actif: true, ...bilan }, { status: alerte ? 500 : 200 });
  } catch (e) {
    console.error('Reversements automatiques', e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
