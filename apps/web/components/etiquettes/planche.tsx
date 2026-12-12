import type { ReactNode } from 'react';
import Link from 'next/link';
import { Logo } from '@myklintown/ui';
import { PrintButton } from '@/components/ui/print-button';
import { CONTACT } from '@/lib/contact';
import { disposition, enPages, type FormatPlanche } from '@/lib/planche';

export const mm = (v: number) => `${v}mm`;

/** Échelle du texte : le gabarit est dessiné pour 10 cm de large. */
export const echelle = (f: FormatPlanche) => f.largeur / 100;

/**
 * Planche pour l'imprimeur (vinyle facturé au m²) : étiquettes de 10 × 15 cm
 * espacées de 0,5 cm, une page = 1 m². « Imprimer → Enregistrer en PDF » donne
 * le fichier à envoyer, au bon format.
 */
export function Planche({
  format: f,
  etiquettes,
  retour,
  complement,
  vide,
}: {
  format: FormatPlanche;
  etiquettes: { id: string; contenu: ReactNode }[];
  retour: { href: string; label: string };
  /** Sous le résumé : tranches, avertissements. */
  complement?: ReactNode;
  vide: string;
}) {
  const d = disposition(f);
  const pages = enPages(etiquettes, d.parPage);
  return (
    <div className="min-h-screen bg-muted px-4 py-6 print:bg-white print:p-0">
      <style
        dangerouslySetInnerHTML={{
          __html: `
@page { size: ${mm(f.page)} ${mm(f.page)}; margin: 0; }
@media screen { .planche-page { zoom: 0.32; } }
@media print { .planche-page { break-after: page; page-break-after: always; } .planche-page:last-child { break-after: auto; } }`,
        }}
      />
      <div className="no-print mx-auto mb-5 max-w-3xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={retour.href} className="btn-ghost">← {retour.label}</Link>
          <PrintButton label="Imprimer / Enregistrer en PDF" />
        </div>
        <div className="card-soft p-4 text-body-sm">
          <p className="font-semibold text-brand-ink">
            {etiquettes.length} étiquette{etiquettes.length > 1 ? 's' : ''} · {pages.length} page{pages.length > 1 ? 's' : ''} de{' '}
            {f.page / 1000 === 1 ? '1 m²' : `${f.page / 10} × ${f.page / 10} cm`}
          </p>
          <p className="mt-1 text-muted-foreground">
            Étiquettes de {f.largeur / 10} × {f.hauteur / 10} cm, espacées de {f.ecart / 10} cm : {d.colonnes} colonnes × {d.rangees} rangées ={' '}
            {d.parPage} par page. Dans la fenêtre d’impression : destination <strong>Enregistrer au format PDF</strong>, marges{' '}
            <strong>Aucune</strong>, échelle <strong>100 %</strong>, <strong>graphiques d’arrière-plan</strong> cochés.
          </p>
          <p className="mt-1 text-muted-foreground">Aperçu réduit à l’écran ; le PDF est en taille réelle.</p>
          {complement}
        </div>
      </div>

      {pages.map((page, i) => (
        <section
          key={i}
          className="planche-page impression-fidele relative mx-auto mb-6 bg-white shadow-elevated print:mb-0 print:shadow-none"
          style={{ width: mm(f.page), height: mm(f.page) }}
        >
          <div
            className="absolute grid"
            style={{
              left: mm(d.margeX),
              top: mm(d.margeY),
              gridTemplateColumns: `repeat(${d.colonnes}, ${mm(f.largeur)})`,
              gridAutoRows: mm(f.hauteur),
              gap: mm(f.ecart),
            }}
          >
            {page.map((e) => (
              <article
                key={e.id}
                className="flex flex-col overflow-hidden border-brand-ink bg-white text-center"
                style={{ width: mm(f.largeur), height: mm(f.hauteur), borderWidth: mm(0.6 * echelle(f)), borderRadius: mm(6 * echelle(f)) }}
              >
                <header
                  className="flex items-center justify-between bg-brand-gradient-ink text-white"
                  style={{ padding: `${mm(4 * echelle(f))} ${mm(5 * echelle(f))}` }}
                >
                  <Logo size={Math.round(30 * echelle(f))} variant="bare" />
                  <span className="font-semibold uppercase text-brand-leaf" style={{ fontSize: `${9 * echelle(f)}pt`, letterSpacing: '0.08em' }}>
                    Abonné
                  </span>
                </header>
                <div className="flex flex-1 flex-col items-center" style={{ padding: `${mm(4 * echelle(f))} ${mm(5 * echelle(f))}` }}>
                  {e.contenu}
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
      {etiquettes.length === 0 && <p className="no-print text-center text-muted-foreground">{vide}</p>}
    </div>
  );
}

/** QR et code, en haut de chaque étiquette. */
export function QrEtCode({ svg, code, k }: { svg: string; code: string; k: number }) {
  return (
    <>
      <div style={{ width: mm(70 * k), height: mm(70 * k) }} dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="num font-bold text-brand-ink" style={{ fontSize: `${17 * k}pt`, letterSpacing: '0.1em', marginTop: mm(2 * k) }}>
        {code}
      </p>
    </>
  );
}

/** Le pied commun : comment l'abonné rattache son compte. */
export function PiedAbonne({ k }: { k: number }) {
  return (
    <p className="leading-snug text-muted-foreground" style={{ fontSize: `${7 * k}pt`, marginTop: mm(2 * k) }}>
      Suivez vos passages et vos factures : créez votre compte MyKlinTown, puis saisissez ce code et votre téléphone.
    </p>
  );
}

/**
 * Corps d'une étiquette GÉNÉRIQUE du stock (20261212000036) : le code et les
 * contacts de MyKlinTown, ni le nom de l'abonné ni celui du précollecteur.
 * Elle s'imprime avant l'inscription du foyer.
 */
export function CorpsGenerique({ svg, code, k }: { svg: string; code: string; k: number }) {
  return (
    <>
      <QrEtCode svg={svg} code={code} k={k} />
      <div
        className="w-full rounded-lg bg-brand-green/10 text-terrain-ok"
        style={{ marginTop: 'auto', padding: `${mm(2.5 * k)} ${mm(3 * k)}`, fontSize: `${9 * k}pt` }}
      >
        <strong className="block">Contact MyKlinTown</strong>
        <span className="block">WhatsApp {CONTACT.whatsapp}</span>
        <span className="block">{CONTACT.email}</span>
      </div>
      <PiedAbonne k={k} />
    </>
  );
}
