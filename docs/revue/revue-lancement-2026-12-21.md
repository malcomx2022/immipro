# S.232 — Revue fonctionnelle de lancement : écrans, backend, tests — 21/12/2026

Demande du responsable (21/12) : « revue fonctionnelle complète du projet,
tant sur les écrans que sur le backend, vérifier tous les tests unitaires
et d'intégration pour finaliser le lancement ». Base relue : `main`
`453033a` (#373, S.231). PR ouvertes : #375, #374 (Dependabot, vertes),
#364, #361, #343 (Dependabot, rouges).

Ce lot **rejoue** la porte, **relit** le code par trois revues
indépendantes (écrans candidat et publics, back-office, backend métier et
traitements de fond), **relève** la production en lecture seule, et
**corrige** six défauts reproduits. Il ne lève aucun préalable : les trois
preuves restent distinctes (code implémenté, parcours éprouvé, préalable
levé). Il prolonge la [revue du 06/12](revue-restant-2026-12-06.md)
(S.229), dont la table des modules reste valable.

## 1. Ce qui a été exécuté

Local, conteneur de session, PostgreSQL 16.15 réel, Node 22 (la CI est en
Node 24).

| Contrôle | Résultat |
|---|---|
| `npm ci`, `prisma generate` | Verts |
| Lint, types, vocabulaire (`check:copy`) | Verts, sans avertissement |
| Unitaire, base `453033a` | **226 fichiers, 4 486 tests** verts |
| Unitaire, horloge avancée au 02/01/2027, 01/07/2027, 02/01/2028 | **Verte aux trois dates** : plus aucun test daté ne bloque la porte |
| Audit des dépendances | Aucune élevée ou critique sans motif ; 1 acceptée (D-35) ; **18 modérées**, dont 8 sur `next` 16.4.3 |
| Construction | Verte au second essai. Au premier, `next build` s'est arrêté sur son avertissement de sécurité (`next` ≤ 16.4.4), comportement propre à un environnement d'agent ; la CI de `main` construit |
| `prisma validate`, migrations sur base vierge, garde-fous | Verts |
| **32 fumées d'intégration** + 2 diagnostics IA + banc de recette | **Toutes vertes**, 2 468 vérifications ✓ comptées, aucun ✗ |
| Bac à sable des fournisseurs de paiement | **Non éprouvé** : aucune clé, il s'abstient |
| `shellcheck`, `nginx -t` | **Non exécutés** : outils absents du conteneur, Docker indisponible |
| Photographies, Chromium 390 et 1 440, code corrigé | **28/28** |
| Parcours candidat et back-office, Chromium 390 et 1 440, code corrigé | **76/76** (38 scénarios × 2), 7 min |
| Firefox, WebKit | **Non exécutés** : navigateurs absents du conteneur ; la CI les joue |
| Production (`immipro.app`), lecture seule, pages publiques | § 2 |

Non exécuté : aucun accès au VPS, à la console Google ni aux comptes de
paiement ; aucun appel IA réel ; aucun paiement réel.

## 2. Relevé de la production — 21/12/2026, lecture seule

Seize adresses publiques lues sans session. Toutes répondent en 200 en
moins d'une seconde ; `/tableau-de-bord` et `/veille` renvoient à la
connexion ; en-têtes de sécurité présents (CSP, HSTS, `X-Frame-Options`).

| Constat | Relevé | Portée |
|---|---|---|
| **P-1 — aucune destination servie** | `/destinations` : « Aucune destination n'est publiée pour l'instant. » ; `/destinations/pays-bas-etudes` : 404 ; le plan du site ne liste aucune fiche | **Bloquant J1.** Le simulateur, le comparateur et l'ouverture de dossier n'ont rien à proposer. Les relectures NL (01/12) et CH (15/11) sont échues (RG-14.1) : le filtre candidat fait ce qu'il doit |
| **P-2 — le guide Pays-Bas reste servi** | `/guides/pays-bas` affiche « 1 130,77 € par mois », « vérifiée le 11/09/2026 », et invite au simulateur | Le guide porte sa source et sa date (INV-8 tenu), mais il n'a pas d'échéance de relecture : il survivra au 01/01/2027 avec le montant 2026, et mène à un simulateur sans destination. **Décision de contenu** : le retirer ou le relire en même temps que les fiches |
| P-3 — pages juridiques | Mentions, conditions, données personnelles (**version 5**, en vigueur le 05/11), contact : 200. Cloudflare nommé ; « europe-west1 » et « Belgique » n'y figurent plus | F-1 (S.217) et le préalable Cloudflare de S.207 paraissent traités côté texte ; la validation nommée se lit en base, non relevée ici |
| P-4 — état de service | `/api/health` : `{"status":"pilote","db":"up"}` | Le détail (jeton) n'a pas été lu |
| P-5 — certificat (B-5) | **Non vérifiable d'ici** : la session sort par une passerelle qui présente son propre certificat | À lire sur le VPS : échéance au 06/01/2027 |

## 3. Défauts corrigés dans ce lot

Chacun a été reproduit **rouge sur le code d'origine**, sur base jetable,
avant correction (dix vérifications rouges au total), puis vert.

| # | Défaut | Rattachement | Correction | Preuve |
|---|---|---|---|---|
| **K-1** | La réconciliation reposait `EXPIREE` sur un paiement **confirmé et crédité** quand la notification signée arrivait pendant la passe (lot lu, puis écriture par identifiant seul). Le paiement sortait de l'encaissé en B-04 et devenait irremboursable | INV-7, WF-05 | L'expiration est conditionnée à l'état lu et à `confirmedAt` nul ; devancée, la passe ne touche à rien | `smoke:reconciliation` : 2 vérifications, rouges avant (`EXPIREE`) |
| **K-2** | La clôture se rejouait : chaque nouveau `POST` repoussait de trente jours la purge « annoncée comme une garantie » et réécrivait l'issue ; sur un dossier archivé, déjà purgé, elle le rouvrait avec une purge qu'aucune passe n'exécute | INV-5, RG-10.1, RG-10.2, WF-10 | `cloturerLeDossier` écrit sous condition d'état (`ETATS_A_CLOTURER` : ouverts et `SOUMIS`) ; sinon `etat_incompatible`, message qui dit ce qui reste vrai | `smoke:transitions` : 4 vérifications, rouges avant, dont deux clôtures simultanées |
| **K-3** | Réponse d'entretien, version et relecture d'une pièce à rédiger s'écrivaient sur un dossier déposé, clôturé ou archivé ; mise en forme et relecture y débitaient le quota ; sur un dossier purgé, le texte écrit n'était plus jamais purgé | INV-5, INV-6, WF-08 | `pieceAEcrire` refuse `dossier_fige` ; lecture et export restent ouverts | `tests/redaction-dossier-fige.test.ts`, 17 tests |
| **K-4** | Deux réponses simultanées à une relecture de complétude passaient toutes deux : deux lignes de journal, deux alertes au candidat, la seconde écrasant la première. Frère direct de S.230 | WF-07, RG-15.1 | Journal, écriture conditionnelle et alerte dans une transaction ; la devancée rend `etat_incompatible` | `smoke:relecture` : 4 vérifications sur dix courses, rouges avant (20 réponses, 20 traces, 20 alertes) |
| **K-5** | « Régler mes alertes par email » (Alertes) menait au profil, qui n'a pas ce réglage | WF-09 | Lien vers `/compte/rappels` | Lecture ; parcours Chromium |
| **K-6** | « Mon compte », « Sécurité » et « Consentements » n'avaient aucune entrée depuis l'espace candidat : sessions, double authentification, export et suppression n'étaient atteignables que par l'adresse | WF-02, RG-10.4 | Trois liens en pied de `/profil` | Lecture ; parcours Chromium |

Ne pas revenir, pour K-1, K-2 et K-4, à une lecture suivie d'une écriture
inconditionnelle ; ne pas rouvrir l'écriture d'une pièce à rédiger sur un
dossier figé.

## 4. Défauts ouverts, à décider

« Vérifié » : relu par l'auteur de ce lot jusqu'au code cité. « Rapporté » :
établi par une revue déléguée en lecture seule, **non reproduit** ; à
confirmer avant correction.

### 4.1 Avant l'ouverture publique (J1)

| # | Défaut | État | Proposition |
|---|---|---|---|
| **R-1** | **B-03 ne voit que les 50 comptes les plus récents** (`lecture/backoffice.ts`, `take: 50`) ; la recherche filtre ces 50 lignes dans le navigateur, alors que `GET /api/admin/utilisateurs?recherche=` existe sans appelant. Au 51ᵉ inscrit, un compte plus ancien ne se suspend plus, sa suppression demandée et sa demande de correction de dépôt ne se voient plus | Vérifié | **Corrigé en S.235** (21/12) : recherche en base, demandes en attente toujours chargées, en-tête compté en base ; sans « page suivante » |
| **R-2** | **Publier « Dès maintenant » un brouillon dont la relecture est échue** : la version passe `PUBLISHED`, l'ancienne est archivée, la divergence part, et le filtre candidat l'exclut aussitôt ; la passe de veille la repasse en brouillon. La programmation contrôle cette date, la publication immédiate non. **C'est l'état exact de la production aujourd'hui** (P-1) | **Corrigé en S.233** (huit vérifications rouges avant) | `refusDeRelectureEchue` opposé par `controlerLaPublication`, dit par B-02 avant le clic. En production tant que `main` n'est pas redéployée |
| **R-3** | **La fiche d'une procédure d'emploi est rendue avec le gabarit « études »** : « Travail étudiant », « Après le diplôme », « Frais de scolarité : Non communiqué » sous la mention de source officielle (`destinations/[slug]/page.tsx`, `versFiche` ne lit pas `category`) | Vérifié (titres) | **Corrigé en S.236** (21/12) : rubriques, repères, comparateur et cartes d'accueil suivent la catégorie |
| **R-4** | `/dossiers/nouveau` sans destination présélectionne la première fiche par ordre alphabétique, et l'écran dit « Ta destination est choisie » ; quatre appelants arrivent sans destination. Le dossier fige cette règle (INV-3) | Vérifié | **Corrigé en S.237** (21/12) : sans destination demandée et servie, C-05 propose le choix des procédures servies (`ouvertureDemandee`, `ChoixDeDestination`) ; plus aucune fiche retenue par défaut |
| **R-5** | Adresse non vérifiée : le refus « Ton adresse email n'est pas encore confirmée » ne porte aucun lien vers la vérification ni le renvoi du code | Vérifié (message) | **Corrigé en S.238** (21/12) : le refus porte le lien « Vérifier mon adresse » (`ADRESSE_NON_VERIFIEE`, rendu par `BlocEchec`), avec retour à l'écran courant ; pas de bandeau |
| **R-6** | Le profil annonce « Ta checklist tient compte de toutes ces informations » ; la checklist vient de la seule règle figée | Vérifié (texte) | **Corrigé en S.239** (21/12) : les trois phrases sont retirées, C-02 dit que la checklist vient de la procédure choisie ; le profil n'est pas branché, décision de produit ouverte |
| R-7 | L'inscription perd la suite et la destination ; les réponses du simulateur ne sont pas reprises (WF-02 étape 3 : « le candidat ne resaisit rien ») | **Corrigé en S.240** | `avecSuite` porte la suite ; le profil naît avec le compte (objectif, diplôme, anglais) |
| R-8 | B-08 « Publier » publie le texte **en base**, pas celui de l'écran : une correction saisie et non enregistrée s'affiche « Publié » sans être en ligne | **Corrigé en S.242** | « Publier » enregistre d'abord ; un enregistrement refusé ne publie rien |
| R-9 | Un relevé « À jour » fait d'un tiers le « rédacteur » d'un brouillon qu'il n'a pas écrit ; WF-14 § 4 se contourne et le journal nomme le mauvais rédacteur | **Corrigé en S.243** | Le relevé garde le rédacteur d'un brouillon jamais publié et se journalise |
| R-10 | `recalculerCompletude` réécrit l'état lu sans condition : un dépôt ou une clôture déclarés entre la lecture et l'écriture peuvent être défaits | **Corrigé en S.244** | Écriture conditionnée à l'état lu ; devancé, le recalcul relit |
| R-11 | Les passes de conservation et d'inactivité écrivent sur une lecture périmée : une purge reste programmée après « l'instruction continue » | **Corrigé en S.245** | Écritures conditionnées à l'état lu ; devancée, la passe n'écrit ni purge ni notification |
| R-12 | Le journal d'audit lit 200 lignes puis filtre dans le navigateur, sans dire qu'il tronque ; l'export, lui, n'est pas plafonné | **Corrigé en S.246** | Période et catégories lues en base, périmètre compté, étendue dite à l'écran |
| R-13 | La feuille de divergence affiche « source : référentiel ImmiPro » et la date de création de la ligne, pas la source ni la vérification de la règle (INV-8) | **Corrigé en S.247** | La lecture rend la source officielle et la vérification de la version proposée |

### 4.2 Avant l'encaissement (J2)

| # | Défaut | État |
|---|---|---|
| R-14 | Un paiement s'ouvre sur un dossier figé ou archivé : le candidat paie des analyses qu'il ne peut pas consommer | **Corrigé en S.248** |
| R-15 | Le remboursement part chez le fournisseur avant sa ligne de journal ; publication de règle, correction d'un contenu en ligne et traces juridiques journalisées hors transaction ou avec échec avalé | **Corrigé en S.249** (les autres lignes à échec avalé restent, voir le registre) |

### 4.3 Mineurs

Rapportés, sans effet au lancement : `publierLaRegle` ne vérifie pas
l'état de la version (appel direct d'un administrateur) ; vider la source
d'un contenu en ligne rend une erreur générique ; un écart ancien reste
affiché en B-01 après « À jour » ; enregistrer `/profil` redécoupe le
prénom et le nom saisis dans `/compte` ; purge, péremption et rappels
s'arrêtent au premier échec de base ; suppression de compte et pièce
redéposée sur un dossier suspendu déjà purgé (exige douze mois) ; un refus
de programmation dont le journal échoue interrompt la passe ; en-tête
public sans retour vers l'espace pour un candidat connecté ; suite de
reconnexion du récapitulatif de paiement sans `achat`.

