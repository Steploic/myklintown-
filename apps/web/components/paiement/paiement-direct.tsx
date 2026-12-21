'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check, CheckCircle2, Copy, Loader2, Phone, Send } from 'lucide-react';
import { cn } from '@myklintown/ui';
import {
  instructionsPaiement,
  moyensTries,
  numeroLisible,
  OPERATEURS,
  referenceValide,
  type MethodeMobile,
  type MoyenEncaissement,
} from '@/lib/paiement/direct';
import { rafraichirApresPaiementAction, type ResultatDeclaration } from '@/lib/paiement/actions';
import { estPanneReseau, fcfa, MESSAGE_HORS_LIGNE } from '@/lib/format';

/**
 * Durée d'affichage de la confirmation avant la mise à jour de la page : la
 * page mise à jour n'a plus ce bloc (facture sans reste à payer), comme pour
 * le paiement en ligne (paiement-mobile.tsx).
 */
const CONFIRMATION_MS = 5_000;

/**
 * Paiement direct au précollecteur : l'argent va de l'abonné au précollecteur,
 * sans passer par MyKlinTown.
 *   1. Un bouton par opérateur ouvre le clavier du téléphone avec le code
 *      USSD déjà écrit ; l'abonné valide avec son code secret.
 *   2. « J'ai payé » : il recopie l'identifiant du SMS de confirmation. Le
 *      paiement reste « en attente » jusqu'à la validation du précollecteur.
 */
