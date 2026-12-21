import Link from 'next/link';
import { AlertTriangle, Info, Percent } from 'lucide-react';
import { PrecoShell } from '@/components/precollecteur/shell';
import { EmptyState, Kpi, PageHeader, Section } from '@/components/ui/blocks';
import { PaiementDirect } from '@/components/paiement/paiement-direct';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { declarerVersementAction } from '@/lib/paiement/part-actions';
import { aVerser, etatPart, METHODES_VERSEMENT, soldePart, STATUTS_VERSEMENT, type SoldePart, type StatutVersement } from '@/lib/paiement/part';
import type { MoyenEncaissement } from '@/lib/paiement/direct';
import { parametre, rows, rpc } from '@/lib/server';
import { dateFr, dateHeureFr, fcfa } from '@/lib/format';

export const metadata = { title: 'Part MyKlinTown' };

interface Versement {
  id: string;
  montant_fcfa: number;
  methode: string;
  reference: string | null;
  statut: StatutVersement;
  declare_at: string;
  traite_at: string | null;
  motif: string | null;
}

interface PartPaiement {
  id: string;
  created_at: string;
  valide_at: string | null;
  montant_fcfa: number;
  part_mykt_fcfa: number;
  methode: string;
  clients: { nom: string } | null;
}

/**
 * Paiement direct (migrations 20261217000037 et 20261221000038) : les abonnés
 * paient le précollecteur ; il verse chaque semaine à MyKlinTown sa part de
 * chaque paiement validé, sur les numéros de MyKlinTown, puis la déclare.
 */
