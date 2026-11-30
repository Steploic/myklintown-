'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Loader2, Smartphone } from 'lucide-react';
import { cn } from '@myklintown/ui';
import { CANAUX, DELAI_EXPIRATION_MS, operateurProbable, type Canal } from '@/lib/paiement/regles';
import { rafraichirApresPaiementAction, statutPaiementAction, type ResultatDemande } from '@/lib/paiement/actions';
import { estPanneReseau, fcfa, MESSAGE_HORS_LIGNE } from '@/lib/format';

/**
 * Suivi du paiement. Au test réel du 29/11/2026, Orange Money a confirmé en 5
 * puis 6 minutes : l'attente va donc jusqu'à l'expiration de la demande côté
 * serveur (10 min, `DELAI_EXPIRATION_MS`), et non plus 4 min, qui affichait un
 * échec et invitait à payer de nouveau un paiement en train d'aboutir. Après
 * les 2 premières minutes, on interroge moins souvent (chaque tour peut
 * interroger Notch Pay).
 */
const INTERVALLE_MS = 3_000;
const INTERVALLE_LENT_MS = 10_000;
const ATTENTE_RAPIDE_MS = 2 * 60_000;
const ATTENTE_MAX_MS = DELAI_EXPIRATION_MS + 60_000;
/**
 * Durée d'affichage de « Paiement reçu » avant la mise à jour de la page. La page
 * mise à jour ne rend plus ce composant (facture « Payée », « Facture réglée ») :
 * la redessiner tout de suite effaçait la confirmation avant qu'on la voie.
 */
const CONFIRMATION_MS = 5_000;

type Etape = 'saisie' | 'attente' | 'reussi' | 'echec';

/**
 * Paiement Mobile Money : opérateur + numéro, puis le client valide sur son
 * téléphone (message de l'opérateur, code secret). On suit le statut jusqu'au
 * bout ; le paiement n'est compté qu'une fois confirmé par Notch Pay.
 */