export function PaiementDirect({
  moyens,
  montant,
  precollecteur,
  declarer,
}: {
  moyens: MoyenEncaissement[];
  montant: number;
  precollecteur: string;
  declarer: (methode: MethodeMobile, reference: string, montant: number) => Promise<ResultatDeclaration>;
}) {
  const liste = moyensTries(moyens);
  const id = useId();
  const router = useRouter();
  const [copie, setCopie] = useState<string | null>(null);
  const [methode, setMethode] = useState<MethodeMobile>(OPERATEURS[liste[0]?.operateur ?? 'mtn'].methode);
  const [reference, setReference] = useState('');
  const [somme, setSomme] = useState(String(montant));
  const [erreur, setErreur] = useState('');
  const [fait, setFait] = useState('');
  const [enCours, start] = useTransition();

  const copier = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopie(code);
      setTimeout(() => setCopie((c) => (c === code ? null : c)), 2500);
    } catch {
      setCopie(null);
    }
  };

  const envoyer = (e: React.FormEvent) => {
    e.preventDefault();
    setErreur('');
    const n = Math.round(Number(somme));
    if (!referenceValide(reference)) {
      return setErreur('Recopiez l’identifiant de transaction du SMS de confirmation (6 caractères au moins).');
    }
    if (!(n > 0) || n > montant) return setErreur(`Montant entre 1 et ${fcfa(montant)}.`);
    if (!navigator.onLine) return setErreur(MESSAGE_HORS_LIGNE);
    start(async () => {
      let r: ResultatDeclaration;
      try {
        r = await declarer(methode, reference, n);
      } catch (err) {
        if (!estPanneReseau(err)) throw err;
        setErreur(MESSAGE_HORS_LIGNE);
        return;
      }
      if (r.error) return setErreur(r.error);
      setFait(r.ok ?? 'Paiement déclaré.');
    });
  };

  // Confirmation lue : les pages se mettent à jour (la courante comprise).
  useEffect(() => {
    if (!fait) return;
    const t = setTimeout(() => {
      rafraichirApresPaiementAction().then(
        () => router.refresh(),
        () => router.refresh(),
      );
    }, CONFIRMATION_MS);
    return () => clearTimeout(t);
  }, [fait, router]);

  if (fait) {
    return (
      <div role="status" className="rounded-lg border border-terrain-ok/25 bg-terrain-ok/5 px-4 py-3">
        <p className="flex items-center gap-2 font-semibold text-terrain-ok">
          <CheckCircle2 size={20} /> {fait}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {liste.map((m) => {
          const ins = instructionsPaiement(m, montant);
          const op = OPERATEURS[m.operateur];
          return (
            <div key={m.operateur} className="rounded-lg border border-border p-3" data-testid={`payer-${m.operateur}`}>
              <a href={ins.lien} className="btn-primary w-full">
                <Phone size={16} /> Payer {fcfa(montant)} par {op.court}
              </a>
              <p className="mt-2 text-small text-muted-foreground">
                {m.type === 'code_marchand' ? 'Code marchand' : 'Numéro'}{' '}
                <span className="num font-semibold text-brand-ink">{m.type === 'numero' ? numeroLisible(m.valeur) : m.valeur}</span>
                {' · '}bénéficiaire <span className="font-semibold text-brand-ink">{m.titulaire}</span>
              </p>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2">
                <span className="text-small text-muted-foreground">
                  Ou composez <span className="num font-semibold text-brand-ink" data-testid={`code-${m.operateur}`}>{ins.code}</span>
                </span>
                <button type="button" onClick={() => copier(ins.code)} className="btn-ghost shrink-0 px-2 py-1 text-small">
                  {copie === ins.code ? <Check size={14} /> : <Copy size={14} />} {copie === ins.code ? 'Copié' : 'Copier'}
                </button>
              </div>
              <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-small text-muted-foreground">
                {ins.etapes.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ol>
            </div>
          );
        })}
        <p className="text-small text-muted-foreground">
          L’argent va directement à {precollecteur}. Sur iPhone, si le bouton n’ouvre rien, copiez le code et composez-le.
        </p>
      </div>

      <form onSubmit={envoyer} className="space-y-3 rounded-lg border border-brand-green/25 bg-brand-green/5 p-3">
        <p className="font-semibold text-brand-ink">Vous avez payé ?</p>
        {liste.length > 1 && (
          <fieldset>
            <legend className="field-label">Payé par</legend>
            <div className="grid grid-cols-2 gap-2">
              {liste.map((m) => {
                const op = OPERATEURS[m.operateur];
                return (
                  <label
                    key={m.operateur}
                    className={cn(
                      'flex min-h-[44px] cursor-pointer items-center justify-center rounded-md border px-3 text-body-sm font-semibold',
                      methode === op.methode ? 'border-brand-green bg-brand-green/10 text-brand-ink' : 'border-input text-muted-foreground',
                    )}
                  >
                    <input
                      type="radio"
                      name={`methode-${id}`}
                      value={op.methode}
                      checked={methode === op.methode}
                      onChange={() => setMethode(op.methode)}
                      className="sr-only"
                    />
                    {op.court}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        <div>
          <label className="field-label" htmlFor={`ref-${id}`}>Identifiant de transaction (dans le SMS de confirmation)</label>
          <input
            id={`ref-${id}`}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className="field"
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={60}
            placeholder="Exemple : 1234567890"
          />
        </div>
        <div>
          <label className="field-label" htmlFor={`montant-${id}`}>Montant payé (FCFA)</label>
          <input
            id={`montant-${id}`}
            type="number"
            inputMode="numeric"
            min={1}
            max={montant}
            value={somme}
            onChange={(e) => setSomme(e.target.value)}
            className="field"
          />
        </div>
        {erreur && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-terrain-stop/25 bg-terrain-stop/5 px-3 py-2 text-body-sm text-terrain-stop">
            <AlertCircle size={16} className="mt-0.5 shrink-0" /> {erreur}
          </p>
        )}
        <button type="submit" disabled={enCours} className="btn-secondary w-full">
          {enCours ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} J’ai payé
        </button>
        <p className="text-small text-muted-foreground">
          {precollecteur} valide votre paiement dès qu’il voit l’argent arriver. Il apparaît « en attente » d’ici là.
        </p>
      </form>
    </div>
  );
}
