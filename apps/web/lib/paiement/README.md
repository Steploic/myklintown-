# Paiements MyKlinTown (Notch Pay)

L'argent des abonnés arrive sur **le compte Notch Pay de MyKlinTown** (Notch Pay a supprimé les
comptes connectés le 26/10/2026). MyKlinTown le **reverse** ensuite à chaque précollecteur,
commission déduite, et **rembourse** les trop-perçus aux payeurs.

```
Abonné ──MoMo──▶ Notch Pay (compte MyKlinTown) ──virement──▶ Précollecteur (numéro vérifié)
                         │                      └─virement──▶ Payeur (trop-perçu)
                         └── commission MyKlinTown (reste sur le compte)
```

## Les trois étages

| Étage | Où | Ce qui est garanti |
|---|---|---|
| **Encaissement** (abonné → MyKlinTown) | `service.ts`, migrations 0008 et 0023 | Un paiement n'est compté qu'une fois confirmé par Notch Pay, une seule fois ; jamais plus que le reste dû (le surplus est « à rembourser ») ; une seule demande en cours par facture. |
| **Reversement** (MyKlinTown → précollecteur) | `virements.ts`, migration 0030 | Seulement vers un numéro **vérifié par l'équipe** ; un paiement n'entre que dans **un** reversement ; 24 h après sa confirmation ; un seul reversement en cours par précollecteur. |
| **Remboursement** (MyKlinTown → payeur) | `virements.ts`, migration 0030 | Vers le numéro qui a payé, du seul montant non imputé, **une fois**. |

Part du précollecteur sur un paiement : `imputé − commission au prorata`, où `imputé = montant −
trop-perçu` (`part_precollecteur()` en base). Pour 3 500 FCFA à 10 % : 3 150 FCFA.

## Un virement, pas à pas

1. **Préparé** en base (`preparer_reversement`, `preparer_remboursement` : clé service seulement).
2. **Envoyé** chez Notch Pay : bénéficiaire (`POST /recipients`, une fois par numéro) puis virement
   (`POST /transfers`, clé privée en `X-Grant`).
3. **Reçu** ou **échoué** : notification `transfer.*` (signée, puis revérifiée à la source) ou
   rapprochement quotidien. Un reversement échoué libère ses paiements, qui partent avec le suivant.

**Règle d'or : un virement dont on ne sait pas s'il est parti n'est JAMAIS renvoyé
automatiquement.** Erreur 5xx, délai dépassé, réponse illisible, préparé mais jamais confirmé
envoyé (plantage entre les deux) : il passe **« à vérifier »**. L'équipe le cherche dans le
tableau de bord Notch Pay, puis tranche dans *Administration → Paiements* : « Reçu par le
destinataire » (avec la référence Notch Pay) ou « Jamais parti ». Seul un refus net de Notch Pay
(4xx) est noté « échoué » d'office.

## Qui fait quoi

- **Gérant** (*Paiement en ligne → Vos reversements*) : déclare son numéro Mobile Money et le
  titulaire. Tout changement le remet « à vérifier ». Il voit son solde et ses reversements.
- **Équipe MyKlinTown** (*Administration → Paiements*, administrateurs seulement) :
  1. **vérifie chaque numéro en appelant le gérant** au numéro de l'entreprise (pas à celui
     déclaré) : c'est ce qui empêche un compte de gérant piraté de détourner l'argent ;
  2. reverse (« Reverser X FCFA par Notch Pay »), ou note un virement fait hors de l'application
     (référence exigée) ;
  3. rembourse les trop-perçus ;
  4. tranche les virements « à vérifier ».
- **Tâches planifiées** (`vercel.json`, production seulement, `CRON_SECRET`) :
  - `/api/paiements/rapprochement`, chaque jour : paiements et virements revérifiés chez Notch Pay ;
  - `/api/paiements/reversements`, le lundi : reversements automatiques, **éteints** tant que
    `REVERSEMENTS_AUTOMATIQUES=1` n'est pas posée.

## Mise en service (le compte Notch Pay Business est validé)

