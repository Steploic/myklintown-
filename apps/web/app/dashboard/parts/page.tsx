import { redirect } from 'next/navigation';
import { AlertTriangle, BadgeCheck, Check, Hourglass, Percent, Save, Trash2, X } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { EmptyState, Kpi, PageHeader, Section } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import {
  definirMoyenMyklintownAction,
  noterVersementAction,
  retirerMoyenMyklintownAction,
  traiterVersementAction,
} from '@/lib/paiement/part-actions';
import { etatPart, METHODES_VERSEMENT, soldePart, STATUTS_VERSEMENT, type SoldePart, type StatutVersement } from '@/lib/paiement/part';
import { numeroLisible, OPERATEURS, TYPES_MOYEN, type MoyenEncaissement, type Operateur, type TypeMoyen } from '@/lib/paiement/direct';
import { getCurrentProfile } from '@/lib/get-profile';
import { consulteAdministration } from '@/lib/roles';
import { getSupabase, rows, rpc } from '@/lib/server';
import { dateFr, dateHeureFr, fcfa } from '@/lib/format';

export const metadata = { title: 'Parts MyKlinTown' };

interface Versement {
  id: string;
  entreprise_id: string;
  montant_fcfa: number;
  methode: string;
  reference: string | null;
  statut: StatutVersement;
  declare_at: string;
  motif: string | null;
  entreprises: { nom: string } | null;
}

/**
 * Paiement direct (migration 20261221000038), pour l'équipe MyKlinTown : ce que
 * chaque précollecteur doit (10 % de ses paiements validés depuis le
 * 17/12/2026), ses versements à confirmer, les versements reçus à noter, et
 * les numéros où MyKlinTown reçoit les parts. La suspension reste une décision
 * de l'équipe.
 */
