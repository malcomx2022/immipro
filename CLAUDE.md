# Instructions projet — ImmiPro

À lire avant toute contribution, humaine ou assistée.

## Invariants — non négociables

| # | Règle |
|---|---|
| INV-1 | La plateforme informe et prépare. Elle ne conseille pas juridiquement et ne se prononce jamais sur les chances d'obtention d'un visa. |
| INV-2 | Aucune promesse de résultat, nulle part : interface, emails, documents générés, contenu marketing. |
| INV-3 | Un dossier fige la version de règle utilisée (`Application.visaRuleId`). Une évolution réglementaire ne casse jamais une checklist en cours. |
| INV-4 | Une règle de source `SECONDAIRE` n'est jamais visible par l'utilisateur. Le filtrage se fait dans la requête, pas dans l'affichage. |
| INV-5 | Les pièces d'identité sont purgées automatiquement selon la politique de rétention. |
| INV-6 | Tout appel IA est débité d'un quota d'analyses rattaché au pack ; les jetons consommés sont mesurés et surveillés. Jamais de dépassement silencieux. |
| INV-7 | Tout paiement est idempotent et réconcilié par webhook signé. |
| INV-8 | Toute information réglementaire affichée porte sa source et sa date de vérification. |

## Vocabulaire interdit dans le code et l'interface

La liste vit dans `src/domain/copy/vocabulaire-interdit.ts`. Elle est lue par
`npm run check:copy`, par le test de l'interface candidat, et par la
validation à l'enregistrement du back-office — B-02 pour les textes d'une
règle, B-05 pour le message envoyé après une revue manuelle, B-08 pour un
guide pays ou un article. Une seule liste, quatre points d'application : un
administrateur qui saisit une promesse dans un guide pays bute sur la même
règle qu'un développeur, et sa publication est bloquée tant que la
formulation est refusée.

L'enregistrement d'un brouillon n'est pas bloqué, la publication l'est. Un
texte en cours d'écriture doit pouvoir être sauvé ; le refuser pousserait à
rédiger ailleurs et à coller à la fin, c'est-à-dire à écrire hors du
garde-fou.

Deux portées :

- **Partout** — les promesses de résultat : « chances d'obtention », « taux
  d'acceptation », « visa garanti », « visa assuré », « réussite garantie »,
  « sans risque de refus », « on s'occupe de tout », « nous déposons votre
  dossier », « nous vous conseillons juridiquement », « notre avocat ».
- **Interface candidat seule** — le vocabulaire de la note de dossier :
  « score », « chances », un pourcentage, « sur 100 ». Ils restent légitimes
  dans `domain/completeness/`, où le barème interne vit sans jamais s'afficher.

Deux issues, et deux seulement :

1. **La négation est reconnue.** « ImmiPro ne garantit pas l'obtention du
   visa » passe : une négation ne peut pas devenir une promesse. La portée
   s'arrête à la proposition — « Pas de doute, visa garanti » reste refusé.
2. **`copy-exceptions.json`** pour le reste : chaîne exacte, chemin, motif,
   date. L'échappatoire apparaît dans la diff et se justifie. Au-delà de cinq
   entrées, ce n'est plus une exception, c'est une dérive du vocabulaire.

Le score affiché s'appelle **complétude du dossier**. Jamais autre chose.

## Messages d'erreur

Un message d'échec est toujours actionnable.

- Non : « Document non conforme. »
- Oui : « Votre passeport expire 4 mois après la date de retour prévue, il en faut 6. »

## Règles d'architecture

1. `src/domain/` ne connaît ni Prisma, ni Next, ni le réseau. Logique pure, testée sans infrastructure.
2. Tout ce qui est vérifiable sans IA l'est sans IA. L'IA n'intervient que sur l'extraction et la cohérence narrative.
3. Aucune valeur de couleur, d'espacement ou de rayon en dur : uniquement les tokens Tailwind.
4. Aucun accès direct à MinIO depuis le client. URLs présignées de 5 minutes, générées à la demande.
5. Les webhooks sont exclus du rate limiting mais leur signature est vérifiée systématiquement.
6. Aucun secret dans le dépôt. `.env.example` liste les clés, jamais les valeurs.

## Avant d'ouvrir une pull request

- [ ] `npm run lint && npm run typecheck && npm run test && npm run check:copy`
- [ ] La règle de gestion de DOC-11 implémentée est citée dans la description
- [ ] Les états vide, chargement et erreur sont traités
- [ ] Aucune chaîne de caractères en anglais dans l'interface

## Suivi du chantier fonctionnel — 09/10/2026

### S.257 — le déploiement ne recrée la base qu'à la bascule — 26/12/2026

