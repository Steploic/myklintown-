'use client';

import { useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Camera, CheckCircle2, Eye, ImageUp, Loader2, ShieldCheck } from 'lucide-react';
import { createClient } from '@myklintown/db/client';
import {
  cheminIdentite,
  dimensionsReduites,
  FACES,
  lienPhotoIdentite,
  SEAU_IDENTITES,
  TYPES_PHOTO_IDENTITE,
  verifierPhotoIdentite,
  type Face,
} from '@/lib/identite';
import { enregistrerPieceIdentiteAction } from '@/lib/precollecteur/identite-actions';
import { estErreurReseau, MESSAGE_RESEAU } from '@/lib/format';

/** Au-delà, l'envoi est abandonné : jamais d'attente infinie sur un réseau qui ne répond plus. */
const DUREE_MAX_ENVOI_MS = 90_000;
const LIBELLE_FACE: Record<Face, string> = { recto: 'recto', verso: 'verso' };

/**
 * Photo réduite à 1 600 px, en JPEG : une photo de téléphone (3 à 8 Mo) passe
 * sur un réseau mobile, la carte reste lisible, et les métadonnées de la photo
 * (dont la position GPS) ne partent pas. Navigateur incapable de la relire :
 * la photo telle quelle, si son format est accepté.
 */
async function photoPourEnvoi(fichier: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return fichier;
  try {
    const image = await createImageBitmap(fichier);
    const { largeur, hauteur } = dimensionsReduites(image.width, image.height);
    const toile = document.createElement('canvas');
    toile.width = largeur;
    toile.height = hauteur;
    const ctx = toile.getContext('2d');
    if (!ctx || !largeur) return fichier;
    ctx.drawImage(image, 0, 0, largeur, hauteur);
    image.close();
    const jpeg = await new Promise<Blob | null>((ok) => toile.toBlob(ok, 'image/jpeg', 0.85));
    return jpeg && jpeg.size > 0 ? jpeg : fichier;
  } catch {
    return fichier;
  }
}

/**
 * Recto et verso de la CNI d'une personne : le responsable (dans son dossier)
 * ou un employé (dans la flotte). Chaque photo part directement dans le seau
 * privé `identites`, puis le serveur l'enregistre. Pour un employé, le gérant
 * lui lit d'abord le texte d'information et coche la case.
 */
export function CniPersonne({
  entrepriseId,
  employeId,
  nom,
  texteInformation,
  faces,
  actif = true,
}: {
  entrepriseId: string;
  /** null : le responsable de la structure. */
  employeId: string | null;
  nom: string;
  texteInformation: string;
  /** Identifiant de la photo enregistrée, par face. */
  faces: Partial<Record<Face, string>>;
  actif?: boolean;
}) {
  const idCase = useId();
  const [informee, setInformee] = useState(employeId === null);
  const pret = informee && actif;

  return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-small text-brand-ink">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand-teal" />
        <span>{texteInformation}</span>
      </p>
      {employeId !== null && actif && (
        <label htmlFor={idCase} className="flex cursor-pointer items-start gap-2 text-body-sm">
          <input
            id={idCase}
            type="checkbox"
            checked={informee}
            onChange={(e) => setInformee(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#30823A]"
          />
          <span>J’ai lu ce texte à {nom}, qui accepte.</span>
        </label>
      )}
      {!actif && <p className="text-small text-muted-foreground">Réactivez cet employé pour photographier sa CNI.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {FACES.map((face) => (
          <FacePhoto
            key={face}
            entrepriseId={entrepriseId}
            employeId={employeId}
            face={face}
            pieceId={faces[face]}
            pret={pret}
            informationLue={informee}
          />
        ))}
      </div>
    </div>
  );
}

function FacePhoto({
  entrepriseId,
  employeId,
  face,
  pieceId,
  pret,
  informationLue,
}: {
  entrepriseId: string;
  employeId: string | null;
  face: Face;
  pieceId?: string;
  pret: boolean;
  informationLue: boolean;
}) {
  const idCamera = useId();
  const idFichier = useId();
  const camera = useRef<HTMLInputElement>(null);
  const fichierRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [etat, setEtat] = useState<'idle' | 'envoi' | 'ok'>('idle');
  const [erreur, setErreur] = useState('');
  const libelle = LIBELLE_FACE[face];
  const bloque = !pret || etat === 'envoi';

  const envoyer = async (fichier: File) => {
    setErreur('');
    setEtat('envoi');
    try {
      const photo = await photoPourEnvoi(fichier);
      const type = photo.type || fichier.type;
      const refus = verifierPhotoIdentite({ type, size: photo.size });
      if (refus) throw new Error(refus);
      const chemin = cheminIdentite(entrepriseId, employeId, face, type);
      const envoi = createClient().storage.from(SEAU_IDENTITES).upload(chemin, photo, { contentType: type, upsert: false });
      const delai = new Promise<never>((_, rejeter) =>
        setTimeout(() => rejeter(new Error('Envoi trop long : vérifiez votre connexion puis réessayez.')), DUREE_MAX_ENVOI_MS),
      );
      const { error } = await Promise.race([envoi, delai]);
      if (error) throw new Error(estErreurReseau(error) ? MESSAGE_RESEAU : 'Envoi refusé : reprenez la photo, puis réessayez.');
      const r = await enregistrerPieceIdentiteAction({ employeId, face, chemin, informationLue });
      if (r.error) throw new Error(r.error);
      setEtat('ok');
      router.refresh();
    } catch (e) {
      setEtat('idle');
      setErreur(e instanceof Error ? e.message : 'Envoi impossible.');
    } finally {
      if (camera.current) camera.current.value = '';
      if (fichierRef.current) fichierRef.current.value = '';
    }
  };

  const surChoix = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) void envoyer(f);
  };

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="flex flex-wrap items-center justify-between gap-2 text-body-sm">
        <span className="font-semibold capitalize text-brand-ink">{libelle}</span>
        {pieceId ? <span className="chip-ok">Déposé</span> : <span className="chip-relance">À photographier</span>}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={idCamera}
          className={`btn-outline cursor-pointer ${bloque ? 'pointer-events-none opacity-60' : ''}`}
          aria-disabled={bloque}
        >
          {etat === 'envoi' ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
          {etat === 'envoi' ? 'Envoi…' : `Photographier le ${libelle}`}
        </label>
        <input
          id={idCamera}
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={bloque}
          onChange={surChoix}
        />
        <label
          htmlFor={idFichier}
          className={`btn-ghost cursor-pointer text-small ${bloque ? 'pointer-events-none opacity-60' : ''}`}
          aria-disabled={bloque}
        >
          <ImageUp size={14} /> Choisir une photo du {libelle}
        </label>
        <input
          id={idFichier}
          ref={fichierRef}
          type="file"
          accept={[...TYPES_PHOTO_IDENTITE, 'image/*'].join(',')}
          className="sr-only"
          disabled={bloque}
          onChange={surChoix}
        />
        {pieceId && (
          <a href={lienPhotoIdentite(pieceId)} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-small font-semibold text-brand-blue hover:underline">
            <Eye size={14} /> Voir le {libelle}
          </a>
        )}
      </div>
      {etat === 'ok' && (
        <p role="status" className="flex items-center gap-1.5 text-small font-semibold text-terrain-ok">
          <CheckCircle2 size={14} /> Bien reçu.
        </p>
      )}
      {erreur && (
        <p role="alert" className="flex items-start gap-1.5 text-small text-terrain-stop">
          <AlertCircle size={14} className="mt-0.5 shrink-0" /> {erreur}
        </p>
      )}
    </div>
  );
}