**Six corrigés en S.250** (25/12) : l'état de la version à publier, la
source vidée d'un contenu en ligne, l'écart ancien en B-01, le nom
redécoupé par `/profil`, le refus de programmation dont le journal échoue,
la suite de reconnexion du récapitulatif. **Trois restent à décider** : les
passes qui s'arrêtent au premier échec de base, le dossier suspendu déjà
purgé, l'en-tête public d'un candidat connecté. Lire le registre, entrée
S.250.

**Les passes isolées en S.251** (25/12) : purge, péremption et rappels
traitent les autres dossiers quand l'un échoue, le nomment au bilan, et la
tâche échoue pour être rejouée. Restent à décider : le dossier suspendu
déjà purgé, l'en-tête public d'un candidat connecté.

**Le dossier suspendu déjà purgé corrigé en S.252** (25/12) : une
suppression de compte emporte la pièce redéposée, et le compte n'est
anonymisé qu'ensuite. Reste à décider : l'en-tête public d'un candidat
connecté.

**L'en-tête public corrigé en S.253** (25/12) : connecté, « Mon espace »
remplace « Connexion » et « Créer un compte ». Les neuf mineurs de cette
section sont traités.

Zones relues **sans défaut confirmé** : gardes de rôle et second facteur
des 38 routes d'administration ; propriété des routes candidates ;
signature et idempotence des webhooks ; débit et rendu du quota (INV-6) ;
règle figée (INV-3) ; filtre des sources secondaires dans la requête
(INV-4) ; contrat écran ↔ route des 40 appels candidats ; aucune chaîne
anglaise ni couleur en dur ; `src/domain/` sans infrastructure.