Lot demandé par le responsable (« Corriger le script »). Base `2c965ca`
(#384 fusionnée, en service). Au déploiement de S.256, `docker compose
run`, qui recrée les dépendances dont la définition a changé, a recréé
`postgres` dès la lecture de l'état des migrations : avant la sauvegarde,
hors sonde et retour arrière, sans ligne au journal (sortie lue, non
affichée). Les trois `run` de `deployer.sh` portent `--no-deps` ; une
base arrêtée est relancée depuis le compose en service (étape 1 bis). Ne
pas retirer `--no-deps`, ne pas relancer la base avec le compose reçu.
Rouge avant : six tests ; séquence rejouée sur un vrai Docker. Le script
entier n'a pas tourné sur le VPS. Lire le registre, entrée S.257.

### S.256 — images de base reprises de Dependabot — 25/12/2026

Lot demandé par le responsable (« Reprendre les trois PR Dependabot
ouvertes »). Base `7daa659` (#383 fusionnée, en service). #343, #361 et
#364 étaient rouges pour des causes étrangères à leur contenu, et leurs
empreintes avaient vieilli. Empreintes du 25/12 : PostgreSQL 16.16
(compose **et** porte, que Dependabot ne reporte pas), Node 24.24.0
(quatre étages), Garage v2.6.0. Aucune image lancée ici ; Garage n'est
éprouvé par aucun test. Le déploiement recrée `postgres` et `minio`, sans
sauvegarde des volumes de Garage ni retour arrière garanti : instantané
du VPS avant de fusionner. Ne pas monter l'empreinte PostgreSQL du
compose sans celle de `validation.yml`. Lire le registre, entrée S.256.

### S.255 — `/inscription` suit la règle de la connexion — 25/12/2026

Lot demandé par le responsable, empilé sur S.254 (#383). Connecté et sans
suite, `/inscription` menait tout compte à `/tableau-de-bord` écrit en
dur, compte interne compris. La page suit `destinationApresConnexion`,
comme `/connexion` : back-office pour un compte interne, tableau de bord
pour un candidat, suite interne suivie pour tout rôle. Conséquence : une
adresse non confirmée passe par la vérification, suite gardée. Ne pas
réécrire de destination en dur dans ces deux pages. Rouge avant : trois
tests. Non éprouvé en navigateur. Lire le registre, entrée S.255.

### S.254 — `/connexion` renvoie un compte déjà connecté — 25/12/2026

Lot demandé par le responsable. Base `af9f01f` (#382 fusionnée, en
service). La page rouvrait le formulaire sur une session ouverte (limite
de S.253). Elle lit la session et mène où une connexion aurait mené
(`destinationApresConnexion`, S.211) : suite interne, sinon back-office ou
tableau de bord, vérification si l'adresse n'est pas confirmée. Sans
session, ou session échue ou fermée, le formulaire reste. La page est
rendue à la demande, comme l'inscription. Ne pas réécrire la décision
dans la page, ne pas suivre une suite hors `suiteInterne`. Rouge avant :
six tests. `/inscription` alignée en S.255. Lire le registre, entrée
S.254.

### S.253 — l'en-tête public ramène à l'espace — 25/12/2026

Lot demandé par le responsable (« Corriger l'en-tête »), empilé sur S.252
(#382). Dernier mineur de la revue du 21/12. Connecté, la barre publique
n'offrait que « Connexion » et « Créer un compte », et « Connexion »
rouvrait le formulaire. `AccesAuCompte` les remplace par « Mon espace »
(barre et menu mobile), à l'adresse d'`espaceDuCompte`. Le gabarit public
ne lit pas la session — ses pages en cache le restent — : l'espace est
demandé après l'affichage à `GET /api/comptes/session`, publique, qui ne
rend qu'une adresse interne ou `null`. Ne pas lire le cookie dans le
gabarit public, ne rien faire rendre d'autre à cette route. Échec ou hors
ligne : barre du visiteur. Rouge avant : huit tests. Bref affichage des
accès du visiteur avant la bascule. Non éprouvé en navigateur. Lire le
registre, entrée S.253.

### S.252 — la suppression de compte emporte la pièce redéposée — 25/12/2026

Lot demandé par le responsable (« Corriger le dossier suspendu déjà
purgé »), empilé sur S.251 (#382). Un dossier suspendu purgé à douze mois
reste `SUSPENDU`, daté purgé, et accepte un dépôt (S.78).
`purgerSurDemande` ne visait que `purgedAt: null` : le compte était
anonymisé par-dessus la pièce redéposée, fichier resté dans le stockage
(RG-10.4, INV-5). La demande vise tout dossier portant une version
vivante (`PORTE_UNE_VERSION_VIVANTE`) et lui retire sa date de purge ;
`acheverLaSuppression` compte de même ce qui reste. Ne pas se fier à
`purgedAt` seul pour dire qu'un dossier ne porte plus rien. Le dépôt ne
retire pas la date : la pièce partirait la nuit suivante sans préavis.
Rouge avant : trois vérifications de `smoke:conservation`. Comptes déjà
anonymisés non recherchés. Reste un mineur de S.250 : l'en-tête public.
Lire le registre, entrée S.252.

### S.251 — purge, péremption et rappels isolent leurs dossiers — 25/12/2026

Lot demandé par le responsable (« Isoler les passes »), empilé sur S.250
(#382). Une écriture refusée pour un seul dossier arrêtait la passe : les
dossiers échus suivants gardaient leurs pièces (INV-5), les pièces
suivantes restaient « conformes », les candidats suivants sans rappel.
Modèle des passes de conservation : chaque dossier dans son `try`,
`incidents` nommés au bilan, rien de marqué fait pour le dossier en échec,
et le worker écrit le bilan puis fait échouer la tâche
(`jobs/incident.ts`). La péremption déclasse et prévient dans une
transaction, sur l'état lu. Ne pas remettre de `throw` dans ces boucles,
ne pas séparer le déclassement de son alerte. Rouge avant : douze
vérifications de fumée (panne posée par déclencheur). Restes : recalcul
échoué non rejoué, ligne `piece.purge` à échec avalé. Deux mineurs de
S.250 restent à décider. Lire le registre, entrée S.251.

### S.250 — mineurs de la revue : six corrigés, trois à décider — 25/12/2026

Lot demandé par le responsable (« Corriger les mineurs »), empilé sur
S.249 (#382). § 4.3 de la revue du 21/12. Corrigés : `publierLaRegle`
refuse une version en vigueur ou archivée (`refusDePublierCetEtat`, en
tête de `controlerLaPublication`) ; B-08 dit quel champ rétablir quand on
vide la source d'un contenu en ligne (INV-8) ; B-01 lit le dernier relevé
abouti de chaque source, un « À jour » ferme l'écart ; C-02 n'envoie plus
un nom intact (`corpsDuProfil(profil, nomLu)`) ; un refus de programmation
non consigné devient un incident, la passe continue et rien n'est levé
sans trace ; la reconnexion du récapitulatif garde l'achat
(`suiteDuRecapitulatif`). Ne pas publier sans lire l'état, ne pas
redécouper un nom non modifié. Restent à décider : passes qui s'arrêtent
au premier échec de base, dossier suspendu déjà purgé, en-tête public
d'un candidat connecté. Rouge avant : douze tests, dix vérifications de
`smoke:publication`. Non éprouvé en navigateur. Lire le registre, entrée
S.250.

### S.249 — R-15 : la trace tient avec l'écriture — 25/12/2026

Lot demandé par le responsable (« Corriger R-15 »), empilé sur S.248
(#382). Quatre sites écrivaient puis journalisaient : un remboursement
partait chez le fournisseur avant sa ligne ; une règle publiée, un
contenu en ligne, un texte juridique pouvaient rester sans trace.
`ouvrirUnRemboursement` écrit la `trace` de la décision avec
l'obligation, sur l'état lu, avant tout envoi ; l'issue de l'envoi a sa
seconde ligne. `publierLaRegle`, la route des contenus (quatre écritures)
et les textes juridiques journalisent dans leur transaction. Ne pas
journaliser ces écritures hors transaction, ne pas envoyer avant la
ligne de la décision, ne pas avaler l'échec. Rouge avant : huit
vérifications de fumée (journal mis en panne par déclencheur), huit
gardes. Restes : d'autres lignes à échec avalé (purge, réconciliation,
facturation…), non touchées. Non éprouvé en navigateur. Lire le registre,
entrée S.249.

### S.248 — R-14 : un dossier figé n'achète plus d'analyses — 25/12/2026

Lot demandé par le responsable (« Corriger R-14 »), empilé sur S.247
(#382). Sur un dossier déposé ou clôturé, le tunnel s'ouvrait et le
candidat payait des analyses inutilisables. `refusDAchatSurDossier`
(domaine) refuse pack, recharge et montée sur un état figé ;
`ouvrirLeTunnel` l'oppose avant toute écriture et tout appel au
fournisseur, reprise comprise (`achat_sur_dossier_fige`) ; $-01 et $-02
rendent `AchatFerme`. Ne pas ouvrir un paiement d'analyses sans lire
l'état du dossier. Rouge avant : neuf vérifications de `smoke:tunnel`,
quinze tests. Restes : consultation non concernée (à trancher), paiement
confirmé après le dépôt toujours crédité (INV-7), M.C inchangé. Non
éprouvé en navigateur. Lire le registre, entrée S.248.

### S.247 — R-13 : la divergence porte la source de la règle — 25/12/2026

Lot demandé par le responsable (« Corriger R-13 »), empilé sur S.246
(#382). T-02 affichait « source : référentiel ImmiPro » et la date de
création de la ligne sous des montants publiés par une autorité (INV-8).
`divergenceAArbitrer` rend `mention` : l'hôte de `toRule.sourceUrl` et
`toRule.verifiedAt`, que la page répand. Ne pas écrire de source en dur
dans un écran, ne pas prendre `createdAt` pour une vérification. Rouge
avant : deux tests ; une vérification de `smoke:publication`. La version
suivie par le dossier n'a pas sa mention sur T-02. Non éprouvé en
navigateur. Lire le registre, entrée S.247.

### S.246 — R-12 : le journal lit sa période en base — 25/12/2026

Lot demandé par le responsable (« Corriger R-12 »), empilé sur S.245
(#382). B-06 recevait les deux cents écritures les plus récentes du
journal et filtrait période et catégories dans le navigateur : au-delà,
il comptait « 200 entrées », et une catégorie absente de ces lignes
s'affichait « il ne s'est rien passé ». `journalDeLaVue` prend sa page
(`PAGE_JOURNAL`) dans la période et les catégories, et compte le
périmètre ; l'écran dit son étendue (`mentionDeTroncature`) et demande la
catégorie à la route dès que la page est partielle. Attente et refus ne
sont jamais rendus comme une période vide. Pas de « page suivante » :
écart assumé, l'export porte tout. Ne pas filtrer une catégorie dans le
navigateur sur une page partielle. Rouge avant : dix tests ; six
vérifications de `smoke:conservation`. Non éprouvé en navigateur. Lire le
registre, entrée S.246.

### S.245 — R-11 : les passes n'écrivent que sur l'état lu — 25/12/2026

Lot demandé par le responsable (« Corriger R-11 »). Base `740b513` (#380
fusionnée). Les passes de conservation et d'inactivité lisaient leurs
dossiers en tête, puis écrivaient sur l'identifiant seul : une purge
restait programmée, et s'exécutait, après un « l'instruction continue »
accepté pendant l'envoi du préavis ; un dossier repris gardait la purge de
sa suspension ; un dossier déposé pendant la passe repassait `ABANDONNE`.
Les trois écritures portent l'état lu (`updateMany`) ; devancée, la passe
n'écrit ni purge ni notification. Rouge avant : quatre vérifications de
`smoke:conservation`, cinq tests. Ne pas revenir à `application.update`
sur l'identifiant dans ces passes. Reste : le préavis déjà parti annonce
une suppression annulée, l'écran fait foi ; les purges programmées à tort
avant ce lot ne sont pas recherchées. Lire le registre, entrée S.245.

### S.244 — R-10 : le recalcul de complétude n'écrit que sur l'état lu — 24/12/2026

Lot demandé par le responsable (« Corriger R-10 »), empilé sur S.243
(#380). `recalculerCompletude` écrivait `status` sur l'identifiant seul :
arrivé après une déclaration de dépôt ou une clôture, il reposait `PRET`
ou `ACTIF` sur un dossier figé. L'écriture porte l'état lu
(`where: { id, status }`) ; devancé, il relit, n'écrit rien sur un dossier
figé, recalcule sur un état ouvert, trois passes au plus, puis échoue en
nommant le dossier. Rouge avant : quatre tests, et vingt dépôts défaits
sur vingt courses de `smoke:transitions`. Ne pas revenir à une écriture
inconditionnelle de l'état. Reste : deux recalculs croisés peuvent laisser
un `PRET` périmé jusqu'au suivant. Lire le registre, entrée S.244.

### S.243 — R-9 : un relevé ne change pas le rédacteur d'un brouillon — 22/12/2026

Lot demandé par le responsable (« Corriger R-9 »). Base `25491f3` (#379
fusionnée). Un relevé « À jour » écrasait `verifiedBy` sur tout brouillon :
après le relevé d'un collègue, le rédacteur publiait seul son seuil
(WF-14 § 4 contourné) et le journal nommait le collègue. Sur un brouillon
jamais publié, le relevé avance les dates mais garde le rédacteur ; il est
journalisé (`regle.releve-brouillon`). Version en vigueur ou dépubliée par
échéance : inchangé. Ne pas réécrire `verifiedBy` d'un brouillon jamais
publié hors de `enregistrerLesTextes`. Rouge avant (deux tests, une
vérification de `smoke:publication`). Aucune donnée réécrite. Lire le
registre, entrée S.243.

### S.242 — R-8 : B-08 publie ce que l'écran montre — 22/12/2026

Lot demandé par le responsable (« Corriger R-8 »), empilé sur S.241
(#379). La publication d'un guide ou d'un article relit le document en
base ; l'écran n'envoyait que le motif, et une correction non enregistrée
s'affichait « Publié » sans être en ligne. « Publier » et « Republier »
enregistrent d'abord (`ecrire`), comme B-02 depuis C-10 ; un
enregistrement refusé ne publie rien et garde le motif. Retirer et
restaurer n'écrivent pas la saisie. Ne pas publier depuis B-08 sans
enregistrer. Deux requêtes, pas une transaction : une publication refusée
laisse la saisie enregistrée en brouillon. Rouge avant (deux tests). Lire
le registre, entrée S.242.

### S.241 — audit : `mysql2` mis à jour — 22/12/2026

Lot demandé par le responsable (« Corriger l'audit »), empilé sur S.240
(#379), qui échouait au seul `check:audit`. `mysql2` ≤ 3.24.6 (élevée,
GHSA-f763-mv98-7rv9, publié le 21/12), épinglé en 3.24.4 par `prisma`,
passe à 3.27.0 par la surcharge imbriquée sous `prisma` (`^3.25.0`). Même
correction dans `docker/prisma-cli`. ImmiPro n'ouvre aucune connexion
MySQL ; aucune exception ajoutée, D-35 reste seule. Éprouvé par `prisma
generate`, `validate`, `smoke:migrations`, `check`, `build`. Retirer la
surcharge quand `prisma` n'épingle plus une `mysql2` vulnérable. Lire le
registre, entrée S.241.

### S.240 — R-7 : la suite traverse l'inscription, le simulateur alimente le profil — 21/12/2026

Lot demandé par le responsable (« Corriger R-7 »), empilé sur S.239
(#379). « Ouvrir un dossier » menait un visiteur à `/inscription` nu, puis
à `/verification` nu, puis au tableau de bord : destination perdue. Et
A-01 disait les réponses du simulateur « conservées » sans rien envoyer
(WF-02 étape 3). `avecSuite` (domaine) porte la suite entre connexion,
inscription et vérification ; `lienOuvrirUnDossier` donne l'ouverture pour
suite au visiteur. `repriseDuSimulateur` retient objectif, diplôme et
anglais, réponses proposées seulement ; `inscrire` crée le profil dans
l'écriture du compte ; `annonceDeReprise` ne nomme que ce qui est repris.
Budget, départ et accompagnement ne sont pas repris : décision de schéma.
Ne pas écrire `/inscription` ou `/verification` sans `avecSuite` sur un
chemin qui porte une suite, ne pas annoncer une reprise qui n'a pas lieu.
Rouge avant (13 tests). Lire le registre, entrée S.240.

### S.239 — R-6 : le profil ne promet rien sur la checklist — 21/12/2026

Lot demandé par le responsable (« Corriger R-6 »), empilé sur S.238
(#379). C-02 disait « Ta checklist tient compte de toutes ces
informations », « Chaque champ rempli affine ta checklist » et « Ton
parcours sert à adapter ta checklist » ; la checklist vient de la seule
règle figée (INV-3) et `Profile` n'est lu que par le profil, la
portabilité et la suppression. Les trois phrases sont retirées : C-02 dit
qu'aucun champ n'est obligatoire et que la checklist vient de la
procédure choisie. Un test garde la liste des lecteurs de `Profile` : ne
pas annoncer un effet du profil tant que rien ne le lit. Brancher le
profil reste une décision de produit. Rouge avant (trois tests). Lire le
registre, entrée S.239.

### S.238 — R-5 : le refus d'adresse non vérifiée mène à la vérification — 21/12/2026

Lot demandé par le responsable (« Corriger R-5 »). Base `2fee841` (#378
fusionnée). Treize routes `candidat_verifie` opposaient « Ton adresse
email n'est pas encore confirmée » sous l'action « Revenir au dossier »,
sans lien ni moyen de redemander le code. Un échec peut désormais porter
un `lien` (`LienDEchec`, catalogue du domaine) ; `ADRESSE_NON_VERIFIEE`
mène à `/verification`, `BlocEchec` le rend pour tous les écrans, avec
retour à l'écran courant (`suiteInterne`). Ne pas écrire l'adresse de la
vérification dans un écran, ne pas opposer ce refus sans son lien. Rouge
avant (cinq tests). Non éprouvé en navigateur ; pas de bandeau. Lire le
registre, entrée S.238.

### S.237 — R-4 : l'ouverture ne choisit pas la destination — 21/12/2026

Lot demandé par le responsable (« Corriger R-4 »). Base `570f791` (#377
fusionnée). `/dossiers/nouveau` sans destination, ou avec une destination
non servie, retenait la première fiche publiée et disait « Ta destination
est choisie » : le dossier figeait (INV-3) une procédure que le candidat
n'avait pas choisie, depuis le comparateur ou la confirmation de
paiement. `ouvertureDemandee` (domaine) décide : « choisie » seulement si
demandée **et** servie ; sinon `ChoixDeDestination` liste les procédures
servies, pays et intitulé (O-1), et dit quand la destination demandée
n'est pas ouverte. Ne pas retenir de fiche par défaut sur C-05, même
quand une seule est publiée. Rouge avant ; parcours WF-03 étendu. Lire le
registre, entrée S.237.

### S.236 — R-3 : la fiche suit la catégorie de la procédure — 21/12/2026

Lot demandé par le responsable (« Corriger R-3 »). Base `42da488` (#376
fusionnée). `versFiche` ne lisait pas `category` : la procédure d'emploi
NL portait « Travail étudiant », « Après le diplôme » et « Frais de
scolarité : Non communiqué » sous sa source officielle (INV-8), sur P-04,
C-04, C-03 et l'accueil. `aUnParcoursDEtudes` (domaine) décide : hors
études, `travailEtudiant` et `apresDiplome` valent `null`, le repère de
scolarité disparaît, C-03 dit « Sans objet » (`celluleDuComparateur`),
l'accueil porte le délai d'instruction (`reperesDeVedette`), l'encadré
RG-03.3 ne compte que les études. Ne pas rendre une rubrique d'études
sans lire la catégorie, ni remplacer `null` par une phrase de repli.
Parcours C-03 corrigé : il attendait « Aucun dispositif » de la colonne
d'emploi. Reste : l'intitulé « Langue du cursus ». Lire le registre,
entrée S.236.

### S.235 — R-1 : B-03 atteint tous les comptes — 21/12/2026

Lot demandé par le responsable (« Corriger R-1 »), empilé sur S.234
(#376). `comptes()` rendait les cinquante comptes les plus récents et
l'écran cherchait dans ceux-là : un compte plus ancien ne se suspendait
plus, sa suppression demandée et sa demande de correction de dépôt
sortaient de B-03. La lecture rend la page (`PAGE_COMPTES`) **et** tous les
comptes qui attendent un geste ; la recherche part à la route dès que la
base compte plus que la liste (prénom, nom, adresse, mot à mot), et
l'écran dit ce qu'il porte, un reste (`tronquee`) ou un échec. En-tête et
compteur lisent `etendueDesComptes()`. Filtre « Correction de dépôt
demandée ». Pas de « page suivante » : écart assumé, à rouvrir sur
demande. Ne pas reborner les comptes en attente, ne pas chercher dans le
navigateur sur une liste partielle. Rouge avant : six vérifications de
`smoke:depot`. Lire le registre, entrée S.235.

### S.234 — T-2 : les fumées ne rougissent plus au 02/01/2027 — 21/12/2026

Lot demandé par le responsable (« Corriger la fumée »), empilé sur S.233
(#376). Les fixtures de `smoke:publication`, `transitions` et `tunnel`
portaient une relecture au 01/01/2027 en dur : le filtre candidat cessait
de les servir le lendemain, porte rouge. Relectures relatives au jour
d'exécution (`RELECTURE_FIXTURE`, J+180 ; `CALENDRIER_S227` pour la
publication programmée), sans attente changée ni compte modifié. Le
scénario RG-14.1 a besoin d'une relecture **dépassée à son instant
simulé** et P-01 du retrait qui s'ensuit : ne pas remplacer par une date
lointaine. Prouvé à horloge avancée (02/01/2027, 02/03/2027, 02/01/2028)
pour publication et transitions ; tunnel au jour réel seulement.
L'horloge avancée ne déplace que Node : `balayage`, `courrier`, `files`,
`tunnel`, `worker` y échouent par artefact, donc non prouvées. B-3 (NL
2027 dans la graine) reste dû avant le 31/12. Lire le registre, entrée
S.234.

### S.233 — R-2 : une relecture échue retient la publication — 21/12/2026

Lot demandé par le responsable (« Corriger R-2 »), empilé sur S.232
(#376). Une version ouverte depuis une fiche échue recopie son échéance :
publiée « Dès maintenant », elle passait `PUBLISHED` sans être servie
(RG-14.1), archivait la version en vigueur et prévenait les dossiers.
`refusDeRelectureEchue` (domaine, borne du filtre candidat, jour UTC) est
opposé par `controlerLaPublication` avant tout, rejoué par la
programmation et la passe horaire à leur horloge ; B-02 le dit avant le
clic et renvoie à la veille. Le relevé « À jour » reste le seul geste qui
avance la relecture : ne pas la réinitialiser à la publication (INV-8).
Rouge avant : huit vérifications de `smoke:publication`. T-2 (cette
fumée rougissait au 02/01/2027) est corrigé en S.234. Lire le registre,
entrée S.233.

### S.232 — revue de lancement, quatre écritures tranchées une fois — 21/12/2026

Lot demandé par le responsable (revue complète écrans et backend, tests
rejoués). Base `453033a` (#373 fusionnée). Porte locale verte : 4 486
tests (verts aussi à horloge 02/01/2027 et 02/01/2028), 32 fumées sur
PostgreSQL réel ; Firefox, WebKit, `shellcheck` et `nginx -t` non joués
ici. Production le 21/12 : **aucune destination servie** (relectures NL et
CH échues), guide Pays-Bas toujours en ligne. Corrigé, rouge avant :
réconciliation qui reposait `EXPIREE` sur un paiement confirmé pendant la
passe (INV-7) ; clôture rejouable qui repoussait la purge annoncée ;
écriture d'une pièce à rédiger sur un dossier figé (`pieceAEcrire`) ;
deux réponses simultanées à une relecture de complétude ; lien des
alertes par email ; `/profil` mène au compte, à la sécurité et aux
consentements. Ne pas revenir à une lecture suivie d'une écriture
inconditionnelle sur ces quatre sites. Ouverts à décider : B-03 limité à
50 comptes (R-1), publication immédiate d'un brouillon à relecture échue
(R-2), fiche d'emploi au gabarit « études » (R-3), et la suite. NL 2027
(B-1, B-3) reste dû avant le 31/12. Lire
[la revue](docs/revue/revue-lancement-2026-12-21.md).

### S.231 — anciens noms des clés de paiement retirés (B-2) — 06/12/2026

Lot demandé par le responsable après son relevé sur le VPS : `.env.app` ne
porte que les noms `*_API_KEY` et `*_WEBHOOK_SECRET`, aucun avertissement
d'ancien nom en 72 h. Base `110b7df` (#372 fusionnée).
`FEDAPAY_SECRET_KEY` et `STRIPE_SECRET_KEY` ne sont plus lues
(`NOMS_RETIRES`) ; encore renseignées, elles sont signalées par leur nom et
celui qui les remplace, jamais par leur valeur. Le test daté du 31/12 est
remplacé : suite verte à horloge avancée au 02/01/2027. Ne pas
réintroduire de repli. Lire le registre, entrée S.231.

### S.230 — un refus de correction de dépôt se tranche une fois — 06/12/2026

Lot demandé par le responsable (« suivant ») : T-1 de S.229. Base
`604e542` (#371 fusionnée). Le test de route a mis au jour une course :
`refuserLaCorrectionDuDepot` lisait `EN_ATTENTE` puis écrivait sans
condition (vingt refus tenus sur dix courses doubles, base jetable, chacun
journalisé et annoncé). Trace, écriture conditionnelle et avis tiennent
désormais dans une transaction ; le devancé rend `etat_incompatible`, sans
trace ni avis. Cinq tests de route, gardes de source, course dans
`smoke:depot`. Ne pas revenir à une lecture suivie d'une écriture
inconditionnelle. Lire le registre, entrée S.230.

### S.229 — restant par module et revue bouclée des tests — 06/12/2026

Lot documentaire demandé par le responsable. Base `1e28031` (#370, en
service). Porte du 04/12 : 4 480 tests unitaires, 2 485 vérifications
d'intégration (32 fumées, aucune orpheline), 228 parcours et 84
photographies verts. 60 routes sur 80 importées par un test ; une seule
écriture sans test ni parcours (refus de correction de dépôt, T-1).
Suite unitaire à horloge avancée au 02/01/2027 : seul
`secrets-paiement` casse. Quatre échéances du 31/12 : NL 2027 en
production (B-1), anciens noms de secrets (B-2) et graine NL (B-3) qui
bloquent la porte, tarif Vertex (B-4) ; certificat au 06/01 (B-5). WF-08
n'est atteignable sur aucune destination servie : décision de contenu.
Lire [la revue](docs/revue/revue-restant-2026-12-06.md).

### S.228 — garde-fous de la publication programmée — 04/12/2026

Lot dédié demandé par le responsable. Base `253d5bb` (#369 fusionnée, en
service). Les deux contraintes de S.227 n'étaient pas éprouvées par
`verifier-garde-fous.sql` : le déploiement aurait basculé sans elles. Sept
essais (cinq refus, deux écritures permises, dont la publication qui lève
la programmation) ; chaque contrainte retirée les fait rougir, code 1. Ne
pas retirer ces essais. Lire le registre, entrée S.228.

### S.227 — publication programmée d'une version de règle — 04/12/2026

Lot dédié demandé par le responsable pour C-13. Base `df69b22` (#366
fusionnée). La publication prenait effet au clic : publier les montants
NL 2027 en décembre les affichait trop tôt, attendre le 01/01 laissait NL
absent après minuit. B-02 propose « Dès maintenant » (défaut) ou « Un jour
donné », avec le lendemain de la fin prévue comme date proposée. Route :
`POST` avec `le` programme, `DELETE` annule (administrateur). Les
contrôles de `publierLaRegle` (extraits dans `controlerLaPublication`) et
la date (`domain/rules/programmation.ts` : dès demain, au plus 366 jours,
au plus tard à la relecture du brouillon) sont opposés à la programmation.
La passe horaire `regle.publication-programmee` (minute 0) publie au nom
de l'auteur, rejoue les contrôles, et lève la programmation sur refus
(journal). Migration additive (trois colonnes, contraintes : ensemble, et
brouillon jamais publié seulement). Toute écriture dans le brouillon lève
la programmation. B-01 ne sonne plus pour un relais programmé au lendemain
de la fin. Jour UTC, celui du filtre candidat. Ne pas publier une
programmation sans `publierLaRegle`, ne pas garder une programmation sur
un brouillon modifié. Lire le registre, entrée S.227.

### S.226 — le banc simule la revue échue, la graine garde ses dates — 03/12/2026

Lot dédié demandé par le responsable, empilé sur S.225 (chacun rend la
porte de l'autre verte). Depuis le 02/12, la graine (revues NL au 01/12,
CH au 15/11) faisait disparaître NL et CH de tout banc neuf : dix-huit
scénarios de `test:photos` en 404 sur #367. Décision du 03/12 : la graine
garde ses dates réelles (INV-8) ; `banc.mts` applique à sa seule base
jetable `SQL_REVUE_SIMULEE` (`scripts/recette/revue-simulee.ts`) : fiches
`PUBLISHED` à revue échue, revue à quinze jours, sans toucher
`verifiedAt`, `status` ni `effectiveTo`. Quinze jours, sous l'horizon B-01
de trente : à soixante, le parcours de veille perdait la fiche CH. Ne pas
réécrire les dates de la graine pour faire passer un test. C-13 reste :
sans versions NL 2027, les bancs perdent NL le 01/01/2027. Même lot :
`smoke:publication` lit la file B-01 à l'heure de son relevé, pas au jour
réel (échue depuis le 19/11). Lire le registre, entrée S.226.

### S.225 — audit : `cross-spawn` et `effect` mis à jour — 03/12/2026

Lot dédié demandé par le responsable : #366 (S.224) échouait au seul
`check:audit`. `cross-spawn` < 7.1.0 (critique, GHSA-ghv9-86vm-4v8m, via
`eslint` et `prisma`) passe à 7.1.2 par le verrou ; `effect` ≤ 3.22.0
(élevée, GHSA-7589-6fvf-x4pw), épinglé en 3.20.0 par `@prisma/config`,
passe à 3.22.6 par une surcharge **racine** de `overrides` (l'imbriquée
sous `prisma` n'est pas appliquée). Même correction dans
`docker/prisma-cli`. Aucune exception ajoutée : D-35 reste seule. Éprouvé
par `prisma generate`, `validate`, `smoke:migrations`, `check`, `build`.
Retirer la surcharge quand `prisma` n'épingle plus une `effect`
vulnérable. Lire le registre, entrée S.225.

### S.224 — le relevé de veille accepte l'identifiant d'une fiche v1 — 03/12/2026

Relevé en production par le responsable : les cinq fiches repassées en
brouillon (RG-14.1, relecture au 01/12), le relevé « À jour » de B-01 était
refusé (« Identifiant attendu »). `PUT /api/admin/veille` exigeait un UUID ;
les fiches v1 de la graine ont des identifiants lisibles
(`rule_nl_etudes_mvv_vvr_v1`). La route accepte une chaîne bornée,
`consignerLeReleve` vérifie l'existence. Ne pas migrer les identifiants
v1 (dossiers figés, journal) ; ne pas réimposer `z.guid()` à un
identifiant de fiche. Aucune fiche de la graine n'a de pièce à entretien
guidé : la rédaction n'est pas relevable en production sans décision de
contenu. Lire [la revue, § 30](docs/revue/revue-tests-2026-10-22.md).

### S.223 — « Rédiger une pièce » seulement s'il y a quoi rédiger — 06/11/2026

Relevé en production par le responsable : sur Suisse études, R-01 montrait
« Pièce à rédiger » sans option sous un bouton grisé. La seule pièce « à
rédiger » (CV et plan d'études) n'a pas d'entretien (S.218).
`aDesPiecesARediger` (domaine) : la checklist n'offre le lien que si une
pièce a son entretien ; R-01 sans pièce dit « Rien à rédiger dans ce
dossier » et renvoie à la checklist. Ne pas réafficher un choix vide. La
lecture de rédaction de S.220 se relève sur une destination à entretien.
Lire [la revue du 31/10, § 11](docs/revue/revue-fonctionnelle-2026-10-31.md).

### S.222 — `connecter()` tolère le rechargement de repli de Firefox — 06/11/2026

Lot dédié, nécessaire pour mener au vert les PR que le responsable a
demandé de fusionner. Le parcours 2FA « compte interne » a échoué sous
Firefox sur #352, #354 (PR documentaire) et #356, puis en local. Trace :
`/connexion` répond 200, le formulaire est rendu, puis Firefox recharge le
même document 80 ms plus tard (`Cache-Control: max-age=0`, 304) sans jamais
achever ce rechargement ; la saisie attend trente secondes. Rien dans
l'écran ne recharge la page ; un `goto`, le bouton « Se déconnecter », un
onglet neuf ou une seconde navigation de document y mènent pareil (trois
essais écartés). `saisirLAdresse` revient alors comme en S.193 : accueil,
puis lien « Connexion » de l'en-tête, sans recharger de document ; une
adresse à suite est rechargée telle quelle. Attentes inchangées. Ne pas
allonger le délai de saisie pour masquer ce cas. Lire
[la revue, § 29](docs/revue/revue-tests-2026-10-22.md).

### S.221 — C-08 montre le fichier envoyé — 06/11/2026

Relevé en production par le responsable : le résultat d'analyse affichait
« aperçu de la pièce · page 1 sur 1 », un cadre du prototype sans fichier.
`ApercuDeLaPiece` demande l'URL signée à la route de la pièce à l'ouverture
et la charge dans un cadre ; « Recharger l'aperçu » en redemande une (cinq
minutes). Contrôle en cours, purge et échec sont dits, sans cadre vide. La
décision reste à `urlDeLecture` : ne jamais signer ni filtrer dans l'écran,
ne jamais réintroduire de cadre inventé. Le test L1 de S.172 admet la seule
lecture `GET` de la pièce. Lire
[la revue du 31/10, § 10](docs/revue/revue-fonctionnelle-2026-10-31.md).

### S.220 — relevé IA après S.219 : lecture `CONNUE`, F-6 clos — 06/11/2026

Lot documentaire demandé par le responsable. Base `0d83979` (#352
fusionnée). `app` et `worker` en `4381f07` ; lecture d'une pièce fictive
à 07:51 UTC : `analyse:logement` `CONNUE`, entrée 3 658, sortie facturée
254 dont 236 de raisonnement, 4 066 µUSD, conforme au tarif. F-6 clos ;
F-3 étayé : avant S.213 la sortie était sous-comptée (×14 ici), les coûts
antérieurs sont des minimums. La ligne ne garde pas `completion_tokens` :
elle ne départage pas « en sus » et « compris » (même coût) ; les quatre
`INVALIDE` du matin prouvent le « en sus ». Rédaction non relevée après
l'alignement. Reprise L5 non bloquée par l'adaptateur, suspendue jusqu'à
décision. Lire [le suivi L5, § S.219](docs/revue/lot-l5-vertex-2026-10-28.md).

### S.219 — raisonnement en sus de la sortie, régression de S.213 — 06/11/2026

Relevé de l'exploitant juste après l'alignement : quatre lectures de
production sur cinq `INVALIDE`. S.213 lisait `reasoning_tokens` comme
compris dans `completion_tokens` (OpenAI) et rejetait un raisonnement plus
grand que la sortie ; Vertex le rend en sus. `total_tokens` départage
désormais (`DETAIL_EN_SUS` ajouté à la sortie facturée) ; sans total, plus
grand que la sortie = en sus. Ne pas revenir au rejet. Une mesure refusée
porte ses seuls compteurs numériques dans `engineLog`
(`detailMesureRefusee`). Cinq tests rouges avant. Lire
[le suivi L5, § S.219](docs/revue/lot-l5-vertex-2026-10-28.md).

### S.218 — « Rédiger » mène à l'entretien, ou au dépôt — 06/11/2026

Relevé en production par le responsable : « CV et plan d'études motivé »
(CH) menait à « Cette page n'existe pas ou plus ». `lienDePiece` mettait
l'identifiant du document là où `/redaction/[type]` attend un type : toute
pièce à rédiger était touchée. La pièce porte désormais `redaction`
(`typeDeRedaction`, seule correspondance code → route) ; sans entretien
guidé, la ligne dit « Ajouter » et mène au dépôt (décision du 06/11 pour
`cv_plan_etudes`). Ne jamais construire un lien de rédaction sur
`piece.id`. Le parcours clique la ligne ; un test d'inventaire n'admet que
`CH:cv_plan_etudes` sans entretien. Lire
[la revue du 31/10, § 9](docs/revue/revue-fonctionnelle-2026-10-31.md).

### S.217 — relevé IA de production, F-1 levé, F-6 ouvert — 05/11/2026

Lot documentaire demandé par le responsable. Base `3b9e0ad` (#347
fusionnée). Relevé du 05/11 sur le VPS : extraction et rédaction sur
Vertex `eu` (`gemini-3.8-flash`) ; F-1 levé pour le traitement, le texte
publié « Belgique, europe-west1 » reste à corriger en B-08 avec Cloudflare.
F-6 : la production tournait sans `AI_OPENAI_RAISONNEMENT` (défaut
`medium`) et sur `v1beta1`, la campagne L5 qualifie `low` sur `v1`.
Décision : aligner la production ; vérifié le 06/11 (`low`, `/v1/`, `app`
et `worker` recréés) : F-6 clos pour la configuration, reste une lecture
réelle `CONNUE` après l'alignement. Tarif à 56 jours, alerte le 01/12. Lire
[la revue du 31/10, § 8](docs/revue/revue-fonctionnelle-2026-10-31.md).

### S.216 — reprise des navigateurs : apt-get arrêté en root — 05/11/2026

Lot dédié demandé par le responsable après l'échec de #348. Base `3b9e0ad`
(#347 fusionnée). Le 05/11, le miroir Azure lent a déclenché la reprise de
S.192, qui s'est arrêtée sur « dpkg frontend lock was locked by
/usr/bin/apt-get » : `timeout` tourne sous l'utilisateur du runner et ne
peut pas tuer le `sudo apt-get` lancé par Playwright (EPERM), qui gardait
les verrous. La reprise arrête désormais `apt-get` puis `dpkg` en root
(`sudo pkill -KILL -x … || true`) avant `dpkg --configure -a` ; les verrous
tombent avec leurs processus. Budget de l'étape inchangé (6 + 12 min sous
20). Test rouge avant dans `tests/workflows.test.ts` ; mécanisme rejoué
localement (kill non root refusé, verrou libéré après arrêt root). Ne pas
revenir à un `timeout` seul pour libérer dpkg.

### S.215 — double authentification obligatoire pour les comptes internes — 04/11/2026

Demandé par le responsable après la fusion de S.214 (#341). Base `f1ada94`.
`exigeSecondFacteur` (domaine, `hierarchie`) : VEILLEUR, ADMIN, SUPER_ADMIN.
La session porte `secondFacteurActif` ; le composeur refuse toute route
`veilleur`/`admin`/`super_admin` sans lui (409, message qui dit où l'activer),
les gardes de pages renvoient sur `/compte/securite?exige=1`. Les routes
candidat restent ouvertes, dont celle qui l'active. Un compte interne ne la
désactive pas (rôle relu en base). Issue de secours :
`dist/reinitialiser-second-facteur.mjs`, journalisée `console:<nom>`.
`/api/health` (détail) dit `secondFacteur.cle`. La graine enrôle les
opérateurs quand la clé est posée ; les parcours calculent leurs codes.
**Poser `DEUX_FACTEURS_CLE` avant de déployer** : sans elle, aucun compte
interne n'ouvre le back-office. Le 05/11, les recettes Python manuelles
(`recette-documentaire.py`, `revue-navigateur.py`) passent le second temps
par `scripts/recette/second_facteur.py`. Clé posée en production le
05/11 après le déploiement (back-office fermé jusque-là), lue, super-
administrateur enrôlé. Lire
[la procédure](docs/exploitation/second-facteur.md) et
[le lot, § S.215](docs/revue/lot-s214-securite-comptes-2026-11-04.md).

### S.214 — sessions, rôles et double authentification — 04/11/2026

Lot demandé par le responsable (« points de sécurité »). Base `aa205d4`
(#339 fusionnée). Toute suspension, candidat compris, passe par la
transaction sérialisable de `suspendreOuRetablir` : rôle **et auteur**
relus, écriture conditionnée au rôle lu ; même relecture de l'auteur au
changement de rôle. `estUneCoursePerdue` lit `P2034` **et**
`TransactionWriteConflict` de l'adaptateur pg (un 500 avant) : ne pas
revenir au seul `P2034`. 2FA TOTP (RFC 6238) : secret AES-256-GCM sous
`DEUX_FACTEURS_CLE`, lié au compte, contrainte qui refuse le clair ; ±1 pas
autour d'une dérive bornée à un pas ; anti-rejeu en écriture conditionnée
`dernierPas < pas` ; blocage propre (5 → 15 min) avec hystérésis (levée à
3, pas à 0) ; rejeu non compté ; dix codes de secours HMAC à usage unique.
Mot de passe juste → défi de 5 min sans session. Profil : `refusDuTelephone`
unique pour les trois écritures de `phone`, C-02 strict et borné, lecture
sans colonnes internes. Régime `critique` (20 / 15 min) pour rôle,
suspension, compte interne, réinitialisation 2FA ; suspension en deux clics.
Clé à poser par l'exploitant, ne jamais la perdre une fois des comptes
enrôlés. Lire [le lot](docs/revue/lot-s214-securite-comptes-2026-11-04.md).

### S.213 — raisonnement IA mesuré, pièces de tiers, facture et tarifs — 04/11/2026

Lot de code demandé par le responsable, branche `fix/ia-jetons-raisonnement`.
Base `b363629` (#337 fusionnée). `mesurerLUsageCompatible` lit le
raisonnement (`reasoning_tokens`, `thoughtsTokenCount`, excès de
`total_tokens`) ; `jetonsSortie` = sortie **facturée**, la part va dans
`AiUsage.reasoningTokens` (migration additive). Décision du 04/11 : absent,
`NULL` et mesure `CONNUE` ; ne pas passer en `PARTIELLE`, Vertex n'en rapporte
aucun (S.204). Banc seul : L06 et L14 déclarées de tiers,
`TIERS_HORS_PERIMETRE` avant journal et réseau ; `issueDUnEchec` distingue
l'échec fournisseur. `banc:ia:comparer` signale un écart mesuré/facturé
au-delà de 5 %. `/api/health` (détail) porte `tarifsIA` et l'échéance
`AI_TARIF_*_VALIDE_JUSQU_AU`, sans rendre inapte. L'écart du 28/10 reste
inexpliqué ; reprise L5 toujours suspendue (S.205). En service le 04/11
(`aa205d4`) : `ETAT_DE_SERVICE_JETON` manquait, ajouté ; tarif Vertex
0.825 / 4.125 USD saisi, `EN_VIGUEUR` jusqu'au 31/12. Ouvert sous le
numéro S.212, renuméroté S.213 à la fusion de `main` le 04/11 : S.212 est
la déconnexion (#338). Lire
[le suivi L5, § S.213](docs/revue/lot-l5-vertex-2026-10-28.md).

### S.212 — « Se déconnecter » dans les deux espaces — 04/11/2026

Relevé par le responsable : aucun bouton de déconnexion. `DELETE
/api/comptes/session` (WF-02) existait sans appelant ; sur un poste
partagé, seule l'échéance fermait la session. `BoutonDeconnexion`
(`components/layout`) l'appelle, puis recharge `/connexion` en entier
(`location.replace`) : une navigation interne laisserait au routeur les
gabarits du compte précédent. Une session déjà échue (401) mène aussi à la
connexion ; seule une coupure réseau retient l'écran. Placé en bas de la
colonne candidate, dans l'en-tête mobile et sous la carte de l'opérateur au
back-office. Test d'écran (mutation détectée) ; parcours « déconnexion au
back-office » (session supprimée en base, page protégée refermée), 36/36
en Chromium 1440 et 390. Lire [le lot S.210, § S.212](docs/revue/lot-s210-super-admin-profils-2026-10-31.md).

### S.211 — un compte interne arrive sur le back-office — 03/11/2026

Demandé par le responsable après la mise en service de S.210 : connecté,
le SUPER_ADMIN tombait sur le tableau de bord candidat, qui ne porte aucun
lien vers le back-office. `destinationApresConnexion` (domaine, `suite.ts`)
décide désormais : adresse non vérifiée → vérification (suite gardée) ;
suite interne → suivie pour tout rôle ; sinon `/veille` pour un compte
interne, `/tableau-de-bord` pour un candidat ou un rôle inconnu. `/mon-compte`
porte « Mon espace candidat ». Le parcours Playwright connecte
l'administrateur sur `/veille`. Ne pas remettre la décision dans l'écran de
connexion. Lire [le lot S.210, § S.211](docs/revue/lot-s210-super-admin-profils-2026-10-31.md).

### S.210 — rôle SUPER_ADMIN et profils utilisateur — 31/10/2026

Lot demandé par le responsable. Base `46c8b76` (#333 fusionnée).
`SUPER_ADMIN ⊃ ADMIN ⊃ VEILLEUR` vit dans `domain/comptes/hierarchie` ; le
composeur, les gardes de pages et le lecteur d'exploitation la lisent : ne
plus écrire de liste de rôles à la main. Seul le sommet change un rôle,
crée un compte interne ou suspend un compte interne ; un ADMIN suspend
toujours un candidat (WF-15). Accès `super_admin` : 403 et `acces.refuse`
au journal, sous débit. Tout changement de rôle ferme les sessions du compte
dans la transaction de sa ligne `compte.role`. Au moins deux
super-administrateurs actifs pour en retirer un, soi compris. Le premier se
nomme par la console (`changer-role --role SUPER_ADMIN`). Profils :
`/compte` (identité, `validerIdentite`), `/compte/securite`, `/mon-compte`
(interne, sans suppression autonome, RG-10.4) ; `displayName` et `birthDate`
additifs, purgés à l'anonymisation. Mineur : propositions de partenaires
retirées et refusées. Décisions du 31/10 : blocage au 5e échec conservé,
liste `PAYS_DE_RESIDENCE` validée par le responsable. Lire
[le lot](docs/revue/lot-s210-super-admin-profils-2026-10-31.md).

### S.209 — D-35, exception d'audit `decode-uri-component` — 31/10/2026

Lot dédié demandé par le responsable. Base `46c8b76` (#333 fusionnée).
L'avis GHSA-qr28-fpjm-wq7f (élevée), porté par `minio` 8.0.7 ›
`query-string` 7.1.3, faisait échouer `check:audit` sur toute branche.
Mise à jour impossible : la 0.5.1 est ESM seule, `query-string` 7 la
charge par `require()`. `minio` n'appelle que `stringify` : le décodage
vulnérable n'est pas atteint. Exception motivée et datée ; à retirer à
la prochaine version de `minio`. Ne pas forcer la 0.5.1 par `overrides`.
Lire le registre, entrée S.209.

### S.208 — revue fonctionnelle, restant et chemin vers la fin — 31/10/2026

Lot documentaire demandé par le responsable. Base `46c8b76` (#333
fusionnée). « Fini » = deux jalons : J1 ouverture publique (Q.A levé ;
restent L5, sauvegardes R2 et restauration, C-13, L6, R-P du VPS) et J2
encaissement (M.C, L8). Huit modules sur seize éprouvés ; aucun reste
n'attend du code sans préalable. Constats : F-1 région IA de production
`europe-west1` contre un modèle servi sur `eu` seulement, à relever
d'abord ; F-2 sauvegardes `restic` locales contre le texte publié et
INV-5 ; F-3 sortie IA peut-être sous-mesurée, B-07 compris ; F-4
facturation partagée production / L5 ; F-5 C-13 et certificat dans la
même fenêtre. Ordre : sécuriser l'existant, clore L5, NL 2027 avant le
15/12, recette humaine et runbook, puis M.C. Deux lots de code
seulement, conditionnels. Lire
[la revue du 31/10](docs/revue/revue-fonctionnelle-2026-10-31.md).


### S.207 — D-26 révisé : sauvegardes sur Cloudflare R2 — 29/10/2026

Demandé par le responsable après le relevé du 29/10 : aucune sauvegarde
ne quittait le VPS. Un `restic` local écrivait dans le Garage du même
disque, et les scripts du dépôt ne tournaient pas. Un seau R2 en
juridiction UE remplace B2. Clé GPG hors ligne, Healthchecks.io et
conservation de trente jours inchangés. `r2:immipro-backups` devient la
destination par défaut. `sauvegarde.sh` refuse toute destination restée
sur le VPS : ne pas retirer ce refus. Rien n'est éprouvé contre R2.
Avant la première nuit, Cloudflare doit être nommé dans `sous_traitants`
et la page validée nommément en B-08, car la variable seule republie sous
l'ancienne relecture. Lire [la revue, § 27](docs/revue/revue-tests-2026-10-22.md).

### S.206 — Q.A levé, les quatre pages publiées — 29/10/2026

Lot documentaire demandé par le responsable. Base `7ad8ce2` (#331
fusionnée). Relecture de la version 2 des données personnelles (Stripe
ajouté aux sous-traitants, republiée le 29/10 à 18:20) confirmée par le
juriste le 29/10 ; le relecteur est nommé en base. Relu sur
`immipro.app` : mentions légales v3, conditions v1, données personnelles
v2, contact v1, toutes en 200. Backblaze hors service en production
(déclaration du responsable) : D-27 sans objet. Activer B2 demande une
nouvelle version relue. Q.A quitte `PREALABLES` et passe « tranché » ; ne
pas l'y remettre pour une page servie. La validation se lit en base. M.C
reste ouvert. Sauvegardes réelles : `restic` vers un Garage local, même
VPS, aucune externalisation (L7, D-26 non appliqué) ; contenu, rétention
et restauration à relever. Production IA sur Vertex, région
`europe-west1` déclarée : à rapprocher du relevé du 16/10. Lire
[la revue, § 26](docs/revue/revue-tests-2026-10-22.md).

### S.205 — L5 : relevé console de L09, facture attendue — 29/10/2026

Lot documentaire demandé par le responsable. Base `5bb55ec` (#330
fusionnée). Minute du 29/10 à 14:01 UTC : une seule 200, entrée 941,
sortie 23, pour 990 / 32 mesurés : pas de réflexion cachée sur L09, et
la mesure du banc reste prudente. La métrique par minute compte environ
5 % d'entrée de moins que `prompt_tokens` les deux jours : elle attribue
les requêtes, la facturation par SKU fait foi pour les jetons. L09 (3 s)
ne départage rien pour les appels lents ; suspect du 28/10 : L07 (52 s,
29 jetons). Reprise suspendue ; décision du responsable : attendre la
facture du 29/10 (L09 seule), sans appel. Lire
[le suivi L5](docs/revue/lot-l5-vertex-2026-10-28.md).

### S.204 — L5 : diagnostic de l'usage, aucun compteur de réflexion — 29/10/2026

Décision du responsable : lot avec une invocation de diagnostic. Le banc
écrit les seuls compteurs numériques du bloc `usage` (`usageBrut`,
`usageNumerique`) ; la production n'inscrit aucun observateur. L09 le
29/10 à 14:01 UTC : 990 / 32, `total_tokens` 1 022, aucun champ de
réflexion. Réserve 835,95 XOF pour 19 invocations, journal `93175249…`.
Lire `reasoning_tokens` n'aurait rien à lire : relever la sortie de cette
minute dans la console pour départager réflexion cachée et écart venu
d'ailleurs. Reprise toujours suspendue. Lire
[le suivi L5](docs/revue/lot-l5-vertex-2026-10-28.md).

### S.203 — L5 : L14 rapprochée, sortie sous-mesurée — 29/10/2026

Demandé par le responsable. Base `5ad75a7`. Relevé console du 29/10 :
sept 200 pour L07 à L13, une seule 499 à 18:16 pour L14 ; inscrite
`NON_FACTUREE` par `banc:ia:rapprocher`, blocage levé, réserve 791,95 XOF
pour 18 invocations, journal `ff04b4ad…`. Facture du 28/10 : sortie 3 201
pour 1 631 mesurés (× 2,18 sur L07 à L13) ; l'adaptateur ne lit que
`completion_tokens`, la réflexion `low` facturée n'est pas comptée.
**Ne pas reprendre la campagne** avant que l'adaptateur lise la sortie
complète (lot de code à décider). Entrée facturée +3 952, presque l'entrée
des trois requêtes annulées : coïncidence non prouvée, attribution à
obtenir. Montant 0,03 $. Lire
[le suivi L5](docs/revue/lot-l5-vertex-2026-10-28.md).

### S.202 — relevé serveur L7 du 28/10, consigné — 29/10/2026

Lot documentaire demandé par le responsable. Base `471837b` (#323
fusionnée, déployée). Relevé de l'exploitant sur le VPS, en lecture seule :
certificats des trois noms jusqu'au 06/01/2027, six services sains,
sondes messagerie et antivirus, disque 62 %, nginx et base OK. R-P01 et
R-P12 passent « partiel » (`certbot renew --dry-run`, `nginx -T`, limites,
battement, réconciliation non relevés), R-P11 reste « non vérifié ». La
version 46 de `taches` vient de pg-boss (12.38.0, 22/10), pas d'une
migration des lots. Swap à 1,6 Go à surveiller. Sauvegarde et
restauration sur clone : accord du responsable avant tout lancement.
Lire [la revue, § 25](docs/revue/revue-tests-2026-10-22.md).

### S.201 — L5, passages Vertex du 28/10 — 28/10/2026

Demandé par le responsable. Base `de63b49` (#322 fusionnée). Premier
passage `--pieces L01,R03` : quatre appels `CONNUE` ; entrée 1 668 / 10 240,
sortie 656 / 5 120. Restant lancé ensuite : L02 à L05 justes, PDF compris ;
L06 (PDF) dépasse le délai de 120 s, mesure `INCONNUE`, campagne arrêtée
en `MESURE_A_RAPPROCHER`. Réserve 395,97 XOF pour 9 invocations, restant
4 604,03. Reprise interdite avant le rapprochement de L06 dans la console
`projetanatt` : ne pas retirer le blocage à la main, ne pas ouvrir de
second journal. Seule copie du journal :
`docs/revue/preuves-l5-vertex-2026-10-16/journal/budget.json`, à remettre
en place avant toute reprise. À vérifier aussi : la sortie facturée
compte-t-elle le raisonnement `low` ? Le délai client d'un PDF passe à
180 s (`delaiDeLecture`), l'image garde 120 s, dans les deux adaptateurs
et donc en production ; ne pas dépasser la marge de 300 s du jeton
Google. Ce délai ne lève pas le blocage. L06 rapproché « non
facturée » par `npm run banc:ia:rapprocher` (journal tracé, réserve
gardée ; ne jamais éditer le blocage à la main). Le troisième passage
s'arrête de nouveau sur L06 à 180 s : comportement propre à la pièce, pas
un délai à allonger. Réserve 439,97 XOF pour 10 invocations. Second
rapprochement consigné (499, non facturée). Quatrième passage sans L06 :
L07 à L13 justes, puis L14 (JPEG) dépasse 120 s. Examen local sans
appel : demandes identiques à L05/L13, L08 (sous le seuil) passe, format
et rendu sains ; seule piste propre à L06/L14, des attestations de fonds
d'un tiers. Durées (L07 : 52 s pour 29 jetons) : vérifier en facturation
que la réflexion `low` est comptée, avant toute reprise. Réserve 791,95 XOF
pour 18 invocations. Rapprochement de L14 et suite au responsable. L5, Q.A et M.C restent ouverts.
Lire [le suivi](docs/revue/lot-l5-vertex-2026-10-28.md).

### S.200 — C-13, la fin prévue sans relais annoncée en B-01 — 28/10/2026

Lot dédié demandé par le responsable après le point du 28/10. Base
`feb4334` (#320 fusionnée). La file de veille ne suit que la relecture :
rien n'annonçait qu'une version en vigueur (`estEnVigueur`) arrive à sa
fin prévue (`effectiveTo`) sans successeur, alors que le filtre candidat
la retire le lendemain (graine NL au 31/12/2026). `finsSansRelais`
(domaine) les relève à quatre-vingt-dix jours ; B-01 les annonce en
tête, avec l'écart en jours, l'effet chez le candidat, le brouillon
suivant s'il attend, et le lien vers la fiche. Rien n'est publié ni
prolongé : le contenu 2027 reste au responsable, depuis la source
officielle. Ne pas prolonger `effectiveTo` pour faire taire l'alerte.
Lire [la revue, § 24](docs/revue/revue-tests-2026-10-22.md).

### S.199 — le restant relu après les lots du 26/10 — 28/10/2026

Lot documentaire demandé par le responsable. Base `feb4334` (#320
fusionnée). La revue du 22/10 est remise à jour : WF-02 n'a plus la
portabilité en reste (déroulée en S.188), C-3 ne garde que R-O04 (M.C)
et R-I02 (humain), § 6 relu au 28/10 avec C-13 et les lignes R-P de la
matrice. Plus aucun code applicatif sans préalable, hors l'alerte C-13.
Aucun code, schéma ni service touché. Lire
[la revue, § 23](docs/revue/revue-tests-2026-10-22.md).

### S.198 — B-04 au jour civil du paiement — 27/10/2026

Lot dédié demandé par le responsable. Base `72963b4` (#316 fusionnée).
B-04 attendait le paiement de l'achat scripté dans le livre de la journée
affichée ; une exécution franchissant minuit à Cotonou (porte de #317,
27/10) le trouvait vide, à raison. Le test lit le jour civil du paiement :
même jour, présent ; sinon absent du livre du jour et présent dans celui
de son jour, demandé à la route du bouton. Ne pas supposer que l'achat
et l'export tombent le même jour. Rouge reproduit en reculant le
paiement d'un jour. Lire [la revue, § 22](docs/revue/revue-tests-2026-10-22.md).

### S.197 — `connecter()` sans navigation de document de trop — 26/10/2026

Quatrième des quatre lots du 26/10, sur sa branche ; préventif, à la
demande du responsable. Base `73e1e30` (#315 fusionnée). `connecter()` et
`operateur()` passent par `ouvrirLaConnexion` : pas de rechargement quand
l'écran est déjà `/connexion` (reconnexion B-03 après un refus, le geste
de R-O05), sinon `aller` et formulaire hydraté avant la saisie ;
`connecter()` attend la suite de l'adresse quand elle en porte une. Ne
pas réintroduire de `goto("/connexion")` dans les parcours. Un refus de
connexion s'attend au réseau (401), jamais sur « une alerte » : l'annonceur
de route de Next en est une. Lire
[la revue, § 21](docs/revue/revue-tests-2026-10-22.md).

### S.196 — création d'un consultant à l'écran (B-09) — 26/10/2026

Troisième des quatre lots du 26/10, sur sa branche ; le responsable a
retenu l'écran. Base `73e1e30` (#315 fusionnée). `POST
/api/admin/consultants` n'avait aucun appelant : B-09 porte désormais
« Ajouter un consultant », un `<form>` dont les refus sont ceux de la
route, dits avant l'envoi. Les bornes vivent dans le domaine
(`BORNES_CONSULTANT`) et la route les lit : ne pas les réécrire en dur.
La fiche créée n'a aucune habilitation et l'écran le dit (RG-12.1).
Lire [la revue, § 20](docs/revue/revue-tests-2026-10-22.md).

### S.195 — relecture de la complétude en navigateur (WF-07) — 26/10/2026

Deuxième des quatre lots du 26/10, sur sa branche. Base `73e1e30`
(#315 fusionnée). Parcours de l'avis L.A : demande depuis C-09 (moins de
vingt caractères refusée), une seule en attente (écran et route), réponse
B-05 promettante refusée par la route, réponse relue en alerte, au
journal comme motif et sur C-09. Deux mutations de `repondreALaRelecture`
détectées. Aucun défaut relevé. WF-07 passe « éprouvé ». Lire
[la revue, § 19](docs/revue/revue-tests-2026-10-22.md).

### S.194 — comparateur en navigateur (WF-03) — 26/10/2026

Premier des quatre lots demandés par le responsable le 26/10, une branche
par lot. Base `73e1e30` (#315 fusionnée, déployée). Parcours C-03 depuis
l'état vide du tableau de bord : colonnes comparées aux règles relues en
base sous les conditions de la requête candidate (INV-4, RG-14.1, en
vigueur), cinq critères recalculés depuis le JSON des règles, encadré
RG-03.3, mention INV-8/INV-1, fiche et ouverture sans rien créer. Deux
mutations de `comparaison` détectées. Aucun défaut relevé. WF-03 passe
« éprouvé ». Lire [la revue, § 18](docs/revue/revue-tests-2026-10-22.md).

### S.193 — R-O05 fiabilisé sous Firefox — 25/10/2026

Lot dédié demandé par le responsable. Base `5221dcc` (#314 fusionnée,
déployée). Le 24/10, R-O05 a échoué une fois en firefox-390 sur #314 :
après la confirmation de suppression, `goto("/connexion")` aboutissait
puis Firefox doublait la navigation de document (304) sans jamais
l'achever, et la saisie l'attendait trente secondes (trace). Le
parcours suit désormais les liens du candidat, « Revenir à l'accueil »
puis « Connexion » de l'en-tête, comme WF-03 en S.188 ; ses attentes
sont inchangées. Ne pas revenir à un `goto` à cet endroit. Correction
fondée sur la trace, défaut non reproductible à la demande. Lire
[la revue, § 17](docs/revue/revue-tests-2026-10-22.md).

### S.192 — navigateurs de la porte, reprise sur le miroir officiel — 24/10/2026

Lot dédié demandé par le responsable. Base `6ee07be` (#311 fusionnée).
Le 23/10, `azure.archive.ubuntu.com` à 30 Ko/s a épuisé deux fois les
quinze minutes de « Navigateurs de recette photographique » sur #312
(157 paquets reçus, aucun test lancé) ; `main` passait une heure avant.
Relever seul le plafond ne suffit pas : le 22/10, le miroir est resté
figé plus de trente minutes. Première tentative bornée à six minutes,
puis miroir réécrit vers `archive.ubuntu.com`, `dpkg` remis d'aplomb,
seconde tentative de douze minutes ; plafond de l'étape à 20 minutes,
la borne que `tests/workflows.test.ts` tenait déjà. Ce test vérifie
aussi les deux tentatives bornées sous le plafond, la réécriture du
miroir et la réparation de `dpkg` avant la reprise. Aucun navigateur
changé. Ne pas retirer le plafond : sans lui, GitHub attend six heures.

### S.191 — formulaires du back-office en navigateur — 23/10/2026

Lot dédié demandé par le responsable. Base `8a4eaba` (#312 fusionnée). Quatre
parcours au bureau, lus en base : B-03 suspension et rétablissement
(motif court refusé, sessions fermées, reconnexion), B-06 habilitation
puis retrait, veille (écart noté, jamais « à jour » : il viderait la
file des profils suivants), variables juridiques refusées sans rien
écrire. Rejouables sur les six profils d'un banc ; aucun texte juridique
publié (Q.A). Aucun défaut relevé. Lire
[la revue, § 16](docs/revue/revue-tests-2026-10-22.md).

### S.190 — O-5, une suite déjà donnée ne rouvre rien — 23/10/2026

Lot dédié demandé par le responsable. Base `6ee07be` (#311 fusionnée).
« Continuer seul » clôt la proposition pour ce dossier : la lecture ne
repropose plus `SANS_SUITE` ni `DECLINEE`, une redirigée reste listée.
T-06 n'ouvre le site que sur `etat: REDIRIGEE`, à l'adresse rendue par la
route ; sinon `SUITE_DEJA_DONNEE`, sans ouvrir. Ne jamais ouvrir le
partenaire sur une réponse acceptée sans redirection enregistrée. Trois
tests d'écran et `smoke:partenaires` rouges avant. Lire
[la revue, § 15](docs/revue/revue-tests-2026-10-22.md).

### S.189 — WF-13, une seule suite par proposition — 23/10/2026

Demandé par le responsable après le point du restant. Base `ce8de25`
(#310 fusionnée, déployée). `enregistrerLaSuite` lisait `PROPOSEE` puis
écrivait sans condition : deux suites simultanées se contredisaient
(18 réponses sur 10 courses, base jetable). Écriture conditionnelle,
suite devancée qui rend l'état retenu, dossier de l'adresse vérifié dans
la requête, aboutissement unique. Ne pas revenir à une lecture suivie
d'une écriture inconditionnelle. `smoke:partenaires` dans la porte.
O-5, relevé ici, corrigé en S.190. Lire [la revue, § 14](docs/revue/revue-tests-2026-10-22.md).

### S.188 — parcours navigateur manquants — 23/10/2026

Lot dédié demandé par le responsable. Base `ddd22cf` (#308 fusionnée).
Huit parcours, effets lus en base : profils WF-03, échéancier (R-C08),
fuseau et péremption (R-K06), purge effective et portabilité (R-C09),
B-04 et B-08 (R-I04). Préconditions bornées au candidat synthétique ;
`purgerALaMain` lance la commande d'exploitation sur le banc. Trois
défauts corrigés, rouges avant : C-15, l'échéancier sans date porte le
champ qui la fixe ; C-16, une pièce obligatoire échue retire « prêt » et
refuse le dépôt avant la passe de nuit ; C-17, l'écran de la pièce dit la
péremption plutôt que « conforme ». Ne pas réintroduire de lecture du
`PRET` stocké sans la péremption du jour. Restent R-O04 (M.C), R-I02,
rappel réellement reçu, autres formulaires. Lire
[la revue, § 13](docs/revue/revue-tests-2026-10-22.md).

### O-1 — la procédure ouverte est nommée — 23/10/2026, S.187

Lot dédié demandé par le responsable. Base `d0ed9a1` (#307 fusionnée).
S.167 nommait déjà la procédure aux résultats ; le doublon du 22/10
venait des fixtures P-03. Restait C-05 : « Ouvre ton dossier Pays-Bas »
pour études comme pour emploi, au moment où le dossier fige sa règle.
L'intitulé s'affiche sous le titre et nomme le formulaire. Un pays peut
publier plusieurs procédures : ne jamais afficher le pays seul là où l'on
choisit. Test d'écran rouge avant ; R-O03 vérifie « kennismigrant ». Lire
[la revue, § 12](docs/revue/revue-tests-2026-10-22.md).

### C-12 — B-02 montre et modifie les seuils — 23/10/2026, S.186

Lot dédié demandé par le responsable, affichage et modification. Base
`3d05ccf` (#306 fusionnée). B-02 ne montrait aucune condition : « 0 champ
modifié » sur un seuil bloquant changé, et WF-14 §4 relisait à l'aveugle.
Section « Conditions » : seuils chiffrés en saisie (lecture française),
références `exists` en lecture seule. La branche `textes` du `PUT` porte
les seuils modifiés, recollés sur la ligne en base, jamais la copie du
client ; INV-3, C-10 et vocabulaire inchangés. Preuves : 22 tests du
domaine, cinq d'écran, onze vérifications `smoke:publication` rouges
avant ; R-O03 saisit le seuil dans B-02. Lire
[la revue, § 11](docs/revue/revue-tests-2026-10-22.md).

### C-14 — la confirmation d'arbitrage reste — 23/10/2026, S.185

Lot dédié demandé par le responsable. Base `f8f0419` (#305 fusionnée,
plafond de 15 minutes sur l'installation des navigateurs).
T-02 lance `router.refresh()` après l'arbitrage ; la page ne passe plus la
divergence tranchée, et la feuille rendue sur la prop disparaissait avec
la confirmation que le candidat doit fermer. Une divergence suivante
héritait de l'état « arbitré ». `Alertes` fige la divergence à
l'ouverture, la feuille est clée par migration. Ne pas revenir à une
feuille rendue sur la prop. Deux tests d'écran (`tests/ui/p1.test.tsx`),
rouges avant ; relevé par R-O03 en webkit-1440. Lire
[la revue, § 10](docs/revue/revue-tests-2026-10-22.md).

### C-7 — une fin prévue n'est pas un remplacement — 22/10/2026, S.184

Lot dédié demandé par le responsable. Base `78cdbeb` (#302 fusionnée).
« En vigueur » = mis en vigueur un jour et non `ARCHIVED` : c'est la
définition d'`estEnVigueur` (domaine, B-02). `publierLaRegle`,
`consignerLeReleve` et la graine lisaient « `effectiveTo` nul ». Or
`effectiveTo` porte aussi la fin prévue par l'autorité : graine NL au
31/12/2026, et T-02 l'affiche. La version 2027 n'aurait rien archivé ni
prévenu personne. Les trois sites sont alignés, et l'archivage garde la
fin prévue. Ne pas réintroduire `effectiveTo: null` comme preuve de
non-remplacement ; le filtre candidat la lit toujours comme fin prévue.
Preuves : 15 vérifications dans `smoke:publication`, test du relevé,
parcours R-O03 ramené sur la règle NL (36/36 Chromium). Sans migration ni
donnée réécrite. C-13 : versions NL 2027 à publier avant le 31/12/2026,
sinon plus aucune destination néerlandaise n'est affichée et les parcours
« pays-bas » échouent. Lire [la revue, § 9](docs/revue/revue-tests-2026-10-22.md).

### Revue des tests et état des modules — 22/10/2026, S.183

Demande du responsable : revue des tests unitaires, d'intégration et
fonctionnels, point du restant, modules et statuts. Base `a857390` (#297) ;
#298–#300 (Dependabot) ouvertes, non reprises. Lire
[la revue et la table des modules](docs/revue/revue-tests-2026-10-22.md).
Trois niveaux, à ne pas confondre : **unitaire** (Vitest, 199 fichiers,
3 940 tests, domaine pur, routes à Prisma simulé, écrans), **intégration**
(30 fumées de la porte sur PostgreSQL jetable, deux diagnostics IA),
**fonctionnel** (Playwright, 16 parcours et 14 scénarios photographiques
× six profils, IA et checkout scriptés). Aucun ne qualifie un fournisseur.
Rejoué le 22/10 : porte unitaire, audit, build, 30 fumées et diagnostics
verts ; parcours (32) et photographies (28) verts sur Chromium 390/1440,
Firefox/WebKit laissés à la CI ; bac à sable non éprouvé faute de clé.
Lint désormais sans avertissement.
Statuts : WF-01/02/04 éprouvés ; WF-05 bloqué par M.C ; WF-06/08 bloqués
par L5 ; WF-03/07/09/10/11/13/14/15/16 partiels ; WF-12 en phase 3.
Constat C-1 traité le même jour : `tests/routes-ecritures.test.ts`
(66 tests) couvre les quatorze écritures sans test de route — rôle, limite
sensible, corps refusé avant effet, motif journalisé avant l'écriture,
propriété, rejeu ; huit mutations détectées. C-6 : le banc relevait
parfois un faux code de vérification (en-têtes recollés jusqu'au
`Message-ID`) ; `codeDuCourrier` ne lit plus que le corps. Suite :
201 fichiers, 4 009 tests. Ne pas affaiblir ces attentes pour accepter un défaut. O-4
tranchée par le responsable : la suspension B-03 exige désormais
`MOTIF_MINIMUM_COMPTE` (dix caractères), comme l'écran et les autres
actions de compte.
R-O03 et R-O05 joués en navigateur le même jour (18 parcours par
profil) ; six défauts relevés. Corrigés : C-8, purge d'une lettre relue
refusée par la base (migration `20261022180000_relecture_purgee`, choix
du responsable) ; C-9, reconnexion d'un compte en suppression demandée ;
C-10, « Publier » de B-02 faisait du publieur le rédacteur (WF-14 §4
impossible depuis l'écran) ; C-11, écran « pièces supprimées » sur une
purge inachevée. C-7 (règle à fin prévue non remplacée) corrigé en S.184 ;
C-12 (B-02 sans valeurs de conditions) corrigé en S.186. Le faux stockage du banc `--parcours` sait refuser les
suppressions (`POST /stockage`).
Gestes absents : échéancier, fuseau, péremption, lecteur d'écran.
Sécurité : `next` 16.4.2 reporté de #300 (GHSA-2464-fhr4-w9xw critique,
GHSA-p3m5-59mp-jv5r élevée, publiés le 22/10) ; le VPS reste exposé
jusqu'au redéploiement de `main`. Seules retouches : fixtures P-03 (`slug`) et une directive ESLint
inutile. Aucun préalable levé, aucune fusion ni déploiement par ce lot.

### Complément S.182 — saisie conservée et recette renforcée, 15–16/10/2026

Lot parallèle du responsable, ouvert le 15/10 sur `29e9f20` sous le numéro
S.181 ; renuméroté S.182 à la fusion du 16/10 sur `ee43301`, S.181 étant
pris par le lot Vertex ci-dessous. Le complément Claude `2c5a3c0` et le
relevé documentaire #294 sont relus et conservés.
Le responsable autorise les corrections supplémentaires : une réponse lente
d'enregistrement, génération ou restauration ne remplace plus une saisie
faite depuis le geste. Une restauration explicite reste appliquée si rien
n'a été saisi depuis ; un changement de version sans geste garde le brouillon
non enregistré. Ne pas revenir au remplacement inconditionnel de S.180.
La recette retarde une vraie réponse de sauvegarde, vérifie le texte gardé
puis sa persistance et son export ; elle attend le nouveau rang avant la
relecture à deux onglets. B-04 empile ses métriques et laisse le tableau
défiler dans sa région au clavier. B-07/B-04 sont mesurés dans les six profils.
Le filtre WebKit ne retire qu'un préchargement Next (`_rsc`) de l'origine
même de l'application, interrompu par une navigation principale dans les
deux secondes : le réseau voit ces préchargements terminés en 200 ou sans
trace, jamais tous annulés (porte du 15/10, rejeu local du 16/10) ; les
requêtes observées sont jointes aux preuves. Une erreur vers une autre origine (CORS), sans `_rsc`, hors
navigation ou d'un autre moteur reste bloquante. Lire [preuves et limites S.182](docs/revue/finition-s182-2026-10-15.md).
Le tarif officiel Vertex est référencé ; ni campagne, ni clé, ni région
autorisée, ni plafond global ne sont modifiés. Aucun préalable Q.A/M.C levé.

### L5 — campagne Vertex sur le point multi-région `eu` — 16/10/2026, S.181

Relevé officiel du 16/10 (pages Google du 15/10, cellules lues dans le DOM) :
`gemini-3.8-flash` n'est servi sur aucune région simple, `europe-west1`
comprise, seulement sur `global`, `us` et `eu` ; tarif hors global 0,825 $
en entrée et 4,125 $ en sortie par million, raisonnement facturé en sortie,
jusqu'au 31/12/2026. Décision du responsable : point multi-région `eu`
(`aiplatform.eu.rep.googleapis.com`, traitement garanti dans l'Union) et
raisonnement `low`. `AI_OPENAI_RAISONNEMENT` envoie `reasoning_effort` au
fournisseur compatible quand elle est définie, rien sinon ; la destination
Vertex autorisée exige `eu` et `low`. Campagne bornée (10 240 / 5 120
jetons, 620 XOF par USD, frais 20 %, 44 XOF réservés par invocation, 113
possibles pour 60 prévues) et manifeste, sans secret, dans
`docs/revue/preuves-l5-vertex-2026-10-16/`. Lire
[le suivi](docs/revue/lot-l5-vertex-2026-10-16.md). La clé du compte se
fournit en secret d'environnement, jamais dans le dépôt ni le chat ; aucun
appel payant tant qu'elle manque. Premier passage `--pieces L01,R03`, usage
à confirmer sous les bornes ; dans une session éphémère, archiver le journal
`.qualification-vertex` sans secret et le remettre avant toute reprise.
Devise de facturation et taxes du compte à confirmer par le responsable.
L5, Q.A et M.C restent ouverts ; aucune fusion ni déploiement par ce lot.

### Finalisation L6, L7, L9 et vérification L5 — 15/10/2026, S.180

Instruction du responsable : finaliser les cinq lots restants, le
développement se faisant en parallèle avec un autre outil, Claude Code
gardant la main. Base `552312f` (#289 fusionnée) ; PR #290 à #292, Dependabot seulement,
porte verte, relues et non reprises par le lot.
Lire [le suivi du lot](docs/revue/lot-l6-l9-2026-10-15.md).
`npm run test:parcours` (six profils, banc `--parcours`, relais HTTPS pour
l'application **et** le stockage présigné) rejoue les parcours authentifiés
de la matrice ; il est dans la porte commune après `test:photos`. Préconditions
explicites limitées au candidat synthétique : lettre facultative, dossier prêt.
Deux défauts corrigés avec tests : l'éditeur suit la version produite ; le
dénominateur du compteur d'analyses compte les octrois, jamais un rendu.
B-07 ne déborde plus à 390 px (navigation empilée sous `md`, métriques sur
deux colonnes sous `lg`, export pleine largeur sous `sm`) ; le back-office
reste conçu pour le bureau. L5 : `gemini-3.8-flash` existe en GA, deux pages
officielles divergent sur `europe-west1`, tarif non lu officiellement ; région
et tarif à confirmer par le responsable avant tout appel, aucune substitution.
Audit : exception `deepmerge-ts` maintenue, quatre modérées tenues par `minio`
8.0.7, dernière version. Restent au responsable : L5 réel, lecteur d'écran et
signature L6, diagnostics/sauvegardes L7 sur le VPS, L8 entier, Q.A et M.C.
Le lot n'a rien fusionné ni déployé. Le 15/10 au soir, sur instruction du
responsable, Claude Code a fusionné #293 (`a4ccc39`) puis #291, #292 et #290
(`29e9f20`), chacune après sa porte complète rejouée sur la nouvelle base ;
le pipeline de déploiement de `main` a suivi de lui-même, comme à chaque
poussée : `29e9f20` en service sur le VPS à 21 h 26 UTC, `clamav` prêt en
35 s avec sa nouvelle empreinte ; puis une relance manuelle, hors Claude
Code, a redéployé l'état intermédiaire `07c29cb` à 21 h 56 UTC, en retrait
de #290 tant que `main` n'est pas redéployée. Lire le relevé des fusions à
la fin du suivi du lot.
Ces fusions ne lèvent aucun préalable.

### Photographies publiques — validation du 15/10/2026, S.179

Le responsable a validé les huit familles publiques, les cinq scènes et les
placements mobile/bureau, puis demandé l'implémentation et tous les tests.
Base `de85961` (#288 fusionnée), code et décisions Claude relus.
Lire [le catalogue et les règles de photographie](docs/photographies.md).
Accueil : simulateur à gauche, photo à droite sur bureau ; titre/champs/bouton
avant la photo sur mobile. S.164 et les réponses de session restent inchangés.
Bibliothèque locale `src/lib/photographies.ts` : associations explicites
pays/slug, aucun tiers, upload éditorial ou appel IA. Slug sans image : texte
seul ; guide retiré ou règle non publiée : gardes existantes avant tout rendu.
Le corps éditorial P.C reste fermé aux images/URLs libres. Les photographies
générées ne représentent ni clients, ni équipe, ni consultants réels.
Paiement, dossier et administration gardent leurs SVG/pictogrammes.
`npm run test:photos` lance la vraie app/worker/base jetable et six profils
Chromium/Firefox/WebKit × 390/1440. Lire les résultats et limites dans
[le suivi d'implémentation](docs/revue/implementation-photos-2026-10-15.md).
Ce chantier ne ferme pas les critères restants de L5/L6 et ne vaut pas déploiement.

### Revue complète du 11/10/2026 — REV11

**S.178 / L6 — téléphone conservé et parcours candidat locaux.**
Base `f216611` / #287 fusionné ; décisions Claude relues avant correction.
Le téléphone Mobile Money était saisi mais perdu avant le POST : normalisation
internationale partagée, validation UI/API/service et persistance à la création.
Facultatif, aucun indicatif deviné ; l'inscription répétée ne modifie aucun compte.
`recette:banc -- --parcours` active seulement des réponses IA/Stripe scriptées
locales : aucun fournisseur réel, pas une preuve de qualification L5.
[Recette, preuves et reprise](docs/revue/lot-l6-2026-10-12.md).
L6 : Firefox/WebKit, refusés par la politique CDN le 12/10, sont installés par
la porte depuis S.179 et couverts par S.180 ; le lecteur d'écran humain et la
signature de la matrice restent à faire. Aucun déploiement implicite.

**S.177 / complément L5 — campagne Vertex autorisée, 5 000 XOF au total.**
Base `5ada263` / #286 fusionné ; dernière logique Claude et S.176 relus.
Décision du responsable : Gemini 3.8 Flash sur Vertex seulement, projet
`projetanatt`, région `europe-west1`, compte `immipro-vertex-ai`. Aucun autre
prestataire pour ces essais, aucun changement de production implicite.
Lire [la campagne et la reprise](docs/exploitation/qualification-vertex-l5.md).
Disponibilité/modèle exact, tarifs, limites facturées, change et frais restent
à vérifier ; ne pas substituer un autre Gemini. Exemple volontairement bloqué.
Clé à configurer par le responsable, jamais lire/copier le coffre de production.
Conserver le journal privé global `.qualification-vertex` entre tous les
passages/machines : verrou exclusif, réserve prudente synchronisée avant
réseau, deux échanges possibles couverts, arrondi supérieur, pas de rendu ni
reset automatique. Plafond insuffisant : arrêt avant OAuth/modèle. Usage
inconnue ou borne dépassée : arrêt et rapprochement ; crash/journal illisible
ne permettent pas de reprendre à zéro. Pas de baisse de réserve sans preuve.
Réserve prudente distincte de facture/coût mesuré ; hypothèses tarifaires
non vérifiées → aucun appel payant. Destination/projet/région/compte/modèle
contrôlés, manifeste et campagne cohérents ; L1–L4 et D1 conservés.
Tests HTTP/SDK synthétiques ne qualifient pas Vertex. Deux grilles humaines
pour le seul fournisseur, aucun second prestataire pour le mélange. S.99,
L5 et Q.A/M.C restent ouverts ; revue avant intégration/déploiement.


**S.176 / REV11-L5 — banc de qualification, essais réels à compléter.**
Autorisation « lot suivant » puis « L5 » ; base `0d82d23` / #284 fusionné,
aucune PR concurrente à la première relecture. Base finale `186008f` :
#285 consigne le déploiement pilote L2–L4 ; relevé Claude relu et conservé,
aucun code changé par ce relevé. S.99 et les décisions L1–L4 relus,
#280/L2 et arbitrage Claude #282 conservés. Lire
[le suivi L5](docs/revue/lot-l5-2026-10-12.md) et
[le protocole fournisseur](docs/exploitation/qualification-ia.md).
Refuser sélection vide/inconnue avant réseau, toutes les pièces présentes
avant appels, manifeste obligatoire pour fournisseur. Conserver mesure
canonique L2, inconnus NULL, vrai zéro, absence d'appel distincte ; aucun
zéro de compatibilité transformé en mesure. Dix références fixes complètent
trente pièces/dix rédactions ; témoins et avis respectent L3. Dossier unique,
identité/adresse déclarées, commit/empreintes et relevé par fonction/appel.
Simulation et HTTP local ne qualifient aucun fournisseur ; code 0 n'est pas
une qualification, prix déclaré n'est pas facture, URL n'est pas DPA/région.
Aucun fournisseur réel accessible ni appelé : modèles/tarifs actuels,
incidents distants, deux grilles humaines, DPA/conservation/résidence,
rapprochement, choix séparés et configuration déployée restent à prouver.
Ne pas marquer L5 terminé ni lever Q.A/M.C. D1, INV-1/2/6, WF-06/08/16.
Les nouveaux tests passent par check/porte commune ; attentes L1–L4 intactes.
Proposition sans fusion/déploiement. L6 seulement sur les parcours indépendants.


**S.175 / REV11-L4 — relecture exclusive par version.** Autorisation « L4 »,
main `2066230` relu avant modification : #283/L3 fusionné, arbitrage Claude
#282 et version L2 #280 conservés, aucune PR concurrente au démarrage.
Lire [le suivi L4](docs/revue/lot-l4-2026-10-11.md) et
[réservation, fournisseur et exploitation](docs/exploitation/relecture-concurrente.md).
Conserver le verrou du grand livre/FIFO : réservation durable et débit
atomiques avant réseau, une seule `EN_COURS` par version. Le second onglet
consulte sans POST payant, même à quota 1. Aucune transaction SQL pendant
l'appel. Usage L2 avant refus/publication ; contrôles d'avis L3 inchangés.
Date, remarques, débit soldé et fin du jeton dans la même transaction ;
propriété/échéance/version courante vérifiées dans l'écriture. Une réponse
ancienne/expirée ne publie pas, ne touche pas au débit de la reprise ; une
version remplacée rend le débit encore dû (A-2). Reprise horaire S.153 et
reprise explicite après échéance ferment le jeton avec son rendu unique.
Migration additive avant app/worker, drainage des anciens processus ; aucun
backfill de réservations anciennes sans preuve, aucun grand livre effacé.
Conserver DIA-07 inchangé, `smoke:relecture-exclusive`, L2/L3 et diagnostics
IA dans la porte commune. Pas de garantie d'appel fournisseur unique après
arrêt brutal et reprise : ne pas inventer les jetons perdus. D1, INV-1/2/6,
WF-08/RG-08.10, R-04/B-07. Proposition sans fusion/déploiement ni levée Q.A/M.C.
Prochain lot : L5, qualification réelle des fournisseurs ; mobile B-07 reste L7.

**S.174 / REV11-L3 — validité des avis.** Autorisation « L3 », base
`3d985f8` : L2 #280 fusionné, arbitrage Claude #282 conservé ; les règles
de #280 font foi, ne pas réintroduire la version #281.
Lire [le suivi L3](docs/revue/lot-l3-2026-10-11.md) et
[le contrat des avis](docs/exploitation/avis-ia.md).
Politique : une seule remarque invalide refuse tout l'avis, même liste
mixte ; aucune troncature au-delà de huit. Une vraie liste vide est valide.
Genres produits uniquement, titres/corps et deux sources/valeurs d'une
incohérence non blancs, autres genres sans écarts. Vocabulaire commun sur
tous les champs affichés. Deux adaptateurs + garde de publication dans
la route ; motif candidat `avis_mal_forme`, formulation refusée conservée.
Usage L2 enregistré avant refus, aucune date ni remarque publiée,
réservation rendue une fois et aucun rejeu automatique pour ce motif.
Ne pas requalifier les avis historiques sans réponse source. Conserver
DIA-05/CTRL-02 et `smoke:avis-ia` dans la porte commune. D1, INV-1/2/6,
WF-08/RG-08.4/08.9. DIA-07/concurrence reste L4 ; mobile B-07 reste L7.
Proposition sans fusion/déploiement ni levée Q.A/M.C. Prochain lot : L4.

**S.173 / REV11-L2 — mesure des usages.** Autorisation « L2 », main
`47b39b0` relu : S.171/S.172 et #278 intégrés, aucune PR concurrente au
démarrage. Base finale `16636d4` : #279 conserve le relevé Claude du
déploiement pilote L1 ; aucun changement de code par ce relevé. Lire [le suivi L2](docs/revue/lot-l2-2026-10-11.md) et
[la procédure de mesure](docs/exploitation/mesure-ia.md).
Politique de publication retenue : réponse reçue sans mesure complète
valide → aucune publication automatique, revue humaine en extraction,
aucun texte/avis daté en rédaction ; quota réellement dû rendu, sans
relance automatique pour cette cause. D1 reste en analyses.
Conserver le validateur pur et les états `CONNUE`, `PARTIELLE`, `INCONNUE`,
`INVALIDE` ; inconnus en `NULL`, vrai zéro enregistré, mesure conservée
avant validation du contenu et après interruption du flux. Ne pas
réécrire les états nuls historiques. B-07 signale le rapprochement et
son export distingue les inconnus. Migration avant app/worker ;
`smoke:usages-ia` dans la porte, diagnostic en lecture seule dans l'image.
DIA-01/02/03 passent ; DIA-05 reste L3, DIA-07 reste L4. Aucune attente
historique des tests de transport Claude n'est assouplie. Mobile B-07
390 px : débordement à reprendre en L7. Proposition L2 sans fusion,
déploiement ni levée Q.A/M.C. Prochain lot : L3.

**S.172 / complément REV11-L1, PR #277.** Claude a ouvert #276 / S.171
pendant le travail L1. Cette proposition est désormais basée sur sa branche
`claude/elegant-dijkstra-86egeb`, sans remplacer son lot ou son arbitrage.
Conserver `AI_OPENAI_ORIGINE_AUTORISEE` : l'origine des pièces compatibles
doit être celle explicitement autorisée ; le banc la neutralise.
Le complément ajoute la suppression du corps/en-têtes 3xx avant le SDK,
les logs SDK coupés et les preuves worker/quota/rejeu/rendus C-08/B-05.
Voir [suivi L1](docs/revue/lot-l1-2026-10-11.md) et
[destination IA](docs/exploitation/destination-ia.md). L'origine est une
garde automatique, mais ne prouve pas société, région ou DPA. Le manifeste
complémentaire reste une comparaison manuelle pour L5. DIA-04/06 passent ;
DIA-01/02/03/05 et DIA-07 restent à corriger. D1 reste en analyses.
Prochain lot L2, sans inventer de mesures historiques. S.171 et S.172 sont
des propositions distinctes ; aucun déploiement ou préalable Q.A/M.C
n'est attesté ici.

**Démarrage des corrections, S.170 / REV11-L0.** Le responsable a demandé le
11/10 de commencer en dix lots prioritaires. Lire le
[suivi L0](docs/revue/lot-l0-2026-10-11.md) et ses preuves. Cette proposition
reprend main `d4fb08c` (#273 et #274 fusionnées), conserve Prisma 7 et pg-boss 12.
Elle isole l'environnement du banc, contrôle son propre démarrage et arrête
ses enfants/services après échec. `smoke:recette` rejoint la porte commune.
DIA-06 passe ; DIA-01 à DIA-05 et DIA-07 restent rouges, sans attentes assouplies.
Le 503 de paiement attendu est toléré seulement par le banc ; la santé de
production reste inchangée. Le script `recette-documentaire.py` rejoue une
nouvelle version sur un banc neuf puis vérifie le quota et la décision humaine.
S.170 est fusionné (PR #275) ; déploiement et lancement restent des états
distincts.

**S.171 / REV11-L1, destination des documents.** Aucune redirection n'est
suivie (compatible, jeton Google, client Anthropic) : une 3xx devient
`non_configure`. Arbitrage du 11/10 : l'autorisation des pièces chez un
fournisseur compatible désigne l'origine validée (`AI_OPENAI_ORIGINE_AUTORISEE`,
égale à celle de `AI_OPENAI_URL`). Ne pas rouvrir ce choix. Poursuivre par
L2, après relecture de main et du registre.

Lire la [revue complète](docs/revue/revue-complete-2026-10-11.md), le
[chantier](docs/revue/chantier-complet-2026-10-11.md) et la
[documentation IA/workflows](docs/IA-workflows.md) après les décisions du
registre. Base initiale : `bbf1500` / S.168 ; base finale : `ec32f65` / S.169.
S.167 / PR #268 et S.169 / PR #272 (Prisma 7) sont fusionnées.
Conserver leur code, le client Prisma et ses outils. Aucun chantier concurrent
de dépendances ne doit remplacer les corrections fonctionnelles proposées.

REV11 apporte une revue, des diagnostics et un plan avant intégration ;
elle ne corrige pas les cinq groupes d'anomalies IA reproduits. Les
diagnostics manuels `scripts/recette/diagnostic-ia.mts` et
`diagnostic-relecture.mts` expriment les résultats voulus et sont encore
rouges. Les faire passer par une correction puis les intégrer à la porte
du lot concerné ; ne pas modifier leurs attentes pour accepter le défaut.

Conserver D1 : quota en **analyses**, jetons pour consommation et marge.
Une mesure inconnue n'est pas une consommation nulle. Un parseur JSON ne
prouve pas la vérité des champs extraits. Vérifier destination des octets,
validité d'un avis et revendication de la relecture par version, au-delà
du verrou du grand livre. Le banc sans fournisseur doit aussi neutraliser
Vertex et vérifier son propre démarrage (REV-BANC-01) ; les simulations
ne prouvent ni DPA, ni modèle réel, ni paiement.

Les lots REV11-L0 à L9 sont un ordre de travail proposé, pas des numéros
S.xxx réservés. Ne marquer un préalable levé qu'avec sa preuve réelle ;
les règles Q.A/M.C et les reports V2 restent inchangés.

L'autorisation initiale RF-0 (09/10) portait sur les documents ; sa PR #244
est fusionnée. Claude Code a ensuite réalisé les lots jusqu'à S.166.
A-1 et A-3 sont tranchés en S.146, A-2 en S.147 : relire leurs décisions
au registre, sans redemander des choix déjà rendus.

Le 10/10, le responsable a demandé de revoir les travaux récents, puis de
corriger les bugs front et backend et d'actualiser les documents. Cette
instruction autorise le lot complémentaire RC / S.167 décrit dans la
[revue du 10/10](docs/revue/revue-complementaire-2026-10-10.md).
Les autorisations et décisions déjà consignées restent acquises.

Ordre de lecture : ce fichier, [DOC-11](docs/DOC-11-workflows.md),
[DOC-12](docs/DOC-12-prototype.md), les dernières décisions du
[registre](docs/prototype/ECARTS-A-ARBITRER.md), le
[plan historique](docs/revue/plan-de-traitement-2026-10-07.md), puis la
[revue fonctionnelle](docs/revue/revue-fonctionnelle-2026-10-09.md) et le
[chantier RF](docs/revue/chantier-fonctionnel-2026-10-09.md), puis la
[revue complémentaire](docs/revue/revue-complementaire-2026-10-10.md).

Base du lot 0 : main dd2b58f, S.125 à S.144 intégrés. Claude Code a livré
S.142 (Stripe-Version et dépendances SMTP, PR #241), S.143 (ESLint plat,
PR #242) et S.144 (Next 16, PR #243). Relire main et les PR ouvertes avant
chaque lot ; conserver ces changements et leurs décisions.
Base initiale de la revue du 10/10 : main 065bde4/S.165. La PR #267/S.166
(pg-boss 11 et transfert), initialement en brouillon, a été fusionnée
pendant la validation. Base finale de RC/S.167 : main 9ade7ea/S.166 ;
conserver le schéma neuf, le transfert et les preuves de ce lot.
Les identifiants
RF ne réservent aucun numéro S.xxx : attribuer celui-ci au démarrage d'un
lot applicatif, après vérification du registre et du travail en cours.

Trois preuves distinctes : code implémenté, parcours éprouvé, préalable de
lancement levé. Une PR ouverte reste proposée ; une fusion ne démontre ni
recette ni déploiement. Un contrôle non exécuté reste « non vérifié ».

Pour chaque lot applicatif autorisé :

- une PR, une entrée de suivi, un rattachement WF/RG/écran et les écarts restants ;
- reproduction du comportement, puis test du résultat voulu ; courses et
  interruptions éprouvées sur une base jetable ;
- conserver FON-01 à FON-04, E5 et C-05/M11 corrigés en S.146 à S.148
  et S.155 ; ne les rouvrir qu’avec une nouvelle reproduction ;
- rattacher un signalement à l’identité de la lecture affichée ; un
  champ de même nom ne prouve pas que la lecture est la même ;
- rattacher une réponse asynchrone B-05 à sa demande et sa pièce ;
  conserver la saisie suivante après une décision tardive ;
- ne rendre que le débit réel encore dû : le grand livre fait foi,
  et décision, rendu, avis et audit tiennent dans la même transaction ;
- garder l'historique des anciennes pièces ; empêcher ses effets sur la
  pièce courante ; partager la règle de reprise gratuite et respecter les
  états figés lors d'un arbitrage ;
- diagnostiquer les données antérieures sans réécrire les règles figées,
  le journal ou les pièces comptables ; attribuer et tracer les traitements ;
- conserver les reports V2 de DOC-11 §0 et les huit invariants ci-dessus ;
- Q.A commande l'ouverture publique, M.C l'encaissement réel ; leur levée
  exige les validations et preuves prévues, au-delà de la présence du code.

Appliquer la porte de qualité de `.github/workflows/validation.yml` et
les critères du chantier : verrou, check, audit, build, schéma, migrations,
garde-fous et fumées concernés ; image si les artefacts ou le déploiement
changent. Documenter les résultats dans le lot. RF-0 ne modifie aucun code,
schéma, drapeau commercial ou service ; sa validation ne certifie pas la V1.
