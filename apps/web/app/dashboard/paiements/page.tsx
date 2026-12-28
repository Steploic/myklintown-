import { redirect } from 'next/navigation';
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, BadgeCheck, Hourglass, Phone, Undo2, Wallet } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { EmptyState, Kpi, PageHeader, Section } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import {
  noterRemboursementManuelAction,
  noterReversementManuelAction,
  rembourserAction,
  reverserAction,
  statuerCompteReversementAction,
  trancherVirementAction,
  verifierVirementAction,
} from '@/lib/admin/paiements-actions';
import { virementsDisponibles } from '@/lib/paiement/fournisseur';
import { CANAUX, STATUTS_VIREMENT, type Canal, type StatutVirement } from '@/lib/paiement/regles';
import { etatCompteNotchPay, type EtatCompteNotchPay } from '@/lib/paiement/virements';
import { getCurrentProfile } from '@/lib/get-profile';
import { consulteAdministration } from '@/lib/roles';
import { getSupabase, parametre, rows, rpc } from '@/lib/server';
import { dateFr, dateHeureFr, fcfa, heureFr, telInternational, telLisible } from '@/lib/format';

export const metadata = { title: 'Paiements' };
export const dynamic = 'force-dynamic';

interface Solde {
  entreprise_id: string;
  nom: string;
  encaisse_fcfa: number;
  commission_fcfa: number;
  reverse_fcfa: number;
  en_cours_fcfa: number;
  disponible_fcfa: number;
  en_delai_fcfa: number;
  a_rembourser_fcfa: number;
  compte_statut: 'a_verifier' | 'valide' | 'refuse' | null;
  dernier_reversement_at: string | null;
}

interface Compte {
  entreprise_id: string;
  canal: Canal;
  telephone: string;
  titulaire: string;
  statut: string;
  declare_at: string;
  entreprises: { nom: string; telephone: string | null } | null;
}

interface Virement {
  id: string;
  reference: string;
  objet: 'reversement' | 'remboursement';
  fournisseur: string;
  paiement_en_ligne_id: string | null;
  canal: Canal;
  telephone: string;
  titulaire: string;
  montant_fcfa: number;
  statut: StatutVirement;
  fournisseur_reference: string | null;
  message: string | null;
  created_at: string;
  termine_at: string | null;
  entreprises: { nom: string } | null;
}

interface TropPercu {
  id: string;
  termine_at: string | null;
  montant_fcfa: number;
  a_rembourser_fcfa: number;
  telephone: string;
  canal: Canal;
  message: string | null;
  clients: { nom: string } | null;
  entreprises: { nom: string } | null;
}

const n = (x: unknown) => Number(x ?? 0);
const CHIP_COMPTE: Record<string, { label: string; chip: string }> = {
  valide: { label: 'Numéro vérifié', chip: 'chip-ok' },
  a_verifier: { label: 'Numéro à vérifier', chip: 'chip-relance' },
  refuse: { label: 'Numéro refusé', chip: 'chip-stop' },
};

/**
 * L'argent encaissé par Notch Pay pour les précollecteurs (migration
 * 20261129000030), pour l'équipe MyKlinTown : ce qui leur est dû, les
 * numéros à vérifier, les reversements, les remboursements des trop-perçus.
 */
