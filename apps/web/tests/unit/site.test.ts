import { describe, expect, it } from 'vitest';
import { urlSite } from '@/lib/site';

describe('urlSite', () => {
  it('prend NEXT_PUBLIC_SITE_URL quand elle est posée, sans barre finale', () => {
    expect(
      urlSite({
        NEXT_PUBLIC_SITE_URL: 'https://myklintown.cm/',
        VERCEL_PROJECT_PRODUCTION_URL: 'autre.vercel.app',
      }),
    ).toBe('https://myklintown.cm');
  });

  it("se replie sur l'adresse de production fournie par Vercel", () => {
    expect(
      urlSite({
        VERCEL_PROJECT_PRODUCTION_URL: 'myklintown-web.vercel.app',
        VERCEL_URL: 'myklintown-abc.vercel.app',
      }),
    ).toBe('https://myklintown-web.vercel.app');
  });

  it("se replie sur l'adresse du déploiement à défaut", () => {
    expect(urlSite({ VERCEL_URL: 'myklintown-abc.vercel.app' })).toBe(
      'https://myklintown-abc.vercel.app',
    );
  });

  it('ignore une variable vide et garde le poste local en dernier recours', () => {
    expect(urlSite({ NEXT_PUBLIC_SITE_URL: '  ', VERCEL_PROJECT_PRODUCTION_URL: '' })).toBe(
      'http://localhost:3000',
    );
  });

  it("n'ajoute pas un second protocole", () => {
    expect(urlSite({ VERCEL_PROJECT_PRODUCTION_URL: 'https://myklintown-web.vercel.app/' })).toBe(
      'https://myklintown-web.vercel.app',
    );
  });
});
