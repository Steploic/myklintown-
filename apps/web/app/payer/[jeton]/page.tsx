import Link from 'next/link';
import { CheckCircle2, Receipt } from 'lucide-react';
import { Logo } from '@myklintown/ui';
import { PaiementMobile } from '@/components/paiement/paiement-mobile';
import { PaiementDirect } from '@/components/paiement/paiement-direct';
import { declarerPaiementParLienAction, payerParLienAction } from '@/lib/paiement/actions';
import { paiementEnLigneDisponible, resteAPayer } from '@/lib/paiement/service';
import { encaissementEnLigneOuvert } from '@/lib/paiement/regles';
import type { MoyenEncaissement } from '@/lib/paiement/direct';
import { clientService } from '@/lib/supabase-service';
import { row, rows } from '@/lib/server';
import { dateFr, fcfa } from '@/lib/format';

export const metadata = { title: 'Payer ma facture', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Lien de paiement envoyé par le précollecteur (WhatsApp) : le ménage règle sa
 * facture par Mobile Money, sans compte. Le jeton du lien suffit.
 *
 * Depuis le 17/12/2026 (migration 20261217000037), il paie le précollecteur
 * directement (code USSD prérempli), puis déclare « J'ai payé ». L'ancien
 * paiement en ligne (Notch Pay, l'argent chez MyKlinTown) ne s'affiche que si
 * l'équipe le rouvre et que le précollecteur n'a indiqué aucun moyen de paiement.
 */
export default async function PayerParLien({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const admin = clientService();
  let contenu: React.ReactNode;

  if (!admin) {
    contenu = <Message titre="Paiement indisponible" texte="Réglez votre facture directement auprès de votre précollecteur." />;
  } else {
    const { data } = await admin.from('liens_paiement').select('facture_id, expire_at').eq('jeton', jeton).maybeSingle();
    const lien = row<{ facture_id: string; expire_at: string }>(data);
    const r = lien && new Date(lien.expire_at) > new Date() ? await resteAPayer(lien.facture_id) : null;
    const { data: mo } = r
      ? await admin.from('moyens_encaissement').select('operateur, type, valeur, titulaire').eq('entreprise_id', r.facture.entreprise_id)
      : { data: [] };
    const moyens = rows<MoyenEncaissement>(mo);
    const nom = r?.facture.entreprises?.nom ?? 'Votre précollecteur';
    const enLigne = !!r?.facture.entreprises && paiementEnLigneDisponible() && encaissementEnLigneOuvert(r.facture.entreprises);
    if (!lien || !r) {
      contenu = <Message titre="Lien expiré ou inconnu" texte="Demandez un nouveau lien de paiement à votre précollecteur." />;
    } else if (r.facture.statut === 'payee' || r.reste <= 0) {
      contenu = (
        <div className="text-center">
          <CheckCircle2 size={40} className="mx-auto text-terrain-ok" />
          <h1 className="mt-3 text-h2">{r.facture.statut === 'payee' ? 'Facture réglée' : 'Paiement en attente de validation'}</h1>
          <p className="mt-1 text-body text-muted-foreground">
            {r.facture.statut === 'payee'
              ? `La facture ${r.facture.numero} est payée. Merci !`
              : `${nom} valide votre paiement dès qu’il voit l’argent arriver.`}
          </p>
        </div>
      );
    } else if (moyens.length === 0 && !enLigne) {
      contenu = <Message titre="Paiement Mobile Money pas encore disponible" texte={`Réglez votre facture directement auprès de ${nom}.`} />;
    } else {
      contenu = (
        <>
          <p className="text-small font-semibold uppercase tracking-wider text-brand-green">{nom}</p>
          <h1 className="mt-1 text-h2">Payer ma facture</h1>
          <dl className="mt-4 space-y-1 rounded-lg bg-muted/60 p-4 text-body-sm">
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Client</dt><dd className="font-semibold">{r.facture.clients?.nom}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Facture</dt><dd className="num">{r.facture.numero}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Lien valable jusqu’au</dt><dd>{dateFr(lien.expire_at)}</dd></div>
            <div className="flex justify-between gap-3 border-t border-border pt-2"><dt className="font-semibold">À payer</dt><dd className="num text-h2-sm font-bold text-brand-ink">{fcfa(r.reste)}</dd></div>
          </dl>
          <div className="mt-5">
            {moyens.length > 0 ? (
              <PaiementDirect
                moyens={moyens}
                montant={r.reste}
                precollecteur={nom}
                declarer={declarerPaiementParLienAction.bind(null, jeton)}
              />
            ) : (
              <>
                <PaiementMobile montant={r.reste} demander={payerParLienAction.bind(null, jeton)} />
                <p className="mt-4 text-small text-muted-foreground">
                  Paiement sécurisé par Notch Pay. MyKlinTown reçoit votre paiement et le reverse à {nom} ;
                  vous validez avec le code secret de votre compte Mobile Money.
                </p>
              </>
            )}
          </div>
        </>
      );
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-brand-gradient-soft px-4 py-10">
      <div className="card-soft w-full max-w-md p-6 sm:p-8">
        <Link href="/" className="mb-6 inline-flex" aria-label="MyKlinTown">
          <Logo size={34} />
        </Link>
        {contenu}
      </div>
    </div>
  );
}

function Message({ titre, texte }: { titre: string; texte: string }) {
  return (
    <div className="text-center">
      <Receipt size={36} className="mx-auto text-muted-foreground" />
      <h1 className="mt-3 text-h2">{titre}</h1>
      <p className="mt-1 text-body text-muted-foreground">{texte}</p>
    </div>
  );
}
