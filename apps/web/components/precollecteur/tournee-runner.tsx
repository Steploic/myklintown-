'use client';

import { Fragment, useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, Banknote, CalendarCheck, Check, CloudOff, CloudUpload, Loader2, MapPin, QrCode, RotateCcw, ShieldAlert, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { cn } from '@myklintown/ui';
import { QrScanner } from '@/components/qr-scanner';
import { encaisserEspecesAction, marquerCollecteAction, scannerClientAction, type ResultatScan } from '@/lib/terrain-actions';
import { estPanneReseau, fcfa, MOTIFS_NON_REALISEE, statutAbonnement, statutFiche } from '@/lib/format';
import { consigneTerrain, extraireCodeClient, motifTerrain } from '@/lib/metier';
import { compteSemaine, rangDansLaTournee, type CompteSemaine } from '@/lib/semaine';
import type { ConsigneTerrain } from '@/lib/types';
import { ajouter, oublierRefus, type OperationTerrain } from '@/lib/hors-ligne/file-terrain';
import { useFileTerrain } from './use-file-terrain';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { PaiementMobile } from '@/components/paiement/paiement-mobile';
import { demanderPaiementTourneeAction } from '@/lib/paiement/actions';

export interface Passage {
  id: string;
  statut: 'prevue' | 'realisee' | 'non_realisee';
  motif: string | null;
  client: {
    id: string;
    nom: string;
    code: string;
    quartier: string | null;
    adresse: string | null;
    statut_abonnement: string;
    lat: number | null;
    lng: number | null;
    /** Reste dû (paiements validés déduits) : propose l'encaissement en espèces. */
    montant_impaye?: number;
    telephone?: string | null;
    /** Consigne calculée par la base (migration 20261019000013) et de quoi écrire son motif. */
    consigne_terrain?: ConsigneTerrain;
    couverture_fin?: string | null;
    fin_grace?: string | null;
    plus_ancienne_echeance?: string | null;
    /** Espèces remises à l'équipe, pas encore validées par le gérant. */
    montant_a_valider?: number | null;
    /** Passages convenus par semaine (devis, fiche). */
    passages_semaine?: number | null;
  };
  /**
   * Passages déjà faits chez cet abonné dans la semaine de la tournée, HORS de
   * cette tournée (toutes équipes). Celui de la tournée s'y ajoute ici, même
   * hors ligne. Absent : la base ne sait pas encore compter (rien ne s'affiche).
   */
  faitsAilleurs?: number;
}

/** Résultat affiché après un scan : celui du serveur, ou celui de la liste du jour (hors ligne). */
type ResultatAffiche = ResultatScan & { horsLigne?: boolean; inconnu?: boolean; code?: string; motif?: string | null; semaine?: string | null };

/** Où en est l'abonné cette semaine, le passage de la tournée compris s'il est fait. */
function compteDuPassage(p: Passage, fait: boolean): CompteSemaine | null {
  if (p.faitsAilleurs == null) return null;
  const c = compteSemaine(p.faitsAilleurs + (fait ? 1 : 0), p.client.passages_semaine);
  // Sans fréquence sur la fiche et sans passage : rien d'utile à dire.
  return c.frequence == null && c.faits === 0 ? null : c;
}

const TERRAIN = {
  ok: { classe: 'bg-terrain-ok', icone: ShieldCheck, consigne: 'Servir' },
  relance: { classe: 'bg-terrain-relance', icone: TriangleAlert, consigne: 'Servir et rappeler le paiement' },
  stop: { classe: 'bg-terrain-stop', icone: ShieldAlert, consigne: 'Ne pas servir : impayé' },
  neutre: { classe: 'bg-brand-ink', icone: ShieldCheck, consigne: 'À vérifier' },
} as const;

const TERRAIN_DE: Record<ConsigneTerrain, keyof typeof TERRAIN> = {
  servir: 'ok',
  servir_rappeler: 'relance',
  ne_pas_servir: 'stop',
  verifier: 'neutre',
};

/** La consigne de la base fait foi ; avant la migration 20261019000013, on la déduit du statut. */
const consigneDe = (c: Passage['client']): ConsigneTerrain => c.consigne_terrain ?? consigneTerrain(c.statut_abonnement);

/** Motif d'un passage refusé par le blocage : celui que la base écrit elle-même. */
const MOTIF_REFUS = 'Refus / impayé';

export function TourneeRunner({
  tourneeId,
  passages,
  modifiable,
  espace = 'precollecteur',
  scanAuDepart = false,
  encaissement = false,
  paiementEnLigne = false,
  blocage = false,
}: {
  tourneeId: string;
  passages: Passage[];
  modifiable: boolean;
  /** Espace qui affiche la tournée : liens vers la fiche client et la déclaration d'incident. */
  espace?: 'precollecteur' | 'employe';
  /** Ouvre directement la caméra (raccourci « Scanner » de l'employé). */
  scanAuDepart?: boolean;
  /** Bouton « Encaisser » sur les foyers qui doivent de l'argent. */
  encaissement?: boolean;
  /** Paiement Mobile Money sur le téléphone du ménage (précollecteur vérifié chez Notch Pay). */
  paiementEnLigne?: boolean;
  /**
   * Blocage au passage (`terrain_blocage_actif`) : un ménage à ne pas servir
   * n'a pas de bouton « Collecté », et son scan note « Refus / impayé ».
   */
  blocage?: boolean;
}) {
  const router = useRouter();
  const [etat, setEtat] = useState(() => new Map(passages.map((p) => [p.id, { statut: p.statut, motif: p.motif }])));
  // Le serveur fait foi : quand il renvoie de nouvelles données (fin de tournée,
  // passage ajouté hors planning), l'affichage s'aligne sans fermer le scanner.
  const empreinte = passages.map((p) => `${p.id}:${p.statut}:${p.motif ?? ''}`).join('|');
  useEffect(() => {
    setEtat(new Map(passages.map((p) => [p.id, { statut: p.statut, motif: p.motif }])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empreinte]);
  const [enCours, setEnCours] = useState<string | null>(null);
  const [motifPour, setMotifPour] = useState<string | null>(null);
  const [scan, setScan] = useState(modifiable && scanAuDepart);
  const [encaissePour, setEncaissePour] = useState<string | null>(null);
  const [moyen, setMoyen] = useState<'especes' | 'mobile'>('especes');
  const [resultat, setResultat] = useState<ResultatAffiche | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const file = useFileTerrain(tourneeId);
  // Hors ligne, on revient aux espèces (le choix revient avec le réseau).
  const moyenAffiche = file.enLigne ? moyen : 'especes';

  // Gestes qui attendent le réseau : ils priment sur ce que dit le serveur
  // (qui ne les a pas encore reçus), dans l'ordre où ils ont été faits.
  const enAttenteParPassage = new Map<string, { statut: 'realisee' | 'non_realisee' | 'prevue'; motif: string | null }>();
  for (const op of file.enAttente) {
    if (op.type === 'pointage') enAttenteParPassage.set(op.collecteId, { statut: op.statut, motif: op.motif });
    else {
      const p = passages.find((x) => x.client.code === op.code);
      if (p) enAttenteParPassage.set(p.id, { statut: 'realisee', motif: null });
    }
  }
  const vue = (id: string) => enAttenteParPassage.get(id) ?? etat.get(id) ?? { statut: 'prevue' as const, motif: null };

  const marquer = (id: string, statut: 'realisee' | 'non_realisee' | 'prevue', motif?: string) => {
    setMotifPour(null);
    setErreur(null);
    const appliquer = () => setEtat((m) => new Map(m).set(id, { statut, motif: motif ?? null }));
    // Pas de réseau : le geste est gardé sur le téléphone et partira tout seul.
    const garder = () => {
      ajouter({ type: 'pointage', tourneeId, collecteId: id, statut, motif: motif ?? null });
      appliquer();
    };
    if (!navigator.onLine) return garder();
    setEnCours(id);
    startTransition(async () => {
      try {
        const r = await marquerCollecteAction({ collecteId: id, statut, motif });
        if (r.reseau) garder();
        else if (r.error) setErreur(r.error);
        else appliquer();
      } catch (e) {
        if (!estPanneReseau(e)) throw e;
        garder();
      } finally {
        setEnCours(null);
      }
    });
  };

  const onScan = (texte: string) => {
    setErreur(null);
    const code = extraireCodeClient(texte);
    // Hors ligne : la couleur vient de la liste du jour, déjà sur le téléphone.
    const garder = () => {
      const p = passages.find((x) => x.client.code === code);
      if (!p) {
        ajouter({ type: 'scan', tourneeId, code });
        setResultat({ horsLigne: true, inconnu: true, code });
        return;
      }
      const consigne = consigneDe(p.client);
      const refuse = blocage && consigne === 'ne_pas_servir';
      // Ménage à ne pas servir : on garde ce qui s'est vraiment passé (non servi),
      // la base le notera « Refus / impayé » au retour du réseau.
      if (refuse) ajouter({ type: 'pointage', tourneeId, collecteId: p.id, statut: 'non_realisee', motif: MOTIF_REFUS });
      else ajouter({ type: 'scan', tourneeId, code });
      setEtat((m) => new Map(m).set(p.id, refuse ? { statut: 'non_realisee', motif: MOTIF_REFUS } : { statut: 'realisee', motif: null }));
      setResultat({
        client: { nom: p.client.nom, code: p.client.code, statut_abonnement: p.client.statut_abonnement, quartier: p.client.quartier },
        consigne,
        refuse,
        motif: motifTerrain({ ...p.client, consigne_terrain: consigne }),
        semaine: compteDuPassage(p, !refuse)?.libelle ?? null,
        horsLigne: true,
      });
    };
    if (!navigator.onLine) return garder();
    startTransition(async () => {
      try {
        const r = await scannerClientAction(tourneeId, texte);
        if (r.reseau) return garder();
        const p = r.client ? passages.find((x) => x.client.code === r.client!.code) : undefined;
        setResultat({
          ...r,
          motif: p ? motifTerrain({ ...p.client, statut_abonnement: r.client!.statut_abonnement, consigne_terrain: r.consigne ?? p.client.consigne_terrain }) : null,
          semaine: p && r.client && !r.error ? (compteDuPassage(p, !r.refuse)?.libelle ?? null) : null,
        });
        if (r.client && !r.error) {
          if (p) setEtat((m) => new Map(m).set(p.id, r.refuse ? { statut: 'non_realisee', motif: MOTIF_REFUS } : { statut: 'realisee', motif: null }));
          if (r.horsPlanning && !r.refuse) router.refresh();
        }
      } catch (e) {
        if (!estPanneReseau(e)) throw e;
        garder();
      }
    });
  };

  const decrire = (op: OperationTerrain) => {
    if (op.type === 'scan') return `Scan du QR ${op.code}`;
    const p = passages.find((x) => x.id === op.collecteId);
    const quoi = op.statut === 'realisee' ? 'collecté' : op.statut === 'non_realisee' ? 'non collecté' : 'annulation du passage';
    return `${p?.client.nom ?? 'Passage'} : ${quoi}`;
  };

  const faits = passages.filter((p) => vue(p.id).statut === 'realisee').length;
  const rates = passages.filter((p) => vue(p.id).statut === 'non_realisee').length;
  const restants = passages.length - faits - rates;
  // À servir d'abord ; puis les foyers dont la fréquence de la semaine est déjà
  // atteinte (passage en plus), mis à part ; puis ceux déjà pointés ici.
  const rang = (p: Passage) => rangDansLaTournee(vue(p.id).statut, p.faitsAilleurs, p.client.passages_semaine);
  const ordonnes = [...passages].sort((a, b) => rang(a) - rang(b) || a.client.nom.localeCompare(b.client.nom));
  const dejaServis = ordonnes.filter((p) => rang(p) === 1).length;
  const premierDejaServi = ordonnes.find((p) => rang(p) === 1)?.id;

  const rs = resultat?.client ? statutAbonnement(resultat.client.statut_abonnement) : null;
  const t = rs ? TERRAIN[resultat?.consigne ? TERRAIN_DE[resultat.consigne] : rs.terrain] : null;

  return (
    <div className="space-y-4">
      <div className="card-soft sticky top-14 z-20 p-4 lg:top-0">
        <div className="flex items-center justify-between gap-3">
          <div className="num flex gap-4 text-body-sm">
            <span><strong className="text-h2-sm text-terrain-ok">{faits}</strong> faits</span>
            <span><strong className="text-h2-sm text-terrain-stop">{rates}</strong> non faits</span>
            <span><strong className="text-h2-sm text-brand-ink">{restants}</strong> restants</span>
          </div>
          {modifiable && (
            <button type="button" onClick={() => { setScan((s) => !s); setResultat(null); }} className={scan ? 'btn-outline' : 'btn-secondary'}>
              <QrCode size={18} /> {scan ? 'Fermer le scan' : 'Scanner'}
            </button>
          )}
        </div>
        <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-muted">
          <span className="bg-terrain-ok transition-all" style={{ width: `${(faits / Math.max(1, passages.length)) * 100}%` }} />
          <span className="bg-terrain-stop transition-all" style={{ width: `${(rates / Math.max(1, passages.length)) * 100}%` }} />
        </div>
        {dejaServis > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-small text-brand-blue" data-testid="resume-deja-servis">
            <CalendarCheck size={14} aria-hidden />
            {dejaServis === 1
              ? '1 foyer a déjà eu ses passages de la semaine : en bas de la liste.'
              : `${dejaServis} foyers ont déjà eu leurs passages de la semaine : en bas de la liste.`}
          </p>
        )}
        {(!file.enLigne || file.enAttente.length > 0) && (
          <div
            role="status"
            data-testid="etat-reseau"
            className={cn(
              'mt-3 flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-body-sm font-medium',
              file.enLigne ? 'bg-brand-teal/10 text-brand-teal' : 'bg-terrain-relance/10 text-terrain-relance',
            )}
          >
            {file.enLigne ? (
              file.envoiEnCours ? <Loader2 size={16} className="animate-spin" /> : <CloudUpload size={16} />
            ) : (
              <CloudOff size={16} />
            )}
            <span className="flex-1">
              {!file.enLigne && 'Hors ligne : vos scans et passages sont gardés sur le téléphone. '}
              {file.enAttente.length > 0
                ? file.enLigne && file.envoiEnCours
                  ? `Envoi de ${file.enAttente.length} geste${file.enAttente.length > 1 ? 's' : ''}…`
                  : `${file.enAttente.length} geste${file.enAttente.length > 1 ? 's' : ''} en attente d’envoi.`
                : 'Rien en attente.'}
            </span>
            {file.enLigne && file.enAttente.length > 0 && !file.envoiEnCours && (
              <button type="button" onClick={file.relancer} className="underline underline-offset-2">
                Envoyer maintenant
              </button>
            )}
          </div>
        )}
      </div>

      {erreur && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-terrain-stop/25 bg-terrain-stop/5 px-3 py-2 text-body-sm text-terrain-stop">
          <AlertCircle size={16} className="mt-0.5 shrink-0" /> {erreur}
        </p>
      )}
      {file.refus.length > 0 && (
        <div role="alert" className="rounded-md border border-terrain-stop/25 bg-terrain-stop/5 p-3 text-body-sm text-terrain-stop">
          <p className="font-semibold">Refusé par le serveur au retour du réseau :</p>
          <ul className="mt-1 list-disc pl-5">
            {file.refus.map((op) => (
              <li key={op.id}>
                {decrire(op)} — {op.refus}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => oublierRefus(tourneeId)} className="mt-2 font-semibold underline underline-offset-2">
            J’ai compris
          </button>
        </div>
      )}

      {scan && (
        <div className="card-soft overflow-hidden">
          <QrScanner onScan={onScan} />
          {resultat && (
            <div
              role="status"
              className={cn('flex items-center gap-4 p-5 text-white', resultat.error || resultat.inconnu ? 'bg-brand-ink' : t?.classe)}
            >
              {resultat.error ? (
                <>
                  <X size={36} className="shrink-0" />
                  <p className="font-semibold">{resultat.error}</p>
                </>
              ) : resultat.inconnu ? (
                <>
                  <CloudOff size={36} className="shrink-0" />
                  <div className="min-w-0">
                    <p className="font-semibold">{resultat.code} n’est pas dans la liste du jour.</p>
                    <p className="text-body-sm opacity-90">Hors ligne : passage gardé, il sera vérifié au retour du réseau.</p>
                  </div>
                </>
              ) : (
                t && (
                  <>
                    <t.icone size={40} className="shrink-0" />
                    <div className="min-w-0">
                      <p className="text-small font-semibold uppercase tracking-wider opacity-90">
                        {resultat.consigne === 'ne_pas_servir' ? 'Ne pas servir' : t.consigne}
                      </p>
                      <p className="truncate text-h2 font-bold">{resultat.client!.nom}</p>
                      {resultat.motif && <p className="text-body-sm font-medium">{resultat.motif}</p>}
                      {resultat.semaine && (
                        <p className="flex items-center gap-1.5 text-body-sm font-medium" data-testid="scan-semaine">
                          <CalendarCheck size={14} aria-hidden /> {resultat.semaine}
                        </p>
                      )}
                      <p className="text-body-sm opacity-90">
                        {rs!.label} ·{' '}
                        {resultat.refuse
                          ? resultat.horsLigne
                            ? 'non servi : gardé sur le téléphone, envoyé au retour du réseau'
                            : `non servi : passage noté « ${MOTIF_REFUS} »`
                          : resultat.horsLigne
                            ? 'hors ligne : passage gardé, envoyé au retour du réseau'
                            : resultat.dejaFait
                              ? 'passage déjà enregistré'
                              : resultat.horsPlanning
                                ? 'passage ajouté (hors planning)'
                                : 'passage enregistré ✓'}
                      </p>
                    </div>
                  </>
                )
              )}
            </div>
          )}
        </div>
      )}

      <ul className="space-y-2">
        {ordonnes.map((p) => {
          const e = vue(p.id);
          const s = statutFiche(p.client);
          const consigne = consigneDe(p.client);
          const bande = { ok: 'bg-terrain-ok', relance: 'bg-terrain-relance', stop: 'bg-terrain-stop', neutre: 'bg-border' }[TERRAIN_DE[consigne]];
          const bloque = blocage && consigne === 'ne_pas_servir';
          const motif = e.statut === 'prevue' && consigne !== 'servir' ? motifTerrain({ ...p.client, consigne_terrain: consigne }) : null;
          const semaine = compteDuPassage(p, e.statut === 'realisee');
          return (
            <Fragment key={p.id}>
            {p.id === premierDejaServi && (
              <li className="px-1 pt-3" data-testid="titre-deja-servis">
                <p className="flex items-center gap-1.5 text-body-sm font-semibold text-brand-blue">
                  <CalendarCheck size={16} aria-hidden /> Déjà servis cette semaine ({dejaServis})
                </p>
                <p className="text-small text-muted-foreground">Fréquence convenue atteinte : un passage de plus seulement si c’est prévu avec l’abonné.</p>
              </li>
            )}
            <li className={cn('card-soft overflow-hidden', e.statut !== 'prevue' && 'opacity-80', rang(p) === 1 && 'bg-brand-blue/5')}>
              <div className="flex items-stretch">
                <span className={cn('w-1.5 shrink-0', bande)} aria-hidden />
                <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3 p-3.5">
                  <div className="min-w-0">
                    {espace === 'precollecteur' ? (
                      <Link href={`/precollecteur/clients/${p.client.id}`} className="block truncate font-semibold text-brand-ink">{p.client.nom}</Link>
                    ) : (
                      <p className="truncate font-semibold text-brand-ink">{p.client.nom}</p>
                    )}
                    <p className="truncate text-small text-muted-foreground">
                      {[p.client.quartier, p.client.adresse].filter(Boolean).join(' · ') || p.client.code}
                    </p>
                    {motif && <p className="mt-0.5 text-small text-muted-foreground">{motif}</p>}
                    <p className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className={s.chip}>{s.label}</span>
                      {bloque && e.statut === 'prevue' && <span className="chip-stop gap-1"><ShieldAlert size={12} /> Ne pas servir</span>}
                      {e.statut === 'realisee' && <span className="chip-ok"><Check size={12} /> Collecté</span>}
                      {e.statut === 'non_realisee' && <span className="chip-stop">Non fait{e.motif ? ` · ${e.motif}` : ''}</span>}
                      {semaine && (
                        <span
                          className={cn('gap-1', semaine.atteint ? 'chip-info' : 'chip-neutre')}
                          data-testid="compte-semaine"
                          title="Passages faits du lundi au dimanche (heure de Yaoundé), face à la fréquence convenue"
                        >
                          <CalendarCheck size={12} aria-hidden /> {semaine.libelle}
                        </span>
                      )}
                      {enAttenteParPassage.has(p.id) && (
                        <span className="chip-relance gap-1" title="Gardé sur le téléphone : envoyé au retour du réseau">
                          <CloudOff size={12} /> En attente d’envoi
                        </span>
                      )}
                      {encaissement && Number(p.client.montant_impaye) > 0 && (
                        <button
                          type="button"
                          onClick={() => setEncaissePour(encaissePour === p.id ? null : p.id)}
                          className="chip-relance gap-1 hover:opacity-80"
                        >
                          <Banknote size={12} /> Encaisser · {fcfa(p.client.montant_impaye!)} dus
                        </button>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {p.client.lat != null && p.client.lng != null && (
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${p.client.lat},${p.client.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className="grid h-11 w-11 place-content-center rounded-md border border-input text-muted-foreground hover:bg-muted"
                        aria-label="Itinéraire"
                      >
                        <MapPin size={18} />
                      </a>
                    )}
                    {modifiable &&
                      (enCours === p.id ? (
                        <Loader2 size={22} className="m-3 animate-spin text-muted-foreground" />
                      ) : e.statut === 'prevue' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setMotifPour(motifPour === p.id ? null : p.id)}
                            className="grid h-11 w-11 place-content-center rounded-md border border-terrain-stop/40 text-terrain-stop hover:bg-terrain-stop/5"
                            aria-label="Non collecté"
                          >
                            <X size={20} />
                          </button>
                          {/* Blocage au passage : pas de « Collecté » pour un ménage à ne pas servir. */}
                          {!bloque && (
                            <button
                              type="button"
                              onClick={() => marquer(p.id, 'realisee')}
                              className="flex h-11 items-center gap-1.5 rounded-md bg-terrain-ok px-4 font-semibold text-white hover:bg-terrain-ok/90"
                            >
                              <Check size={20} /> Collecté
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Annuler le passage enregistré chez ${p.client.nom} ?`)) marquer(p.id, 'prevue');
                          }}
                          className="btn-ghost"
                          aria-label="Annuler"
                        >
                          <RotateCcw size={16} /> Annuler
                        </button>
                      ))}
                  </div>
                </div>
              </div>
              {encaissePour === p.id && (
                <div className="border-t border-border bg-muted/40 p-3">
                  {paiementEnLigne && (
                    <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-surface p-1" role="tablist" aria-label="Moyen de paiement">
                      {(['especes', 'mobile'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          role="tab"
                          aria-selected={moyenAffiche === m}
                          // Le Mobile Money passe par l'opérateur : indisponible sans réseau.
                          disabled={m === 'mobile' && !file.enLigne}
                          title={m === 'mobile' && !file.enLigne ? 'Indisponible hors ligne' : undefined}
                          onClick={() => setMoyen(m)}
                          className={cn(
                            'rounded-md px-3 py-2 text-body-sm font-semibold disabled:opacity-50',
                            moyenAffiche === m ? 'bg-brand-green text-white' : 'text-muted-foreground',
                          )}
                        >
                          {m === 'especes' ? 'Espèces' : file.enLigne ? 'Mobile Money' : 'Mobile Money (hors ligne)'}
                        </button>
                      ))}
                    </div>
                  )}
                  {paiementEnLigne && moyenAffiche === 'mobile' ? (
                    <PaiementMobile
                      montant={p.client.montant_impaye ?? 0}
                      telephoneParDefaut={p.client.telephone}
                      demander={(canal, tel) => demanderPaiementTourneeAction(p.client.id, canal, tel)}
                      libelle="Demander"
                      pourAutrui
                    />
                  ) : (
                <ActionForm action={encaisserEspecesAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="client_id" value={p.client.id} />
                  <div className="min-w-[9rem] flex-1">
                    <label className="field-label" htmlFor={`montant-${p.id}`}>Espèces reçues (FCFA)</label>
                    <input
                      id={`montant-${p.id}`}
                      name="montant"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      defaultValue={p.client.montant_impaye}
                      className="field"
                      required
                    />
                  </div>
                  <SubmitButton pendingLabel="Enregistrement…"><Banknote size={16} /> Enregistrer</SubmitButton>
                </ActionForm>
                  )}
                </div>
              )}
              {motifPour === p.id && (
                <div className="flex flex-wrap gap-2 border-t border-border bg-muted/40 p-3">
                  <span className="w-full text-small font-semibold text-muted-foreground">Pourquoi pas collecté ?</span>
                  {MOTIFS_NON_REALISEE.map((m) => (
                    <button key={m} type="button" onClick={() => marquer(p.id, 'non_realisee', m)} className="rounded-full border border-input bg-surface px-3 py-1.5 text-body-sm font-medium hover:border-terrain-stop hover:text-terrain-stop">
                      {m}
                    </button>
                  ))}
                  <Link
                    href={`/${espace}/incidents/nouveau?collecte=${p.id}&client=${p.client.id}&tournee=${tourneeId}`}
                    className="rounded-full bg-brand-ink px-3 py-1.5 text-body-sm font-semibold text-white"
                  >
                    Documenter un incident (photo / vidéo)
                  </Link>
                </div>
              )}
            </li>
            </Fragment>
          );
        })}
      </ul>
    </div>
  );
}
