# Paiements MyKlinTown

## Depuis le 17/12/2026 : paiement direct au précollecteur

Décision de l'équipe : l'argent des abonnés **ne passe plus par MyKlinTown**. Migration
`20261217000037_paiement_direct.sql`, règles dans `direct.ts`, écran `components/paiement/paiement-direct.tsx`.

```
Abonné ──MoMo / OM (code USSD prérempli)──▶ Précollecteur (son code marchand ou son numéro)
   └── « J'ai payé » + identifiant du SMS ──▶ MyKlinTown (à valider) ──▶ le gérant valide
```

- Le gérant indique ses moyens dans **Moyens de paiement** (`/precollecteur/moyens-paiement`) :
  un par opérateur, code marchand ou numéro, nom affiché au payeur (table `moyens_encaissement`,
  écrite seulement par `definir_moyen_encaissement` et `retirer_moyen_encaissement`, gérant seul).
  « Numéro » est coché par défaut, et un numéro de téléphone tapé comme code marchand est refusé
  (`erreurChoixMoyen`, aussi pour les numéros de MyKlinTown) : la base accepte 4 à 12 chiffres chez Orange.
- L'abonné paie depuis « Mes factures » ou depuis le lien de paiement (sans compte). Codes relevés le
  17/12/2026 sur les pages officielles : MTN `*126*4*CODE*MONTANT#`, Orange OM Asso `#150*11#`.
  Vers un simple numéro, le menu de l'opérateur (`*126#`, `#150#`). L'iPhone ne compose pas un lien
  `tel:` avec `*` ou `#` : le code est affiché avec « Copier ».
- « J'ai payé » : `declarer_paiement` (abonné connecté) ou `declarer_paiement_par_lien` (clé service).
  Paiement « à valider », jamais au-delà du reste dû, trois en attente au plus par facture.
  Le gérant le valide dans Factures & relances (`valider_paiement`).
