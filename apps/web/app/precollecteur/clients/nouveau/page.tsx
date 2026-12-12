import Link from 'next/link';
import { PrecoShell } from '@/components/precollecteur/shell';
import { PageHeader } from '@/components/ui/blocks';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { ClientFields } from '@/components/precollecteur/client-fields';
import { ChampEtiquette } from '@/components/etiquettes/champ-etiquette';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { creerClientAction } from '@/lib/precollecteur/actions';
import { rows } from '@/lib/server';
import type { Zone } from '@/lib/types';

export const metadata = { title: 'Nouveau client' };

export default async function NouveauClientPage() {
  const { supabase, entreprise } = await requireEntreprise();
  const za = await supabase.from('zone_affectations').select('zones(*)').eq('entreprise_id', entreprise.id);
  const zones = rows<{ zones: Zone | null }>(za.data)
    .map((a) => a.zones)
    .filter((z): z is Zone => !!z);

  return (
    <PrecoShell path="/precollecteur/clients">
      <PageHeader
        titre="Nouveau client"
        sousTitre="Vous fixez le tarif convenu avec l’abonné : il sert à chacune de ses factures."
        retour={{ href: '/precollecteur/clients', label: 'Clients' }}
      />
      <ActionForm action={creerClientAction} className="card-soft max-w-3xl p-5 sm:p-6">
        <ClientFields zones={zones} />
        <div className="mt-5 rounded-lg border border-border p-3">
          <ChampEtiquette aide="Facultatif. Étiquette déjà imprimée, collée au portail : scannez-la. Sans étiquette, la fiche reçoit un code, et vous imprimez son étiquette depuis la fiche." />
        </div>
        <label className="mt-5 flex items-start gap-3 rounded-lg bg-muted/60 p-3 text-body-sm">
          <input type="checkbox" name="facturer" defaultChecked className="mt-0.5 h-5 w-5 accent-[#30823A]" />
          <span>
            <strong className="text-brand-ink">Émettre la première facture maintenant</strong>
            <span className="block text-muted-foreground">
              Paiement avant service : la période commence aujourd’hui.
            </span>
          </span>
        </label>
        <label className="mt-3 flex items-start gap-3 rounded-lg bg-muted/60 p-3 text-body-sm">
          <input type="checkbox" name="charte_remise" className="mt-0.5 h-5 w-5 shrink-0 accent-[#30823A]" />
          <span>
            <strong className="text-brand-ink">Charte remise et acceptée</strong>
            <span className="block text-muted-foreground">
              L’abonné a reçu sur papier la{' '}
              <Link href="/legal/charte" target="_blank" className="font-semibold text-brand-blue underline">charte de l’abonné</Link> et le{' '}
              <Link href="/legal/contrat" target="_blank" className="font-semibold text-brand-blue underline">contrat d’abonnement</Link> en
              vigueur, et les a acceptés. C’est enregistré à votre nom, avec la date.
            </span>
          </span>
        </label>
        <div className="mt-5 flex justify-end">
          <SubmitButton pendingLabel="Enregistrement…">Enregistrer le client</SubmitButton>
        </div>
      </ActionForm>
    </PrecoShell>
  );
}
