import Link from 'next/link';
import { Info, Save, Trash2 } from 'lucide-react';
import { PrecoShell } from '@/components/precollecteur/shell';
import { PageHeader, Section } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { definirMoyenEncaissementAction, retirerMoyenEncaissementAction } from '@/lib/paiement/actions';
import {
  instructionsPaiement,
  numeroLisible,
  OPERATEURS,
  TYPES_MOYEN,
  type MoyenEncaissement,
  type Operateur,
  type TypeMoyen,
} from '@/lib/paiement/direct';
import { rows } from '@/lib/server';
import { dateHeureFr } from '@/lib/format';

export const metadata = { title: 'Moyens de paiement' };

/** Ce que l'opérateur affiche : aide propre à chacun (pages officielles, 17/12/2026). */
const AIDE: Record<Operateur, string> = {
  mtn: 'Code marchand MoMo Pay (6 chiffres) : l’abonné paie sans frais et voit votre nom. À demander à MTN (MoMo Pay).',
  orange: 'Code marchand Orange Money : pour un petit commerce, l’offre OM Asso s’ouvre en composant #150*55# sur votre numéro. Orange vous donne alors un code marchand.',
};

/**
 * Paiement direct (migration 20261217000037) : le gérant indique où ses
 * abonnés le paient. L'argent arrive sur son compte Mobile Money, sans passer
 * par MyKlinTown ; l'abonné déclare « J'ai payé », le gérant valide dans
 * Factures & relances.
 */
export default async function MoyensPaiementPage() {
  const { supabase, entreprise } = await requireEntreprise();
  const { data } = await supabase
    .from('moyens_encaissement')
    .select('operateur, type, valeur, titulaire, maj_at')
    .eq('entreprise_id', entreprise.id);
  const moyens = rows<MoyenEncaissement & { maj_at: string }>(data);
  const de = (o: Operateur) => moyens.find((m) => m.operateur === o);

  return (
    <PrecoShell path="/precollecteur/moyens-paiement">
      <PageHeader
        titre="Moyens de paiement"
        sousTitre="Vos abonnés vous paient directement par Mobile Money : l’argent arrive sur votre compte, MyKlinTown n’y touche pas."
      />

      <div className="mb-6 flex items-start gap-2 rounded-lg border border-brand-blue/20 bg-brand-blue/5 px-4 py-3 text-body-sm text-brand-ink">
        <Info size={16} className="mt-0.5 shrink-0 text-brand-blue" />
        <p>
          Sur chaque facture, l’abonné touche « Payer par MTN MoMo » ou « Payer par Orange Money » : son téléphone compose le
          code avec votre numéro et le montant. Il valide avec son code secret, puis recopie l’identifiant du SMS dans
          « J’ai payé ». Vous validez ce paiement dans{' '}
          <Link href="/precollecteur/facturation" className="font-semibold underline">Factures &amp; relances</Link>{' '}
          quand vous voyez l’argent arriver.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {(Object.keys(OPERATEURS) as Operateur[]).map((o) => {
          const m = de(o);
          const op = OPERATEURS[o];
          const exemple = m ? instructionsPaiement(m, 1000) : null;
          return (
            <Section
              key={o}
              titre={op.label}
              sousTitre={m ? `Enregistré le ${dateHeureFr(m.maj_at)}` : 'Pas encore indiqué : vos abonnés ne peuvent pas vous payer par ' + op.court + '.'}
            >
              <ActionForm action={definirMoyenEncaissementAction} className="space-y-3">
                <input type="hidden" name="operateur" value={o} />
                <fieldset>
                  <legend className="field-label">Vous recevez sur</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(Object.keys(TYPES_MOYEN) as TypeMoyen[]).map((t) => (
                      <label key={t} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-body-sm">
                        <input type="radio" name="type" value={t} defaultChecked={(m?.type ?? 'numero') === t} required />
                        {TYPES_MOYEN[t]}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div>
                  <label className="field-label" htmlFor={`valeur-${o}`}>Code marchand ou numéro</label>
                  <input
                    id={`valeur-${o}`}
                    name="valeur"
                    inputMode="numeric"
                    defaultValue={m ? (m.type === 'numero' ? numeroLisible(m.valeur) : m.valeur) : ''}
                    className="field"
                    placeholder={o === 'mtn' ? 'Exemple : 123456 ou 677 12 34 56' : 'Exemple : 699 12 34 56'}
                    required
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor={`titulaire-${o}`}>Nom affiché au payeur</label>
                  <input
                    id={`titulaire-${o}`}
                    name="titulaire"
                    defaultValue={m?.titulaire ?? entreprise.nom}
                    maxLength={80}
                    className="field"
                    required
                  />
                  <p className="mt-1 text-small text-muted-foreground">
                    Le nom que l’opérateur montre à l’abonné avant qu’il valide : il vérifie ainsi qu’il vous paie bien.
                  </p>
                </div>
                <p className="text-small text-muted-foreground">{AIDE[o]}</p>
                <SubmitButton pendingLabel="Enregistrement…"><Save size={16} /> Enregistrer</SubmitButton>
              </ActionForm>
              {m && exemple && (
                <div className="mt-4 border-t border-border pt-4">
                  <p className="text-small text-muted-foreground">
                    Pour une facture de 1 000 FCFA, l’abonné compose{' '}
                    <span className="num font-semibold text-brand-ink">{exemple.code}</span>
                    {exemple.complet ? '.' : ', puis suit le menu.'}
                  </p>
                  <ActionForm action={retirerMoyenEncaissementAction} className="mt-3">
                    <input type="hidden" name="operateur" value={o} />
                    <SubmitButton variant="outline" pendingLabel="…"><Trash2 size={16} /> Retirer {op.court}</SubmitButton>
                  </ActionForm>
                </div>
              )}
            </Section>
          );
        })}
      </div>

      <p className="mt-6 text-small text-muted-foreground">
        Seul le gérant peut changer ces informations.{' '}
        <Link href="/precollecteur/paiement-en-ligne" className="underline">Ancien paiement en ligne et reversements</Link>
      </p>
    </PrecoShell>
  );
}