- Un identifiant de transaction ne règle qu'un paiement par opérateur (`paiements_clients_reference_unique`).
- **Part de MyKlinTown** (migration `20261221000038_part_myklintown.sql`, `part.ts`, `part-actions.ts`) :
  - `paiements_clients.part_mykt_fcfa` est figée à la validation du paiement : 10 % (`commission_taux`) de
    tous les paiements validés, espèces comprises, depuis le 17/12/2026 (`part_mykt_depuis`). La
    démonstration et l'ancien paiement en ligne n'en ont pas. C'est une colonne système.
  - Le précollecteur verse chaque semaine sur les numéros de MyKlinTown (`moyens_myklintown`, fixés par
    l'équipe), puis déclare son versement (`declarer_versement_part`, identifiant unique). L'équipe le
    confirme ou le rejette avec un motif (`traiter_versement_part`), ou note elle-même un versement reçu
    en espèces ou par virement (`noter_versement_part`).
  - `parts_myklintown()` donne le dû, le versé, l'attente et le reste. Premier dû, premier couvert : la
    plus ancienne part non couverte donne le retard, au-delà de `part_mykt_delai_jours` (7). Le retard
    est affiché, la suspension reste manuelle.
  - Écrans : `/precollecteur/part-myklintown` (et un bandeau sur l'accueil en cas de retard),
    `/dashboard/parts` pour l'équipe.

Le paiement en ligne ci-dessous est **fermé à tous** par l'interrupteur `paiement_en_ligne_ouvert`
(0) : aucune entreprise ne se rouvre, aucune demande en ligne n'est créée. Le code est gardé ; les
paiements déjà lancés et les reversements dus continuent. Les tests de l'ancien paiement rouvrent
l'interrupteur le temps de leur exécution (`interrupteurPaiementEnLigne`, et `preparer()` du banc).

## Avant le 17/12/2026 : paiement en ligne (Notch Pay)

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

## Solde du compte Notch Pay

*Administration → Paiements* lit le solde du compte (`GET /balance`, clé privée) à chaque
affichage et le compare à ce que MyKlinTown doit : parts des précollecteurs pas encore
reversées, trop-perçus à rembourser. « Il manque … » signale un écart (frais Notch Pay plus
élevés que la commission, retrait fait hors de l'application, paiements encore en attente).

Un solde lu prouve aussi que **les clés Live du déploiement sont acceptées**. Sinon, le
message dit laquelle est refusée (relevé en sandbox le 29/11/2026) : 401 pour la clé
publique, 406 pour la clé privée, 403 pour une adresse IP non déclarée. Le solde peut être
négatif : en sandbox, des virements faits sans fonds l'ont mis à −500 FCFA.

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
   Le script affiche les réponses brutes. En sandbox, seuls les numéros de test de Notch Pay sont
   acceptés : `670000000` (versé), `670000001` (solde insuffisant), `670000002` (échec),
   `670000003` (délai), `670000004` (annulé). Si un champ diffère un jour, le corriger dans
   `notchPay.virer()` (`fournisseur.ts`), à un seul endroit.

   **Vérifié en sandbox le 29/11/2026** (script ci-dessus et sondes à la main) :
   - `POST /recipients` → 201, `beneficiary.id` (`bn.…`) ; le même numéro renvoie le même
     bénéficiaire ; `account_number` est exigé ;
   - **Orange Money est fermé aux virements** (`payout: 0` dans `GET /channels`) : 422 « The
     selected channel is invalid ». **MTN est ouvert.** C'était l'inverse le 26/10 : ça bouge. Un
     précollecteur sur Orange reçoit un message clair ; lui demander un numéro MTN, ou virer à la main ;
   - `POST /transfers` → 201, `transfer.status` « processing » puis, quelques secondes plus tard,
     « complete » (versé) ou « failed » (les quatre numéros d'échec) ; frais à 0 en sandbox ;
     `description` exigée ; plafond 500 000 FCFA par virement (`reversement_plafond_fcfa`) ;
   - une **référence déjà prise est refusée** (422) : traité comme un doute (« à vérifier »),
     jamais comme un échec, car Notch Pay connaît déjà ce virement ;
   - le virement se suit par **leur** référence (`trf.…`) ; `GET /transfers/<notre référence>`
     répond 404, et la liste des virements ne renvoie pas la nôtre ;
   - `beneficiary_data` (documenté) est refusé (« Invalid beneficiary format ») ;
   - `POST /refunds` répond 403 : les trop-perçus se remboursent donc par virement ;
   - sans `X-Grant` : 406 « Private Key Required ».
3. **Vercel, environnement Production seulement** (variables « Sensitive ») :
   `NOTCHPAY_PUBLIC_KEY` (pk…), `NOTCHPAY_PRIVATE_KEY` (sk…), `NOTCHPAY_WEBHOOK_HASH`,
   `SUPABASE_SECRET_KEY`, `CRON_SECRET`. Les deux clés doivent être du même monde (réelle avec
   réelle) ; une clé réelle est ignorée hors production.
4. **Notch Pay → Settings → Webhooks** : `https://myklintown-web.vercel.app/api/paiements/notchpay`,
   événements `payment.*` **et `transfer.*`**.
5. **Notch Pay** : vérifier que les virements (« payouts ») sont activés sur le compte, et comment
   leurs frais sont prélevés (en plus du montant, sur le solde ? à lire dans les tarifs du compte
   Business). Le solde doit couvrir les reversements, frais compris. Deux points de leur
   documentation à régler AVANT le premier virement réel :
   - **Adresses IP** : « For API transfers, you must add your IP address to the whitelist »
     (business.notchpay.co/settings/developer/ips). Les fonctions Vercel n'ont pas d'adresse fixe :
     si Notch Pay l'exige en réel, le virement est refusé (403, message explicite dans
     l'application, rien ne part) et l'équipe vire depuis le tableau de bord Notch Pay, puis le
     note ici. À demander à Notch Pay (contact Business) ;
   - **Détection de fraude** : Notch Pay prévient qu'envoyer sans cesse vers le même numéro peut
     faire bloquer le compte, sauf si le modèle d'affaires l'exige et qu'on le lui a dit. C'est
     notre cas (un numéro par précollecteur) : **le déclarer à Notch Pay par écrit**, et préférer
     des reversements groupés (hebdomadaires) à des virements quotidiens.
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
| `reversement_plafond_fcfa` | 500 000 | Maximum d'un virement (plafond Notch Pay du canal Mobile Money) : les paiements les plus anciens partent d'abord, le reste avec le reversement suivant. |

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
