import { NextResponse } from 'next/server';
import { getSupabase } from '@/lib/server';
import { DUREE_LIEN_IDENTITE_S, SEAU_IDENTITES } from '@/lib/identite';

export const dynamic = 'force-dynamic';

const SANS_CACHE = {
  'cache-control': 'no-store, private',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ouvre une photo de CNI (migration 20261130000033). Le lien signé n'est jamais
 * écrit dans une page : il est créé ici, à la demande, pour 60 secondes, avec la
 * session de l'appelant. La sécurité par ligne décide : le gérant de
 * l'entreprise et l'équipe MyKlinTown, personne d'autre (sinon 404, sans dire
 * si la photo existe).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse(null, { status: 404, headers: SANS_CACHE });

  const supabase = await getSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new NextResponse(null, { status: 401, headers: SANS_CACHE });

  const { data } = await supabase.from('pieces_identite').select('chemin').eq('id', id).maybeSingle();
  const chemin = (data as { chemin?: string } | null)?.chemin;
  if (!chemin) return new NextResponse(null, { status: 404, headers: SANS_CACHE });

  const { data: signe, error } = await supabase.storage.from(SEAU_IDENTITES).createSignedUrl(chemin, DUREE_LIEN_IDENTITE_S);
  if (error || !signe?.signedUrl) return new NextResponse(null, { status: 404, headers: SANS_CACHE });

  const reponse = NextResponse.redirect(signe.signedUrl, 303);
  for (const [k, v] of Object.entries(SANS_CACHE)) reponse.headers.set(k, v);
  return reponse;
}
