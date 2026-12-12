'use client';

import { useState } from 'react';
import { QrCode, X } from 'lucide-react';
import { QrScanner } from '@/components/qr-scanner';
import { erreurCodeEtiquette, lireCodeEtiquette } from '@/lib/etiquettes';

/**
 * Étiquette du stock à coller au portail : on la scanne, ou on saisit le code
 * imprimé sous le QR. Champ `etiquette` du formulaire.
 */
export function ChampEtiquette({
  requis = false,
  aide,
  id = 'etiquette',
}: {
  requis?: boolean;
  aide?: string;
  id?: string;
}) {
  const [code, setCode] = useState('');
  const [camera, setCamera] = useState(false);
  const [touche, setTouche] = useState(false);
  const erreur = touche && (code || requis) ? erreurCodeEtiquette(code) : null;

  return (
    <div>
      <label htmlFor={id} className="field-label">
        Étiquette du stock{requis ? ' *' : ''}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          name="etiquette"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onBlur={() => {
            setCode(lireCodeEtiquette(code));
            setTouche(true);
          }}
          required={requis}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="field num tracking-wider"
          placeholder="MKT-…"
          aria-invalid={erreur ? true : undefined}
          aria-describedby={`${id}-aide`}
        />
        <button
          type="button"
          onClick={() => setCamera((c) => !c)}
          className="btn-outline inline-flex shrink-0 items-center gap-1.5"
          aria-expanded={camera}
        >
          {camera ? <X className="h-4 w-4" aria-hidden /> : <QrCode className="h-4 w-4" aria-hidden />}
          {camera ? 'Fermer' : 'Scanner'}
        </button>
      </div>
      {camera && (
        <QrScanner
          className="mt-2 overflow-hidden rounded-xl"
          onScan={(texte) => {
            setCode(lireCodeEtiquette(texte));
            setTouche(true);
            setCamera(false);
          }}
        />
      )}
      <p id={`${id}-aide`} className={erreur ? 'field-hint text-danger' : 'field-hint'} role={erreur ? 'alert' : undefined}>
        {erreur ?? aide ?? 'Le code est imprimé sous le QR de l’étiquette.'}
      </p>
    </div>
  );
}
