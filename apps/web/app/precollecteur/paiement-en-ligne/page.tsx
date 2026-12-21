import Link from 'next/link';
import { lireErreur } from '@/lib/erreur-flash';
import { AlertTriangle, CheckCircle2, FileCheck2, Link2, ShieldCheck, Smartphone, Wallet } from 'lucide-react';
import { PrecoShell } from '@/components/precollecteur/shell';
import { EmptyState, PageHeader, Section } from '@/components/ui/blocks';
import { SubmitButton } from '@/components/ui/action-form';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { activerPaiementEnLigneAction, desactiverPaiementEnLigneAction } from '@/lib/paiement/actions';
import { paiementEnLigneDisponible } from '@/lib/paiement/service';
import { CANAUX, DOSSIER_A_VALIDER, precollecteurVerifie, type Canal } from '@/lib/paiement/regles';
import { parametre, row, rows, rpc } from '@/lib/server';
import {
  ReversementsPrecollecteur,
  type CompteReversement,
  type ReversementRecu,
  type SoldePrecollecteur,
} from '@/components/paiement/reversements-precollecteur';
import { dateHeureFr, fcfa } from '@/lib/format';

export const metadata = { title: 'Paiement en ligne' };

const STATUT_TRANSACTION: Record<string, { label: string; chip: string }> = {
  initie: { label: 'Préparé', chip: 'chip-neutre' },
  en_attente: { label: 'En attente', chip: 'chip-relance' },
  reussi: { label: 'Payé', chip: 'chip-ok' },
  echoue: { label: 'Échoué', chip: 'chip-stop' },
  annule: { label: 'Annulé', chip: 'chip-neutre' },
  expire: { label: 'Expiré', chip: 'chip-neutre' },
};
const ORIGINE: Record<string, string> = { menage: 'Espace de l’abonné', lien: 'Lien WhatsApp', tournee: 'Pendant la tournée' };

/**
 * Ouverture du paiement en ligne pour le précollecteur : MyKlinTown encaisse
 * sur son compte Notch Pay, puis lui reverse les paiements, commission déduite.
 * Réservée aux précollecteurs dont MyKlinTown a validé le dossier (revue du
 * 10/11/2026).
 */
