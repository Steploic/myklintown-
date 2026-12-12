import { notFound, redirect } from 'next/navigation';
import { PlancheLot, titrePlancheLot } from '@/components/etiquettes/planche-lot';
import { getCurrentProfile } from '@/lib/get-profile';
import { getSupabase, row } from '@/lib/server';

type Props = { params: Promise<{ lot: string }>; searchParams: Promise<Record<string, string | undefined>> };

async function lotEquipe(lotId: string) {
  const profil = await getCurrentProfile();
  if (profil?.role !== 'admin') redirect('/dashboard');
  if (!/^[0-9a-f-]{36}$/i.test(lotId)) notFound();
  const supabase = await getSupabase();
  const { data } = await supabase.from('etiquettes_lots').select('numero').eq('id', lotId).maybeSingle();
  const lot = row<{ numero: number }>(data);
  if (!lot) notFound();
  return { supabase, lot };
}

export async function generateMetadata({ params, searchParams }: Props) {
  const [{ lot: id }, sp] = await Promise.all([params, searchParams]);
  const { lot } = await lotEquipe(id);
  return { title: { absolute: titrePlancheLot(lot.numero, sp.tranche) } };
}

/** Planche d'un lot du stock pour l'imprimeur de MyKlinTown. */
export default async function PlancheLotEquipePage({ params, searchParams }: Props) {
  const [{ lot: id }, sp] = await Promise.all([params, searchParams]);
  const { supabase } = await lotEquipe(id);
  return (
    <PlancheLot
      supabase={supabase}
      lotId={id}
      params={sp}
      base={`/dashboard/etiquettes/${id}/planche`}
      retour={{ href: '/dashboard/etiquettes', label: 'Étiquettes QR' }}
    />
  );
}
