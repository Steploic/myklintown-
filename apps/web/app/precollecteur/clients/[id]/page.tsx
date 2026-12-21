import Link from 'next/link';
import { lireErreur } from '@/lib/erreur-flash';
import { notFound } from 'next/navigation';
import { CalendarCheck, CheckCircle2, FileText, Link2, MapPin, MessageCircle, Pencil, Printer, Receipt, ScrollText, Tag, UserCheck } from 'lucide-react';
import { PrecoShell } from '@/components/precollecteur/shell';
import { PageHeader, Section } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { ClientFields } from '@/components/precollecteur/client-fields';
import { ChampEtiquette } from '@/components/etiquettes/champ-etiquette';
import { rattacherEtiquetteAction } from '@/lib/etiquettes-actions';
import { estCodeStock } from '@/lib/etiquettes';
import { PaiementForm } from '@/components/precollecteur/facture-bits';
import { RelanceButtons } from '@/components/precollecteur/relance-buttons';
import { Preuve } from '@/components/ui/preuve';
import { requireEntreprise } from '@/lib/precollecteur/context';
import {
  annulerFactureAction,
  changerStatutClientAction,
  emettreFactureAction,
  enregistrerRemiseCharteAction,
  majClientAction,
} from '@/lib/precollecteur/actions';
import { origineDemande, row, rows, rpc } from '@/lib/server';
import { DOCUMENTS, type EtatDocumentClient } from '@/lib/documents';
import { creerLienPaiementAction } from '@/lib/paiement/actions';
import { paiementEnLigneDisponible } from '@/lib/paiement/service';
import { encaissementEnLigneOuvert } from '@/lib/paiement/regles';
import { qrSvg } from '@/lib/qr';
import { urlsPreuves } from '@/lib/preuves';
import { libelleFrequence, libelleTarif } from '@/lib/devis';
import { passagesFaitsSemaine } from '@/lib/clients-tournee';
import { compteSemaine, passagesFaitsDansLaSemaine, semaineEnCours } from '@/lib/semaine';
import type { ClientStatut, Collecte, Facture, Incident, Paiement, Zone } from '@/lib/types';
import { CATEGORIES_INCIDENT, dateFr, dateHeureFr, fcfa, isoJour, joursEntre, messageEcheance, messageRelance, METHODES_PAIEMENT, niveauRelance, STATUT_COLLECTE, STATUT_INCIDENT, statutAbonnement, telInternational, telLisible } from '@/lib/format';

export const metadata = { title: 'Fiche client' };

