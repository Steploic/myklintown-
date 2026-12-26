/**
 * Adresse publique du site, pour ce qui doit être une adresse absolue en dehors
 * d'une requête : images des aperçus de lien (WhatsApp, Facebook), repli des
 * redirections.
 *
 * Ordre : NEXT_PUBLIC_SITE_URL si elle est posée, sinon l'adresse de production
 * que Vercel fournit lui-même (VERCEL_PROJECT_PRODUCTION_URL, puis VERCEL_URL),
 * sinon le poste local. Sans ce repli, une variable oubliée sur Vercel faisait
 * pointer les aperçus vers http://localhost:3000 (revue du 21/12/2026).
 */
export function urlSite(env: Record<string, string | undefined> = process.env): string {
  const explicite = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicite) return explicite.replace(/\/+$/, '');
  const hote = env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim();
  if (hote) return `https://${hote.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  return 'http://localhost:3000';
}
