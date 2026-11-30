'use client';

import dynamic from 'next/dynamic';
import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, Eraser, Loader2, PenLine, Undo2, X } from 'lucide-react';
import { cn } from '@myklintown/ui';
import { clientsPourPlanificationAction } from '@/lib/precollecteur/actions';
import { clientsDansTrace, contourDuTrace, quartiersEntiers, regrouperQuartiers, type ClientPlanif, type LatLng } from '@/lib/tournees-carte';
import type { GeoPolygon } from '@/lib/types';

const HAUTEUR = 380;

const Carte = dynamic(() => import('./carte-choix-inner'), {
  ssr: false,
  loading: () => (
    <div className="grid place-content-center rounded-xl border border-border bg-muted text-body-sm text-muted-foreground" style={{ height: HAUTEUR }}>
      Chargement de la carte…
    </div>
  ),
});

/** La carte (Leaflet) se charge à part : son échec ne doit pas emporter le formulaire. */
class CarteOuRien extends Component<{ children: ReactNode }, { echec: boolean }> {
  override state = { echec: false };
  static getDerivedStateFromError() {
    return { echec: true };
  }
  override render() {
    if (!this.state.echec) return this.props.children;
    return (
      <div className="grid place-content-center rounded-xl border border-border bg-muted px-4 text-center text-body-sm text-muted-foreground" style={{ height: HAUTEUR }}>
        Carte indisponible : choisissez par quartier ci-dessous.
      </div>
    );
  }
}

type Donnees = { clients: ClientPlanif[]; zones: { id: string; nom: string; contour: GeoPolygon; couleur: string }[] };

/**
 * Choix des clients d'une tournée sur la carte : un secteur tracé du doigt, des
 * quartiers (fiches sans position comprises), des repères touchés un à un.
 * Les clients sont lus à l'ouverture de ce choix seulement (voir
 * `clientsPourPlanificationAction`). Le choix part dans le formulaire par des
 * champs cachés : `clients` (un par client), `quartiers`, `contour`.
 */
