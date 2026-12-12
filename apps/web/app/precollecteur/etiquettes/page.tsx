import Link from 'next/link';
import { Package, Printer, Tag, UserPlus } from 'lucide-react';
import { PrecoShell } from '@/components/precollecteur/shell';
import { EmptyState, Kpi, PageHeader, Section } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { emettreLotAction } from '@/lib/etiquettes-actions';
import { MAX_LOT_GERANT, MAX_STOCK_GERANT, nomLot, type EtatLot } from '@/lib/etiquettes';
import { rows } from '@/lib/server';
import { dateFr } from '@/lib/format';

export const metadata = { title: 'Étiquettes du stock' };

/**
 * Stock d'étiquettes QR génériques (migration 20261212000036) : celles que
 * MyKlinTown confie à l'entreprise, et celles que le gérant émet lui-même.
 * Elles s'impriment avant l'inscription des foyers et se collent au portail.
 */
export default async function EtiquettesPage() {
  const { supabase, entreprise } = await requireEntreprise();
  const { data, error } = await supabase
    .from('etiquettes_lots_etat')
    .select('*')
    .eq('entreprise_id', entreprise.id)
    .order('numero', { ascending: false });
  const lots = rows<EtatLot>(data);
  const libres = lots.reduce((n, l) => n + l.libres, 0);
  const posees = lots.reduce((n, l) => n + l.posees, 0);
  const valide = entreprise.dossier_statut === 'valide' && entreprise.statut !== 'suspendu';

  return (
    <PrecoShell path="/precollecteur/clients">
      <PageHeader
        titre="Étiquettes du stock"
        sousTitre="Des étiquettes QR imprimées d’avance, sans nom : on les colle au portail en inscrivant le foyer."
        retour={{ href: '/precollecteur/clients', label: 'Clients' }}
      />

      {error ? (
        <p role="status" className="card-soft p-4 text-body-sm text-muted-foreground">
          Le stock d’étiquettes n’est pas encore ouvert : la mise à jour de la base (migration 0036) n’a pas été jouée.
        </p>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Kpi label="Libres en stock" valeur={libres} icon={Package} ton={libres > 0 ? 'ok' : 'relance'} />
            <Kpi label="Posées chez un abonné" valeur={posees} icon={Tag} />
          </div>

          <Section titre="Comment s’en servir" className="mb-6">
            <ol className="list-decimal space-y-1.5 pl-5 text-body-sm text-muted-foreground">
              <li>Chaque étiquette porte un code, la bannière et les contacts de MyKlinTown. Ni le nom de l’abonné, ni le vôtre.</li>
              <li>
                Au portail du foyer, collez une étiquette, puis scannez-la en créant la fiche :{' '}
                <Link href="/precollecteur/clients/nouveau" className="font-semibold text-brand-blue underline">Nouveau client</Link>, ou,
                pour vos agents, « Inscrire un foyer » dans leur espace.
              </li>
              <li>Une fiche inscrite par un agent n’a pas de tarif : fixez-le depuis la fiche (filtre « Tarif à fixer » des clients).</li>
              <li>Une étiquette ne sert qu’une fois, et seulement dans votre entreprise. Il faut du réseau pour inscrire un foyer.</li>
            </ol>
          </Section>

          <Section titre="Émettre des étiquettes" className="mb-6">
            {valide ? (
              <ActionForm action={emettreLotAction} resetOnSuccess className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
                <div>
                  <label htmlFor="quantite" className="field-label">Nombre *</label>
                  <input id="quantite" name="quantite" type="number" min={1} max={MAX_LOT_GERANT} required className="field num" placeholder="ex. 540" />
                </div>
                <div>
                  <label htmlFor="libelle" className="field-label">Libellé (facultatif)</label>
                  <input id="libelle" name="libelle" maxLength={80} className="field" placeholder="ex. Nsam, janvier" />
                </div>
                <SubmitButton pendingLabel="Émission…">Émettre le lot</SubmitButton>
                <p className="field-hint sm:col-span-3">
                  {MAX_LOT_GERANT.toLocaleString('fr-FR')} par lot au plus, {MAX_STOCK_GERANT.toLocaleString('fr-FR')} étiquettes libres
                  en stock au plus. Une page de la planche (1 m²) porte 54 étiquettes de 10 × 15 cm.
                </p>
              </ActionForm>
            ) : (
              <p className="text-body-sm text-muted-foreground">
                Votre dossier doit être validé par l’équipe MyKlinTown avant d’émettre des étiquettes.{' '}
                <Link href="/precollecteur/dossier" className="font-semibold text-brand-blue underline">Voir le dossier</Link>
              </p>
            )}
          </Section>

          <Section titre="Vos lots" flush>
            {lots.length === 0 ? (
              <EmptyState icon={Tag} titre="Aucun lot" texte="Les lots que vous émettez, et ceux que MyKlinTown vous confie, apparaîtront ici." />
            ) : (
              <ul className="divide-y divide-border">
                {lots.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <p className="font-semibold text-brand-ink">{nomLot(l)}</p>
                      <p className="text-small text-muted-foreground">
                        {l.emis_par_equipe ? `Confié par MyKlinTown le ${dateFr(l.confie_le ?? l.created_at)}` : `Émis le ${dateFr(l.created_at)}`} ·{' '}
                        <span className="num">{l.libres}</span> libre{l.libres > 1 ? 's' : ''} · <span className="num">{l.posees}</span> posée
                        {l.posees > 1 ? 's' : ''}
                        {l.remplacees > 0 && <> · <span className="num">{l.remplacees}</span> remplacée{l.remplacees > 1 ? 's' : ''}</>} sur{' '}
                        <span className="num">{l.quantite}</span>
                      </p>
                    </div>
                    {l.emis_par_equipe ? (
                      <span className="text-small text-muted-foreground">Imprimé par MyKlinTown</span>
                    ) : (
                      l.libres > 0 && (
                        <Link href={`/precollecteur/etiquettes/${l.id}/planche`} className="btn-outline">
                          <Printer size={16} /> Planche (imprimeur)
                        </Link>
                      )
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <p className="mt-6 text-body-sm text-muted-foreground">
            <UserPlus size={14} className="mr-1 inline" aria-hidden />
            Une étiquette perdue se remplace depuis la fiche du client : « Coller une étiquette du stock ».
          </p>
        </>
      )}
    </PrecoShell>
  );
}
