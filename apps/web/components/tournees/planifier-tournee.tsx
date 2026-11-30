'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { cn } from '@myklintown/ui';
import { ActionForm, SubmitButton } from '@/components/ui/action-form';
import { planifierTourneeAction } from '@/lib/precollecteur/actions';
import type { Perimetre } from '@/lib/tournees-carte';
import { ChoixCarte } from './choix-carte';

const CHOIX: { valeur: Perimetre; label: string }[] = [
  { valeur: 'tous', label: 'Tous mes clients' },
  { valeur: 'zone', label: 'Une zone' },
  { valeur: 'choix', label: 'Sur la carte' },
];

/**
 * Formulaire de planification : date, clients (tous, une zone, ou un choix sur
 * la carte), tricycle, équipe. Le choix « Sur la carte » élargit le formulaire
 * à toute la largeur sur ordinateur (la carte a besoin de place).
 */
export function PlanifierTournee({
  auj,
  zones,
  tricycles,
  employes,
}: {
  auj: string;
  zones: { id: string; nom: string }[];
  tricycles: { id: string; nom: string }[];
  employes: { id: string; nom: string; a_son_compte: boolean }[];
}) {
  const [perimetre, setPerimetre] = useState<Perimetre>('tous');

  return (
    <section className={cn('card-soft', perimetre === 'choix' && 'lg:col-span-2')}>
      <div className="border-b border-border px-5 py-4">
        <h2 className="text-h2-sm">Planifier une tournée</h2>
      </div>
      <div className="p-5">
        <ActionForm action={planifierTourneeAction} className={cn('gap-x-6 gap-y-4', perimetre === 'choix' ? 'grid lg:grid-cols-[1fr_20rem]' : 'space-y-4')}>
          <div className={cn('min-w-0 space-y-4', perimetre === 'choix' && 'lg:row-span-2')}>
            <fieldset>
              <legend className="field-label">Clients</legend>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/40 p-1" role="radiogroup" aria-label="Clients de la tournée">
                {CHOIX.map((c) => {
                  const desactive = c.valeur === 'zone' && zones.length === 0;
                  return (
                    <label
                      key={c.valeur}
                      className={cn(
                        'flex min-h-[40px] cursor-pointer items-center justify-center rounded-md px-1 text-center text-body-sm font-semibold leading-tight focus-within:ring-2 focus-within:ring-brand-blue/40',
                        perimetre === c.valeur ? 'bg-surface text-brand-ink shadow-soft' : 'text-muted-foreground',
                        desactive && 'cursor-not-allowed opacity-50',
                      )}
                    >
                      <input
                        type="radio"
                        name="perimetre"
                        value={c.valeur}
                        checked={perimetre === c.valeur}
                        disabled={desactive}
                        onChange={() => setPerimetre(c.valeur)}
                        className="sr-only"
                      />
                      {c.label}
                    </label>
                  );
                })}
              </div>
              {perimetre === 'tous' && <p className="field-hint">Un passage prévu pour chaque client actif.</p>}
              {zones.length === 0 && (
                <p className="field-hint">
                  Pas encore de zone : <Link href="/precollecteur/carte?vue=zones" className="font-semibold text-brand-blue underline">tracez-en une</Link>, ou
                  choisissez vos clients sur la carte.
                </p>
              )}
            </fieldset>

            {perimetre === 'zone' && (
              <div>
                <label className="field-label" htmlFor="zone_id">Zone</label>
                <select id="zone_id" name="zone_id" className="field" defaultValue="" required>
                  <option value="" disabled>Choisir…</option>
                  {zones.map((z) => (
                    <option key={z.id} value={z.id}>{z.nom}</option>
                  ))}
                </select>
                <p className="field-hint">Un passage prévu pour chaque client actif de la zone.</p>
              </div>
            )}

            {perimetre === 'choix' && <ChoixCarte />}
          </div>

          <div className="space-y-4">
            <div>
              <label className="field-label" htmlFor="date">Date</label>
              <input id="date" name="date" type="date" defaultValue={auj} className="field" required />
            </div>
            <div>
              <label className="field-label" htmlFor="tricycle_id">Tricycle</label>
              <select id="tricycle_id" name="tricycle_id" className="field" defaultValue="">
                <option value="">—</option>
                {tricycles.map((t) => (
                  <option key={t.id} value={t.id}>{t.nom}</option>
                ))}
              </select>
            </div>
            <fieldset>
              <legend className="field-label">Équipe</legend>
              {employes.length === 0 ? (
                <p className="field-hint">Ajoutez vos employés dans « Flotte & équipe ».</p>
              ) : (
                <div className="space-y-1.5">
                  {employes.map((e) => (
                    <label key={e.id} className="flex min-h-[32px] items-center gap-2 text-body-sm">
                      <input type="checkbox" name="equipe" value={e.id} className="h-4 w-4 accent-brand-green" />
                      {e.nom}
                      {e.a_son_compte && <span className="text-small text-muted-foreground">· a son compte</span>}
                    </label>
                  ))}
                </div>
              )}
              <p className="field-hint">
                Chauffeur, ramasseur… Ils voient la tournée dans leur espace employé et partagent scans et passages. Personne
                de coché : l’équipage du tricycle choisi.
              </p>
            </fieldset>
            <SubmitButton className="w-full" pendingLabel="Planification…">
              <CalendarPlus size={16} /> Planifier
            </SubmitButton>
          </div>
        </ActionForm>
      </div>
    </section>
  );
}
