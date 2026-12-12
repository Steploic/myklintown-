import { notFound } from 'next/navigation';
import { PlancheLot, titrePlancheLot } from '@/components/etiquettes/planche-lot';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { row } from '@/lib/server';

type Props = { params: Promise<{ lot: string }>; searchParams: Promise<Record<string, string | undefined>> };

/** Lot du gérant lui-même (pas ceux de MyKlinTown, qu'elle fait imprimer). */
async function lotDuGerant(lotId: string) {
  const { supabase, entreprise } = await requireEntreprise();
  if (!/^[0-9a-f-]{36}$/i.test(lotId)) notFound();
  const { data } = await supabase
    .from('etiquettes_lots')
    .select('numero, emis_par_equipe')
    .eq('id', lotId)
    .eq('entreprise_id', entreprise.id)
    .maybeSingle();
  const lot = row<{ numero: number; emis_par_equipe: boolean }>(data);
  if (!lot || lot.emis_par_equipe) notFound();
  return { supabase, lot };
}

export async function generateMetadata({ params, searchParams }: Props) {
  const [{ lot: id }, sp] = await Promise.all([params, searchParams]);
  const { lot } = await lotDuGerant(id);
  return { title: { absolute: titrePlancheLot(lot.numero, sp.tranche) } };
}

/** Planche des étiquettes génériques d'un lot du gérant, pour l'imprimeur. */
export default async function PlancheLotGerantPage({ params, searchParams }: Props) {
  const [{ lot: id }, sp] = await Promise.all([params, searchParams]);
  const { supabase } = await lotDuGerant(id);
  return (
    <PlancheLot
      supabase={supabase}
      lotId={id}
      params={sp}
      base={`/precollecteur/etiquettes/${id}/planche`}
      retour={{ href: '/precollecteur/etiquettes', label: 'Étiquettes du stock' }}
    />
  );
}