1. **Base de production** : jouer `supabase/migrations/20261129000030_reversements_remboursements.sql`
   dans le SQL Editor (« OK » sur les lignes 1 à 5 du contrôle), puis `supabase/EMPREINTE_SCHEMA.sql`
   (« OK »). La jouer **avant** de déployer le code.
2. **Essai des virements en sandbox** (clés de test), depuis `apps/web` :
   ```bash
   NOTCHPAY_PUBLIC_KEY=pk_test.… NOTCHPAY_PRIVATE_KEY=sk_test.… node scripts/notchpay-sandbox.mjs 6XXXXXXXX cm.mtn 100
   ```
   Le script affiche les réponses brutes. Vérifier `beneficiary.id`, `transfer.reference`,
   `transfer.status`. **Le corps exact des virements n'a pu être relevé que dans les SDK publiés**
   (`notchpay-client`, `@xkorienta/payment-sdk`) : la documentation Notch Pay n'était pas joignable
   au moment de l'écriture. Si un champ diffère, le corriger dans `notchPay.virer()`
   (`fournisseur.ts`), à un seul endroit.
3. **Vercel, environnement Production seulement** (variables « Sensitive ») :
   `NOTCHPAY_PUBLIC_KEY` (pk…), `NOTCHPAY_PRIVATE_KEY` (sk…), `NOTCHPAY_WEBHOOK_HASH`,
   `SUPABASE_SECRET_KEY`, `CRON_SECRET`. Les deux clés doivent être du même monde (réelle avec
   réelle) ; une clé réelle est ignorée hors production.
4. **Notch Pay → Settings → Webhooks** : `https://myklintown-web.vercel.app/api/paiements/notchpay`,
   événements `payment.*` **et `transfer.*`**.
5. **Notch Pay** : vérifier que les virements (« payouts ») sont activés sur le compte, et comment
   leurs frais sont prélevés (en plus du montant, sur le solde ? à lire dans les tarifs du compte
   Business). Le solde doit couvrir les reversements, frais compris.
6. **Premiers reversements à la main**, petits montants, depuis *Administration → Paiements* ;
   vérifier la réception avec le gérant. Ensuite seulement, si souhaité :
   `REVERSEMENTS_AUTOMATIQUES=1`.

Sans clé privée (ou en cas de doute), tout reste utilisable : l'équipe vire depuis le tableau de
bord Notch Pay et note chaque virement avec sa référence (« Noter un reversement fait hors de
l'application »). Les paiements concernés ne repartent plus.

## Réglages (table `parametres_plateforme`)

| Clé | Défaut | Rôle |
|---|---|---|
| `commission_taux` | 0,10 | Commission MyKlinTown (prélevée sur la part du précollecteur). |
| `reversement_delai_heures` | 24 | Délai entre la confirmation d'un paiement et son reversement. |
| `reversement_minimum_fcfa` | 1 000 | Minimum d'un reversement par Notch Pay (pas pour un virement noté à la main). |

## Décisions encore ouvertes

- **Frais Notch Pay** (encaissement et virement) : aujourd'hui supportés par MyKlinTown, sur sa
  commission. À confirmer avec les tarifs du compte Business.
- **Fréquence des reversements** : à la main pour commencer ; la tâche du lundi est prête.
- **Contestations** : un paiement Mobile Money confirmé est rarement annulé, mais le délai de 24 h
  laisse le temps de geler une entreprise (statut « suspendu » : ses reversements sont gelés).

## Tests

- Base : `supabase/tests-securite` (`npm test`), attaques `reversement-*`, `remboursement-*`,
  `virement-*` et parcours « Reversement », « Remboursement ».
- Serveur : `tests/unit/virements.test.ts` (base et fournisseur simulés),
  `tests/unit/virements-fournisseur.test.ts` (requêtes envoyées à Notch Pay),
  `tests/unit/paiement-routes.test.ts` (tâches planifiées).
- Mode simulation (poste local, `PAIEMENT_SIMULATION=1`) : un virement vers un numéro finissant
  par 000002 est refusé, 000003 reste sans réponse (« à vérifier »), 000004 reste en cours.