export function ChoixCarte() {
  const [donnees, setDonnees] = useState<Donnees | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [essai, setEssai] = useState(0);
  const [choisis, setChoisis] = useState<Set<string>>(new Set());
  const [trace, setTrace] = useState<LatLng[]>([]);
  const [dessin, setDessin] = useState(false);
  const [secteur, setSecteur] = useState<LatLng[]>([]);
  const [liste, setListe] = useState(false);

  useEffect(() => {
    let vivant = true;
    setErreur(null);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setErreur('Pas de réseau : la carte des clients demande une connexion.');
      return;
    }
    clientsPourPlanificationAction()
      .then((r) => {
        if (!vivant) return;
        if ('error' in r) setErreur(r.error);
        else setDonnees(r);
      })
      .catch(() => vivant && setErreur('Pas de réseau : la carte des clients demande une connexion.'));
    return () => {
      vivant = false;
    };
  }, [essai]);

  const clients = useMemo(() => donnees?.clients ?? [], [donnees]);
  const quartiers = useMemo(() => regrouperQuartiers(clients), [clients]);
  const parId = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const sansPosition = useMemo(() => clients.filter((c) => c.lat == null || c.lng == null).length, [clients]);
  const choisisSansPosition = [...choisis].filter((id) => {
    const c = parId.get(id);
    return c && (c.lat == null || c.lng == null);
  }).length;
  const contour = useMemo(() => contourDuTrace(secteur), [secteur]);

  const ajouter = (ids: string[]) => setChoisis((s) => new Set([...s, ...ids]));
  const retirer = (ids: string[]) =>
    setChoisis((s) => {
      const n = new Set(s);
      ids.forEach((id) => n.delete(id));
      return n;
    });
  const basculer = (id: string) => (choisis.has(id) ? retirer([id]) : ajouter([id]));

  const commencerTrace = () => {
    setTrace([]);
    setDessin(true);
  };
  const validerTrace = () => {
    ajouter(clientsDansTrace(clients, trace));
    setSecteur(trace);
    setDessin(false);
  };
  const abandonnerTrace = () => {
    setTrace(secteur);
    setDessin(false);
  };

  if (erreur) {
    return (
      <div className="rounded-xl border border-border bg-muted/50 p-4 text-body-sm" role="alert">
        <p>{erreur}</p>
        <button type="button" className="btn-outline mt-3" onClick={() => setEssai((x) => x + 1)}>
          Réessayer
        </button>
      </div>
    );
  }
  if (!donnees) {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-border bg-muted/50 p-4 text-body-sm text-muted-foreground">
        <Loader2 size={16} className="animate-spin" /> Chargement de vos clients…
      </p>
    );
  }
  if (clients.length === 0) {
    return <p className="rounded-xl border border-border bg-muted/50 p-4 text-body-sm">Aucun client actif à choisir pour le moment.</p>;
  }

  const nbTrace = clientsDansTrace(clients, trace).length;

  return (
    <div className="space-y-3">
      {/* Champs envoyés avec le formulaire */}
      {[...choisis].map((id) => (
        <input key={id} type="hidden" name="clients" value={id} />
      ))}
      {quartiersEntiers(quartiers, choisis).map((q) => (
        <input key={q} type="hidden" name="quartiers" value={q} />
      ))}
      {contour && <input type="hidden" name="contour" value={JSON.stringify(secteur)} />}

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Tracé du secteur">
        {!dessin ? (
          <button type="button" className="btn-outline" onClick={commencerTrace}>
            <PenLine size={16} /> {secteur.length ? 'Tracer un autre secteur' : 'Tracer un secteur'}
          </button>
        ) : (
          <>
            <button type="button" className="btn-primary" disabled={trace.length < 3} onClick={validerTrace}>
              <Check size={16} /> Ajouter {nbTrace} client{nbTrace > 1 ? 's' : ''}
            </button>
            <button type="button" className="btn-outline" disabled={trace.length === 0} onClick={() => setTrace((t) => t.slice(0, -1))} aria-label="Retirer le dernier point">
              <Undo2 size={16} />
            </button>
            <button type="button" className="btn-outline" onClick={abandonnerTrace} aria-label="Abandonner le tracé">
              <X size={16} />
            </button>
          </>
        )}
      </div>
      {dessin && (
        <p className="text-small text-muted-foreground" aria-live="polite">
          Touchez la carte pour poser les coins du secteur ({trace.length} point{trace.length > 1 ? 's' : ''}, trois au moins).
        </p>
      )}

      <CarteOuRien>
        <Carte
          clients={clients}
          choisis={choisis}
          zones={donnees.zones}
          trace={dessin ? trace : secteur}
          dessin={dessin}
          onBasculer={basculer}
          onPoint={(p) => setTrace((t) => [...t, p])}
          hauteur={HAUTEUR}
        />
      </CarteOuRien>
      <p className="text-small text-muted-foreground">
        Touchez un repère pour le choisir ou le retirer (foncé = choisi).
        {sansPosition > 0 && ` ${sansPosition} client${sansPosition > 1 ? 's' : ''} sans position : choisissez-les par quartier.`}
      </p>

      {quartiers.length > 0 && (
        <div>
          <p className="field-label">Par quartier</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quartiers">
            {quartiers.map((q) => {
              const pris = q.ids.filter((id) => choisis.has(id)).length;
              const entier = pris === q.ids.length;
              return (
                <button
                  key={q.cle}
                  type="button"
                  aria-pressed={entier}
                  onClick={() => (entier ? retirer(q.ids) : ajouter(q.ids))}
                  className={cn(
                    'flex min-h-[40px] items-center gap-2 rounded-full border px-3 text-body-sm font-semibold',
                    entier ? 'border-brand-ink bg-brand-ink text-white' : pris ? 'border-brand-ink bg-surface text-brand-ink' : 'border-border bg-surface text-brand-ink',
                  )}
                >
                  {q.libelle}
                  <span className={cn('num text-small', entier ? 'text-white/80' : 'text-muted-foreground')}>
                    {pris > 0 && !entier ? `${pris}/` : ''}
                    {q.ids.length}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-body-sm font-semibold text-brand-ink">
            {choisis.size === 0 ? 'Aucun client choisi' : `${choisis.size} client${choisis.size > 1 ? 's' : ''} choisi${choisis.size > 1 ? 's' : ''}`}
            {choisisSansPosition > 0 && <span className="font-normal text-muted-foreground"> · dont {choisisSansPosition} sans position</span>}
          </p>
          {choisis.size > 0 && (
            <div className="flex gap-1">
              <button type="button" className="btn-ghost" aria-expanded={liste} onClick={() => setListe((x) => !x)}>
                {liste ? 'Masquer la liste' : 'Voir la liste'}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setChoisis(new Set());
                  setSecteur([]);
                  setTrace([]);
                }}
              >
                <Eraser size={14} /> Tout retirer
              </button>
            </div>
          )}
        </div>
        {liste && choisis.size > 0 && (
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
            {clients
              .filter((c) => choisis.has(c.id))
              .map((c) => (
                <li key={c.id}>
                  <label className="flex min-h-[36px] items-center gap-2 text-body-sm">
                    <input type="checkbox" checked onChange={() => retirer([c.id])} className="h-4 w-4 accent-brand-green" />
                    <span className="min-w-0 truncate">
                      {c.nom}
                      {c.quartier && <span className="text-muted-foreground"> · {c.quartier}</span>}
                    </span>
                  </label>
                </li>
              ))}
          </ul>
        )}
      </div>
    </div>
  );
}
