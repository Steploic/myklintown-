import { NextResponse } from 'next/server';
import { appelPlanifieValide } from '@/lib/paiement/fournisseur';
import { suivreTache } from '@/lib/taches';
import { rapprocherPaiements } from '@/lib/paiement/service';
import { rapprocherVirements } from '@/lib/paiement/virements';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Rapprochement quotidien des paiements en ligne (tâche planifiée de Vercel,
 * déclarée dans vercel.json ; production seulement). Les demandes des
 * dernières 48 h restées en cours ou notées expirées sont revérifiées chez
 * Notch Pay : un paiement validé dont la notification s'est perdue est
 * enregistré. Les virements (reversements, remboursements) en cours sont
 * revérifiés aussi ; un virement resté « préparé » passe « à vérifier ».
 *
 * Fermé sans la variable CRON_SECRET (Vercel l'envoie alors en
 * « Authorization: Bearer … » à chaque appel planifié).
 */
export async function GET(request: Request) {
  if (!appelPlanifieValide(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return suivreTache('rapprochement', executer);
}

async function executer() {
  try {
    const bilan = await rapprocherPaiements();
    if (!bilan) return NextResponse.json({ ok: true, actif: false });
    // Virements (reversements, remboursements) : en cours revérifiés, oubliés passés « à vérifier ».
    const virements = await rapprocherVirements();
    const inacheves = bilan.inacheves + (virements?.inacheves ?? 0);
    // Des vérifications inachevées : la tâche paraît en échec dans Vercel, elle sera rejouée demain.
    return NextResponse.json(
      { ok: inacheves === 0, actif: true, ...bilan, ...(virements ? { virements } : {}) },
      { status: inacheves ? 500 : 200 },
    );
  } catch (e) {
    console.error('Rapprochement des paiements en ligne', e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
