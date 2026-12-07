# S.229 — Restant par module et revue bouclée des tests — 06/12/2026

Demande du responsable (06/12) : « point restant pour que l'appli soit
finie, par module et fonctionnalités, avec une revue des tests unitaires
et d'intégration, de façon bouclée ». Base relue : `main` `1e28031`
(#370, S.228, fusionnée et **en service** depuis le 06/12). PR ouvertes :
#343, #361, #364, #365 (Dependabot), toutes rouges à la porte.

Lot **documentaire**. Il ne change aucun code, schéma, drapeau ni
service. Il reprend la [revue du 31/10](revue-fonctionnelle-2026-10-31.md)
(S.208) et la [revue des tests du 22/10](revue-tests-2026-10-22.md)
(S.183), y verse les lots S.209 à S.228, et ferme la boucle dans les
deux sens :

- **module → preuves** : pour chaque module, quels tests unitaires,
  quelles fumées d'intégration, quels parcours navigateur le tiennent ;
- **preuves → module** : chaque fumée de la porte, chaque route API et
  chaque parcours rattachés à un module, et ce qui reste sans preuve.

Trois preuves restent distinctes (CLAUDE.md) : **code implémenté**,
**parcours éprouvé**, **préalable levé**.

## 1. Ce qui a été exécuté pour cette revue

| Contrôle | Source | Résultat |
|---|---|---|
| Porte complète de `main` `1e28031` | CI du 04/12, job `valider` | **Verte**, 94 étapes, 0 échec |
| Unitaire (`npm run check`) | même porte | **226 fichiers, 4 480 tests** verts ; lint, types, vocabulaire verts |
| Intégration (32 fumées, banc, diagnostics IA) | même porte | **2 485 vérifications ✓**, aucun ✗ |
| Fonctionnel, parcours | même porte | **228/228** (38 scénarios × 6 profils Chromium, Firefox, WebKit × 390 et 1 440 px), 24 min |
| Fonctionnel, photographies | même porte | **84/84** (14 × 6), 2 min |
| Audit des dépendances | même porte | Aucune élevée ou critique sans motif ; 1 acceptée (D-35) ; **17 modérées** dont 7 sur `next` 16.4.3 |
| Bac à sable des fournisseurs de paiement | même porte | **Non éprouvé** : aucune clé, il s'abstient et le dit |
| Garde-fous SQL en production | déploiement du 06/12 | 121 refus, 16 écritures permises, 0 acceptée à tort (S.228) |
| **Suite unitaire, horloge avancée au 02/01/2027** | local, 06/12 | **1 échec** : `tests/secrets-paiement.test.ts` (§ 5, B-2) |
| Inventaire des modules, routes et tests | local, 06/12 | § 3 et § 4 |

Non exécuté : aucun accès au VPS, à la console Google, aux comptes de
paiement ; aucun appel IA ; aucun parcours rejoué localement (la porte du
04/12 fait foi pour le même code).

## 2. Ce que « fini » veut dire (rappel S.208)

| Jalon | Ce qui doit être vrai | État au 06/12 |
|---|---|---|
| **J1 — ouverture publique** | Q.A levé ; IA qualifiée (L5) ; sauvegardes hors VPS restaurables (L7) ; référentiel sans trou (C-13) ; recette humaine signée (L6) | Q.A **levé** (29/10). **L5, L7, C-13, L6 ouverts** |
| **J2 — encaissement** | M.C levé ; vente, remboursement et avoir réels (L8, R-O04) | **M.C ouvert**, aucun rail réel |

Hors V1, sans retarder la fin : WF-12 (phase 3), OAuth, SMS, carte
Stripe (fermée au pilote), Essentiel → Dossier Pro, correction autonome
de la date de dépôt (DOC-11 § 0).

## 3. Modules fonctionnels : preuves et restant

Légende : **Éprouvé** (unitaire, base réelle, navigateur) ; **Partiel**
(un geste ou un contenu manque) ; **Bloqué** (code prêt, preuve
suspendue à un préalable externe) ; **Phase 3**.

| Module | Unitaire (domaine / serveur) | Intégration (fumées) | Fonctionnel (parcours) | Statut | Reste pour le clore | Jalon |
|---|---|---|---|---|---|---|
| **WF-01** Simulateur | `simulateur` 3 | `graine` | simulateur au clavier ; photos | Éprouvé | — | — |
| **WF-02** Inscription, compte, sécurité | `comptes` 23 / `comptes` 5, `securite` 19 | `courrier`, `role`, `second-facteur` | inscription, Mon compte, 2FA, compte interne, déconnexion, R-O05, portabilité | Éprouvé | — (OAuth en V2) | — |
| **WF-03** Recommandations, comparateur | `rules` 11, `destinations` 2 | `graine` | WF-03 profils, comparateur | Éprouvé | — | — |
| **WF-04** Ouverture de dossier | `dossiers` 41 / 11 | `transitions` | ouverture du dossier | Éprouvé | — | — |
| **WF-05** Achat de pack | `payments` 27, `paiement` 22 / `paiement` 16 | `tunnel`, `fedapay`, `reconciliation`, `montee`, `remboursement`, `diagnostic`, `facturation` | achat scripté, B-04 | **Bloqué (M.C, L8)** | Série réelle, FedaPay réel, vente + remboursement + avoir réels ; bac à sable jamais éprouvé (pas de clé) | J2 |
| **WF-06** Pièces et analyse | `ia` 14, `dossiers` / `ia` 12, `jobs` 33 | `balayage`, `extraction`, `usages-ia`, `conservation`, `purge` | dépôt et lecture, coupure, réponse tardive, signalement B-05, lecture sans mesure, retrait du consentement, quota épuisé, pièce périmée | **Partiel (L5)** | En production : lecture `CONNUE` relevée le 06/11 (S.220). Reste la campagne L5 (reprise suspendue « jusqu'à décision »), deux grilles humaines, DPA, résidence et conservation Google | J1 |
| **WF-07** Complétude | `completeness` 12 | `relecture` | WF-07 relecture | Éprouvé | — | — |
| **WF-08** Rédaction assistée | `redaction` 14 / 9 | `redaction`, `avis-ia`, `relecture-exclusive` | rédaction, deux onglets | **Bloqué (contenu + L5)** | **Aucune pièce à entretien guidé dans le référentiel servi** (S.223, S.224) : la fonction n'est atteignable sur aucune destination en production. Décision de contenu (quelles pièces, quel entretien), puis relevé réel de rédaction après l'alignement F-6 | J1 |
| **WF-09** Échéancier, rappels | `notifications` 7 | `rappels`, `depot` | échéancier, fuseau | Partiel | Un rappel réellement reçu par le SMTP de production | J1 |
| **WF-10** Clôture, purge | `dossiers`, `exploitation` 25 | `conservation`, `purge`, `transitions` | dépôt déclaré et clôture, purge effective, portabilité | Code éprouvé | Sauvegardes hors VPS et rétention compatibles INV-5 (F-2, § 6) | J1 |
| **WF-11** Divergence de version | `rules`, `notifications` | `transitions`, `publication` | R-O03 | Partiel | **C-13** : versions NL 2027 publiées ou programmées avant le 31/12 (§ 5, B-1) | J1 |
| **WF-12** Consultants | `consultants` 12 | `consultation` | B-09, B-06 | Phase 3 | Hors V1 | — |
| **WF-13** Partenaires | `partenaires` 5 | `partenaires` | — (tests d'écran T-06) | Partiel | Conditions d'affiliation et activation K.D par destination ; sans elles, offres absentes par la requête (RG-13.4), état acceptable au lancement | aucun |
| **WF-14** Veille et publication | `backoffice` 35 / `regles` 4, `veille` 3 | `publication` (dont S.227), `juridique`, `editoriale` | veille × 2, R-O03, B-08, textes juridiques | Partiel | Routine de veille désignée (qui, quelle cadence, quelle trace) ; programmation S.227 sans parcours navigateur (§ 4.3) | J1 |
| **WF-15** Administration | `backoffice`, `comptes` / `acces` 42 | `role`, `second-facteur` | B-03, B-04, B-06, B-09, compte interne, déconnexion | Partiel | Remboursement réel en B-04 (R-O04, M.C) | J2 |
| **WF-16** Coûts IA | `ia` / `lecture` 34 | `usages-ia` | B-07 sans débordement | Partiel | Facture réelle rapprochée ; **tarif 2027 à saisir avant le 01/01** (§ 5, B-4) | J1 |

Modules transverses :

| Module | Tests | Statut | Reste |
|---|---|---|---|
| Juridique (pages publiques) | `juridique` 4 / 2, `smoke:juridique` | Q.A levé (29/10) | Texte des données personnelles à republier : région IA (« Belgique, europe-west1 » → `eu`, F-1) et Cloudflare nommé avant toute sauvegarde R2 (S.207, S.217) ; validation nommée en B-08 |
| Facturation | `facturation` 3 / 2, 9 scripts | Bloqué (M.C) | Adaptateur de certification, après la spécification officielle |
| Exploitation (VPS) | `exploitation` 25 / 10 | Code éprouvé, cible L7 ouverte | § 6 |
| Sécurité | `securite` 6 / 19, `smoke:second-facteur` | Éprouvé | — |

**Lecture.** Cinq modules sur seize sont éprouvés de bout en bout
(WF-01, 02, 03, 04, 07) ; WF-10 l'est pour le code ; WF-12 est hors V1. Aucun module n'attend du code sans
préalable, **sauf deux lots datés imposés par le calendrier** (§ 5, B-2
et B-3), qui ne touchent aucune fonction mais tiennent la porte verte
après le 31/12.

## 4. Revue bouclée des tests

### 4.1 Unitaire — 226 fichiers, 4 480 tests

| Partie | Fichiers | Ce qui est tenu |
|---|---|---|
| Domaine pur seul (`src/domain/`, 27 modules, 30 800 lignes) | 81 | Règles, complétude, échéances, quotas, vocabulaire, programmation (S.227) |
| Serveur et routes (`src/server/`, 20 modules, 30 300 lignes ; Prisma simulé) | 79 | Routes par le composeur, services, droits, journal, rejeu |
| Interface (`tests/ui/`) | 40 | Écrans candidat et back-office, états vide, chargement, erreur |
| Contrats d'architecture et outillage (aucun import applicatif) | 22 | Domaine sans infrastructure, jetons Tailwind, liens, fuseau, workflows CI, banc |

Aucun module de `src/domain/` ni de `src/server/` n'est sans test. Les
plus minces restent ceux de S.183 (`echecs`, `navigation`, `stockage`,
`server/editorial`, `server/consultations` : un fichier chacun), courts
et couverts aussi par les routes.

### 4.2 Intégration — 32 fumées, toutes appelées par la porte

Chaque fumée de `package.json` est appelée par `validation.yml` : **aucune
fumée orpheline**. Rattachement :

| Fumées | Modules |
|---|---|
| `migrations`, `worker`, `files`, `montee`, `graine`, `editoriale`, garde-fous | Socle, exploitation |
| `tunnel`, `fedapay`, `reconciliation`, `remboursement`, `montee`, `diagnostic`, `facturation` | WF-05, WF-15 |
| `balayage`, `extraction`, `usages-ia`, `avis-ia`, `redaction`, `relecture-exclusive`, diagnostics IA | WF-06, WF-08, WF-16 |
| `conservation`, `purge`, `transitions`, `depot`, `rappels` | WF-09, WF-10 |
| `publication`, `juridique`, `relecture` | WF-07, WF-11, WF-14 |
| `courrier`, `role`, `second-facteur` | WF-02, WF-15 |
| `consultation`, `partenaires` | WF-12, WF-13 |
| `recette` (banc isolé) | Banc de recette |

Hors porte et volontairement : `sandbox:paiement` (sans clé, il
s'abstient) et `banc:ia` (L5, payant, sur décision).

### 4.3 Routes API — 60 sur 80 importées par un test ou une fumée

Les 20 autres se répartissent ainsi :

- **12 lectures** (`GET`) : coûts IA, journal, file B-05, identité,
  partages, consultants, destinations (2), complétude, pièce, dossier,
  packs, statut de paiement. Leur service est testé dans `server/lecture`
  ou `server/acces` ; la plupart sont parcourues par la recette
  navigateur. Risque faible.
- **8 écritures sans test de route**, toutes couvertes autrement :

| Route | Service testé | Parcours navigateur |
|---|---|---|
| `POST /api/comptes/sessions` (connexion) | `securite`, `smoke:second-facteur` | tous les parcours |
| `PUT /api/comptes/identite` | `comptes` | « Mon compte » |
| `POST /api/dossiers/[id]/cloture` | `smoke:transitions` | dépôt déclaré et clôture |
| `POST /api/dossiers/[id]/conservation` | `smoke:conservation` | conservation annoncée |
| `POST …/pieces/[pieceId]/signalement` | `smoke:extraction` | signalement et B-05 |
| `POST /api/dossiers/[id]/completude/relecture` | `smoke:relecture` | WF-07 |
| `POST /api/admin/completude/relectures/[id]` | `smoke:relecture` | WF-07 (réponse B-05) |
| `POST /api/admin/depots/demandes/[id]/refus` | `smoke:depot` (`refuserLaCorrectionDuDepot`) | **aucun** |

**T-1.** Le refus d'une correction de date de dépôt (B-03) est la seule
écriture sans test de route **ni** parcours. Proposition : l'ajouter à
`tests/routes-ecritures.test.ts` (rôle, motif ≥ 20 caractères, journal,
rejeu), comme les quatorze de C-1. Non bloquant pour J1.

> **Traité en S.230.** Le test de route a mis au jour une course dans le
> service (double refus, double trace, double avis), corrigée par une
> écriture conditionnelle dans la transaction de la trace. Le refus reste
> sans parcours navigateur ; il a désormais son test de route et sa
> course dans `smoke:depot`.

**T-2.** La programmation S.227 (`POST` avec `le`, `DELETE`) est tenue
par 24 tests unitaires dédiés (domaine, câblage, écran B-02) et deux scénarios `smoke:publication`, sans
parcours navigateur. Elle servira une seule fois avant J1 (NL 2027) :
**la relever en production** le jour où elle est posée vaut mieux qu'un
parcours de plus (§ 5, B-1).

### 4.4 Fonctionnel — 38 parcours et 14 scénarios × 6 profils

Rattachés au § 3. Gestes absents depuis S.183, toujours vrais :
lecteur d'écran et TalkBack (R-I02, humain), remboursement → avoir réel
(R-O04, M.C).

### 4.5 Fiabilité de la porte

**T-3 — Firefox, navigation de document inachevée.** Après S.193, S.197
et S.222, la porte de `df69b22` (03/12) a encore échoué une fois en
firefox-390 sur « deux onglets : une seule relecture par version »
(`page.goto: <unknown error>`), alors que le même code passait ailleurs.
Le défaut ne vient pas de l'application ; il bloque pourtant un
déploiement (celui du 03/12 n'est parti qu'avec #369). À traiter sur
trace, comme S.222, si le cas revient ; ne pas allonger les délais.

**T-4 — Dependabot.** #343 (05/11), #361, #364, #365 sont rouges, toutes
ouvertes avant les correctifs de porte de S.225 et S.226. #365 porte
`next` 16.4.6, qui ferme les **sept avis modérés** de `next` 16.4.3.
Les rebaser sur `main` avant de juger leur rouge.

## 5. Bombes à retardement du 31/12/2026

Quatre échéances tombent le même jour. Deux concernent la production,
deux la **porte de qualité** : sans action, toute PR et tout déploiement
sont bloqués à partir du 01/01/2027.

| # | Échéance | Effet le 01/01/2027 | Action | Qui | Avant |
|---|---|---|---|---|---|
| **B-1** | NL 2026 finit le 31/12 (C-13) | Plus aucune destination néerlandaise affichée aux candidats | Rédiger les deux brouillons 2027 depuis la source officielle, relevé « À jour » par le rédacteur, programmation au 01/01 par un autre administrateur (S.227) ; vérifier que B-01 se tait | Responsable | **15/12** (marge) |
| **B-2** | `RETRAIT_DES_ANCIENS_NOMS` = 31/12 | `npm run test` rouge (seul test qui casse à horloge avancée, vérifié) : **porte bloquée** | 1. Vérifier en production que `FEDAPAY_API_KEY` / `STRIPE_API_KEY` sont posées (aucun avertissement d'ancien nom au journal). 2. Lot de code : vider `ANCIENS_NOMS`, adapter le test et `.env.example` | Exploitant puis lot | 20/12 |
| **B-3** | Graine NL `effectiveTo` 2026-12-31 | Les bancs (parcours, photographies) perdent NL : **porte rouge** (déjà annoncé en S.226) | Lot : versions NL 2027 dans la graine, **même contenu** que B-1 une fois relu ; ne pas prolonger `effectiveTo` ni réécrire les dates | Lot après B-1 | 20/12 |
| **B-4** | Tarif Vertex valable jusqu'au 31/12 | B-07 calcule au tarif échu ; l'état de service l'annonce depuis le 01/12 | Relever la grille 2027 sur la page officielle, saisir `AI_TARIF_*` et sa nouvelle échéance | Exploitant | 31/12 |

> **B-2 traité en S.231 (06/12).** Relevé de l'exploitant sur le VPS :
> `.env.app` ne porte que `FEDAPAY_API_KEY`, `FEDAPAY_WEBHOOK_SECRET`,
> `FEDAPAY_ENVIRONMENT`, `STRIPE_API_KEY`, `STRIPE_WEBHOOK_SECRET`, et aucun
> avertissement d'ancien nom en 72 heures. Les anciens noms ne sont plus
> lus ; la suite unitaire à horloge avancée au 02/01/2027 n'a plus aucun
> échec.

S'y ajoute **B-5** : certificat TLS des trois noms au 06/01/2027, renouvellement
automatique attendu vers le 07/12, jamais éprouvé à blanc
(`certbot renew --dry-run`, R-P01). À vérifier la semaine du 07/12.

## 6. Exploitation (L7) et recette humaine (L6)

| Ligne | Reste | Dernier état connu |
|---|---|---|
| Sauvegardes R2 (S.207, F-2, INV-5) | Seau UE, remote `r2`, Cloudflare nommé et relu en B-08, cron et Healthchecks, première restauration hors VPS, sort de `restic` | **Aucun relevé depuis le 29/10** : rien n'atteste la mise en service |
| Restauration sur clone | Base nommée, chronométrée, supprimée après | Accord du responsable requis |
| R-P01 | `certbot renew --dry-run`, `nginx -T` | Partiel (B-5) |
| R-P06 | Ligne de matrice périmée : écrite avant Q.A (« pages juridiques introuvables ») | À réécrire : pages servies en 200 depuis le 29/10 |
| R-P11 | Détail de `/api/health` | Non vérifié |
| R-P12 | `docker stats`, battement, réconciliation | Partiel ; swap à surveiller |
| R-P13 à R-P19 | Téléphone Android, B-05 et B-04 au bureau | Non vérifié |
| R-P20 | Trois déploiements suivant le runbook | Non vérifié |
| SSH du déploiement | Refus de connexion le 04/12 à 20:21 UTC, au cinquième appel | Cause non relevée (pare-feu, fail2ban, `sshd`) ; à relire sur le VPS |
| R-I02 | Clavier et TalkBack | Non vérifié (humain) |
| Signature de la matrice | Protocole § 8 | Non faite |

## 7. Ordre pour finir

| Étape | Contenu | Sortie | Quand |
|---|---|---|---|
| **1. Calendrier** | B-1, B-2, B-3, B-4, B-5 | NL 2027 programmé et relevé ; porte verte à horloge avancée ; tarif 2027 saisi ; certificat renouvelé | **avant le 20/12** |
| **2. Sécuriser** | R2 jusqu'à la première nuit et sa restauration ; texte des données personnelles republié (région `eu`, Cloudflare) ; R-P01, R-P11, R-P12 | F-2 clos, L7 hors VPS prouvé | décembre |
| **3. Contenu WF-08** | Décider quelles pièces ont un entretien guidé ; relever une rédaction réelle | WF-08 atteignable et relevé | décembre |
| **4. Clore L5** | Décision de reprise, invocations restantes, deux grilles humaines, DPA | WF-06, 08, 16 éprouvés | janvier |
| **5. Recette humaine** | R-P13 à R-P20, R-I02, rappel reçu (WF-09), routine de veille (WF-14), signature | **J1 franchi** | janvier |
| **6. Encaissement** | Pièces M.C, adaptateur de certification, FedaPay réel, R-O04 | **J2 franchi** | selon les pièces |

## 8. Code encore à écrire

| Lot | Condition | Étape |
|---|---|---|
| ~~Retrait des anciens noms de secrets de paiement (B-2)~~ | Fait en S.231 | — |
| NL 2027 dans la graine (B-3) | Contenu de B-1 relu | 1 |
| ~~Test de route du refus de correction de dépôt (T-1)~~ | Fait en S.230 | — |
| Adaptateur de certification | Spécification M.C reçue | 6 |
| Corrections de recette humaine | Défaut reproduit seulement | 5 |
| Dépendances (#365 : `next` 16.4.6) | Rebasées sur `main`, porte verte | au fil de l'eau |

Rien d'autre : WF-08 attend une décision de contenu, pas du code.
