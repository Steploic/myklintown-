import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CorpsGenerique, echelle, Planche } from '@/components/etiquettes/planche';
import { nomLot, PAGES_PAR_TRANCHE, trancheDemandee, tranches, type EtatLot } from '@/lib/etiquettes';
import { disposition, formatDepuis } from '@/lib/planche';
import { qrSvg } from '@/lib/qr';
import { row, rows, type Supa } from '@/lib/server';

/** Titre de la page = nom du PDF enregistré. */
export function titrePlancheLot(numero: number, tranche: string | undefined) {
  const t = Number(tranche) > 1 ? `_tranche${Number(tranche)}` : '';
  return `Etiquettes_stock_Lot${numero}${t}_${new Date().toISOString().slice(0, 10)}`;
}

/**
 * Planche des étiquettes GÉNÉRIQUES d'un lot du stock (20261212000036) : les
 * codes encore libres, au format de l'imprimeur. Un lot de plusieurs milliers
 * de codes s'imprime par tranches de 20 m² (`?tranche=2`). Les étiquettes déjà
 * posées ne se réimpriment pas : un second exemplaire ne servirait à rien.
 */
export async function PlancheLot({
  supabase,
  lotId,
  params,
  base,
  retour,
}: {
  supabase: Supa;
  lotId: string;
  params: Record<string, string | undefined>;
  /** Adresse de cette planche, pour les liens entre tranches. */
  base: string;
  retour: { href: string; label: string };
}) {
  if (!/^[0-9a-f-]{36}$/i.test(lotId)) notFound();
  const { data } = await supabase.from('etiquettes_lots_etat').select('*').eq('id', lotId).maybeSingle();
  const lot = row<EtatLot>(data);
  if (!lot) notFound();

  const f = formatDepuis(params);
  const parTranche = disposition(f).parPage * PAGES_PAR_TRANCHE;
  const liste = tranches(lot.libres, parTranche);
  const t = trancheDemandee(liste, params.tranche);

  // Une requête rend 1 000 lignes au plus : la tranche se lit en plusieurs fois.
  const codes: string[] = [];
  if (t) {
    for (let de = t.de - 1; de <= t.a - 1; de += 1000) {
      const { data: lus } = await supabase
        .from('etiquettes')
        .select('code')
        .eq('lot_id', lot.id)
        .is('rattachee_le', null)
        .order('code')
        .range(de, Math.min(t.a - 1, de + 999));
      codes.push(...rows<{ code: string }>(lus).map((x) => x.code));
    }
  }
  const qrs = await Promise.all(codes.map((c) => qrSvg(c)));
  const k = echelle(f);
  const reglages = new URLSearchParams(Object.entries(params).filter(([cle, v]) => cle !== 'tranche' && v != null) as [string, string][]);

  return (
    <Planche
      format={f}
      retour={retour}
      vide="Toutes les étiquettes de ce lot sont posées : rien à imprimer."
      etiquettes={codes.map((code, i) => ({ id: code, contenu: <CorpsGenerique svg={qrs[i]!} code={code} k={k} /> }))}
      complement={
        <div className="mt-3 border-t border-border pt-3">
          <p className="font-semibold text-brand-ink">
            {nomLot(lot)} : {lot.libres} étiquette{lot.libres > 1 ? 's' : ''} libre{lot.libres > 1 ? 's' : ''} sur {lot.quantite}
          </p>
          <p className="mt-1 text-muted-foreground">
            Étiquettes génériques : le code et les contacts de MyKlinTown, sans nom d’abonné ni de précollecteur. Elles se collent au
            portail quand le foyer s’inscrit.
            {lot.posees + lot.remplacees > 0 && ' Les étiquettes déjà posées ne sont pas réimprimées.'}
          </p>
          {liste.length > 1 && (
            <nav className="mt-2 flex flex-wrap gap-2" aria-label="Tranches du lot">
              {liste.map((x) => {
                const q = new URLSearchParams(reglages);
                q.set('tranche', String(x.numero));
                return (
                  <Link
                    key={x.numero}
                    href={`${base}?${q.toString()}`}
                    className={x.numero === t?.numero ? 'btn-primary' : 'btn-outline'}
                    aria-current={x.numero === t?.numero ? 'page' : undefined}
                  >
                    Tranche {x.numero} ({x.de}–{x.a})
                  </Link>
                );
              })}
            </nav>
          )}
        </div>
      }
    />
  );
}