## 5. Ce qui bloque le lancement, dans l'ordre

| # | Blocage | Qui | Quand |
|---|---|---|---|
| **1** | **Aucune destination servie (P-1).** Relire NL et CH à la source officielle, consigner le relevé « À jour » en B-01 par le rédacteur. R-2 corrigé en S.233 ; tant qu'il n'est pas déployé, ne publier qu'après le relevé | Responsable | **Immédiat** |
| **2** | **NL 2027 (B-1, C-13).** L'échéance de marge du 15/12 est passée. Deux brouillons depuis la source officielle, relevé, programmation au 01/01 par un second administrateur (S.227) | Responsable | **Avant le 31/12** |
| **3** | **Graine NL 2027 (B-3).** Sans elle, photographies et parcours perdent NL le 01/01/2027 : **porte rouge, plus aucun déploiement**. Même contenu que le point 2, une fois relu ; ne pas prolonger `effectiveTo` | Lot de code, après le point 2 | **Avant le 31/12** |
| 3 bis | `smoke:publication` et `smoke:transitions` au 02/01/2027 (T-2) : **corrigé en S.234**, dates relatives. Cinq fumées non prouvables à horloge avancée (artefact de méthode) | Fait | — |
| 4 | Tarif Vertex 2027 (B-4) ; certificat au 06/01 (B-5) | Exploitant | 31/12 ; semaine en cours |
| 5 | `next` 16.4.3 : huit avis modérés, fermés par **#375** (`next` 16.5.1, porte verte) | Fusion à décider | Au fil de l'eau |
| 6 | R-1 à R-6 (§ 4.1) | Lots de code, sur décision | Avant J1 |
| 7 | Sauvegardes R2 et restauration (L7, F-2), campagne L5, contenu WF-08, recette humaine L6 et signature | Inchangé depuis S.229 | Janvier |
| 8 | M.C, R-14, R-15, vente et remboursement réels (L8) | Inchangé | J2 |

Les points 1 à 3 ne demandent aucun code nouveau hors la graine : ils
demandent le **contenu réglementaire**, que personne d'autre que le
responsable ne peut écrire (INV-8).

## 6. Limites de cette revue

- Les revues déléguées ont lu le code sans lancer de test ; leurs zones
  non lues sont dites dans la description de la PR (notamment
  `comptes/second-facteur.ts`, les adaptateurs de paiement, `src/server/ia`
  hors routes, `Simulateur.tsx`, les pages juridiques).
- Les défauts « rapportés » du § 4 ne sont pas reproduits.
- Firefox et WebKit ne sont pas joués ici ; la CI de la PR fait foi.
- Aucun état de la base de production n'a été lu : P-1 est constaté par
  l'écran public, pas par les statuts des fiches.

## 7. Parcours navigateur

Joués sur le code corrigé, vraie application, vrai worker, base jetable,
fournisseurs scriptés du banc : photographies 28/28, parcours 76/76 sur
Chromium 390 et 1 440. Le conteneur fournit un Chromium d'une révision
antérieure à celle que Playwright 1.64 attend ; il a servi tel quel.
Firefox et WebKit : la porte de la PR.