export function PaiementMobile({
  montant,
  telephoneParDefaut,
  demander,
  libelle = 'Payer',
  pourAutrui = false,
}: {
  montant: number;
  telephoneParDefaut?: string | null;
  demander: (canal: Canal, telephone: string) => Promise<ResultatDemande>;
  libelle?: string;
  /** Le téléphone qui valide est celui du ménage, pas celui de l'utilisateur (tournée). */
  pourAutrui?: boolean;
}) {
  const router = useRouter();
  const [telephone, setTelephone] = useState(telephoneParDefaut ?? '');
  const [canal, setCanal] = useState<Canal | null>(operateurProbable(telephoneParDefaut));
  const [etape, setEtape] = useState<Etape>('saisie');
  const [message, setMessage] = useState('');
  const [reference, setReference] = useState<string | null>(null);
  const [enCours, start] = useTransition();
  const debut = useRef(0);
  // Plusieurs paiements possibles sur une même page (une facture chacun).
  const id = useId();

  // Opérateur pré-coché d'après le numéro (modifiable).
  const changerTelephone = (v: string) => {
    setTelephone(v);
    const probable = operateurProbable(v);
    if (probable) setCanal(probable);
  };

  const lancer = () => {
    setMessage('');
    if (!canal) return setMessage('Choisissez MTN Mobile Money ou Orange Money.');
    // Le Mobile Money passe par l'opérateur : sans réseau, rien n'est lancé.
    if (!navigator.onLine) return setMessage(MESSAGE_HORS_LIGNE);
    start(async () => {
      let r: ResultatDemande;
      try {
        r = await demander(canal, telephone);
      } catch (e) {
        if (!estPanneReseau(e)) throw e;
        setMessage(MESSAGE_HORS_LIGNE);
        return;
      }
      if (r.error || !r.reference) {
        setMessage(r.error ?? 'Le paiement n’a pas pu être lancé.');
        return;
      }
      debut.current = Date.now();
      setReference(r.reference);
      setEtape('attente');
    });
  };

  useEffect(() => {
    if (etape !== 'attente' || !reference) return;
    let fini = false;
    let minuteur: ReturnType<typeof setTimeout> | undefined;
    const suivant = () => {
      if (fini) return;
      const lent = Date.now() - debut.current > ATTENTE_RAPIDE_MS;
      minuteur = setTimeout(tour, lent ? INTERVALLE_LENT_MS : INTERVALLE_MS);
    };
    const tour = async () => {
      if (fini) return;
      let s: Awaited<ReturnType<typeof statutPaiementAction>> | null = null;
      try {
        s = await statutPaiementAction(reference);
      } catch (e) {
        // Coupure pendant l'attente : le paiement suit son cours chez l'opérateur,
        // on redemande au prochain tour (le délai maximal s'applique toujours).
        if (!estPanneReseau(e)) {
          suivant(); // le suivi continue, comme avec l'ancien setInterval
          throw e;
        }
      }
      if (fini) return;
      if (s?.statut === 'reussi') {
        fini = true;
        // Facture annulée ou réglée entre-temps : la somme en trop est « à rembourser » (message de la base).
        setMessage(s.message ?? '');
        setEtape('reussi');
      } else if (s && (s.statut === 'echoue' || s.statut === 'annule' || s.statut === 'expire')) {
        fini = true;
        setMessage(s.message ?? (s.statut === 'annule' ? 'Paiement annulé.' : s.statut === 'expire' ? 'Demande expirée.' : 'Le paiement a échoué.'));
        setEtape('echec');
      } else if (Date.now() - debut.current > ATTENTE_MAX_MS) {
        fini = true;
        setMessage('Toujours aucune validation. Si le montant a été débité, il sera pris en compte dès confirmation de l’opérateur.');
        setEtape('echec');
      }
      suivant();
    };
    suivant();
    return () => {
      fini = true;
      clearTimeout(minuteur);
    };
  }, [etape, reference]);

  // Confirmation lue : les pages se mettent à jour (la courante comprise).
  useEffect(() => {
    if (etape !== 'reussi') return;
    const t = setTimeout(() => {
      rafraichirApresPaiementAction().catch(() => router.refresh());
    }, CONFIRMATION_MS);
    return () => clearTimeout(t);
  }, [etape, router]);

  if (etape === 'reussi') {
    return (
      <div role="status" className="rounded-lg border border-terrain-ok/25 bg-terrain-ok/5 px-4 py-3">
        <p className="flex items-center gap-2 font-semibold text-terrain-ok">
          <CheckCircle2 size={20} /> Paiement de {fcfa(montant)} reçu. Merci !
        </p>
        {message && <p className="mt-1 text-body-sm text-brand-ink">{message}</p>}
      </div>
    );
  }

  if (etape === 'attente') {
    return (
      <div role="status" className="rounded-lg border border-brand-blue/20 bg-brand-blue/5 p-4">
        <p className="flex items-center gap-2 font-semibold text-brand-ink">
          <Loader2 size={18} className="animate-spin" /> En attente de validation sur le téléphone
        </p>
        <p className="mt-1 text-body-sm text-muted-foreground">
          {pourAutrui ? 'L’abonné reçoit' : 'Vous recevez'} un message {canal ? CANAUX[canal].court : ''} sur le {telephone} :{' '}
          {pourAutrui ? 'il saisit' : 'saisissez'} {pourAutrui ? 'son' : 'votre'} code secret pour valider {fcfa(montant)}.
          {' '}Le message peut annoncer un peu plus : les frais du paiement s’y ajoutent
          {canal === 'cm.orange' ? ', et il peut citer Maplerad, la société qui encaisse pour Notch Pay' : ''}.
        </p>
        <p className="mt-2 text-body-sm text-muted-foreground">
          La confirmation de l’opérateur prend souvent 5 à 6 minutes : gardez cette page ouverte et ne relancez pas le paiement.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="field-label">Opérateur</legend>
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(CANAUX) as Canal[]).map((c) => (
            <label
              key={c}
              className={cn(
                'flex min-h-[44px] cursor-pointer items-center justify-center rounded-md border px-3 text-body-sm font-semibold',
                canal === c ? 'border-brand-green bg-brand-green/10 text-brand-ink' : 'border-input text-muted-foreground',
              )}
            >
              <input type="radio" name={`canal-${id}`} value={c} checked={canal === c} onChange={() => setCanal(c)} className="sr-only" />
              {CANAUX[c].court}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label className="field-label" htmlFor={`tel-${id}`}>Numéro {pourAutrui ? 'de l’abonné' : 'Mobile Money'}</label>
        <input
          id={`tel-${id}`}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={telephone}
          onChange={(e) => changerTelephone(e.target.value)}
          className="field"
          placeholder="6 XX XX XX XX"
        />
      </div>
      {message && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-terrain-stop/25 bg-terrain-stop/5 px-3 py-2 text-body-sm text-terrain-stop">
          <AlertCircle size={16} className="mt-0.5 shrink-0" /> {message}
        </p>
      )}
      <button type="button" onClick={lancer} disabled={enCours} className="btn-primary w-full">
        {enCours ? <Loader2 size={16} className="animate-spin" /> : <Smartphone size={16} />} {libelle} {fcfa(montant)}
      </button>
      <p className="text-small text-muted-foreground">Des frais de paiement peuvent s’ajouter à ce montant sur le message de l’opérateur.</p>
      {etape === 'echec' && (
        <p className="text-small text-muted-foreground">Vous pouvez corriger le numéro et réessayer.</p>
      )}
    </div>
  );
}
