import { CheckCircle2, WifiOff } from 'lucide-react';
import { PortalShell } from '@/components/portal-shell';
import { PageHeader } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { LocationPicker } from '@/components/map/location-picker';
import { ChampEtiquette } from '@/components/etiquettes/champ-etiquette';
import { requireEmploye } from '@/lib/employe/context';
import { inscrireFoyerAction } from '@/lib/etiquettes-actions';
import { lireCodeEtiquette } from '@/lib/etiquettes';

export const metadata = { title: 'Inscrire un foyer' };

/**
 * L'agent inscrit un foyer à son portail (migration 20261212000036) : il colle
 * une étiquette du stock de l'entreprise, la scanne, et remplit une fiche
 * courte. Le gérant fixe ensuite le tarif ; aucune facture ne part avant.
 * Il faut du réseau : l'inscription ne se met pas en attente sur le téléphone.
 */
export default async function InscrireFoyerPage({ searchParams }: { searchParams: Promise<{ inscrit?: string }> }) {
  const { inscrit } = await searchParams;
  const { entreprise } = await requireEmploye();
  const code = inscrit ? lireCodeEtiquette(inscrit) : null;

  return (
    <PortalShell portalKey="employe" currentPath="/employe/inscrire" titre={entreprise.nom}>
      <PageHeader
        titre="Inscrire un foyer"
        sousTitre="Collez une étiquette du stock au portail, scannez-la, puis remplissez la fiche. Votre gérant fixera le tarif."
        retour={{ href: '/employe', label: 'Aujourd’hui' }}
      />

      {code && (
        <p role="status" className="mb-5 flex items-start gap-2 rounded-lg border border-terrain-ok/25 bg-terrain-ok/5 px-4 py-3 text-body-sm font-medium text-terrain-ok">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            Foyer inscrit avec l’étiquette <span className="num">{code}</span>. Il est dans la liste des clients ; votre gérant fixera son
            tarif. Vous pouvez inscrire le foyer suivant.
          </span>
        </p>
      )}

      <p className="mb-4 flex items-start gap-2 text-small text-muted-foreground">
        <WifiOff size={16} className="mt-0.5 shrink-0" aria-hidden />
        Il faut du réseau pour inscrire un foyer. Sans réseau, la fiche reste remplie : réessayez quand le réseau revient.
      </p>

      {/* Nouvelle clé après chaque inscription : un formulaire vide pour le foyer suivant. */}
      <ActionForm key={code ?? 'vide'} action={inscrireFoyerAction} className="card-soft max-w-3xl space-y-5 p-5 sm:p-6">
        <ChampEtiquette requis aide="Étiquette collée au portail du foyer : scannez-la ou saisissez le code imprimé sous le QR." />
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="nom" className="field-label">Nom du foyer (personne ou structure) *</label>
            <input id="nom" name="nom" required maxLength={120} className="field" placeholder="ex. Famille Ateba" />
          </div>
          <div>
            <label htmlFor="telephone" className="field-label">Téléphone *</label>
            <input id="telephone" name="telephone" type="tel" required className="field" placeholder="6 XX XX XX XX" />
            <p className="field-hint">L’abonné s’en servira, avec le code de l’étiquette, pour suivre ses passages.</p>
          </div>
          <div>
            <label htmlFor="quartier" className="field-label">Quartier</label>
            <input id="quartier" name="quartier" maxLength={80} className="field" placeholder="ex. Nsam" />
          </div>
          <div>
            <label htmlFor="adresse" className="field-label">Repère / adresse</label>
            <input id="adresse" name="adresse" maxLength={300} className="field" placeholder="ex. Portail bleu après la boulangerie" />
          </div>
        </div>
        <div>
          <p className="field-label">Position du portail</p>
          <LocationPicker />
        </div>
        <div className="flex justify-end">
          <SubmitButton pendingLabel="Inscription…">Inscrire le foyer</SubmitButton>
        </div>
      </ActionForm>
    </PortalShell>
  );
}
