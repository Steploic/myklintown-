import { ArrowUpFromLine, BadgeCheck, Hourglass } from 'lucide-react';
import { EmptyState, Section } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { declarerCompteReversementAction } from '@/lib/paiement/actions';
import { CANAUX, STATUTS_VIREMENT, type Canal, type StatutVirement } from '@/lib/paiement/regles';
import { dateFr, dateHeureFr, fcfa, telLisible } from '@/lib/format';

export interface SoldePrecollecteur {
  reverse_fcfa: number;
  en_cours_fcfa: number;
  disponible_fcfa: number;
  en_delai_fcfa: number;
}

export interface CompteReversement {
  canal: Canal;
  telephone: string;
  titulaire: string;
  statut: 'a_verifier' | 'valide' | 'refuse';
  motif: string | null;
}

export interface ReversementRecu {
  id: string;
  montant_fcfa: number;
  statut: StatutVirement;
  telephone: string;
  fournisseur_reference: string | null;
  created_at: string;
  termine_at: string | null;
}

const ETAT_COMPTE = {
  valide: { label: 'Vérifié par MyKlinTown', chip: 'chip-ok' },
  a_verifier: { label: 'En cours de vérification', chip: 'chip-relance' },
  refuse: { label: 'Refusé', chip: 'chip-stop' },
} as const;

/** Statut d'un reversement, vu par le précollecteur (« à vérifier » reste « en cours » pour lui). */
const VU_PAR_LE_GERANT: Record<StatutVirement, { label: string; chip: string }> = {
  ...STATUTS_VIREMENT,
  prepare: STATUTS_VIREMENT.envoye,
  a_verifier: STATUTS_VIREMENT.envoye,
};

/**
 * Ce que MyKlinTown reverse au précollecteur (migration 20261129000030) :
 * son solde, le numéro où il reçoit l'argent (vérifié par l'équipe avant tout
 * virement), ses reversements.
 */
