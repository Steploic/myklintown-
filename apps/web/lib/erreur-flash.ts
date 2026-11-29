import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

/**
 * Message d'erreur montré après une redirection, sans le mettre dans l'adresse
 * (revue du 10/11/2026, W6). Auparavant `?erreur=<texte>` s'affichait tel quel
 * dans un encadré officiel : n'importe qui pouvait fabriquer un lien
 * « Votre compte est suspendu, appelez le … » sur le vrai site.
 *
 * Le texte part dans un cookie du site (httpOnly, 60 s), l'adresse ne porte
 * qu'un identifiant aléatoire : la page n'affiche le message que si les deux
 * correspondent. Un lien venu d'ailleurs ne peut pas poser ce cookie.
 */
const COOKIE = 'mkt_erreur';
const DUREE_S = 60;

/** Dans une action serveur : redirige vers `chemin` en y montrant `message`. */
export async function redirigerAvecErreur(chemin: string, message: string): Promise<never> {
  const id = randomUUID().replace(/-/g, '').slice(0, 12);
  (await cookies()).set(COOKIE, JSON.stringify({ id, message: message.slice(0, 500) }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: DUREE_S,
    path: '/',
  });
  const [adresse, ancre] = chemin.split('#');
  redirect(`${adresse}${adresse!.includes('?') ? '&' : '?'}erreur=${id}${ancre ? `#${ancre}` : ''}`);
}

/** Dans une page : le message posé par le serveur pour l'identifiant de l'adresse, sinon rien. */
export async function lireErreur(idDansAdresse: string | string[] | undefined): Promise<string | null> {
  if (typeof idDansAdresse !== 'string' || !/^[0-9a-f]{12}$/.test(idDansAdresse)) return null;
  const brut = (await cookies()).get(COOKIE)?.value;
  if (!brut) return null;
  try {
    const { id, message } = JSON.parse(brut) as { id?: unknown; message?: unknown };
    return id === idDansAdresse && typeof message === 'string' ? message : null;
  } catch {
    return null;
  }
}