export default async function PaiementsPage() {
  const profil = await getCurrentProfile();
  if (!consulteAdministration(profil?.role)) redirect('/dashboard');
  const lecture = profil?.role === 'observateur'; // consultation seule : aucune action
  const supabase = await getSupabase();
  const [s, c, v, t, delai, minimum, compteNotchPay] = await Promise.all([
    rpc(supabase, 'soldes_reversement'),
    supabase
      .from('comptes_reversement')
      .select('entreprise_id, canal, telephone, titulaire, statut, declare_at, entreprises(nom, telephone)')
      .eq('statut', 'a_verifier')
      .order('declare_at'),
    supabase
      .from('virements')
      .select('id, reference, objet, fournisseur, paiement_en_ligne_id, canal, telephone, titulaire, montant_fcfa, statut, fournisseur_reference, message, created_at, termine_at, entreprises(nom)')
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('paiements_en_ligne')
      .select('id, termine_at, montant_fcfa, a_rembourser_fcfa, telephone, canal, message, clients(nom), entreprises(nom)')
      .eq('statut', 'reussi')
      .gt('a_rembourser_fcfa', 0)
      .order('termine_at')
      .limit(200),
    parametre(supabase, 'reversement_delai_heures', 24),
    parametre(supabase, 'reversement_minimum_fcfa', 1000),
    etatCompteNotchPay(),
  ]);
  const soldes = rows<Solde>(s.data);
  const comptes = rows<Compte>(c.data);
  const virements = rows<Virement>(v.data);
  const remboursements = new Map(
    virements.filter((x) => x.objet === 'remboursement' && x.statut !== 'echoue').map((x) => [x.paiement_en_ligne_id, x]),
  );
  const tropPercus = rows<TropPercu>(t.data).filter((p) => remboursements.get(p.id)?.statut !== 'reussi');
  const aVerifier = virements.filter((x) => x.statut === 'a_verifier');
  const ouverts = virementsDisponibles();
  const total = (cle: keyof Solde) => soldes.reduce((acc, x) => acc + n(x[cle]), 0);
  const lectureKo = [s, c, v, t].some((r) => r.error);

  return (
    <PortalShell portalKey="mairie" currentPath="/dashboard/paiements">
      <PageHeader
        titre="Paiements"
        sousTitre="L’argent des abonnés, encaissé par Notch Pay sur le compte de MyKlinTown : ce qui revient aux précollecteurs, leurs reversements, les trop-perçus à rembourser."
      />

      {lectureKo && (
        <p role="alert" className="mb-4 rounded-md border border-terrain-stop/25 bg-terrain-stop/5 px-3 py-2 text-body-sm text-terrain-stop">
          Une partie des données n’a pas pu être lue (migration 20261129000030 jouée ?). Rechargez la page.
        </p>
      )}
      {!lecture && !ouverts && (
        <p className="mb-4 rounded-md border border-terrain-relance/30 bg-terrain-relance/5 px-3 py-2 text-body-sm text-brand-ink">
          Les virements Notch Pay ne sont pas ouverts sur ce déploiement (clé privée absente ou incompatible). Faites les
          virements depuis le tableau de bord Notch Pay, puis notez-les ici avec leur référence.
        </p>
      )}

      {compteNotchPay.etat !== 'ferme' && (
        <CompteNotchPay
          compte={compteNotchPay}
          du={total('disponible_fcfa') + total('en_delai_fcfa') + total('a_rembourser_fcfa')}
          enCours={total('en_cours_fcfa')}
        />
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Kpi label="Encaissé en ligne" valeur={fcfa(total('encaisse_fcfa'))} icon={ArrowDownToLine} ton="info" detail="Imputé sur les factures, trop-perçus exclus" />
        <Kpi label="Commission MyKlinTown" valeur={fcfa(total('commission_fcfa'))} icon={Wallet} ton="neutre" />
        <Kpi
          label="À reverser maintenant"
          valeur={fcfa(total('disponible_fcfa'))}
          icon={ArrowUpFromLine}
          ton={total('disponible_fcfa') > 0 ? 'relance' : 'ok'}
          detail={`+ ${fcfa(total('en_delai_fcfa'))} confirmés depuis moins de ${delai} h`}
        />
        <Kpi label="Déjà reversé" valeur={fcfa(total('reverse_fcfa'))} icon={BadgeCheck} ton="ok" detail={`${fcfa(total('en_cours_fcfa'))} en cours`} />
        <Kpi label="Trop-perçus à rembourser" valeur={fcfa(total('a_rembourser_fcfa'))} icon={Undo2} ton={tropPercus.length ? 'stop' : 'ok'} />
        <Kpi label="Virements à vérifier" valeur={aVerifier.length} icon={AlertTriangle} ton={aVerifier.length ? 'stop' : 'ok'} />
      </div>

      {aVerifier.length > 0 && (
        <Section
          titre={`Virements à vérifier (${aVerifier.length})`}
          sousTitre="Issue inconnue (délai dépassé, erreur de Notch Pay) : rien n’est renvoyé automatiquement. Cherchez la référence dans le tableau de bord Notch Pay, puis tranchez."
          className="mb-6 border-terrain-stop/30"
        >
          <ul className="space-y-3" data-testid="virements-a-verifier">
            {aVerifier.map((x) => (
              <li key={x.id} className="rounded-xl border border-terrain-stop/25 p-4">
                <LigneVirement v={x} />
                {!lecture && (
                  <div className="mt-3 grid gap-3 lg:grid-cols-3">
                    {x.fournisseur_reference && (
                      <ActionForm action={verifierVirementAction}>
                        <input type="hidden" name="reference" value={x.reference} />
                        <SubmitButton variant="outline" pendingLabel="Interrogation…">Redemander à Notch Pay</SubmitButton>
                      </ActionForm>
                    )}
                    <ActionForm action={trancherVirementAction} className="space-y-2">
                      <input type="hidden" name="reference" value={x.reference} />
                      <input type="hidden" name="decision" value="reussi" />
                      {!x.fournisseur_reference && (
                        <input name="fournisseur_reference" className="field" placeholder="Référence chez Notch Pay" required minLength={3} />
                      )}
                      <SubmitButton variant="secondary" pendingLabel="Enregistrement…">Reçu par le destinataire</SubmitButton>
                    </ActionForm>
                    <ActionForm action={trancherVirementAction}>
                      <input type="hidden" name="reference" value={x.reference} />
                      <input type="hidden" name="decision" value="echoue" />
                      <SubmitButton variant="outline" pendingLabel="Enregistrement…">Jamais parti</SubmitButton>
                    </ActionForm>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        titre={`Numéros de reversement à vérifier (${comptes.length})`}
        sousTitre="Appelez le gérant au numéro de son entreprise et faites-lui confirmer le numéro et le titulaire avant de valider. Un numéro changé repasse ici."
        className="mb-6"
      >
        {comptes.length === 0 ? (
          <EmptyState icon={Phone} titre="Aucun numéro à vérifier" />
        ) : (
          <ul className="space-y-3" data-testid="comptes-a-verifier">
            {comptes.map((x) => {
              const tel = telInternational(x.entreprises?.telephone);
              return (
                <li key={x.entreprise_id} className="grid gap-3 rounded-xl border border-border p-4 lg:grid-cols-[1fr_20rem]">
                  <div className="text-body-sm">
                    <p className="text-h2-sm font-semibold text-brand-ink">{x.entreprises?.nom ?? '—'}</p>
                    <p className="mt-1">
                      Reversements vers <strong className="num">{telLisible(x.telephone)}</strong> · {CANAUX[x.canal]?.label ?? x.canal} · au nom de{' '}
                      <strong>{x.titulaire}</strong>
                    </p>
                    <p className="text-muted-foreground">Déclaré le {dateHeureFr(x.declare_at)}</p>
                    <p className="mt-1">
                      Contact de l’entreprise :{' '}
                      {tel ? (
                        <a className="font-semibold text-brand-blue hover:underline" href={`tel:${tel}`}>
                          {telLisible(x.entreprises?.telephone)}
                        </a>
                      ) : (
                        '—'
                      )}
                    </p>
                  </div>
                  {!lecture && (
                    <div className="space-y-2">
                      <ActionForm action={statuerCompteReversementAction}>
                        <input type="hidden" name="entreprise_id" value={x.entreprise_id} />
                        <input type="hidden" name="telephone" value={x.telephone} />
                        <input type="hidden" name="decision" value="valide" />
                        <SubmitButton pendingLabel="Validation…">Vérifié avec le gérant</SubmitButton>
                      </ActionForm>
                      <ActionForm action={statuerCompteReversementAction} className="flex gap-2">
                        <input type="hidden" name="entreprise_id" value={x.entreprise_id} />
                        <input type="hidden" name="decision" value="refuse" />
                        <input name="motif" className="field" placeholder="Motif du refus" required aria-label="Motif du refus" />
                        <SubmitButton variant="outline" pendingLabel="…">Refuser</SubmitButton>
                      </ActionForm>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section
        titre="Ce qui revient aux précollecteurs"
        sousTitre={`Part du précollecteur : le paiement imputé sur la facture, moins la commission. Elle peut partir ${delai} h après la confirmation du paiement, à partir de ${fcfa(minimum)} par Notch Pay.`}
        className="mb-6"
        flush
      >
        {soldes.length === 0 ? (
          <EmptyState icon={Wallet} titre="Aucun paiement en ligne pour l’instant" />
        ) : (
          <ul className="divide-y divide-border" data-testid="soldes-precollecteurs">
            {soldes.map((x) => {
              const compte = CHIP_COMPTE[x.compte_statut ?? ''] ?? { label: 'Aucun numéro déclaré', chip: 'chip-neutre' };
              const dispo = n(x.disponible_fcfa);
              // Un reversement en cours (ou à vérifier) bloque le suivant : la base le refuserait.
              const peutVerser = !lecture && dispo > 0 && x.compte_statut === 'valide' && n(x.en_cours_fcfa) === 0;
              return (
                <li key={x.entreprise_id} className="grid gap-3 px-5 py-4 lg:grid-cols-[1fr_22rem]">
                  <div className="text-body-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-brand-ink">{x.nom}</span>
                      <span className={compte.chip}>{compte.label}</span>
                    </p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                      <Chiffre titre="À reverser" valeur={dispo} fort />
                      <Chiffre titre={`Moins de ${delai} h`} valeur={n(x.en_delai_fcfa)} />
                      <Chiffre titre="En cours" valeur={n(x.en_cours_fcfa)} />
                      <Chiffre titre="Reversé" valeur={n(x.reverse_fcfa)} />
                    </dl>
                    {x.dernier_reversement_at && <p className="mt-1 text-small text-muted-foreground">Dernier reversement le {dateFr(x.dernier_reversement_at)}</p>}
                  </div>
                  <div className="space-y-2">
                    {peutVerser && ouverts && (
                      <ActionForm action={reverserAction}>
                        <input type="hidden" name="entreprise_id" value={x.entreprise_id} />
                        <SubmitButton pendingLabel="Virement…" disabled={dispo < minimum}>
                          <ArrowUpFromLine size={16} /> Reverser {fcfa(dispo)} par Notch Pay
                        </SubmitButton>
                        {dispo < minimum && <p className="field-hint">Moins que le minimum ({fcfa(minimum)}) : la part attend le suivant.</p>}
                      </ActionForm>
                    )}
                    {peutVerser && (
                      <details className="rounded-md border border-border px-3 py-2">
                        <summary className="cursor-pointer text-body-sm font-medium text-brand-blue">Noter un reversement fait hors de l’application</summary>
                        <ActionForm action={noterReversementManuelAction} className="mt-2 space-y-2">
                          <input type="hidden" name="entreprise_id" value={x.entreprise_id} />
                          <p className="field-hint">Pour {fcfa(dispo)}, déjà envoyés depuis le tableau de bord Notch Pay ou autrement.</p>
                          <input name="reference" className="field" placeholder="Référence du virement" required minLength={3} aria-label="Référence du virement" />
                          <SubmitButton variant="outline" pendingLabel="Enregistrement…">Noter {fcfa(dispo)} reversés</SubmitButton>
                        </ActionForm>
                      </details>
                    )}
                    {dispo > 0 && x.compte_statut !== 'valide' && (
                      <p className="field-hint">Rien ne part tant que le numéro de reversement n’est pas vérifié.</p>
                    )}
                    {n(x.en_cours_fcfa) > 0 && <p className="field-hint">Un reversement est en cours : le suivant partira après lui.</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section
        titre={`Trop-perçus à rembourser (${tropPercus.length})`}
        sousTitre="Paiements confirmés sur une facture déjà réglée ou annulée : la somme non imputée revient au numéro qui a payé."
        className="mb-6"
      >
        {tropPercus.length === 0 ? (
          <EmptyState icon={Undo2} titre="Aucun trop-perçu à rembourser" />
        ) : (
          <ul className="space-y-3" data-testid="trop-percus">
            {tropPercus.map((p) => {
              const r = remboursements.get(p.id);
              return (
                <li key={p.id} className="grid gap-3 rounded-xl border border-border p-4 lg:grid-cols-[1fr_20rem]">
                  <div className="text-body-sm">
                    <p className="font-semibold text-brand-ink">
                      {fcfa(p.a_rembourser_fcfa)} à {p.clients?.nom ?? 'l’abonné'} <span className="font-normal text-muted-foreground">({p.entreprises?.nom ?? '—'})</span>
                    </p>
                    <p>
                      Vers <span className="num">{telLisible(p.telephone)}</span> · {CANAUX[p.canal]?.court ?? p.canal} · payé le {dateHeureFr(p.termine_at)} ({fcfa(p.montant_fcfa)})
                    </p>
                    {p.message && <p className="text-muted-foreground">{p.message}</p>}
                  </div>
                  <div className="space-y-2">
                    {r ? (
                      <p className={STATUTS_VIREMENT[r.statut].chip}>Remboursement {STATUTS_VIREMENT[r.statut].label.toLowerCase()}</p>
                    ) : lecture ? (
                      <p className="chip-relance">À rembourser</p>
                    ) : (
                      <>
                        {ouverts && (
                          <ActionForm action={rembourserAction}>
                            <input type="hidden" name="paiement_id" value={p.id} />
                            <SubmitButton variant="secondary" pendingLabel="Virement…">
                              <Undo2 size={16} /> Rembourser par Mobile Money
                            </SubmitButton>
                          </ActionForm>
                        )}
                        <details className="rounded-md border border-border px-3 py-2">
                          <summary className="cursor-pointer text-body-sm font-medium text-brand-blue">Noter un remboursement fait hors de l’application</summary>
                          <ActionForm action={noterRemboursementManuelAction} className="mt-2 space-y-2">
                            <input type="hidden" name="paiement_id" value={p.id} />
                            <input name="reference" className="field" placeholder="Référence du remboursement" required minLength={3} aria-label="Référence du remboursement" />
                            <SubmitButton variant="outline" pendingLabel="Enregistrement…">Noter remboursé</SubmitButton>
                          </ActionForm>
                        </details>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section titre="Derniers virements" flush>
        {virements.length === 0 ? (
          <EmptyState icon={Hourglass} titre="Aucun virement pour l’instant" />
        ) : (
          <ul className="divide-y divide-border">
            {virements.slice(0, 50).map((x) => (
              <li key={x.id} className="px-5 py-3">
                <LigneVirement v={x} />
                {!lecture && x.statut === 'envoye' && x.fournisseur_reference && (
                  <ActionForm action={verifierVirementAction} className="mt-2">
                    <input type="hidden" name="reference" value={x.reference} />
                    <SubmitButton variant="ghost" pendingLabel="Interrogation…">Redemander à Notch Pay</SubmitButton>
                  </ActionForm>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </PortalShell>
  );
}

/**
 * Le solde du compte Notch Pay, lu à chaque affichage, face à ce que MyKlinTown
 * doit (parts des précollecteurs pas encore reversées, trop-perçus). Lu
 * correctement, il prouve aussi que les clés du déploiement sont acceptées.
 */
function CompteNotchPay({ compte, du, enCours }: { compte: Exclude<EtatCompteNotchPay, { etat: 'ferme' }>; du: number; enCours: number }) {
  if (compte.etat === 'erreur') {
    return (
      <p role="alert" data-testid="compte-notchpay" className="mb-4 rounded-md border border-terrain-stop/25 bg-terrain-stop/5 px-3 py-2 text-body-sm text-terrain-stop">
        Solde Notch Pay illisible : {compte.message}
      </p>
    );
  }
  const manque = du - (compte.disponible + compte.enAttente);
  return (
    <section data-testid="compte-notchpay" className="card-soft mb-6 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-body-sm font-medium text-muted-foreground">Solde du compte Notch Pay</p>
          <p className="num mt-1 text-[1.75rem] font-bold leading-none text-brand-ink">{fcfa(compte.disponible)}</p>
          <p className="mt-2 text-small text-muted-foreground">
            disponible · {fcfa(compte.enAttente)} en attente · lu à {heureFr(compte.luA)}
          </p>
        </div>
        <span className={manque > 0 ? 'chip-stop' : 'chip-ok'}>{manque > 0 ? `Il manque ${fcfa(manque)}` : 'Couvre ce qui est dû'}</span>
      </div>
      <p className="mt-3 text-body-sm text-muted-foreground">
        Dû par MyKlinTown : <strong className="num text-brand-ink">{fcfa(du)}</strong> (parts des précollecteurs pas encore
        reversées, trop-perçus à rembourser){enCours > 0 && <>, sans compter {fcfa(enCours)} de virements en cours</>}.
      </p>
      {manque > 0 && (
        <p className="mt-2 text-body-sm text-terrain-stop">
          Le solde ne couvre pas tout : frais Notch Pay plus élevés que la commission, retrait fait hors de l’application,
          ou paiements encore en attente chez Notch Pay. Vérifiez dans le tableau de bord Notch Pay avant de reverser.
        </p>
      )}
    </section>
  );
}

function Chiffre({ titre, valeur, fort }: { titre: string; valeur: number; fort?: boolean }) {
  return (
    <div>
      <dt className="text-small text-muted-foreground">{titre}</dt>
      <dd className={fort ? 'num font-bold text-brand-ink' : 'num'}>{fcfa(valeur)}</dd>
    </div>
  );
}

function LigneVirement({ v }: { v: Virement }) {
  const st = STATUTS_VIREMENT[v.statut] ?? STATUTS_VIREMENT.prepare;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 text-body-sm">
      <span className="min-w-0">
        <span className="block font-semibold text-brand-ink">
          {v.objet === 'reversement' ? 'Reversement' : 'Remboursement'} · {v.entreprises?.nom ?? '—'}
        </span>
        <span className="block text-small text-muted-foreground">
          {dateHeureFr(v.created_at)} · vers {telLisible(v.telephone)} ({v.titulaire}) · {v.fournisseur === 'manuel' ? 'hors application' : 'Notch Pay'}
          {v.fournisseur_reference && <> · réf. {v.fournisseur_reference}</>}
        </span>
        {v.message && <span className="block text-small text-muted-foreground">{v.message}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="num font-semibold">{fcfa(v.montant_fcfa)}</span>
        <span className={st.chip}>{st.label}</span>
      </span>
    </div>
  );
}
