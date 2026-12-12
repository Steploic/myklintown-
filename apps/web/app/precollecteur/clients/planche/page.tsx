import { echelle, mm, PiedAbonne, Planche, QrEtCode } from '@/components/etiquettes/planche';
import { requireEntreprise } from '@/lib/precollecteur/context';
import { rows } from '@/lib/server';
import { qrSvg } from '@/lib/qr';
import { nomFichier, telLisible } from '@/lib/format';
import { formatDepuis } from '@/lib/planche';

export async function generateMetadata() {
  const { entreprise } = await requireEntreprise();
  // Le nom du PDF enregistré = le titre de la page.
  return { title: { absolute: `Planche_QR_${nomFichier(entreprise.nom)}_${new Date().toISOString().slice(0, 10)}` } };
}

interface Client {
  id: string;
  nom: string;
  code: string;
  quartier: string | null;
}

/**
 * Planche pour l'imprimeur : toutes les étiquettes QR des clients, en
 * 10 × 15 cm espacées de 0,5 cm, une page = 1 m² (vinyle facturé au m²).
 * « Imprimer → Enregistrer en PDF » donne le fichier à envoyer, au bon format.
 * `?ids=a,b,c` : seulement ces clients ; `?depuis=<date>` : ceux créés depuis
 * (après un import) ; `?largeur=&hauteur=&ecart=&page=` (mm)
 * si l'imprimeur change de format.
 */
export default async function PlancheQrPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const { supabase, entreprise } = await requireEntreprise();
  let requete = supabase
    .from('clients')
    .select('id, nom, code, quartier')
    .eq('entreprise_id', entreprise.id)
    .eq('est_demo', false)
    .neq('statut', 'resilie')
    .order('quartier', { nullsFirst: false })
    .order('nom');
  const ids = (params.ids ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (ids.length) requete = requete.in('id', ids);
  // Après un import : seulement les clients créés depuis (la date commune de l'import).
  const depuis = params.depuis && !Number.isNaN(Date.parse(params.depuis)) ? new Date(params.depuis).toISOString() : null;
  if (depuis) requete = requete.gte('created_at', depuis);
  const { data } = await requete;
  const clients = rows<Client>(data);

  const f = formatDepuis(params);
  const qrs = new Map(await Promise.all(clients.map(async (c) => [c.id, await qrSvg(c.code)] as const)));
  const k = echelle(f);

  return (
    <Planche
      format={f}
      retour={{ href: '/precollecteur/clients', label: 'Clients' }}
      vide="Aucun client à imprimer."
      etiquettes={clients.map((c) => ({
        id: c.id,
        contenu: (
          <>
            <QrEtCode svg={qrs.get(c.id)!} code={c.code} k={k} />
            <p className="font-semibold leading-tight text-brand-ink" style={{ fontSize: `${12 * k}pt` }}>{c.nom}</p>
            {c.quartier && <p className="text-muted-foreground" style={{ fontSize: `${9.5 * k}pt` }}>{c.quartier}</p>}
            <div
              className="w-full rounded-lg bg-brand-green/10 text-terrain-ok"
              style={{ marginTop: 'auto', padding: `${mm(2.5 * k)} ${mm(3 * k)}`, fontSize: `${9 * k}pt` }}
            >
              Collecte assurée par <strong>{entreprise.nom}</strong>
              {entreprise.telephone && <span className="block">{telLisible(entreprise.telephone)}</span>}
            </div>
            <PiedAbonne k={k} />
          </>
        ),
      }))}
    />
  );
}