export default async function PaiementEnLignePage({ searchParams }: { searchParams: Promise<{ erreur?: string }> }) {
  const { erreur: idErreur } = await searchParams;
  const erreur = await lireErreur(idErreur);
  const { supabase, entreprise, user } = await requireEntreprise();
  const disponible = paiementEnLigneDisponible();
  const statut = entreprise.paiement_statut ?? 'inactif';
  const verifie = precollecteurVerifie(entreprise);
  const [taux, ouvert, tx, delai, so, co, rv] = await Promise.all([
    parametre(supabase, 'commission_taux', 0.1),
    // Interrupteur de la migration 20261217000037 : absent (avant elle), le paiement en ligne reste ouvert.
    parametre(supabase, 'paiement_en_ligne_ouvert', 1),
    supabase
      .from('paiements_en_ligne')
      .select('id, created_at, montant_fcfa, commission_fcfa, a_rembourser_fcfa, canal, origine, statut, message, clients(nom)')
      .eq('entreprise_id', entreprise.id)
      .order('created_at', { ascending: false })
      .limit(30),
    parametre(supabase, 'reversement_delai_heures', 24),
    // Reversements (migration 20261129000030) : rien d'affiché si elle n'est pas jouée.
    rpc(supabase, 'soldes_reversement'),
    supabase.from('comptes_reversement').select('canal, telephone, titulaire, statut, motif').eq('entreprise_id', entreprise.id).maybeSingle(),
    supabase
      .from('virements')
      .select('id, montant_fcfa, statut, telephone, fournisseur_reference, created_at, termine_at')
      .eq('entreprise_id', entreprise.id)
      .eq('objet', 'reversement')
      .neq('statut', 'echoue')
      .order('created_at', { ascending: false })
      .limit(20),
  ]);
  const reversementsOuverts = !so.error && !co.error && !rv.error;
  const solde = rows<SoldePrecollecteur & { entreprise_id: string }>(so.data).find((x) => x.entreprise_id === entreprise.id) ?? null;
  const reversements = rows<ReversementRecu>(rv.data);
  const statutReversement = new Map(reversements.map((r) => [r.id, r.statut]));
  const transactions = rows<{
    id: string; created_at: string; montant_fcfa: number; commission_fcfa: number; a_rembourser_fcfa: number | null;
    canal: Canal; origine: string; statut: string; message: string | null; clients: { nom: string } | null;
  }>(tx.data);
  // À part : sans la migration 0030, cette lecture échoue sans vider la liste.
  const { data: liens } = transactions.length
    ? await supabase.from('paiements_en_ligne').select('id, reversement_id').in('id', transactions.map((t) => t.id))
    : { data: [] };
  const reversementDe = new Map(rows<{ id: string; reversement_id: string | null }>(liens).map((l) => [l.id, l.reversement_id]));
  const pct = `${Math.round(taux * 100)} %`;
  const lienDossier = (
    <Link href="/precollecteur/dossier" className="btn-outline mt-4">
      <FileCheck2 size={16} /> Voir mon dossier
    </Link>
  );

  return (
    <PrecoShell path="/precollecteur/facturation">
      <PageHeader
        titre="Paiement en ligne"
        sousTitre="Vos clients paient par MTN Mobile Money ou Orange Money, depuis leur téléphone."
        retour={{ href: '/precollecteur/facturation', label: 'Factures & relances' }}
      />

      {erreur && (
        <p role="alert" className="mb-4 rounded-md border border-terrain-stop/25 bg-terrain-stop/5 px-3 py-2 text-body-sm text-terrain-stop">{erreur}</p>
      )}

      {!ouvert && statut !== 'actif' ? (
        <section className="card-soft mb-6 p-5 sm:p-6">
          <p className="flex items-center gap-2 text-h2-sm font-semibold text-brand-ink"><Wallet size={20} /> Paiement en ligne fermé</p>
          <p className="mt-2 text-body-sm text-muted-foreground">
            Depuis le 17/12/2026, vos abonnés vous paient directement par Mobile Money, sur votre code marchand ou votre numéro :
            l’argent arrive chez vous, sans passer par MyKlinTown. Les paiements en ligne déjà reçus et leurs reversements restent ci-dessous.
          </p>
          <Link href="/precollecteur/moyens-paiement" className="btn-primary mt-4">
            <Smartphone size={16} /> Indiquer mes moyens de paiement
          </Link>
        </section>
      ) : !disponible ? (
        <div className="card-soft mb-6">
          <EmptyState
            icon={Wallet}
            titre="Bientôt disponible"
            texte="Le paiement en ligne n’est pas encore ouvert sur MyKlinTown. En attendant, encaissez en espèces ou notez les paiements Mobile Money avec leur référence."
          />
        </div>
      ) : statut === 'actif' && !verifie ? (
        <section className="mb-6 rounded-2xl border border-terrain-relance/30 bg-terrain-relance/5 p-5">
          <p className="flex items-center gap-2 text-h2-sm font-semibold text-brand-ink"><AlertTriangle size={20} /> Paiement en ligne suspendu</p>
          <p className="mt-2 text-body-sm text-muted-foreground">
            Vos clients ne peuvent plus payer en ligne : votre dossier est en cours de vérification par MyKlinTown, ou votre
            entreprise est suspendue. Le paiement reprendra dès que votre dossier sera validé.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {lienDossier}
            <form action={desactiverPaiementEnLigneAction} className="mt-4">
              <SubmitButton variant="outline" pendingLabel="Fermeture…">Désactiver le paiement en ligne</SubmitButton>
            </form>
          </div>
        </section>
      ) : statut === 'actif' ? (
        <section className="mb-6 rounded-2xl border border-terrain-ok/25 bg-terrain-ok/5 p-5">
          <p className="flex items-center gap-2 text-h2-sm font-semibold text-terrain-ok"><CheckCircle2 size={20} /> Paiement en ligne actif</p>
          <ul className="mt-3 grid gap-2 text-body-sm sm:grid-cols-3">
            <li className="rounded-lg bg-surface p-3"><Smartphone size={16} className="mb-1 text-brand-blue" /> Vos clients paient depuis leur espace (« Mes factures »).</li>
            <li className="rounded-lg bg-surface p-3"><Link2 size={16} className="mb-1 text-brand-blue" /> Envoyez un lien de paiement depuis la fiche d’un client.</li>
            <li className="rounded-lg bg-surface p-3"><Wallet size={16} className="mb-1 text-brand-blue" /> En tournée : « Encaisser » → Mobile Money, le client valide sur son téléphone.</li>
          </ul>
          <p className="mt-3 text-small text-muted-foreground">
            MyKlinTown encaisse ces paiements puis vous les reverse sur votre numéro Mobile Money, moins sa commission de {pct}.
          </p>
          <form action={desactiverPaiementEnLigneAction} className="mt-3">
            <SubmitButton variant="outline" pendingLabel="Fermeture…">Désactiver le paiement en ligne</SubmitButton>
          </form>
        </section>
      ) : (
        <section className="card-soft mb-6 p-5 sm:p-6">
          <p className="flex items-center gap-2 text-h2-sm font-semibold text-brand-ink"><ShieldCheck size={20} /> Activer le paiement en ligne</p>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-body-sm text-muted-foreground">
            <li>Vos clients paient leur facture par MTN Mobile Money ou Orange Money.</li>
            <li>MyKlinTown encaisse le paiement : la facture passe aussitôt à « Payée ».</li>
            <li>MyKlinTown vous reverse ces paiements, moins sa commission ({pct}).</li>
          </ol>
          {verifie ? (
            <form action={activerPaiementEnLigneAction} className="mt-4">
              <SubmitButton pendingLabel="Ouverture…">
                <ShieldCheck size={16} /> Activer le paiement en ligne
              </SubmitButton>
            </form>
          ) : (
            <>
              <p className="mt-4 rounded-md border border-border bg-muted/60 px-3 py-2 text-body-sm text-brand-ink">{DOSSIER_A_VALIDER}</p>
              {lienDossier}
            </>
          )}
        </section>
      )}

      {reversementsOuverts && (disponible || transactions.length > 0) && (
        <ReversementsPrecollecteur
          solde={solde}
          compte={row<CompteReversement>(co.data)}
          reversements={reversements}
          telephoneEntreprise={entreprise.telephone ?? null}
          nomGerant={typeof user.user_metadata?.nom_complet === 'string' ? user.user_metadata.nom_complet : null}
          delaiHeures={delai}
        />
      )}

      <Section titre="Paiements en ligne récents" flush>
        {transactions.length === 0 ? (
          <EmptyState icon={Smartphone} titre="Aucun paiement en ligne pour l’instant" />
        ) : (
          <ul className="divide-y divide-border">
            {transactions.map((t) => {
              const st = STATUT_TRANSACTION[t.statut] ?? STATUT_TRANSACTION.initie!;
              return (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-brand-ink">{t.clients?.nom ?? '—'}</span>
                    <span className="block text-small text-muted-foreground">
                      {dateHeureFr(t.created_at)} · {CANAUX[t.canal]?.court ?? t.canal} · {ORIGINE[t.origine] ?? t.origine}
                      {t.message && <> · {t.message}</>}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="num font-semibold">{fcfa(t.montant_fcfa)}</span>
                    <span className="text-small text-muted-foreground">dont commission {fcfa(t.commission_fcfa)}</span>
                    <span className={st.chip}>{st.label}</span>
                    {(t.a_rembourser_fcfa ?? 0) > 0 && (
                      <span className="chip-stop">À rembourser : {fcfa(t.a_rembourser_fcfa ?? 0)}</span>
                    )}
                    {statutReversement.get(reversementDe.get(t.id) ?? '') === 'reussi' && <span className="chip-info">Reversé</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </PrecoShell>
  );
}
