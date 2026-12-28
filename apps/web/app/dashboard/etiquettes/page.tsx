import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Package, Printer, Tag, Warehouse } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { EmptyState, Kpi, PageHeader, Section } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { confierLotAction, emettreLotEquipeAction } from '@/lib/etiquettes-actions';
import { MAX_LOT_EQUIPE, nomLot, type EtatLot } from '@/lib/etiquettes';
import { getCurrentProfile } from '@/lib/get-profile';
import { consulteAdministration } from '@/lib/roles';
import { getSupabase, rows } from '@/lib/server';
import { dateFr } from '@/lib/format';

export const metadata = { title: 'Étiquettes QR' };

/**
 * Stock d'étiquettes QR génériques (migration 20261212000036), côté équipe
 * MyKlinTown : émettre un lot, l'imprimer chez l'imprimeur, le confier à un
 * précollecteur vérifié. Un lot du stock central ne sert à personne.
 */
export default async function EtiquettesAdminPage() {
  const profil = await getCurrentProfile();
  if (!consulteAdministration(profil?.role)) redirect('/dashboard');
  const lecture = profil?.role === 'observateur'; // consultation seule : aucune action
  const supabase = await getSupabase();
  const [lo, en] = await Promise.all([
    supabase.from('etiquettes_lots_etat').select('*').order('numero', { ascending: false }).limit(300),
    supabase.from('entreprises').select('id, nom, dossier_statut, statut').order('nom'),
  ]);
  const lots = rows<EtatLot>(lo.data);
  const entreprises = rows<{ id: string; nom: string; dossier_statut: string | null; statut: string }>(en.data);
  const nom = new Map(entreprises.map((e) => [e.id, e.nom]));
  const verifiees = entreprises.filter((e) => e.dossier_statut === 'valide' && e.statut !== 'suspendu');
  const central = lots.filter((l) => !l.entreprise_id).reduce((n, l) => n + l.libres, 0);
  const confiees = lots.filter((l) => l.entreprise_id).reduce((n, l) => n + l.libres, 0);
  const posees = lots.reduce((n, l) => n + l.posees, 0);

  return (
    <PortalShell portalKey="mairie" currentPath="/dashboard/etiquettes">
      <PageHeader
        titre="Étiquettes QR du stock"
        sousTitre="Étiquettes génériques imprimées d’avance : le code, la bannière et les contacts de MyKlinTown. Le précollecteur les colle au portail en inscrivant le foyer."
      />
      {lo.error ? (
        <p role="status" className="card-soft p-4 text-body-sm text-muted-foreground">
          La migration 0036 (stock d’étiquettes) n’est pas encore jouée.
        </p>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Kpi label="Stock central (libres)" valeur={central} icon={Warehouse} />
            <Kpi label="Confiées, libres" valeur={confiees} icon={Package} ton="info" />
            <Kpi label="Posées chez un abonné" valeur={posees} icon={Tag} ton="ok" />
          </div>

          {!lecture && (
            <Section titre="Émettre un lot" className="mb-6">
              <ActionForm action={emettreLotEquipeAction} resetOnSuccess className="grid gap-3 lg:grid-cols-[9rem_1fr_1fr_auto] lg:items-end">
                <div>
                  <label htmlFor="quantite" className="field-label">Nombre *</label>
                  <input id="quantite" name="quantite" type="number" min={1} max={MAX_LOT_EQUIPE} required className="field num" placeholder="ex. 1080" />
                </div>
                <div>
                  <label htmlFor="entreprise_id" className="field-label">Confier à</label>
                  <select id="entreprise_id" name="entreprise_id" className="field" defaultValue="">
                    <option value="">Stock central (à confier plus tard)</option>
                    {verifiees.map((e) => (
                      <option key={e.id} value={e.id}>{e.nom}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="libelle" className="field-label">Libellé (facultatif)</label>
                  <input id="libelle" name="libelle" maxLength={80} className="field" placeholder="ex. Imprimeur, commande de janvier" />
                </div>
                <SubmitButton pendingLabel="Émission…">Émettre</SubmitButton>
                <p className="field-hint lg:col-span-4">
                  {MAX_LOT_EQUIPE.toLocaleString('fr-FR')} par lot au plus. 54 étiquettes de 10 × 15 cm par m² : 1 080 étiquettes = 20 m².
                  Seuls les précollecteurs au dossier validé peuvent recevoir un lot.
                </p>
              </ActionForm>
            </Section>
          )}

          <Section titre="Lots" flush>
            {lots.length === 0 ? (
              <EmptyState icon={Tag} titre="Aucun lot émis" texte="Émettez un lot, imprimez sa planche, puis confiez-le à un précollecteur." />
            ) : (
              <ul className="divide-y divide-border">
                {lots.map((l) => {
                  const intact = l.posees + l.remplacees === 0;
                  return (
                    <li key={l.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
                      <div>
                        <p className="font-semibold text-brand-ink">{nomLot(l)}</p>
                        <p className="text-small text-muted-foreground">
                          {l.entreprise_id ? <>Chez <strong>{nom.get(l.entreprise_id) ?? 'précollecteur'}</strong></> : 'Stock central'} ·{' '}
                          {l.emis_par_equipe ? 'émis par MyKlinTown' : 'émis par le gérant'} le {dateFr(l.created_at)} ·{' '}
                          <span className="num">{l.libres}</span> libre{l.libres > 1 ? 's' : ''} · <span className="num">{l.posees}</span> posée
                          {l.posees > 1 ? 's' : ''}
                          {l.remplacees > 0 && <> · <span className="num">{l.remplacees}</span> remplacée{l.remplacees > 1 ? 's' : ''}</>} sur{' '}
                          <span className="num">{l.quantite}</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!lecture && l.libres > 0 && (
                          <Link href={`/dashboard/etiquettes/${l.id}/planche`} className="btn-outline">
                            <Printer size={16} /> Planche
                          </Link>
                        )}
                        {!lecture && intact && (
                          <ActionForm action={confierLotAction} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="lot" value={l.id} />
                            <select name="entreprise_id" defaultValue={l.entreprise_id ?? ''} className="field w-auto" aria-label={`Confier le lot ${l.numero} à`}>
                              <option value="">Stock central</option>
                              {verifiees.map((e) => (
                                <option key={e.id} value={e.id}>{e.nom}</option>
                              ))}
                            </select>
                            <SubmitButton variant="outline" pendingLabel="…">Confier</SubmitButton>
                          </ActionForm>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </>
      )}
    </PortalShell>
  );
}