export function ReversementsPrecollecteur({
  solde,
  compte,
  reversements,
  telephoneEntreprise,
  nomGerant,
  delaiHeures,
}: {
  solde: SoldePrecollecteur | null;
  compte: CompteReversement | null;
  reversements: ReversementRecu[];
  telephoneEntreprise: string | null;
  nomGerant: string | null;
  delaiHeures: number;
}) {
  const aRecevoir = Number(solde?.disponible_fcfa ?? 0) + Number(solde?.en_delai_fcfa ?? 0);
  const etat = compte ? ETAT_COMPTE[compte.statut] : null;

  return (
    <Section
      titre="Vos reversements"
      sousTitre={`MyKlinTown vous reverse vos paiements en ligne, commission déduite, sur votre numéro Mobile Money vérifié, ${delaiHeures} h au moins après chaque paiement.`}
      className="mb-6"
    >
      <dl className="grid grid-cols-3 gap-3 text-body-sm" data-testid="solde-reversement">
        <div className="rounded-lg bg-muted/60 p-3">
          <dt className="flex items-center gap-1.5 text-muted-foreground"><Hourglass size={14} /> À recevoir</dt>
          <dd className="num mt-1 text-h2-sm font-bold text-brand-ink">{fcfa(aRecevoir)}</dd>
        </div>
        <div className="rounded-lg bg-muted/60 p-3">
          <dt className="flex items-center gap-1.5 text-muted-foreground"><ArrowUpFromLine size={14} /> En cours d’envoi</dt>
          <dd className="num mt-1 text-h2-sm font-bold text-brand-ink">{fcfa(Number(solde?.en_cours_fcfa ?? 0))}</dd>
        </div>
        <div className="rounded-lg bg-muted/60 p-3">
          <dt className="flex items-center gap-1.5 text-muted-foreground"><BadgeCheck size={14} /> Déjà reçu</dt>
          <dd className="num mt-1 text-h2-sm font-bold text-terrain-ok">{fcfa(Number(solde?.reverse_fcfa ?? 0))}</dd>
        </div>
      </dl>

      <div className="mt-5 rounded-xl border border-border p-4">
        <p className="flex flex-wrap items-center gap-2 font-semibold text-brand-ink">
          Numéro de reversement
          {etat && <span className={etat.chip}>{etat.label}</span>}
        </p>
        {compte ? (
          <p className="mt-1 text-body-sm">
            <span className="num font-semibold">{telLisible(compte.telephone)}</span> · {CANAUX[compte.canal]?.label ?? compte.canal} · au nom de {compte.titulaire}
          </p>
        ) : (
          <p className="mt-1 text-body-sm text-muted-foreground">Indiquez le numéro Mobile Money où recevoir vos reversements.</p>
        )}
        {compte?.statut === 'refuse' && compte.motif && (
          <p className="mt-2 rounded-md border border-terrain-stop/25 bg-terrain-stop/5 px-3 py-2 text-body-sm text-terrain-stop">Motif : {compte.motif}</p>
        )}
        {compte?.statut === 'a_verifier' && (
          <p className="mt-2 text-small text-muted-foreground">L’équipe MyKlinTown vous appelle pour le confirmer avant tout virement : c’est ce qui protège votre argent si quelqu’un accède à votre compte.</p>
        )}

        <details className="mt-3" open={!compte || compte.statut === 'refuse'}>
          <summary className="cursor-pointer text-body-sm font-medium text-brand-blue">{compte ? 'Changer de numéro' : 'Déclarer mon numéro'}</summary>
          <ActionForm action={declarerCompteReversementAction} className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="field-label" htmlFor="reversement-canal">Opérateur</label>
              <select id="reversement-canal" name="canal" className="field" defaultValue={compte?.canal ?? 'cm.mtn'}>
                {(Object.keys(CANAUX) as Canal[]).map((c) => (
                  <option key={c} value={c}>{CANAUX[c].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="reversement-telephone">Numéro</label>
              <input
                id="reversement-telephone"
                name="telephone"
                className="field"
                inputMode="tel"
                autoComplete="tel"
                placeholder="6 77 12 34 56"
                defaultValue={compte?.telephone ?? telephoneEntreprise ?? ''}
                required
              />
            </div>
            <div>
              <label className="field-label" htmlFor="reversement-titulaire">Titulaire du compte</label>
              <input
                id="reversement-titulaire"
                name="titulaire"
                className="field"
                autoComplete="name"
                defaultValue={compte?.titulaire ?? nomGerant ?? ''}
                required
                minLength={2}
                maxLength={120}
              />
            </div>
            <div className="sm:col-span-3">
              {compte?.statut === 'valide' && (
                <p className="field-hint mb-2">Un nouveau numéro devra être vérifié à nouveau : les reversements attendent cette vérification.</p>
              )}
              <SubmitButton pendingLabel="Enregistrement…">Enregistrer ce numéro</SubmitButton>
            </div>
          </ActionForm>
        </details>
      </div>

      <h3 className="mt-5 text-body font-semibold text-brand-ink">Reversements reçus</h3>
      {reversements.length === 0 ? (
        <EmptyState icon={ArrowUpFromLine} titre="Aucun reversement pour l’instant" />
      ) : (
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border" data-testid="reversements">
          {reversements.map((r) => {
            const st = VU_PAR_LE_GERANT[r.statut];
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-body-sm">
                <span>
                  {r.termine_at && r.statut === 'reussi' ? `Reçu le ${dateFr(r.termine_at)}` : dateHeureFr(r.created_at)} · {telLisible(r.telephone)}
                  {r.fournisseur_reference && r.statut === 'reussi' && <span className="text-muted-foreground"> · réf. {r.fournisseur_reference}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className="num font-semibold">{fcfa(r.montant_fcfa)}</span>
                  <span className={st.chip}>{st.label}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