export default async function FicheClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cree?: string; lien?: string; facture?: string; erreur?: string }>;
}) {
  const { id } = await params;
  const { cree, lien, facture: factureLien, erreur: idErreur } = await searchParams;
  const erreur = await lireErreur(idErreur);
  const { supabase, entreprise } = await requireEntreprise();

  const { data: c } = await supabase
    .from('v_clients_statut')
    .select('*')
    .eq('id', id)
    .eq('entreprise_id', entreprise.id)
    .maybeSingle();
  const client = row<ClientStatut>(c);
  if (!client) notFound();
  // Notes internes : dans une table réservée à l'équipe, hors de la fiche que
  // lit l'abonné (migration 20261117000025). Avant elle, la note est encore sur la fiche.
  const { data: note, error: erreurNote } = await supabase.from('clients_notes').select('notes').eq('client_id', client.id).maybeSingle();
  if (!erreurNote) client.notes = row<{ notes: string }>(note)?.notes ?? client.notes ?? null;
  // Lien de paiement Mobile Money : le précollecteur a indiqué un code marchand ou un
  // numéro (paiement direct, migration 20261217000037), ou l'ancien paiement en
  // ligne est ouvert (plateforme configurée, précollecteur vérifié par MyKlinTown).
  const { data: mo, error: erreurMoyens } = await supabase.from('moyens_encaissement').select('operateur').eq('entreprise_id', entreprise.id);
  const paiementDirect = !erreurMoyens && rows<{ operateur: string }>(mo).length > 0;
  const enLigne = paiementDirect || (paiementEnLigneDisponible() && encaissementEnLigneOuvert(entreprise));
  const urlLien = lien ? `${await origineDemande()}/payer/${lien}` : null;

  const semaine = semaineEnCours();
  const [fa, pa, co, inc, re, em, za, ch, ra, sem] = await Promise.all([
    supabase.from('factures').select('*').eq('client_id', id).order('periode_debut', { ascending: false }),
    supabase.from('paiements_clients').select('*').eq('client_id', id).order('created_at', { ascending: false }),
    supabase.from('collectes').select('*').eq('client_id', id).order('date_prevue', { ascending: false }).limit(30),
    supabase.from('incidents_precollecte').select('*').eq('client_id', id).order('created_at', { ascending: false }),
    supabase.from('relances').select('canal, niveau, created_at').eq('client_id', id).order('created_at', { ascending: false }).limit(5),
    supabase.from('employes').select('id, nom').eq('entreprise_id', entreprise.id).eq('actif', true),
    supabase.from('zone_affectations').select('zones(*)').eq('entreprise_id', entreprise.id),
    rpc(supabase, 'charte_du_client', { p_client: id }),
    // Essais refusés de rattachement à ce code (migration 20261113000021) : alerte au gérant.
    supabase
      .from('rattachements_essais')
      .select('created_at')
      .eq('code', client.code)
      .eq('reussi', false)
      .gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(50),
    passagesFaitsSemaine(supabase, [id], semaine),
  ]);
  const essaisRefuses = ra.error ? [] : rows<{ created_at: string }>(ra.data);
  // Charte et contrat (migration 20261019000014) : absents si la base ne les connaît pas encore.
  const charte = ch.error ? null : rows<EtatDocumentClient>(ch.data);
  const aFaireAccepter = (charte ?? []).filter((d) => !d.acceptee);
  const factures = rows<Facture>(fa.data);
  const paiements = rows<Paiement>(pa.data);
  const collectes = rows<Collecte>(co.data);
  const incidents = rows<Incident>(inc.data);
  const relances = rows<{ canal: string; niveau: number; created_at: string }>(re.data);
  const employes = rows<{ id: string; nom: string }>(em.data);
  const zones = rows<{ zones: Zone | null }>(za.data).map((a) => a.zones).filter((z): z is Zone => !!z);
  const nomEmploye = new Map(employes.map((e) => [e.id, e.nom]));
  const urls = await urlsPreuves(supabase, incidents.map((i) => i.media_path));
  const qr = await qrSvg(client.code);

  // Étiquette du stock posée sur cette fiche (migration 20261212000036) : qui l'a posée, quand.
  let pose: { lot: number | null; le: string; par: string } | null = null;
  if (estCodeStock(client.code)) {
    const { data: e } = await supabase
      .from('etiquettes')
      .select('rattachee_le, rattachee_par, etiquettes_lots(numero)')
      .eq('code', client.code)
      .maybeSingle();
    const et = row<{ rattachee_le: string | null; rattachee_par: string | null; etiquettes_lots: { numero: number } | null }>(e);
    if (et?.rattachee_le) {
      const { data: agent } = et.rattachee_par
        ? await supabase.from('employes').select('nom').eq('entreprise_id', entreprise.id).eq('user_id', et.rattachee_par).maybeSingle()
        : { data: null };
      pose = { lot: et.etiquettes_lots?.numero ?? null, le: et.rattachee_le, par: row<{ nom: string }>(agent)?.nom ?? 'vous' };
    }
  }

  const s = statutAbonnement(client.statut_abonnement);
  const auj = isoJour();
  // Seuls les paiements VALIDÉS règlent une facture (les espèces d'un employé attendent le gérant).
  const payeParFacture = (fid: string) =>
    paiements.filter((p) => p.facture_id === fid && (p.statut ?? 'valide') === 'valide').reduce((t, p) => t + p.montant_fcfa, 0);
  const enAttente = factures.filter((f) => f.statut === 'emise');
  const realisees = collectes.filter((x) => x.statut === 'realisee').length;
  // Passages de la semaine en cours (lundi → dimanche, heure de Yaoundé). Avant
  // la migration 20261130000034, on compte sur les 30 derniers passages lus ici.
  const cetteSemaine = compteSemaine(
    sem ? (sem.get(id) ?? 0) : passagesFaitsDansLaSemaine(collectes, semaine),
    client.passages_semaine,
  );

  return (
    <PrecoShell path="/precollecteur/clients">
      <PageHeader
        titre={client.nom}
        sousTitre={
          <span className="flex flex-wrap items-center gap-2">
            <span className={s.chip}>{s.label}</span>
            <span className="num">{client.code}</span>
            {client.est_demo && <span className="chip-neutre">démo</span>}
          </span>
        }
        retour={{ href: '/precollecteur/clients', label: 'Clients' }}
      />

      {cree && (
        <p className="mb-5 flex items-center gap-2 rounded-lg border border-terrain-ok/25 bg-terrain-ok/5 px-4 py-3 text-body-sm font-medium text-terrain-ok">
          <CheckCircle2 size={18} /> Client enregistré. Imprimez son QR code pour le coller à son portail.
        </p>
      )}
      {erreur && (
        <p role="alert" className="mb-5 rounded-lg border border-terrain-stop/25 bg-terrain-stop/5 px-4 py-3 text-body-sm text-terrain-stop">{erreur}</p>
      )}

      {pose && client.plan_prix == null && client.statut !== 'resilie' && (
        <section className="mb-6 rounded-xl border border-terrain-relance/30 bg-terrain-relance/5 p-5">
          <h2 className="flex items-center gap-2"><Tag size={20} className="text-terrain-relance" /> Inscrit au portail : tarif à fixer</h2>
          <p className="mt-1 text-body-sm text-muted-foreground">
            Foyer inscrit par {pose.par} le {dateHeureFr(pose.le)}, avec l’étiquette du stock {client.code}. Fixez son tarif dans
            « Modifier la fiche » : aucune facture ne part avant.
          </p>
        </section>
      )}

      {client.statut === 'demande' && (
        <section className="mb-6 rounded-xl border border-brand-green/30 bg-brand-green/5 p-5">
          <h2 className="flex items-center gap-2"><UserCheck size={20} className="text-brand-green" /> Demande d’abonnement en ligne</h2>
          <p className="mt-1 text-body-sm text-muted-foreground">
            Cet abonné s’est inscrit depuis l’application. Vérifiez son tarif dans « Modifier la fiche ».
            Accepter ouvre son abonnement et émet sa première facture.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <ActionForm action={changerStatutClientAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="statut" value="actif" />
              <SubmitButton pendingLabel="Validation…">Accepter le client</SubmitButton>
            </ActionForm>
            <ActionForm action={changerStatutClientAction}>
              <input type="hidden" name="client_id" value={client.id} />
              <input type="hidden" name="statut" value="resilie" />
              <SubmitButton variant="outline" pendingLabel="…">Refuser</SubmitButton>
            </ActionForm>
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-6">
          {/* Abonnement */}
          <Section titre="Abonnement" sousTitre={
              client.plan_prix != null
                ? [
                    libelleTarif(client.plan_prix, client.plan_duree_mois),
                    client.passages_semaine && libelleFrequence(client.passages_semaine).toLowerCase(),
                    client.sacs_inclus && 'sacs fournis',
                  ].filter(Boolean).join(' · ')
                : 'Tarif à fixer dans « Modifier la fiche »'
            }>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <dt className="text-small text-muted-foreground">Couvert jusqu’au</dt>
                <dd className="num font-semibold text-brand-ink">{dateFr(client.couverture_fin)}</dd>
              </div>
              <div>
                <dt className="text-small text-muted-foreground">Reste dû</dt>
                <dd className={`num font-semibold ${Number(client.montant_impaye) > 0 ? 'text-terrain-stop' : 'text-brand-ink'}`}>{fcfa(client.montant_impaye)}</dd>
              </div>
              <div data-testid="fiche-semaine">
                <dt className="text-small text-muted-foreground">Cette semaine</dt>
                <dd className={`num font-semibold ${cetteSemaine.atteint ? 'text-terrain-ok' : 'text-brand-ink'}`}>
                  {cetteSemaine.court}
                </dd>
                <dd className="text-small text-muted-foreground">
                  du {dateFr(semaine.lundi, { weekday: 'short', day: 'numeric', month: 'short' })} au{' '}
                  {dateFr(semaine.dimanche, { weekday: 'short', day: 'numeric', month: 'short' })}
                </dd>
              </div>
              <div>
                <dt className="text-small text-muted-foreground">Client depuis</dt>
                <dd className="num font-semibold text-brand-ink">{dateFr(client.created_at)}</dd>
              </div>
            </dl>

            {(client.statut_abonnement === 'echeance_proche' || client.statut_abonnement === 'grace') && client.couverture_fin && (
              <div className="mt-4 rounded-lg bg-terrain-relance/5 p-3">
                <p className="mb-2 text-body-sm font-semibold text-terrain-relance">Rappel d’échéance à envoyer</p>
                <RelanceButtons
                  clientId={client.id}
                  factureId={null}
                  telephone={client.telephone}
                  niveau={1}
                  message={messageEcheance({ client: client.nom, fin: client.couverture_fin, entreprise: entreprise.nom, prix: client.plan_prix })}
                />
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
              {client.statut === 'actif' && enAttente.length === 0 && (
                <ActionForm action={emettreFactureAction}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <SubmitButton variant="secondary" pendingLabel="Émission…">
                    <Receipt size={16} /> Facturer la période suivante
                  </SubmitButton>
                </ActionForm>
              )}
              {client.statut === 'actif' && (
                <ActionForm action={changerStatutClientAction}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <input type="hidden" name="statut" value="suspendu" />
                  <SubmitButton variant="outline" pendingLabel="…">Suspendre le service</SubmitButton>
                </ActionForm>
              )}
              {(client.statut === 'suspendu' || client.statut === 'resilie') && (
                <ActionForm action={changerStatutClientAction}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <input type="hidden" name="statut" value="actif" />
                  <SubmitButton variant="outline" pendingLabel="…">Réactiver</SubmitButton>
                </ActionForm>
              )}
              {client.statut !== 'resilie' && client.statut !== 'demande' && (
                <ActionForm action={changerStatutClientAction}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <input type="hidden" name="statut" value="resilie" />
                  <SubmitButton variant="ghost" pendingLabel="…">Résilier</SubmitButton>
                </ActionForm>
              )}
            </div>
          </Section>

          {/* Factures */}
          <Section titre="Factures et paiements" flush>
            {factures.length === 0 ? (
              <p className="px-5 py-6 text-body-sm text-muted-foreground">Aucune facture pour l’instant.</p>
            ) : (
              <ul className="divide-y divide-border">
                {factures.map((f) => {
                  const paye = payeParFacture(f.id);
                  const reste = Math.max(0, f.montant_fcfa - paye);
                  const retard = f.statut === 'emise' ? joursEntre(f.echeance, auj) : 0;
                  const niveau = niveauRelance(retard);
                  const pf = paiements.filter((p) => p.facture_id === f.id);
                  return (
                    <li key={f.id} className="space-y-3 px-5 py-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 font-semibold text-brand-ink">
                            <FileText size={16} className="text-muted-foreground" /> {f.numero}
                            {f.statut === 'payee' && <span className="chip-ok">Payée</span>}
                            {f.statut === 'annulee' && <span className="chip-neutre">Annulée</span>}
                            {f.statut === 'emise' && (retard > 0 ? <span className="chip-stop">En retard de {retard} j</span> : <span className="chip-relance">À régler avant le {dateFr(f.echeance)}</span>)}
                          </p>
                          <p className="text-small text-muted-foreground">{f.libelle}</p>
                          {f.statut === 'annulee' && f.motif_annulation && (
                            <p className="text-small text-muted-foreground">
                              Annulée{f.annulee_at ? ` le ${dateFr(f.annulee_at)}` : ''} — motif : {f.motif_annulation}
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="num font-bold text-brand-ink">{fcfa(f.montant_fcfa)}</p>
                          {paye > 0 && f.statut === 'emise' && <p className="num text-small text-muted-foreground">déjà reçu {fcfa(paye)}</p>}
                        </div>
                      </div>
                      {pf.length > 0 && (
                        <ul className="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-small">
                          {pf.map((p) => (
                            <li key={p.id} className="flex flex-wrap justify-between gap-2">
                              <span>
                                {dateHeureFr(p.created_at)} · {METHODES_PAIEMENT[p.methode] ?? p.methode}
                                {p.reference && <span className="text-muted-foreground"> · réf. {p.reference}</span>}
                                {p.encaisse_par && <span className="text-muted-foreground"> · par {nomEmploye.get(p.encaisse_par) ?? 'un employé'}</span>}
                              </span>
                              <span className="num font-semibold text-terrain-ok">
                                + {fcfa(p.montant_fcfa)}
                                {p.statut === 'a_valider' && <span className="chip-relance ml-1">À valider</span>}
                              {p.statut === 'rejete' && <span className="chip-stop ml-1">Rejeté</span>}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {f.statut === 'emise' && (
                        <div className="space-y-3">
                          {retard > 0 && (
                            <RelanceButtons
                              clientId={client.id}
                              factureId={f.id}
                              telephone={client.telephone}
                              niveau={niveau}
                              message={messageRelance({ niveau, client: client.nom, montant: reste, entreprise: entreprise.nom, numero: f.numero, echeance: f.echeance })}
                              derniere={relances[0] ? `${relances[0].canal} · ${dateHeureFr(relances[0].created_at)}` : null}
                            />
                          )}
                          {urlLien && factureLien === f.id && (
                            <div className="rounded-lg border border-brand-green/25 bg-brand-green/5 p-3 text-body-sm">
                              <p className="font-semibold text-brand-ink">Lien de paiement prêt</p>
                              <p className="mt-1 break-all text-small text-muted-foreground">{urlLien}</p>
                              <a
                                href={`https://wa.me/${telInternational(client.telephone) ?? ''}?text=${encodeURIComponent(
                                  `Bonjour ${client.nom}, voici le lien pour régler votre facture ${f.numero} (${fcfa(reste)}) à ${entreprise.nom} par MTN Mobile Money ou Orange Money : ${urlLien}`,
                                )}`}
                                target="_blank"
                                rel="noreferrer"
                                className="btn-secondary mt-2"
                              >
                                <MessageCircle size={16} /> Envoyer par WhatsApp
                              </a>
                            </div>
                          )}
                          <div className="flex flex-wrap items-start gap-2">
                            <PaiementForm factureId={f.id} resteDu={reste} employes={employes} compact />
                            {enLigne && (
                              <form action={creerLienPaiementAction}>
                                <input type="hidden" name="facture_id" value={f.id} />
                                <input type="hidden" name="client_id" value={client.id} />
                                <SubmitButton variant="outline" pendingLabel="…"><Link2 size={16} /> Lien de paiement</SubmitButton>
                              </form>
                            )}
                            <Link href={`/precollecteur/facturation/${f.id}`} className="btn-outline">
                              <Printer size={16} /> Facture
                            </Link>
                            {paye === 0 && (
                              <details className="group open:basis-full">
                                <summary className="btn-ghost cursor-pointer list-none">Annuler</summary>
                                <ActionForm action={annulerFactureAction} className="mt-2 rounded-lg border border-border bg-muted/40 p-3">
                                  <input type="hidden" name="facture_id" value={f.id} />
                                  <label className="field-label" htmlFor={`motif-${f.id}`}>Motif de l’annulation</label>
                                  <div className="flex flex-wrap items-start gap-2">
                                    <input
                                      id={`motif-${f.id}`}
                                      name="motif"
                                      required
                                      minLength={3}
                                      maxLength={300}
                                      placeholder="ex. Erreur de formule, abonné parti"
                                      className="field min-w-[12rem] flex-1"
                                    />
                                    <SubmitButton variant="danger" pendingLabel="Annulation…">Confirmer l’annulation</SubmitButton>
                                  </div>
                                  <p className="field-hint">La facture n’est pas effacée : elle reste consultable, marquée « annulée », avec ce motif.</p>
                                </ActionForm>
                              </details>
                            )}
                          </div>
                        </div>
                      )}
                      {f.statut === 'payee' && (
                        <Link href={`/precollecteur/facturation/${f.id}`} className="btn-ghost -ml-2.5">
                          <Printer size={15} /> Reçu imprimable
                        </Link>
                      )}
                      {f.statut === 'annulee' && (
                        <Link href={`/precollecteur/facturation/${f.id}`} className="btn-ghost -ml-2.5">
                          <FileText size={15} /> Facture annulée
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {/* Collectes */}
          <Section
            titre="Historique des passages"
            sousTitre={collectes.length ? `30 derniers passages · ${realisees} réalisé${realisees > 1 ? 's' : ''} sur ${collectes.length}` : '30 derniers passages'}
            flush
          >
            {collectes.length === 0 ? (
              <p className="px-5 py-6 text-body-sm text-muted-foreground">Aucun passage enregistré.</p>
            ) : (
              <ul className="divide-y divide-border">
                {collectes.map((x) => {
                  const st = STATUT_COLLECTE[x.statut]!;
                  return (
                    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-body-sm">
                      <span className="flex items-center gap-2">
                        <CalendarCheck size={16} className="text-muted-foreground" />
                        {dateFr(x.date_prevue, { weekday: 'short', day: 'numeric', month: 'short' })}
                        {x.employe_id && <span className="text-muted-foreground">· {nomEmploye.get(x.employe_id) ?? ''}</span>}
                      </span>
                      <span className="flex flex-wrap items-center gap-2">
                        {x.motif && <span className="text-small text-muted-foreground">{x.motif}</span>}
                        {x.confirmation_client === 'confirmee' && <span className="chip-ok">Confirmé par le client</span>}
                        {x.confirmation_client === 'contestee' && <span className="chip-stop">Contesté par le client</span>}
                        <span className={st.chip}>{st.label}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {incidents.length > 0 && (
            <Section titre="Incidents" flush>
              <ul className="divide-y divide-border">
                {incidents.map((i) => (
                  <li key={i.id} className="flex gap-3 px-5 py-3">
                    <Preuve url={i.media_path ? urls.get(i.media_path) : undefined} type={i.media_type} capture={i.capture_at} />
                    <div className="min-w-0 flex-1 text-body-sm">
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-brand-ink">
                        {CATEGORIES_INCIDENT[i.categorie] ?? i.categorie}
                        <span className={STATUT_INCIDENT[i.statut]?.chip}>{STATUT_INCIDENT[i.statut]?.label}</span>
                        <span className="chip-neutre">{i.source === 'client' ? 'Signalé par le client' : 'Terrain'}</span>
                      </p>
                      {i.description && <p className="text-muted-foreground">{i.description}</p>}
                      <p className="text-small text-muted-foreground">{dateHeureFr(i.created_at)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <details className="card-soft group">
            <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 font-semibold text-brand-ink">
              <span className="flex items-center gap-2"><Pencil size={16} /> Modifier la fiche</span>
              <span className="text-muted-foreground group-open:rotate-180">⌄</span>
            </summary>
            <ActionForm action={majClientAction} className="border-t border-border p-5">
              <input type="hidden" name="id" value={client.id} />
              <ClientFields zones={zones} client={client} />
              <SubmitButton className="mt-4 w-full">Enregistrer</SubmitButton>
            </ActionForm>
          </details>
        </div>

        {/* Colonne latérale */}
        <div className="space-y-6">
          <Section titre="QR code de l’abonné">
            <div className="mx-auto w-44 rounded-lg border border-border p-2" dangerouslySetInnerHTML={{ __html: qr }} />
            <p className="num mt-2 text-center font-semibold tracking-wider text-brand-ink">{client.code}</p>
            <p className="mt-1 text-center text-small text-muted-foreground">Scanné à chaque passage pour prouver le service.</p>
            {essaisRefuses.length > 0 && (
              <p role="status" className="mt-3 rounded-md border border-terrain-relance/30 bg-terrain-relance/5 px-3 py-2 text-small text-terrain-relance">
                {essaisRefuses.length} essai{essaisRefuses.length > 1 ? 's' : ''} refusé{essaisRefuses.length > 1 ? 's' : ''} de
                rattachement d’un compte à ce code en 30 jours (dernier le {dateHeureFr(essaisRefuses[0]!.created_at)}). Si
                l’abonné n’a rien tenté, prévenez MyKlinTown.
              </p>
            )}
            {pose && (
              <p className="mt-1 text-center text-small text-muted-foreground">
                Étiquette du stock{pose.lot != null ? ` (lot ${pose.lot})` : ''}, posée le {dateFr(pose.le)}.
              </p>
            )}
            <Link href={`/precollecteur/clients/${client.id}/etiquette`} className="btn-outline mt-3 w-full">
              <Printer size={16} /> Imprimer l’étiquette
            </Link>
            {client.statut !== 'resilie' && (
              <details className="mt-3 rounded-lg border border-border p-3">
                <summary className="cursor-pointer text-body-sm font-semibold text-brand-ink">Coller une étiquette du stock</summary>
                <p className="mt-2 text-small text-muted-foreground">
                  Étiquette perdue ou abîmée, client importé sans étiquette : prenez une étiquette imprimée d’avance. Son code
                  devient celui du foyer ; l’ancienne étiquette ne sert plus. Le compte de l’abonné reste rattaché.
                </p>
                <ActionForm action={rattacherEtiquetteAction} className="mt-3 space-y-3">
                  <input type="hidden" name="client" value={client.id} />
                  <ChampEtiquette id="etiquette-remplacement" requis />
                  <label className="flex items-start gap-2 text-small">
                    <input type="checkbox" name="confirme" className="mt-0.5 h-4 w-4 shrink-0 accent-[#30823A]" />
                    <span>L’ancienne étiquette ({client.code}) ne servira plus : je la retire du portail.</span>
                  </label>
                  <SubmitButton variant="outline" pendingLabel="Pose…">Poser cette étiquette</SubmitButton>
                </ActionForm>
              </details>
            )}
          </Section>

          {charte && charte.length > 0 && (
            <Section titre="Charte et contrat">
              <ul className="space-y-3 text-body-sm">
                {charte.map((d) => (
                  <li key={d.type}>
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-brand-ink">
                      <ScrollText size={16} className="text-muted-foreground" />
                      <Link href={DOCUMENTS[d.type]?.chemin ?? '/legal'} target="_blank" className="hover:underline">
                        {DOCUMENTS[d.type]?.libelle ?? d.titre}
                      </Link>
                      <span className="num text-small font-normal text-muted-foreground">v{d.version}{d.provisoire ? ' (provisoire)' : ''}</span>
                    </p>
                    {d.acceptee ? (
                      <p className="mt-0.5 text-small text-terrain-ok">
                        Acceptée {d.mode === 'remise_papier' ? 'sur papier' : 'en ligne'} le {dateHeureFr(d.accepte_at)}
                      </p>
                    ) : (
                      <p className="mt-0.5 text-small text-terrain-relance">
                        {d.version_acceptee ? `Version ${d.version_acceptee} acceptée : la version ${d.version} reste à accepter` : 'Pas encore acceptée'}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              {aFaireAccepter.length > 0 && (
                <ActionForm action={enregistrerRemiseCharteAction} className="mt-4 border-t border-border pt-4">
                  <input type="hidden" name="client_id" value={client.id} />
                  {aFaireAccepter.map((d) => (
                    <input key={d.type} type="hidden" name="type" value={d.type} />
                  ))}
                  <p className="mb-2 text-small text-muted-foreground">
                    Vous avez remis le texte en vigueur à l’abonné, qui l’a accepté : enregistrez-le (à votre nom, daté).
                  </p>
                  <SubmitButton variant="outline" className="w-full" pendingLabel="Enregistrement…">Enregistrer la remise</SubmitButton>
                </ActionForm>
              )}
            </Section>
          )}

          <Section titre="Contact">
            <dl className="space-y-3 text-body-sm">
              <div>
                <dt className="text-small text-muted-foreground">Téléphone</dt>
                <dd className="font-semibold">{telLisible(client.telephone)}</dd>
              </div>
              <div>
                <dt className="text-small text-muted-foreground">Adresse</dt>
                <dd>{[client.adresse, client.quartier].filter(Boolean).join(', ') || '—'}</dd>
              </div>
              <div>
                <dt className="text-small text-muted-foreground">Zone</dt>
                <dd>{client.zone_nom ?? 'Hors zone attribuée'}</dd>
              </div>
              {client.lat != null && client.lng != null && (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${client.lat},${client.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-outline w-full"
                >
                  <MapPin size={16} /> Itinéraire
                </a>
              )}
              {client.notes && <p className="rounded-md bg-muted/60 p-2 text-small">{client.notes}</p>}
            </dl>
          </Section>

        </div>
      </div>
    </PrecoShell>
  );
}