export default async function PartsPage() {
  const profil = await getCurrentProfile();
  if (!consulteAdministration(profil?.role)) redirect('/dashboard');
  const lecture = profil?.role === 'observateur'; // consultation seule : aucune action
  const supabase = await getSupabase();
  const [so, ve, mo] = await Promise.all([
    rpc(supabase, 'parts_myklintown'),
    supabase
      .from('versements_part')
      .select('id, entreprise_id, montant_fcfa, methode, reference, statut, declare_at, motif, entreprises(nom)')
      .order('declare_at', { ascending: false })
      .limit(200),
    supabase.from('moyens_myklintown').select('operateur, type, valeur, titulaire, maj_at'),
  ]);
  const disponible = !so.error;
  const soldes = rows<SoldePart>(so.data).map(soldePart).sort((a, b) => b.jours_retard - a.jours_retard || b.reste_fcfa - a.reste_fcfa);
  const versements = rows<Versement>(ve.data);
  const aConfirmer = versements.filter((v) => v.statut === 'declare');
  const moyens = rows<MoyenEncaissement & { maj_at: string }>(mo.data);
  const total = (cle: 'du_fcfa' | 'verse_fcfa' | 'en_attente_fcfa' | 'reste_fcfa') => soldes.reduce((acc, x) => acc + x[cle], 0);
  const enRetard = soldes.filter((x) => x.jours_retard > 0 && x.reste_fcfa > 0);
  const aNoter = soldes.filter((x) => x.reste_fcfa - x.en_attente_fcfa > 0);

  return (
    <PortalShell portalKey="mairie" currentPath="/dashboard/parts">
      <PageHeader
        titre="Parts MyKlinTown"
        sousTitre="Les abonnés paient les précollecteurs directement ; chaque précollecteur verse chaque semaine à MyKlinTown sa part de ses paiements validés."
      />

      {!disponible ? (
        <div className="card-soft">
          <EmptyState icon={Percent} titre="Migration à jouer" texte="La part de MyKlinTown arrive avec la migration 20261221000038." />
        </div>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Part due" valeur={fcfa(total('du_fcfa'))} icon={Percent} ton="info" detail="depuis le 17/12/2026" />
            <Kpi label="Versé" valeur={fcfa(total('verse_fcfa'))} icon={BadgeCheck} ton="ok" />
            <Kpi label="À confirmer" valeur={aConfirmer.length} icon={Hourglass} ton={aConfirmer.length ? 'relance' : 'ok'} detail={fcfa(total('en_attente_fcfa'))} />
            <Kpi label="En retard" valeur={enRetard.length} icon={AlertTriangle} ton={enRetard.length ? 'stop' : 'ok'} detail={fcfa(total('reste_fcfa'))} />
          </div>

          {aConfirmer.length > 0 && (
            <Section
              className="mb-6"
              titre={`Versements à confirmer (${aConfirmer.length})`}
              sousTitre="Confirmez quand l’argent est arrivé sur le numéro de MyKlinTown avec le même identifiant ; sinon rejetez, avec un motif que le gérant verra."
              flush
            >
              <ul className="divide-y divide-border">
                {aConfirmer.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-body-sm">
                    <span className="min-w-0">
                      <span className="block font-semibold text-brand-ink">{v.entreprises?.nom ?? '—'} · {fcfa(v.montant_fcfa)}</span>
                      <span className="block text-small text-muted-foreground">
                        {dateHeureFr(v.declare_at)} · {METHODES_VERSEMENT[v.methode] ?? v.methode} · identifiant{' '}
                        <span className="num font-semibold text-brand-ink">{v.reference ?? '—'}</span>
                      </span>
                    </span>
                    {!lecture && <span className="flex flex-wrap items-start gap-2">
                      <ActionForm action={traiterVersementAction}>
                        <input type="hidden" name="versement_id" value={v.id} />
                        <input type="hidden" name="decision" value="confirmer" />
                        <SubmitButton pendingLabel="…"><Check size={16} /> Confirmer</SubmitButton>
                      </ActionForm>
                      <details className="group">
                        <summary className="btn-outline cursor-pointer list-none"><X size={16} /> Rejeter</summary>
                        <ActionForm action={traiterVersementAction} className="mt-2 flex flex-wrap items-start gap-2">
                          <input type="hidden" name="versement_id" value={v.id} />
                          <input type="hidden" name="decision" value="rejeter" />
                          <input name="motif" required minLength={3} maxLength={300} className="field" placeholder="Motif (vu par le gérant)" aria-label="Motif du rejet" />
                          <SubmitButton variant="outline" pendingLabel="…">Rejeter</SubmitButton>
                        </ActionForm>
                      </details>
                    </span>}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section className="mb-6" titre="Par précollecteur" sousTitre="Les plus en retard d’abord. La suspension reste une décision de l’équipe." flush>
            {soldes.length === 0 ? (
              <p className="px-5 py-4 text-body-sm text-muted-foreground">Aucune part due pour le moment : aucun paiement validé depuis le 17/12/2026.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-body-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-small text-muted-foreground">
                      <th className="px-5 py-2 font-medium">Précollecteur</th>
                      <th className="px-3 py-2 text-right font-medium">Dû</th>
                      <th className="px-3 py-2 text-right font-medium">Versé</th>
                      <th className="px-3 py-2 text-right font-medium">À confirmer</th>
                      <th className="px-3 py-2 text-right font-medium">Reste</th>
                      <th className="px-5 py-2 font-medium">État</th>
                    </tr>
                  </thead>
                  <tbody>
                    {soldes.map((x) => {
                      const etat = etatPart(x);
                      return (
                        <tr key={x.entreprise_id} className="border-b border-border last:border-0">
                          <td className="px-5 py-2.5 font-semibold text-brand-ink">{x.nom}</td>
                          <td className="num px-3 py-2.5 text-right">{fcfa(x.du_fcfa)}</td>
                          <td className="num px-3 py-2.5 text-right">{fcfa(x.verse_fcfa)}</td>
                          <td className="num px-3 py-2.5 text-right">{fcfa(x.en_attente_fcfa)}</td>
                          <td className="num px-3 py-2.5 text-right font-semibold">{fcfa(x.reste_fcfa)}</td>
                          <td className="px-5 py-2.5">
                            <span className={etat.chip}>{etat.label}</span>
                            {x.jours_retard > 0 && x.plus_ancienne_part && (
                              <span className="block text-small text-muted-foreground">plus ancienne part : {dateFr(x.plus_ancienne_part)}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <div className="grid gap-5 lg:grid-cols-2">
            {!lecture && (
              <Section titre="Noter un versement reçu" sousTitre="Espèces au bureau, virement, ou Mobile Money reçu sans déclaration : confirmé tout de suite.">
                {aNoter.length === 0 ? (
                  <p className="text-body-sm text-muted-foreground">Aucun précollecteur n’a de part restant à verser.</p>
                ) : (
                  <ActionForm action={noterVersementAction} className="space-y-3" resetOnSuccess>
                    <div>
                      <label className="field-label" htmlFor="part-entreprise">Précollecteur</label>
                      <select id="part-entreprise" name="entreprise_id" className="field" required>
                        {aNoter.map((x) => (
                          <option key={x.entreprise_id} value={x.entreprise_id}>{x.nom} · reste {fcfa(x.reste_fcfa - x.en_attente_fcfa)}</option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="field-label" htmlFor="part-methode">Moyen</label>
                        <select id="part-methode" name="methode" className="field" required>
                          {Object.entries(METHODES_VERSEMENT).map(([cle, label]) => (
                            <option key={cle} value={cle}>{label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="field-label" htmlFor="part-montant">Montant (FCFA)</label>
                        <input id="part-montant" name="montant" type="number" inputMode="numeric" min={1} required className="field" />
                      </div>
                    </div>
                    <div>
                      <label className="field-label" htmlFor="part-reference">Identifiant ou n° de reçu</label>
                      <input id="part-reference" name="reference" maxLength={60} className="field" placeholder="Obligatoire pour MTN et Orange" />
                    </div>
                    <SubmitButton pendingLabel="Enregistrement…"><Save size={16} /> Noter le versement</SubmitButton>
                  </ActionForm>
                )}
              </Section>
            )}

            <Section titre="Numéros de MyKlinTown" sousTitre="Où les précollecteurs versent les parts. Ils les voient sur leur page « Part MyKlinTown ».">
              <div className="space-y-5">
                {(Object.keys(OPERATEURS) as Operateur[]).map((o) => {
                  const m = moyens.find((x) => x.operateur === o);
                  return (
                    <div key={o} className="rounded-lg border border-border p-3">
                      <p className="font-semibold text-brand-ink">{OPERATEURS[o].label}</p>
                      <p className="text-small text-muted-foreground">
                        {m ? `${TYPES_MOYEN[m.type]} ${m.type === 'numero' ? numeroLisible(m.valeur) : m.valeur} · ${m.titulaire} · ${dateHeureFr(m.maj_at)}` : 'Pas encore indiqué.'}
                      </p>
                      {!lecture && (
                        <ActionForm action={definirMoyenMyklintownAction} className="mt-2 space-y-2">
                          <input type="hidden" name="operateur" value={o} />
                          <div className="flex flex-wrap gap-3 text-body-sm">
                            {(Object.keys(TYPES_MOYEN) as TypeMoyen[]).map((t) => (
                              <label key={t} className="flex items-center gap-1.5">
                                <input type="radio" name="type" value={t} defaultChecked={(m?.type ?? 'numero') === t} required /> {TYPES_MOYEN[t]}
                              </label>
                            ))}
                          </div>
                          <input name="valeur" inputMode="numeric" required className="field" aria-label={`Code marchand ou numéro ${OPERATEURS[o].court}`}
                            defaultValue={m ? (m.type === 'numero' ? numeroLisible(m.valeur) : m.valeur) : ''} placeholder="Code marchand ou numéro" />
                          <input name="titulaire" required maxLength={80} className="field" aria-label={`Nom affiché au payeur ${OPERATEURS[o].court}`}
                            defaultValue={m?.titulaire ?? 'MyKlinTown SARL'} />
                          <SubmitButton pendingLabel="…"><Save size={16} /> Enregistrer</SubmitButton>
                        </ActionForm>
                      )}
                      {!lecture && m && (
                        <ActionForm action={retirerMoyenMyklintownAction} className="mt-2">
                          <input type="hidden" name="operateur" value={o} />
                          <SubmitButton variant="outline" pendingLabel="…"><Trash2 size={16} /> Retirer</SubmitButton>
                        </ActionForm>
                      )}
                    </div>
                  );
                })}
              </div>
            </Section>
          </div>

          <Section className="mt-6" titre="Derniers versements" flush>
            {versements.length === 0 ? (
              <p className="px-5 py-4 text-body-sm text-muted-foreground">Aucun versement pour le moment.</p>
            ) : (
              <ul className="divide-y divide-border">
                {versements.slice(0, 50).map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-body-sm">
                    <span className="min-w-0">
                      {dateHeureFr(v.declare_at)} · <span className="font-semibold">{v.entreprises?.nom ?? '—'}</span> · {fcfa(v.montant_fcfa)} ·{' '}
                      {METHODES_VERSEMENT[v.methode] ?? v.methode}
                      {v.reference ? <> · <span className="num">{v.reference}</span></> : null}
                      {v.statut === 'rejete' && v.motif ? <> · {v.motif}</> : null}
                    </span>
                    <span className={STATUTS_VERSEMENT[v.statut].chip}>{STATUTS_VERSEMENT[v.statut].label}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </PortalShell>
  );
}