export default async function PartMyklintownPage() {
  const { supabase, entreprise } = await requireEntreprise();
  const [so, ve, mo, pa, taux] = await Promise.all([
    rpc(supabase, 'parts_myklintown'),
    supabase
      .from('versements_part')
      .select('id, montant_fcfa, methode, reference, statut, declare_at, traite_at, motif')
      .eq('entreprise_id', entreprise.id)
      .order('declare_at', { ascending: false })
      .limit(30),
    supabase.from('moyens_myklintown').select('operateur, type, valeur, titulaire'),
    supabase
      .from('paiements_clients')
      .select('id, created_at, valide_at, montant_fcfa, part_mykt_fcfa, methode, clients(nom)')
      .eq('entreprise_id', entreprise.id)
      .eq('statut', 'valide')
      .not('part_mykt_fcfa', 'is', null)
      .order('created_at', { ascending: false })
      .limit(30),
    parametre(supabase, 'commission_taux', 0.1),
  ]);

  const disponible = !so.error;
  const brut = rows<SoldePart>(so.data).find((l) => l.entreprise_id === entreprise.id);
  const s = soldePart(brut ?? { entreprise_id: entreprise.id });
  const etat = etatPart(s);
  const montant = aVerser(s);
  const versements = rows<Versement>(ve.data);
  const moyens = rows<MoyenEncaissement>(mo.data);
  const parts = rows<PartPaiement>(pa.data);
  const pct = `${Math.round(taux * 100)} %`;

  return (
    <PrecoShell path="/precollecteur/part-myklintown">
      <PageHeader
        titre="Part MyKlinTown"
        sousTitre={`Vos abonnés vous paient directement. Chaque semaine, vous versez à MyKlinTown sa part : ${pct} de chaque paiement validé, espèces comprises.`}
      />

      {!disponible ? (
        <div className="card-soft">
          <EmptyState icon={Percent} titre="Bientôt disponible" texte="Le suivi de la part de MyKlinTown arrive avec la prochaine mise à jour." />
        </div>
      ) : (
        <>
          {s.jours_retard > 0 && (
            <div role="alert" className="mb-6 flex items-start gap-2 rounded-xl border border-terrain-stop/30 bg-terrain-stop/5 px-4 py-3 text-body-sm text-terrain-stop">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <p>
                <span className="font-semibold">{etat.label}.</span> La plus ancienne part non versée date du{' '}
                {s.plus_ancienne_part ? dateFr(s.plus_ancienne_part) : '—'} : le versement se fait chaque semaine ({s.delai_jours} jours).
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Part due" valeur={fcfa(s.du_fcfa)} detail="paiements validés depuis le 17/12/2026" ton="info" icon={Percent} />
            <Kpi label="Versé" valeur={fcfa(s.verse_fcfa)} detail="confirmé par MyKlinTown" ton="ok" icon={Percent} />
            <Kpi label="En attente" valeur={fcfa(s.en_attente_fcfa)} detail="déclaré, à confirmer" ton="relance" icon={Percent} />
            <Kpi label="Reste à verser" valeur={fcfa(s.reste_fcfa)} detail={etat.label} ton={s.jours_retard > 0 ? 'stop' : 'relance'} icon={Percent} />
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <Section titre="Verser à MyKlinTown" sousTitre={montant > 0 ? `${fcfa(montant)} à verser` : 'Rien à verser pour le moment.'}>
              {montant <= 0 ? (
                <p className="text-body-sm text-muted-foreground">
                  {s.en_attente_fcfa > 0
                    ? 'Vos versements déclarés attendent la confirmation de MyKlinTown.'
                    : 'Vous êtes à jour. La part de chaque nouveau paiement validé s’ajoutera ici.'}
                </p>
              ) : moyens.length === 0 ? (
                <p className="flex items-start gap-2 text-body-sm text-muted-foreground">
                  <Info size={16} className="mt-0.5 shrink-0 text-brand-blue" />
                  MyKlinTown n’a pas encore indiqué ses numéros de paiement : l’équipe vous les communique.
                </p>
              ) : (
                <PaiementDirect moyens={moyens} montant={montant} precollecteur="MyKlinTown" declarer={declarerVersementAction} />
              )}
            </Section>

            <Section titre="Vos versements" flush>
              {versements.length === 0 ? (
                <p className="px-5 py-4 text-body-sm text-muted-foreground">Aucun versement pour le moment.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {versements.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-body-sm">
                      <span className="min-w-0">
                        <span className="block font-semibold text-brand-ink">{fcfa(v.montant_fcfa)} · {METHODES_VERSEMENT[v.methode] ?? v.methode}</span>
                        <span className="block text-small text-muted-foreground">
                          {dateHeureFr(v.declare_at)}
                          {v.reference ? <> · <span className="num">{v.reference}</span></> : null}
                          {v.statut === 'rejete' && v.motif ? <> · {v.motif}</> : null}
                        </span>
                      </span>
                      <span className={STATUTS_VERSEMENT[v.statut].chip}>{STATUTS_VERSEMENT[v.statut].label}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <Section className="mt-6" titre="Dernières parts" sousTitre="Une part est comptée quand vous validez le paiement de l’abonné." flush>
            {parts.length === 0 ? (
              <p className="px-5 py-4 text-body-sm text-muted-foreground">Aucun paiement validé depuis le 17/12/2026.</p>
            ) : (
              <ul className="divide-y divide-border">
                {parts.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-body-sm">
                    <span className="min-w-0 truncate">
                      {dateFr(p.valide_at ?? p.created_at)} · {p.clients?.nom ?? '—'} · {fcfa(p.montant_fcfa)} ({METHODES_VERSEMENT[p.methode] ?? p.methode})
                    </span>
                    <span className="num shrink-0 font-semibold text-brand-ink">{fcfa(p.part_mykt_fcfa)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <p className="mt-6 text-small text-muted-foreground">
            Un paiement de l’abonné compte quand vous le validez dans{' '}
            <Link href="/precollecteur/facturation" className="underline">Factures &amp; relances</Link>. Pour un versement en espèces,
            voyez l’équipe MyKlinTown : elle le note elle-même.
          </p>
        </>
      )}
    </PrecoShell>
  );
}
