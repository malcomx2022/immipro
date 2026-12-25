import { usageARapprocher } from "@/domain/ia/usage";
import { db } from "@/lib/db";
import { resumeDuSignalement } from "@/domain/dossiers/signalement";
import type { Prisma, Transaction } from "@prisma/client";
import { ecartOuvert } from "@/domain/backoffice/ecart";
import { etapeDe, sommeARendre, type DetteFedaPay } from "@/domain/paiement/remboursement";
import { depuisMineur, prixPayeMineur } from "@/domain/facturation/montants";
import {
  acteurLisible,
  compteDeLActeur,
  origineDe,
  type IdentiteDUnCompte,
} from "@/domain/backoffice/acteur";
import { echec } from "@/server/http/echecs";
import { payload } from "@/server/acces/regles";
import { versionDe } from "@/server/regles/edition";
import { conditionsAffichees, estEnVigueur, estUnBrouillon } from "@/domain/backoffice/regle";
import { editorialDe, EDITORIAL } from "@/lib/contenu/destinations";
import {
  HORIZON_VEILLE_JOURS,
  finsSansRelais,
  type FinSansRelais,
  type FicheSuivie,
  type Collecte,
  type StatutFiche,
} from "@/domain/backoffice/veille";
import {
  PAGE_COMPTES,
  motsDeRecherche,
  type Compte,
  type EtendueDesComptes,
  type StatutCompte,
} from "@/domain/backoffice/comptes";
import type {
  Paiement,
  EtatOperateur,
  EtatRapprochement,
} from "@/domain/backoffice/reconciliation";
import {
  PAGE_JOURNAL,
  type CategorieAudit,
  type EcritureAudit,
  type VueDuJournal,
} from "@/domain/backoffice/audit";
import type { PieceEnEchec } from "@/domain/backoffice/revue";
import type { ConsultantAdministre } from "@/domain/backoffice/consultants";
import { aReconcilier, DELAI_RECONCILIATION_MINUTES } from "@/server/paiement/cycle";
import { PACKS, getPack } from "@/domain/payments/pricing";
import {
  fournisseurDeLUsage,
  tarifDu,
  type CodeFournisseur,
  type ConsommationDuFournisseur,
} from "@/domain/ia/fournisseurs";
import { packEffectif, type AchatCouvrant, type PackEffectif } from "@/domain/payments/droits";
import { achatDepuisLeCode } from "@/domain/payments/achat";
import {
  coutMicrosDesJetons,
  partDuQuotaIA,
  type Journee,
  type TarifIA,
} from "@/domain/backoffice/couts";
import { moyenDe } from "@/domain/paiement/recu";
import { bornesDesJoursCivils, jourCivil } from "@/domain/format/fuseau";
import { jourUtc } from "@/domain/rules/programmation";
import type { AppelIA } from "@/domain/backoffice/appels-ia";
import { depuisDateCivile } from "@/domain/dossiers/depot";

/**
 * Lecture du back-office — B-01 à B-07, WF-14 à WF-16.
 *
 * INV-4 vu de ce côté : les règles de source secondaire **sont** visibles
 * ici, avec leur marque. L'invariant dit qu'elles ne sont jamais montrées à
 * l'utilisateur, pas qu'on les cache au veilleur — c'est lui qui doit savoir
 * qu'une source secondaire attend d'être remplacée.
 */

const iso = (d: Date) => d.toISOString().slice(0, 10);

const STATUT_FICHE: Record<string, StatutFiche> = {
  PUBLISHED: "PUBLIE",
  DRAFT: "BROUILLON",
  ARCHIVED: "ARCHIVE",
};

/**
 * File de veille — B-01. L'horizon vient du domaine, qui le dit aussi à
 * l'écran : l'état vide annonce quand une fiche y entrera, et les deux
 * doivent lire le même nombre.
 */
export async function fichesSuivies(aujourdhui = new Date()): Promise<FicheSuivie[]> {
  const horizon = new Date(aujourdhui);
  horizon.setUTCDate(horizon.getUTCDate() + HORIZON_VEILLE_JOURS);

  const regles = await db.visaRule.findMany({
    where: { status: { in: ["PUBLISHED", "DRAFT"] }, nextReviewAt: { lte: horizon } },
    orderBy: { nextReviewAt: "asc" },
  });

  /*
    Le dernier relevé **abouti** de chaque source — S.250. La lecture
    prenait le dernier relevé portant un écart, quel que soit ce qui
    l'avait suivi : un « À jour » consigné après l'arbitrage laissait
    l'écart d'avant affiché en B-01, sur une fiche que le veilleur venait
    de déclarer conforme. Une source restée injoignable ne dit rien de
    l'écart : elle ne le ferme pas, et n'est donc pas lue ici.
  */
  const derniers = await db.sourceCheck.findMany({
    where: { sourceUrl: { in: [...new Set(regles.map((r) => r.sourceUrl))] }, reachable: true },
    orderBy: { checkedAt: "desc" },
    distinct: ["sourceUrl"],
  });

  return regles.map((r) => {
    const edito = editorialDe(r.countryCode, r.visaType);
    const ecart = derniers.find((s) => s.sourceUrl === r.sourceUrl)?.difference;
    return {
      id: r.id,
      code: r.countryCode,
      pays: edito?.pays ?? r.countryCode,
      procedure: libelleProcedure(r),
      niveauSource: r.sourceTier,
      source: hote(r.sourceUrl),
      verifieeLe: iso(r.verifiedAt),
      relectureLe: iso(r.nextReviewAt),
      version: r.version,
      statut: STATUT_FICHE[r.status] ?? "BROUILLON",
      ...(ecart ? { ecart } : {}),
    };
  });
}

/**
 * Fins prévues sans relais — B-01, C-13.
 *
 * Toutes les versions des procédures qui en portent une en vigueur avec
 * une fin prévue : le domaine a besoin des suivantes pour savoir si un
 * successeur est déjà en vigueur ou si un brouillon attend. Le référentiel
 * compte quelques dizaines de lignes ; la requête ne lit que ce qu'il faut.
 */
export async function finsPrevuesSansRelais(maintenant = new Date()): Promise<FinSansRelais[]> {
  const concernees = await db.visaRule.findMany({
    where: { effectiveTo: { not: null }, publishedAt: { not: null }, status: { not: "ARCHIVED" } },
    select: { countryCode: true, visaType: true },
  });
  if (concernees.length === 0) return [];
  const versions = await db.visaRule.findMany({
    where: { OR: concernees.map((c) => ({ countryCode: c.countryCode, visaType: c.visaType })) },
    orderBy: [{ countryCode: "asc" }, { visaType: "asc" }, { version: "asc" }],
  });
  return finsSansRelais(
    versions.map((r) => ({
      id: r.id,
      code: r.countryCode,
      procedure: `${r.countryCode}:${r.visaType}`,
      pays: editorialDe(r.countryCode, r.visaType)?.pays ?? r.countryCode,
      libelle: libelleProcedure(r),
      version: r.version,
      statut: r.status,
      publieeLe: r.publishedAt ? r.publishedAt.toISOString() : null,
      finPrevue: r.effectiveTo ? iso(r.effectiveTo) : null,
      programmeeLe: r.publicationPrevueLe ? iso(r.publicationPrevueLe) : null,
    })),
    jourCivil(maintenant),
  );
}

/**
 * Le libellé de la procédure vient du payload et non du code technique :
 * « etudes_mvv_vvr » ne se lit pas, « Séjour pour études (MVV + VVR) » si.
 */
function libelleProcedure(regle: { rules: unknown; visaType: string }): string {
  try {
    return payload(regle as never).libelle;
  } catch {
    return regle.visaType.replace(/_/gu, " ");
  }
}

const hote = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./u, "");
  } catch {
    return url;
  }
};

/**
 * État des relevés de sources — B-01.
 *
 * Une source muette ne vaut pas un changement de règle : l'échec est
 * enregistré et rien n'est dépublié (RG-14.3). C'est ce qui permet
 * d'annoncer « 13 sources sur 14 » avec un compte exact plutôt qu'une
 * « collecte partielle » invérifiable.
 *
 * ── Le compte portait sur les lignes, pas sur les sources ───────────
 *
 * Il retenait tous les relevés du **jour du dernier**, et comptait
 * `duJour.length` comme un nombre de sources. Trois relevés sur une même
 * adresse se lisaient donc « 3 sources relevées ». Et la source muette
 * était *n'importe quelle* ligne en échec de cette journée, même si un
 * relevé plus récent avait joint la source depuis : l'écran gardait son
 * bandeau d'incident après la réparation.
 *
 * Rien ne le montrait tant que seule la graine de démonstration écrivait —
 * une ligne par source, toutes au même instant. Le premier relevé réel l'a
 * dit, et c'est la fumée de publication qui l'a trouvé.
 *
 * **Le dernier relevé de chaque source décide.** La fenêtre du jour est
 * partie avec : un relevé est le geste du veilleur, et il ne relit pas
 * quatorze sources dans la même journée — les fermer à minuit aurait
 * annoncé « 1 source relevée » le lendemain d'un relevé unique.
 */
export async function collecte(): Promise<Collecte | null> {
  /*
    `distinct` avec l'ordre décroissant rend la ligne la plus récente de
    chaque adresse, et rien de plus : borné par le nombre de sources, et
    non par le nombre de relevés jamais écrits.
  */
  const etats = await db.sourceCheck.findMany({
    distinct: ["sourceUrl"],
    orderBy: { checkedAt: "desc" },
  });
  const derniere = etats[0];
  if (!derniere) return null;

  const muette = etats.find((s) => !s.reachable);

  let injoignable: Collecte["injoignable"];
  if (muette) {
    const derniereReussite = await db.sourceCheck.findFirst({
      where: { sourceUrl: muette.sourceUrl, reachable: true },
      orderBy: { checkedAt: "desc" },
    });
    injoignable = {
      source: hote(muette.sourceUrl),
      derniereReussite: derniereReussite ? iso(derniereReussite.checkedAt) : "jamais",
      tentatives: muette.attempts,
    };
  }

  return {
    sources: etats.length,
    relevees: etats.filter((s) => s.reachable).length,
    faiteLe: derniere.checkedAt.toISOString(),
    ...(injoignable ? { injoignable } : {}),
  };
}

/**
 * Les comptes qui attendent un geste de l'opérateur : une suppression
 * demandée (RG-10.4, échéance réglementaire) ou une correction de dépôt en
 * attente (S.90). Ce sont eux que la page ne doit jamais perdre.
 */
const ATTEND_UN_GESTE = {
  OR: [
    { deletionRequestedAt: { not: null } },
    { applications: { some: { correctionsDeDepot: { some: { status: "EN_ATTENTE" as const } } } } },
  ],
};

/** Une seule forme de ligne pour les trois requêtes de B-03. */
const lignesDeComptes = (demande: {
  where: Prisma.UserWhereInput;
  orderBy: Prisma.UserOrderByWithRelationInput;
  take?: number;
}) =>
  db.user.findMany({
    ...demande,
    include: {
      consents: { where: { revokedAt: null, granted: true } },
      secondFacteur: { select: { activeLe: true } },
      applications: {
        include: {
          credits: { include: { transaction: { select: SELECTION_COUVRANTE } } },
          transactions: { where: { status: "CONFIRMEE" }, orderBy: { confirmedAt: "asc" } },
          visaRule: { select: { countryCode: true, visaType: true } },
          correctionsDeDepot: { where: { status: "EN_ATTENTE" }, take: 1 },
        },
      },
    },
  });

/**
 * Comptes — B-03, WF-15.
 *
 * ── La page ne perd plus personne — R-1, S.235 ───────────────────────
 *
 * La lecture rendait les cinquante comptes les plus récents, et l'écran
 * cherchait dans ces cinquante-là. Au cinquante-et-unième inscrit, un
 * compte plus ancien ne se suspendait plus, et sa suppression demandée
 * comme sa demande de correction de dépôt sortaient de l'écran sans que
 * rien le dise.
 *
 * Sans recherche : la page des plus récents **et** tous les comptes qui
 * attendent un geste, quel que soit leur âge, en tête de liste.
 *
 * Avec recherche : tous les comptes sont interrogés, sur le prénom, le nom
 * et l'adresse ; chaque mot doit se lire dans l'un des trois (les mots du
 * domaine, que l'écran relit pareil). Une page de plus un, pour que
 * l'appelant sache dire qu'il en reste.
 */
export async function comptes(recherche?: string): Promise<Compte[]> {
  const mots = recherche ? motsDeRecherche(recherche) : [];
  // Un compte anonymisé n'est plus un compte : plus de nom, plus
  // d'adresse, personne à suspendre ni à rétablir (RG-10.4).
  const vivants = { deletedAt: null };

  if (mots.length > 0) {
    const trouves = await lignesDeComptes({
      where: {
        ...vivants,
        AND: mots.map((mot) => ({
          OR: [
            { email: { contains: mot, mode: "insensitive" as const } },
            { firstName: { contains: mot, mode: "insensitive" as const } },
            { lastName: { contains: mot, mode: "insensitive" as const } },
          ],
        })),
      },
      orderBy: { createdAt: "desc" },
      take: PAGE_COMPTES + 1,
    });
    return trouves.map(compteDepuisLaLigne);
  }

  const [attendus, recents] = await Promise.all([
    lignesDeComptes({
      where: { ...vivants, ...ATTEND_UN_GESTE },
      orderBy: { createdAt: "asc" },
    }),
    lignesDeComptes({ where: vivants, orderBy: { createdAt: "desc" }, take: PAGE_COMPTES }),
  ]);
  /*
    Les récents d'abord, dans leur ordre ; puis les demandes plus anciennes
    qu'ils ne contiennent pas. Un compte présent des deux côtés n'est rendu
    qu'une fois.
  */
  const vus = new Set(recents.map((u) => u.id));
  return [...recents, ...attendus.filter((u) => !vus.has(u.id))].map(compteDepuisLaLigne);
}

/**
 * Ce que la base compte — R-1, S.235. L'en-tête de B-03 lisait la longueur
 * de la page : « 50 comptes » pour toujours.
 */
export async function etendueDesComptes(): Promise<EtendueDesComptes> {
  const vivants = { deletedAt: null };
  const [inscrits, dossiers, suppressions, corrections] = await Promise.all([
    db.user.count({ where: vivants }),
    db.application.count({ where: { user: vivants } }),
    db.user.count({ where: { ...vivants, deletionRequestedAt: { not: null } } }),
    db.user.count({
      where: {
        ...vivants,
        applications: { some: { correctionsDeDepot: { some: { status: "EN_ATTENTE" } } } },
      },
    }),
  ]);
  return { inscrits, dossiers, suppressions, corrections };
}

type LigneDeCompte = Awaited<ReturnType<typeof lignesDeComptes>>[number];

function compteDepuisLaLigne(u: LigneDeCompte): Compte {
  const credits = u.applications.flatMap((a) => a.credits);
  const octroyees = credits.filter((c) => c.delta > 0).reduce((n, c) => n + c.delta, 0);
  const solde = credits.reduce((n, c) => n + c.delta, 0);
  /*
    Le pack effectif, et non la première transaction confirmée (S.92) :
    après un passage à Dossier, celle-ci était l'Essentiel d'origine, et
    une recharge payée en premier affichait « aucun ». Sur plusieurs
    dossiers, le plus complet.
  */
  const rang = (code: string) => PACKS.findIndex((p) => p.code === code);
  const effectif = u.applications
    .map((a) => packEffectif(achatsCouvrants(a.credits)))
    .filter((p): p is PackEffectif => p !== null)
    .sort((a, b) => rang(b.code) - rang(a.code))[0];
  const pack = effectif ? getPack(effectif.code) : undefined;

  return {
    id: u.id,
    nom: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email,
    email: u.email,
    inscritLe: iso(u.createdAt),
    dossiers: u.applications.length,
    pack: pack?.libelle ?? "aucun",
    consentements: u.consents.map((c) => c.kind),
    analysesUtilisees: octroyees - solde,
    analysesTotal: octroyees,
    statut: statutDuCompte(u),
    role: u.role,
    secondFacteur: Boolean(u.secondFacteur?.activeLe),
    depots: u.applications.flatMap((a) =>
      a.depositedOn && a.submittedAt
        ? [
            {
              dossierId: a.id,
              destination:
                (a.visaRule && editorialDe(a.visaRule.countryCode, a.visaRule.visaType)?.pays) ??
                a.visaRule?.countryCode ??
                "Dossier",
              deposeLe: depuisDateCivile(a.depositedOn),
              declareLe: a.submittedAt.toISOString(),
              demande: a.correctionsDeDepot[0]
                ? {
                    id: a.correctionsDeDepot[0].id,
                    deposeLe: depuisDateCivile(a.correctionsDeDepot[0].requestedDate),
                    explication: a.correctionsDeDepot[0].explanation,
                    demandeeLe: a.correctionsDeDepot[0].createdAt.toISOString(),
                  }
                : null,
            },
          ]
        : [],
    ),
  };
}

/**
 * L'ordre des cas est l'ordre d'urgence pour l'opérateur, pas celui des
 * colonnes. Une suppression demandée passe devant une suspension : elle a
 * une échéance réglementaire, et un compte resté dans cet état est une
 * promesse non tenue au candidat (RG-10.4).
 *
 * Un compte anonymisé n'apparaît plus : il n'y a plus personne à administrer,
 * et le lister rappellerait une identité que la suppression vient d'effacer.
 */
const statutDuCompte = (u: {
  suspendedAt: Date | null;
  emailVerified: Date | null;
  deletionRequestedAt: Date | null;
}): StatutCompte =>
  u.deletionRequestedAt
    ? "SUPPRESSION_DEMANDEE"
    : u.suspendedAt
      ? "SUSPENDU"
      : u.emailVerified
        ? "ACTIF"
        : "EMAIL_NON_VERIFIE";

/**
 * Paiements — B-04.
 *
 * L'état de rapprochement n'est pas l'état du paiement : un silence de
 * l'opérateur laisse une transaction confirmée non rapprochée, et aucun
 * paiement n'est accusé sur l'absence de réponse d'un tiers.
 */
export async function paiements(jourIso: string, maintenant = new Date()): Promise<Paiement[]> {
  /*
    Les transactions **de la journée**, et elles seules — 24/09/2026.

    Le lecteur rendait les cent dernières, toutes dates confondues, sous un
    écran qui annonce « Journée du 24 septembre 2026 » et un tableau qui
    porte « Paiements de la journée ». Exécuté : trois lignes, 100 000 XOF
    affichés pour une journée qui en avait encaissé 50 000. Et l'export
    nomme son fichier d'après le jour et le journalise comme
    `grand-livre:<jour>` en appelant ce même lecteur — un livre attesté
    pour une date qu'il ne couvre pas.

    **`createdAt` et non `confirmedAt`** : le tableau liste aussi ce qui
    est en attente et ce qui a échoué, qui n'ont pas de date
    d'encaissement. Le jour d'une transaction est celui où elle existe.

    **Aucun plafond.** Un livre tronqué en silence est précisément ce que
    ce tableau doit prévenir, et une journée est bornée par l'activité
    plutôt que par une constante choisie ici.
  */
  // Minuit à Cotonou, et non minuit UTC : la journée affichée est celle
  // du fuseau d'affichage, comme l'heure de chaque ligne (S.82).
  const transactions = await db.transaction.findMany({
    where: { createdAt: bornesDesJoursCivils(jourIso, jourIso) },
    orderBy: { createdAt: "desc" },
    include: { user: { select: { email: true } } },
  });
  return enLignesDePaiement(transactions, maintenant);
}

/**
 * Les écarts encore ouverts sur une transaction **d'un jour antérieur** —
 * B-04, 05/10/2026.
 *
 * Le tableau de la journée ne liste que les transactions créées ce
 * jour-là, et c'est juste pour un livre. Mais un écart s'ouvre souvent
 * après coup : une confirmation du fournisseur qui arrive sur un paiement
 * tenu pour échoué, un second paiement sur une référence réglée la veille.
 * La transaction appartient à la veille, l'écart au présent — et il ne
 * figurait sur aucun écran : le lendemain, la ligne avait quitté le
 * tableau, et le compteur « Écarts à traiter » ne le comptait plus.
 *
 * Toutes dates confondues, jusqu'à ce que quelqu'un le referme. Les plus
 * anciens d'abord : ce sont ceux qui attendent depuis le plus longtemps.
 */
export async function ecartsAnterieurs(
  jourIso: string,
  maintenant = new Date(),
): Promise<Paiement[]> {
  const transactions = await db.transaction.findMany({
    where: {
      createdAt: { lt: bornesDesJoursCivils(jourIso, jourIso).gte },
      discrepancy: { not: null },
      discrepancyResolvedAt: null,
    },
    orderBy: { createdAt: "asc" },
    include: { user: { select: { email: true } } },
  });
  return enLignesDePaiement(transactions, maintenant);
}

async function enLignesDePaiement(
  transactions: (Transaction & { user: { email: string } })[],
  maintenant: Date,
): Promise<Paiement[]> {
  const acteurs = new Map(
    (
      await db.user.findMany({
        where: {
          id: {
            in: [
              ...new Set(
                transactions
                  .map((t) => t.discrepancyResolvedBy)
                  .filter((id): id is string => id !== null),
              ),
            ],
          },
        },
        select: { id: true, email: true },
      })
    ).map((u) => [u.id, u.email]),
  );

  return transactions.map((t) => ({
    reference: t.reference,
    compte: t.user.email,
    montant: t.amountMajor,
    devise: t.currency,
    moyen: moyenDe(t.provider),
    ...(t.providerTxId ? { transaction: t.providerTxId } : {}),
    ...(t.failureCause ? { cause: t.failureCause } : {}),
    ...(t.refundBasis ? { motifDuRemboursement: t.refundBasis } : {}),
    // Ce qui est rendu, et non ce qui a été payé : un pack entamé se
    // rembourse au prorata (RG-15.2), et le total « remboursé » de la
    // journée doit sommer ce qui est réellement reparti.
    ...(t.refundDueAt || t.status === "REMBOURSEE"
      ? { montantRembourse: montantRenduEnUnites(t) }
      : {}),
    // Une dette sans somme fixée, ni demandée, ni tranchée : c'est la revue
    // manuelle de RG-15.2 (M4). La route revérifie sous verrou.
    ...(t.refundDueAt &&
    !t.refundedAt &&
    !t.refundRequestedAt &&
    !t.refundDecidedAt &&
    t.refundAmountMinor === null &&
    t.applicationId
      ? { revueATrancher: true as const }
      : {}),
    recuLe: t.createdAt.toISOString(),
    etat: etatDuRapprochement(t, maintenant),
    // L'écart voyage avec sa résolution : refermer sans relire le constat
    // reviendrait à signer un texte qu'on n'a pas sous les yeux. Les
    // adresses sont résolues comme au journal — l'identifiant durable
    // reste en base, la lecture en tire une identité lisible.
    ...(t.discrepancy
      ? {
          ecart: {
            constat: t.discrepancy,
            ...(t.discrepancyResolvedAt &&
            t.discrepancyOutcome &&
            t.discrepancyNote &&
            t.discrepancyResolvedBy
              ? {
                  resolution: {
                    issue: t.discrepancyOutcome,
                    note: t.discrepancyNote,
                    par: acteurs.get(t.discrepancyResolvedBy) ?? t.discrepancyResolvedBy,
                    le: t.discrepancyResolvedAt.toISOString(),
                  },
                }
              : {}),
          },
        }
      : {}),
  }));
}

/**
 * La somme rendue, dans l'unité de `Transaction.amountMajor` (unités
 * entières de la grille, décimales possibles en euros) :
 * `refundAmountMinor` est en unités mineures, et nul se lit « le montant
 * payé » (RG-15.2).
 */
const montantRenduEnUnites = (t: {
  amountMajor: number;
  currency: string;
  refundAmountMinor: number | null;
}): number => depuisMineur(sommeARendre(t.refundAmountMinor, prixPayeMineur(t)), t.currency);

function etatDuRapprochement(
  t: {
    status: string;
    reconciledAt: Date | null;
    discrepancy: string | null;
    discrepancyResolvedAt: Date | null;
    createdAt: Date;
    refundDueAt: Date | null;
    refundedAt: Date | null;
  },
  maintenant: Date,
): EtatRapprochement {
  // Un écart **refermé** n'est plus un écart à traiter : le texte reste
  // pour l'historique, mais la file de travail ne doit plus le compter,
  // sinon le compteur ne redescend jamais et cesse de vouloir dire
  // quelque chose (arbitrage du 21/09/2026).
  if (ecartOuvert(t)) return "ECART";
  // K.C — avant tout le reste, parce qu'une somme à rendre prime sur un
  // rapprochement réussi : une transaction rapprochée dont on doit l'argent
  // se serait affichée « Rapproché », et personne n'aurait rendu la somme.
  // Une demande partie et non confirmée reste une obligation, pas un
  // remboursement fait : c'est le cas le plus facile à oublier, parce
  // qu'il ressemble à un succès (arbitrage du 21/09/2026).
  if (t.refundDueAt && !t.refundedAt) return "REMBOURSEMENT_DU";
  if (t.status === "CONFIRMEE") return t.reconciledAt ? "RAPPROCHE" : "EN_ATTENTE";
  // Avant M.B, `REMBOURSEE` n'était nommé nulle part ici et tombait sur la
  // dernière ligne : passé dix minutes, « Écart à traiter ».
  if (t.status === "REMBOURSEE") return "REMBOURSE";
  if (t.status === "EXPIREE") return "ECHEC_DELAI";
  if (t.status === "ECHOUEE") return "ECHEC";
  /**
   * Une transaction en attente au-delà du délai de rattrapage est un
   * écart à traiter — **tant que personne ne l'a traitée**.
   *
   * Vu en refermant un écart dans l'écran : la base portait bien l'issue,
   * la note et la date, et la ligne réaffichait « Écart à traiter » au
   * rechargement. Cette ligne-ci ne lit pas `discrepancy` du tout : elle
   * déduit l'écart de l'âge, et rouvrait donc ce que la résolution venait
   * de refermer. Le compteur n'aurait jamais pu redescendre, ce qui est
   * exactement le défaut que cet arbitrage corrige.
   *
   * Le paiement reste « en attente » — c'est vrai, il n'est pas confirmé
   * — mais il sort de la file de travail, parce qu'il a été travaillé.
   */
  const aTraiter = aReconcilier(t.createdAt, maintenant) && t.discrepancyResolvedAt === null;
  return aTraiter ? "ECART" : "EN_ATTENTE";
}

/** Au-delà, le rapprochement automatique n'a plus donné signe de vie. */
const SILENCE_MINUTES = 60;

/**
 * État de l'opérateur — B-04.
 *
 * L'état se déduit de la date du dernier rapprochement : une confirmation
 * reçue par webhook signé, ou une consultation qui a abouti dans le job de
 * réconciliation. Les deux sont la parole du fournisseur, et il n'y en a
 * pas d'autre à confronter.
 *
 * ── Une heure sans achat n'est pas une panne d'opérateur ─────────────
 *
 * La règle était « rien depuis une heure ⇒ indisponible », et elle accusait
 * un tiers sur un silence qui n'était pas le sien. Un site où personne ne
 * paie entre deux heures et sept heures du matin affichait, tous les
 * matins : « L'API Stripe ne répond plus », le total de la journée passait
 * pour impubliable et l'export partait avec l'attestation d'un incident qui
 * n'avait pas eu lieu. C'est la faute symétrique de celle que la note
 * d'origine refusait — annoncer « disponible » sans avoir interrogé
 * personne —, et la plus coûteuse des deux : elle déclenche une réaction.
 *
 * Une indisponibilité ne s'affirme donc que si quelque chose attendait
 * l'opérateur : des transactions non abouties au-delà du délai de
 * rattrapage, celles-là mêmes que le job lui soumet toutes les quinze
 * minutes. S'il n'y en a aucune, personne n'a rien demandé, et la date du
 * dernier rapprochement — affichée en clair, jour compris — dit tout ce que
 * la plateforme sait.
 */
/**
 * Les dettes FedaPay ouvertes — B-04, arbitrage S.91.
 *
 * Toutes dates confondues, et jusqu'à la notification signée : FedaPay
 * n'a pas d'API de remboursement, chaque dette de ce rail attend un geste
 * humain puis la confirmation du fournisseur. Une dette déclarée reste
 * dans la liste — « demandée » n'est pas « versée » (INV-7).
 */
export async function dettesFedaPay(): Promise<DetteFedaPay[]> {
  const dettes = await db.transaction.findMany({
    where: { provider: "FEDAPAY", refundDueAt: { not: null }, refundedAt: null },
    orderBy: { refundDueAt: "asc" },
    select: {
      reference: true,
      amountMajor: true,
      currency: true,
      refundAmountMinor: true,
      refundDueAt: true,
      refundRequestedAt: true,
      refundedAt: true,
      refundAttemptedAt: true,
      refundBasis: true,
      refundProviderRef: true,
      user: { select: { email: true } },
    },
  });
  return dettes.map((d) => ({
    reference: d.reference,
    compte: d.user.email,
    montant: d.amountMajor,
    montantARendre: montantRenduEnUnites(d),
    devise: d.currency,
    etape:
      etapeDe({
        dueAt: d.refundDueAt,
        requestedAt: d.refundRequestedAt,
        refundedAt: d.refundedAt,
      }) ?? "DECIDE",
    motif: d.refundBasis,
    initiee: d.refundAttemptedAt !== null,
    decideeLe: d.refundDueAt!.toISOString(),
    demandeeLe: d.refundRequestedAt?.toISOString() ?? null,
    referenceFournisseur: d.refundProviderRef,
  }));
}

export async function etatOperateur(maintenant = new Date()): Promise<EtatOperateur | null> {
  const dernier = await db.transaction.findFirst({
    where: { reconciledAt: { not: null } },
    orderBy: { reconciledAt: "desc" },
    select: { reconciledAt: true, provider: true },
  });
  if (!dernier?.reconciledAt) return null;

  const repondRecemment =
    maintenant.getTime() - dernier.reconciledAt.getTime() < SILENCE_MINUTES * 60 * 1000;

  /*
    Ce que le job soumet au fournisseur à chaque passe (RG-05.4). Zéro
    ligne, c'est une question qui n'a pas été posée : le silence est le
    nôtre, pas celui de l'opérateur.
  */
  const enSouffrance = repondRecemment
    ? 0
    : await db.transaction.count({
        where: {
          status: { in: ["INITIEE", "EN_ATTENTE"] },
          createdAt: {
            lt: new Date(maintenant.getTime() - DELAI_RECONCILIATION_MINUTES * 60 * 1000),
          },
        },
      });

  return {
    disponible: repondRecemment || enSouffrance === 0,
    dernierRapprochement: dernier.reconciledAt.toISOString(),
    operateur: dernier.provider === "FEDAPAY" ? "FedaPay" : "Stripe",
  };
}

/** Journal — B-06, RG-15.1. */
const CATEGORIE: Record<string, CategorieAudit> = {
  "piece.consultation": "ACCES_PIECE",
  "piece.purge": "ACCES_PIECE",
  "piece.purge.inventaire": "ACCES_PIECE",
  // Il ouvre une revue de pièce : il se range avec `revue.decision`.
  "piece.signalement": "ACCES_PIECE",
  "dossier.consultation": "ACCES_PIECE",
  // Le retrait d'un accord de partage porte sur ce qu'un tiers pouvait
  // lire : il se classe avec les accès aux pièces, pas avec le compte.
  "partage.retrait": "ACCES_PIECE",
  "compte.suspension": "COMPTE",
  "compte.retablissement": "COMPTE",
  "compte.suppression": "COMPTE",
  "compte.verification": "COMPTE",
  "compte.relance": "COMPTE",
  "compte.export": "COMPTE",
  // S.210 — les gestes du super-administrateur, et ses refus.
  "compte.role": "COMPTE",
  "compte.creation.interne": "COMPTE",
  "acces.refuse": "COMPTE",
  // S.214 — la double authentification.
  "compte.second_facteur.activation": "COMPTE",
  "compte.second_facteur.desactivation": "COMPTE",
  "compte.second_facteur.codes": "COMPTE",
  "compte.second_facteur.blocage": "COMPTE",
  "compte.second_facteur.secours": "COMPTE",
  "compte.second_facteur.reinitialisation": "COMPTE",
  "paiement.remboursement": "PAIEMENT",
  "paiement.remboursement.manuel": "PAIEMENT",
  "paiement.remboursement.tranche": "PAIEMENT",
  "paiement.reconciliation": "PAIEMENT",
  "paiement.ecart.rouvert": "PAIEMENT",
  /*
    Les pièces comptables — S.158. `facture.emission` retombait sur le
    repli « Comptes » : une facture se cherche avec les paiements.
  */
  "facture.emission": "PAIEMENT",
  "facture.certification": "PAIEMENT",
  "regle.publication": "REGLE",
  "regle.republication": "REGLE",
  "regle.releve-brouillon": "REGLE",
  "regle.publication.programmee": "REGLE",
  "regle.publication.programmation_annulee": "REGLE",
  "regle.publication.programmation_refusee": "REGLE",
  "contenu.publication": "REGLE",
  "contenu.creation": "REGLE",
  // S.101 — les textes juridiques se rangent avec les publications.
  "juridique.variables": "REGLE",
  "juridique.validation": "REGLE",
  "juridique.publication": "REGLE",
  "revue.decision": "ACCES_PIECE",
  /**
   * Les deux exports du back-office.
   *
   * Aucune des quatre catégories de WF-15 ne nomme l'administration du
   * journal lui-même : le grand livre se range avec les paiements sans
   * difficulté, l'export du journal n'a pas d'endroit juste. Il est classé
   * ici plutôt que laissé au repli — un opérateur qui filtre sur
   * « Comptes » doit au moins le voir, et un classement décidé se relit,
   * là où un classement hérité d'un `??` ne se remarque jamais.
   */
  "paiements.export": "PAIEMENT",
  "journal.export": "COMPTE",
  /**
   * L'export des appels IA (B-07) et le rapprochement lancé à la main
   * (B-04) : le premier emporte la consommation entière d'une période, il
   * se range avec l'administration comme l'export du journal ; le second
   * est un geste sur les paiements.
   */
  "couts-ia.export": "COMPTE",
  "paiement.rapprochement.manuel": "PAIEMENT",
  /**
   * B-09 — l'habilitation d'un consultant.
   *
   * Classée avec les comptes : c'est d'une personne qu'il s'agit, de son
   * droit d'apparaître et de sa suspension, exactement ce que la
   * catégorie « Comptes » recouvre déjà pour les candidats. La ranger
   * sous « Règles » l'aurait mêlée aux publications du référentiel, avec
   * lesquelles elle n'a rien à voir.
   */
  "consultant.creation": "COMPTE",
  "consultant.habiliter": "COMPTE",
  "consultant.retirer": "COMPTE",
  "consultant.suspendre": "COMPTE",
  "consultant.retablir": "COMPTE",
};

/**
 * Les écritures d'une période, sans plafond.
 *
 * `journalDeLaVue()` en prend deux cents : c'est une lecture d'écran, et deux
 * cents lignes remplissent un tableau. Un export n'a pas le même droit —
 * tronqué en silence, il serait une attestation fausse, et c'est
 * exactement ce qu'un contrôle vient chercher. Les bornes sont incluses,
 * comme celles de `filtrerAudit`.
 */
/**
 * Le plafond est dit, jamais omis.
 *
 * Un paramètre facultatif se laisse oublier, et l'oubli irait dans le sens
 * du danger : un export plafonné en silence est une attestation fausse.
 * `"aucun"` s'écrit, se lit dans la diff, et se vérifie.
 */
type Plafond = number | "aucun";

export async function journalDeLaPeriode(periode: {
  du: string;
  au: string;
}): Promise<EcritureAudit[]> {
  return lireLeJournal("aucun", {
    // Les bornes sont les minuits de Cotonou : `filtrerAudit` range chaque
    // écriture au jour qu'on lit à côté de son heure, et la requête doit
    // lire ce qu'il rangera.
    createdAt: bornesDesJoursCivils(periode.du, periode.au),
  });
}

/**
 * Les actions que des catégories recouvrent, en condition de requête.
 *
 * La catégorie n'est pas une colonne : elle se déduit de l'action, et
 * « Comptes » recueille toute action que la table ne nomme pas. Cochée,
 * elle se lit donc par exclusion des autres ; sinon par inclusion.
 */
function actionsDesCategories(categories: readonly CategorieAudit[]): {
  action?: { in: string[] } | { notIn: string[] };
} {
  if (categories.length === 0) return {};
  const nommees = (garder: (c: CategorieAudit) => boolean) =>
    Object.entries(CATEGORIE)
      .filter(([, categorie]) => garder(categorie))
      .map(([action]) => action);
  return categories.includes("COMPTE")
    ? { action: { notIn: nommees((c) => !categories.includes(c)) } }
    : { action: { in: nommees((c) => categories.includes(c)) } };
}

/**
 * La lecture d'écran — B-06, R-12.
 *
 * La page (`PAGE_JOURNAL`) est prise **dans** la période et les catégories
 * demandées, et le périmètre est compté en entier : l'écran sait ce qu'il
 * ne montre pas. Les deux cents lignes étaient auparavant les plus
 * récentes du journal, filtrées dans le navigateur.
 */
export async function journalDeLaVue(
  periode: { du: string; au: string },
  categories: readonly CategorieAudit[],
): Promise<VueDuJournal> {
  const where = {
    createdAt: bornesDesJoursCivils(periode.du, periode.au),
    ...actionsDesCategories(categories),
  };
  const [ecritures, total] = await Promise.all([
    lireLeJournal(PAGE_JOURNAL, where),
    db.auditLog.count({ where }),
  ]);
  return { ecritures, total };
}

async function lireLeJournal(
  plafond: Plafond,
  where?: Prisma.AuditLogWhereInput,
): Promise<EcritureAudit[]> {
  const lignes = await db.auditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    ...(plafond === "aucun" ? {} : { take: plafond }),
  });

  /**
   * Les identités, en une requête pour deux cents lignes.
   *
   * Un même opérateur signe la plupart des écritures d'une journée :
   * résoudre ligne par ligne ferait deux cents lectures pour trois
   * personnes. `deletedAt` est lu comme les autres colonnes — c'est lui
   * qui distingue « Compte supprimé » d'« Acteur non résolu », et les
   * confondre dirait qu'on a perdu une trace là où le compte a
   * simplement été effacé à la demande.
   */
  const comptes = [
    ...new Set(lignes.map((l) => compteDeLActeur(l.actorId)).filter((id) => id !== null)),
  ];
  const identites = new Map<string, IdentiteDUnCompte>(
    (
      await db.user.findMany({
        where: { id: { in: comptes } },
        select: { id: true, email: true, firstName: true, lastName: true, deletedAt: true },
      })
    ).map((u) => [
      u.id,
      {
        prenom: u.firstName,
        nom: u.lastName,
        email: u.email,
        supprime: u.deletedAt !== null,
      },
    ]),
  );

  return lignes.map((l) => {
    const compte = compteDeLActeur(l.actorId);
    return {
      id: l.id,
      horodatage: l.createdAt.toISOString(),
      acteur: acteurLisible(l.actorId, compte ? (identites.get(compte) ?? null) : null),
      categorie: CATEGORIE[l.action] ?? ("COMPTE" as CategorieAudit),
      action: l.action,
      objet: l.target,
      detail: l.reason,
      origine: origineDe(l.actorId),
    };
  });
}

/**
 * File de revue — B-05.
 *
 * Aucun rapprochement de vocabulaire n'est nécessaire : l'enum Prisma
 * `ReviewReason` et l'union du domaine portent les mêmes quatre noms, et le
 * test `schema-domaine` le garantit. Une table de correspondance ici
 * n'ajouterait qu'un endroit où se tromper.
 */
export async function fileDeRevue(): Promise<PieceEnEchec[]> {
  const file = await db.manualReview.findMany({
    where: { decidedAt: null },
    orderBy: { queuedAt: "asc" },
    include: {
      analysis: {
        include: {
          version: {
            include: {
              document: true,
            },
          },
        },
      },
    },
  });

  /*
    S.157 — ce que le candidat a désigné comme faux vit au journal, avec
    son signalement : la revue n'en garde que le motif.
  */
  const signalees = file.filter((r) => r.reason === "SIGNALE_PAR_LE_CANDIDAT");
  const traces = signalees.length
    ? await db.auditLog.findMany({
        where: {
          action: "piece.signalement",
          target: { in: signalees.map((r) => `document:${r.analysis.version.documentId}`) },
        },
        select: { metadata: true },
      })
    : [];
  const designes = new Map<string, string[]>();
  for (const t of traces) {
    const m = t.metadata as { analyse?: unknown; champs?: unknown } | null;
    if (typeof m?.analyse === "string" && Array.isArray(m.champs)) {
      designes.set(m.analyse, m.champs.map(String));
    }
  }

  // Un verdict ou un drapeau historique ne prouve pas qu'un quota reste à rendre.
  // Un seul relevé pour la file entière, sans requête par pièce.
  const credits = file.length
    ? await db.analysisCredit.findMany({
        where: {
          analysisId: { in: file.map((r) => r.analysisId) },
          reason: { in: ["ANALYSE", "ANALYSE_RENDUE"] },
        },
        select: { analysisId: true, delta: true },
      })
    : [];
  const debitees = new Set(credits.filter((c) => c.delta === -1).map((c) => c.analysisId));
  const rendues = new Set(credits.filter((c) => c.delta === 1).map((c) => c.analysisId));

  return file.map((r) => {
    const document = r.analysis.version.document;
    const champs = designes.get(r.analysisId);
    return {
      id: r.id,
      piece: document.label,
      dossier: document.applicationId,
      motif: r.reason,
      deposeeLe: r.queuedAt.toISOString(),
      // Trace technique : pour l'opérateur seul, jamais pour le candidat
      // (DOC-12 §16, règle 3 — l'exception assumée du message B-02).
      journal: r.analysis.engineLog ?? "Aucune trace enregistrée.",
      analyseDebitee:
        r.analysis.creditConsumed && debitees.has(r.analysisId) && !rendues.has(r.analysisId),
      signalement: champs ? resumeDuSignalement(champs) : null,
    };
  });
}

/**
 * Coûts IA — B-07, RG-16.1 et RG-16.2.
 *
 * Le coût est **recalculé ici**, depuis les jetons conservés et le tarif du
 * jour ; `AiUsage.costMicros` n'est pas lu. Deux raisons, et la seconde est
 * la plus importante :
 *
 *  - WF-16 étape 4 demande de réviser la grille tarifaire à partir des
 *    coûts réels, ce qui suppose de pouvoir repasser une grille sur une
 *    consommation déjà enregistrée ;
 *  - les lignes écrites avant qu'un tarif existe portent un zéro. Les
 *    sommer reviendrait à présenter comme gratuit ce qu'on ne savait pas
 *    encore facturer.
 *
 * Sans tarif, le coût vaut `null` d'un bout à l'autre de la chaîne — jamais
 * zéro, qui s'afficherait comme une dépense nulle face à un plafond.
 */
export interface LigneDeCout {
  dossierId: string;
  appels: number;
  appelsARapprocher: number;
  jetonsEntree: number;
  jetonsSortie: number;
  /** `null` sans tarif configuré. */
  coutMicros: number | null;
  pack: string | null;
  prixPack: number | null;
  devise: string | null;
  /** Part du prix du pack, ratio. `null` sans tarif ou sans pack payé. */
  partDuPrix: number | null;
  /** Quota de jetons du pack acheté. `null` sans pack payé. */
  quotaJetons: number | null;
  /**
   * Part du quota de jetons déjà consommée. `null` sans pack payé.
   *
   * Elle ne demande **aucun tarif** : c'est ce qui la distingue de
   * `partDuPrix`, et c'est la seule alerte disponible tant que le prix
   * du jeton n'est pas renseigné.
   */
  partDuQuota: number | null;
  /** Les fournisseurs qui ont servi ce dossier (S.94). */
  fournisseurs: readonly CodeFournisseur[];
}

/**
 * Le pack sous lequel ce dossier a été vendu — B-07.
 *
 * ── `transactions[0]` n'est pas le pack ─────────────────────────────
 *
 * La lecture prenait la **première transaction confirmée**, quelle que
 * soit sa catégorie. Un dossier s'ouvre sans rien payer, et T-05 propose
 * une consultation sur un dossier déjà ouvert : la consultation se règle
 * donc couramment **avant** le pack. `getPack("consultation")` ne rend
 * rien, et toute la ligne de coût s'éteignait.
 *
 * Constaté en exécution, sur deux dossiers consommant exactement dix fois
 * le quota de jetons du même pack :
 *
 *     pack seul          · pack essentiel · quota 120000 · part du quota 1000 %
 *     consultation avant · pack null      · quota null   · part du quota null
 *
 *     ordre de la liste (le plus alarmant d'abord) :
 *       1. pack seul
 *       2. consultation avant
 *
 * Le second n'a ni quota, ni part, ni prix — et le tri, qui lit `?? 0`,
 * le renvoie en bas. C'est exactement ce que le commentaire du tri dit
 * avoir corrigé pour le tarif manquant : « le dossier à dix fois son
 * quota pouvait finir en bas de liste ». La même chute, par l'autre
 * porte.
 *
 * ── La catégorie décide, pas la grille ──────────────────────────────
 *
 * On choisit sur la **catégorie** de l'achat, et non sur ce que la grille
 * en dit : un pack retiré de l'offre reste le pack de ce dossier, et sa
 * ligne doit le nommer avec un quota inconnu plutôt que de désigner une
 * autre transaction — ou rien.
 */
/** Ce qu'une transaction couvrante doit dire au calcul du pack effectif. */
const SELECTION_COUVRANTE = {
  id: true,
  packCode: true,
  amountMajor: true,
  currency: true,
  status: true,
  refundDueAt: true,
  sourceTransactionId: true,
} as const;

/**
 * Les achats qui couvrent un dossier, lus sur ses octrois `ACHAT_PACK`
 * confirmés — jamais une recharge, jamais une consultation (S.92).
 */
function achatsCouvrants(
  credits: readonly {
    reason: string;
    delta: number;
    transaction: {
      id: string;
      packCode: string;
      amountMajor: number;
      currency: string;
      status: string;
      refundDueAt: Date | null;
      sourceTransactionId: string | null;
    } | null;
  }[],
): AchatCouvrant[] {
  const vus = new Map<string, AchatCouvrant>();
  for (const c of credits) {
    const t = c.transaction;
    if (c.reason !== "ACHAT_PACK" || c.delta <= 0 || !t || t.status !== "CONFIRMEE") continue;
    vus.set(t.id, {
      id: t.id,
      packCode: t.packCode,
      montant: t.amountMajor,
      devise: t.currency,
      sourceTransactionId: t.sourceTransactionId,
      retiree: t.refundDueAt !== null,
    });
  }
  return [...vus.values()];
}

const leurPack = <T extends { packCode: string }>(transactions: readonly T[]): T | undefined =>
  transactions.find((t) => achatDepuisLeCode(t.packCode).type === "pack");

/**
 * Le tarif de chaque fournisseur — S.94. Un tarif unique passé ici vaut
 * pour tous (c'était la seule forme avant S.94, et les tests la gardent).
 */
export type TarifsIA = TarifIA | null | ((fournisseur: CodeFournisseur) => TarifIA | null);

const tarifDe = (tarifs: TarifsIA, fournisseur: CodeFournisseur): TarifIA | null =>
  typeof tarifs === "function" ? tarifs(fournisseur) : tarifs;

/** Mesures incomplètes et zéros historiques sans preuve ; lecture seule. */
const USAGES_A_RAPPROCHER: Prisma.AiUsageWhereInput = {
  OR: [
    { usageState: { in: ["INCONNUE", "PARTIELLE", "INVALIDE"] } },
    {
      usageState: null,
      OR: [
        { inputTokens: 0, outputTokens: 0 },
        { inputTokens: null },
        { outputTokens: null },
        { inputTokens: { lt: 0 } },
        { outputTokens: { lt: 0 } },
      ],
    },
  ],
};

export async function coutsParDossier(
  tarifs: TarifsIA = (fournisseur) => tarifDu(process.env, fournisseur),
): Promise<LigneDeCout[]> {
  /*
    Par dossier **et par fournisseur** (S.94) : un jeton n'a pas le même
    prix chez deux fournisseurs, et le coût d'un dossier servi par les
    deux est la somme de deux tarifs — ou rien, si l'un manque ou si leurs
    devises diffèrent. Une somme partielle se lirait comme un coût complet.
  */
  const [parFournisseur, incomplets] = await Promise.all([
    db.aiUsage.groupBy({
      by: ["applicationId", "provider"],
      _sum: { inputTokens: true, outputTokens: true },
      _count: { _all: true },
    }),
    db.aiUsage.groupBy({
      by: ["applicationId"],
      where: USAGES_A_RAPPROCHER,
      _count: { _all: true },
    }),
  ]);
  const usages = [
    ...parFournisseur
      .reduce(
        (dossiers, u) => {
          const cle = u.applicationId ?? "";
          const fournisseur = fournisseurDeLUsage(u.provider);
          const entree = u._sum.inputTokens ?? 0;
          const sortie = u._sum.outputTokens ?? 0;
          const tarif = tarifDe(tarifs, fournisseur);
          const cout = coutMicrosDesJetons(tarif, entree, sortie);
          const deja = dossiers.get(cle);
          const devises = new Set([...(deja?.devises ?? []), ...(tarif ? [tarif.devise] : [])]);
          dossiers.set(cle, {
            applicationId: u.applicationId,
            _sum: {
              inputTokens: (deja?._sum.inputTokens ?? 0) + entree,
              outputTokens: (deja?._sum.outputTokens ?? 0) + sortie,
            },
            _count: { _all: (deja?._count._all ?? 0) + u._count._all },
            fournisseurs: [...new Set([...(deja?.fournisseurs ?? []), fournisseur])].sort(),
            devises,
            cout:
              (deja && deja.cout === null) || cout === null || devises.size > 1
                ? null
                : (deja?.cout ?? 0) + cout,
          });
          return dossiers;
        },
        new Map<
          string,
          {
            applicationId: string | null;
            _sum: { inputTokens: number; outputTokens: number };
            _count: { _all: number };
            fournisseurs: CodeFournisseur[];
            devises: Set<string>;
            cout: number | null;
          }
        >(),
      )
      .values(),
  ];

  const dossiers = await db.application.findMany({
    where: { id: { in: usages.flatMap((u) => (u.applicationId ? [u.applicationId] : [])) } },
    include: {
      transactions: { where: { status: "CONFIRMEE" }, orderBy: { confirmedAt: "asc" } },
      credits: {
        where: { reason: "ACHAT_PACK", delta: { gt: 0 } },
        include: { transaction: { select: SELECTION_COUVRANTE } },
      },
    },
  });

  return (
    usages
      .flatMap((u) => {
        if (!u.applicationId) return [];
        const dossier = dossiers.find((d) => d.id === u.applicationId);
        /*
        Le pack effectif et le prix **réellement payé** (S.92) : après un
        passage à Dossier, Dossier, et l'Essentiel plus la différence. La
        part du prix et le quota de jetons se lisent sur lui, et non sur
        le premier achat. Sans octroi lisible — une ligne antérieure au
        grand livre —, on retombe sur le premier achat de catégorie pack,
        au prix encaissé.
      */
        const effectif = packEffectif(achatsCouvrants(dossier?.credits ?? []));
        const premier = effectif ? undefined : leurPack(dossier?.transactions ?? []);
        const code = effectif?.code ?? premier?.packCode;
        const pack = code ? getPack(code) : undefined;
        const prix = effectif?.prixPaye ?? premier?.amountMajor ?? null;
        const achat = effectif ? { currency: effectif.devise } : premier;
        const jetonsEntree = u._sum.inputTokens ?? 0;
        const jetonsSortie = u._sum.outputTokens ?? 0;
        const appelsARapprocher =
          incomplets.find((i) => i.applicationId === u.applicationId)?._count._all ?? 0;
        const coutMicros = appelsARapprocher > 0 ? null : u.cout;
        return [
          {
            dossierId: u.applicationId,
            appels: u._count._all,
            appelsARapprocher,
            jetonsEntree,
            jetonsSortie,
            coutMicros,
            pack: pack?.code ?? code ?? null,
            prixPack: prix,
            devise: achat?.currency ?? null,
            partDuPrix: prix && coutMicros !== null ? coutMicros / 1_000_000 / prix : null,
            quotaJetons: pack?.tokensIA ?? null,
            partDuQuota:
              appelsARapprocher > 0
                ? null
                : partDuQuotaIA(jetonsEntree + jetonsSortie, pack?.tokensIA ?? null),
            fournisseurs: u.fournisseurs,
          },
        ];
      })
      /*
      Le plus alarmant des deux d'abord, et non la marge seule : sans
      tarif, `partDuPrix` vaut `null` partout, et le tri se faisait alors
      sur rien — le dossier à dix fois son quota pouvait finir en bas de
      liste. Les deux ratios sont comparables, puisque les deux disent
      « part de ce que le pack a vendu ».
    */
      .sort(
        (a, b) =>
          Math.max(b.partDuPrix ?? 0, b.partDuQuota ?? 0) -
          Math.max(a.partDuPrix ?? 0, a.partDuQuota ?? 0),
      )
  );
}

/**
 * Consommation quotidienne — l'histogramme de B-07.
 *
 * En jetons, pas en argent : c'est la seule grandeur qui reste juste que le
 * tarif soit configuré ou non. Les jours sans appel ne sont pas renvoyés ;
 * c'est `serieQuotidienne` qui les remet à zéro, parce que combler un trou
 * est une décision d'affichage et qu'elle se teste sans base de données.
 */
export async function consommationParJour(depuis: Date): Promise<Journee[]> {
  const usages = await db.aiUsage.findMany({
    where: { createdAt: { gte: depuis } },
    select: { createdAt: true, inputTokens: true, outputTokens: true, usageState: true },
  });

  const parJour = new Map<string, Journee>();
  for (const u of usages) {
    const jour = jourCivil(u.createdAt);
    const cumul = parJour.get(jour) ?? { jour, jetons: 0, appels: 0 };
    cumul.jetons += Math.max(0, u.inputTokens ?? 0) + Math.max(0, u.outputTokens ?? 0);
    if (usageARapprocher(u.usageState, u.inputTokens, u.outputTokens))
      cumul.appelsARapprocher = (cumul.appelsARapprocher ?? 0) + 1;
    cumul.appels += 1;
    parJour.set(jour, cumul);
  }

  return [...parJour.values()].sort((a, b) => a.jour.localeCompare(b.jour));
}

/**
 * La consommation par fournisseur et par modèle — B-07, S.94.
 *
 * Ce qui permet de lire l'écart que le quota en jetons ne voit pas : un
 * même dossier consomme plus ou moins de jetons selon le fournisseur. Le
 * coût de chaque ligne est calculé au tarif **de son fournisseur**, ou
 * vaut `null` sans tarif — jamais celui d'un autre.
 */

export async function consommationParFournisseur(
  tarifs: TarifsIA = (fournisseur) => tarifDu(process.env, fournisseur),
): Promise<ConsommationDuFournisseur[]> {
  const [lignes, incomplets] = await Promise.all([
    db.aiUsage.groupBy({
      by: ["provider", "model"],
      _sum: { inputTokens: true, outputTokens: true },
      _count: { _all: true },
    }),
    db.aiUsage.groupBy({
      by: ["provider", "model"],
      where: USAGES_A_RAPPROCHER,
      _count: { _all: true },
    }),
  ]);
  return lignes
    .map((l) => {
      const fournisseur = fournisseurDeLUsage(l.provider);
      const tarif = tarifDe(tarifs, fournisseur);
      const appelsARapprocher =
        incomplets.find((i) => i.provider === l.provider && i.model === l.model)?._count._all ?? 0;
      const jetonsEntree = l._sum.inputTokens ?? 0;
      const jetonsSortie = l._sum.outputTokens ?? 0;
      return {
        fournisseur,
        modele: l.model,
        appels: l._count._all,
        appelsARapprocher,
        jetonsEntree,
        jetonsSortie,
        coutMicros:
          appelsARapprocher > 0 ? null : coutMicrosDesJetons(tarif, jetonsEntree, jetonsSortie),
        devise: tarif?.devise ?? null,
      };
    })
    .sort((a, b) => b.jetonsEntree + b.jetonsSortie - (a.jetonsEntree + a.jetonsSortie));
}

/**
 * Les appels IA d'une période, un par ligne, sans plafond — export de B-07.
 *
 * Comme `journalDeLaPeriode` : un export tronqué en silence serait une
 * attestation fausse, d'où l'absence de plafond — la période est bornée à
 * la demande (`obstacleALaPeriode`), pas ici. La sélection est
 * **nominativement pauvre** : ni `userId`, ni `operation`. B-07 n'en montre
 * aucun, et le fichier ne doit pas en savoir plus que l'écran.
 */
export async function appelsDeLaPeriode(periode: { du: string; au: string }): Promise<AppelIA[]> {
  const lignes = await db.aiUsage.findMany({
    where: { createdAt: bornesDesJoursCivils(periode.du, periode.au) },
    select: {
      createdAt: true,
      provider: true,
      model: true,
      usageState: true,
      inputTokens: true,
      outputTokens: true,
      applicationId: true,
    },
    orderBy: { createdAt: "asc" },
  });
  return lignes.map((l) => ({
    horodatage: l.createdAt.toISOString(),
    fournisseur: fournisseurDeLUsage(l.provider),
    modele: l.model,
    mesure: l.usageState,
    jetonsEntree: l.inputTokens,
    jetonsSortie: l.outputTokens,
    dossierId: l.applicationId,
  }));
}

/** Une règle du back-office, par identifiant — B-02. */
export async function regleDuBackOffice(id: string) {
  const regle = await db.visaRule.findUnique({ where: { id } });
  if (!regle) throw echec("introuvable");
  return regle;
}

/**
 * Édition d'une règle — B-02.
 *
 * L'écran compare une version en vigueur et un brouillon. Les deux viennent
 * de la même paire (pays, type de visa) : c'est cette paire qui identifie
 * une procédure, la version n'en est qu'un rang.
 *
 * Le nombre de dossiers concernés est compté, jamais estimé — c'est lui qui
 * dit combien de personnes verront leur checklist bouger, et l'écran
 * l'affiche avant le bouton de publication.
 */
export interface VueEditionRegle {
  enVigueur: import("@/domain/backoffice/regle").Regle;
  brouillon: import("@/domain/backoffice/regle").Regle;
  dossiersConcernes: number;
  dossiersSousLaNouvelleRegle: number;
  historique: readonly { version: number; le: string; par: string }[];
  /**
   * Un brouillon existe-t-il déjà ?
   *
   * `brouillon` portait `versions.find(DRAFT) ?? cible` : faute de
   * brouillon, l'écran affichait la version en vigueur sous ce nom. Les
   * valeurs restent le bon point de départ — la suivante s'écrit à partir
   * d'elles —, mais l'écran ne doit pas les appeler « brouillon » ni
   * laisser croire qu'une seconde ligne existe.
   */
  brouillonExistant: boolean;
  /**
   * Le numéro que l'enregistrement écrira : celui du brouillon, ou le
   * suivant s'il faut l'ouvrir. L'écran l'annonce avant le clic.
   */
  versionAEcrire: number;
  /** Jour civil UTC de la lecture : la date proposée et vérifiée partent de lui. */
  aujourdhui: string;
  /** Fin prévue de la version en vigueur, ISO court ; nulle sans fin annoncée. */
  finPrevue: string | null;
  /** La publication programmée du brouillon, s'il y en a une — S.227. */
  programmation: { le: string; par: string; motif: string } | null;
}

export async function editionDeLaRegle(id: string): Promise<VueEditionRegle | null> {
  const cible = await db.visaRule.findUnique({ where: { id } });
  if (!cible) return null;

  const versions = await db.visaRule.findMany({
    where: { countryCode: cible.countryCode, visaType: cible.visaType },
    orderBy: { version: "desc" },
  });

  /*
    En vigueur et brouillon se lisent par la date de mise en vigueur, pas
    par le statut : une version que l'échéance de relecture a retirée de
    l'affichage est `DRAFT` et reste celle des dossiers qui l'ont figée.
    Lue comme un brouillon, elle s'affichait sous ce nom et ses dossiers
    étaient comptés « sous la nouvelle règle » (revue du 07/10/2026, C1).
    La même lecture que l'enregistrement, pour que l'écran annonce la
    ligne que le `PUT` écrira.
  */
  const lues = versions.map(versionDe);
  const enVigueurLue = lues.find(estEnVigueur);
  const existantLu = lues.find(estUnBrouillon);
  const enVigueur = versions.find((v) => v.id === enVigueurLue?.id) ?? cible;
  const existant = versions.find((v) => v.id === existantLu?.id);
  /*
    Faute de brouillon, la version en vigueur sert de **point de départ** :
    c'est d'elle que la suivante sera copiée, et c'est donc elle qu'il faut
    montrer. Ce qui change, c'est ce que l'écran en dit.
  */
  const brouillon = existant ?? enVigueur;

  const [concernes, sousLaNouvelle, programmateur] = await Promise.all([
    db.application.count({ where: { visaRuleId: enVigueur.id } }),
    db.application.count({ where: { visaRuleId: brouillon.id } }),
    existant?.publicationPrevueParId
      ? db.user.findUnique({
          where: { id: existant.publicationPrevueParId },
          select: { email: true },
        })
      : Promise.resolve(null),
  ]);

  return {
    enVigueur: versRegle(enVigueur),
    brouillon: versRegle(brouillon),
    dossiersConcernes: concernes,
    dossiersSousLaNouvelleRegle: sousLaNouvelle,
    historique: versions.map((v) => ({
      version: v.version,
      le: iso(v.verifiedAt),
      par: v.verifiedBy,
    })),
    brouillonExistant: existant !== undefined,
    versionAEcrire: existant ? existant.version : Math.max(...versions.map((v) => v.version)) + 1,
    // Jour UTC, celui que `programmerLaPublication` vérifie et que le
    // filtre candidat lit — pas le jour du fuseau d'affichage.
    aujourdhui: jourUtc(new Date()),
    finPrevue: enVigueurLue && enVigueur.effectiveTo ? iso(enVigueur.effectiveTo) : null,
    programmation:
      existant?.publicationPrevueLe && existant.publicationPrevueMotif
        ? {
            le: iso(existant.publicationPrevueLe),
            // L'adresse de qui a programmé, ou son identifiant si le compte
            // n'existe plus : la passe refusera alors, et le dira.
            par: programmateur?.email ?? existant.publicationPrevueParId ?? "",
            motif: existant.publicationPrevueMotif,
          }
        : null,
  };
}

/**
 * Vue d'édition d'une version.
 *
 * `libelleCandidat` et `reserveCandidat` sont les deux textes que le
 * formulaire soumet à la liste de vocabulaire interdit. Ils viennent du
 * payload : le libellé de la procédure et la première réserve, qui sont
 * exactement ce que le candidat lit.
 */
function versRegle(regle: {
  version: number;
  countryCode: string;
  visaType: string;
  rules: unknown;
  sourceTier: string;
  sourceUrl: string;
  effectiveFrom: Date;
  nextReviewAt: Date;
}): import("@/domain/backoffice/regle").Regle {
  const p = payload(regle as never);
  const edito = editorialDe(regle.countryCode, regle.visaType);
  const fonds = p.preuve_fonds;

  return {
    version: regle.version,
    pays: edito?.pays ?? regle.countryCode,
    procedure: p.libelle,
    niveauSource: regle.sourceTier as import("@/domain/backoffice/regle").NiveauSource,
    source: hote(regle.sourceUrl),
    // `null` quand l'autorité ne publie rien : voir `Regle.montant`.
    montant: fonds ? { valeur: fonds.valeur, devise: fonds.devise } : null,
    intituleMontant: fonds
      ? `Ressources à prouver, ${fonds.periodicite === "mensuel" ? "par mois" : "pour l'année"}`
      : "Aucune ressource à prouver",
    applicableDepuis: iso(regle.effectiveFrom),
    delaiInstruction: p.delai_traitement_jours
      ? `${p.delai_traitement_jours.min} à ${p.delai_traitement_jours.max} jours`
      : "non communiqué",
    prochaineRelecture: iso(regle.nextReviewAt),
    libelleCandidat: p.libelle,
    reserveCandidat: p.reserves[0] ?? "",
    conditions: conditionsAffichees(p),
  };
}

/**
 * Consultants et habilitations — B-09, WF-15.
 *
 * Toutes les habilitations sont rendues, retirées comprises : un retrait
 * se date, il ne s'efface pas, et l'écran d'administration est justement
 * celui où l'on relit ce qui a été fait. L'annuaire candidat, lui, ne sert
 * que les habilitations en cours — c'est `annuaire()` qui filtre, pas
 * cette lecture.
 */
export async function consultantsAdministres(): Promise<ConsultantAdministre[]> {
  const consultants = await db.consultant.findMany({
    include: { accreditations: { orderBy: { countryCode: "asc" } } },
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });

  /*
    « Vérifié par 3911f2ee-… » promet une personne et montre une clé
    primaire — ce que l'arbitrage du 21/09/2026 a retiré du journal
    d'audit. Même résolution ici, et le même troisième repli : un
    identifiant qui ne résout pas se dit « non résolu » plutôt que de
    passer pour un nom. Le jeu de démonstration en contient un.
  */
  const identifiants = [
    ...new Set(consultants.flatMap((c) => c.accreditations.map((a) => a.verifiedBy))),
  ];
  const identites = new Map<string, IdentiteDUnCompte>(
    (
      await db.user.findMany({
        where: { id: { in: identifiants } },
        select: { id: true, email: true, firstName: true, lastName: true, deletedAt: true },
      })
    ).map((u) => [
      u.id,
      { prenom: u.firstName, nom: u.lastName, email: u.email, supprime: u.deletedAt !== null },
    ]),
  );

  return consultants.map((c) => ({
    id: c.id,
    nom: c.name,
    cabinet: c.firm,
    ville: c.city,
    qualification: c.qualification,
    langues: Array.isArray(c.languages) ? (c.languages as string[]) : [],
    delaiReponseHeures: c.responseHours,
    actif: c.active,
    habilitations: c.accreditations.map((a) => ({
      code: a.countryCode,
      pays: editorialDuPays(a.countryCode) ?? a.countryCode,
      titre: a.title,
      verifieeLe: iso(a.verifiedAt),
      verifiePar: acteurLisible(a.verifiedBy, identites.get(a.verifiedBy) ?? null),
      ...(a.revokedAt ? { retireeLe: iso(a.revokedAt) } : {}),
    })),
  }));
}

/**
 * Les destinations sur lesquelles un dossier peut s'ouvrir aujourd'hui.
 *
 * C'est à celles-là que la couverture se mesure : habiliter quelqu'un sur
 * un pays que la plateforme n'ouvre pas ne sert aucun candidat, et une
 * destination ouverte sans consultant est le seul manque qui compte.
 */
export async function destinationsOuvertes(): Promise<{ code: string; pays: string }[]> {
  const regles = await db.visaRule.findMany({
    where: { status: "PUBLISHED" },
    select: { countryCode: true },
    distinct: ["countryCode"],
    orderBy: { countryCode: "asc" },
  });
  return regles.map((r) => ({
    code: r.countryCode,
    pays: editorialDuPays(r.countryCode) ?? r.countryCode,
  }));
}

/**
 * Nom lisible d'un pays, depuis la part éditoriale du référentiel.
 *
 * Le code seul — « NL » — ne se lit pas sur un écran d'habilitation, où
 * l'opérateur choisit une juridiction. La première fiche éditoriale du
 * pays suffit : le nom ne dépend pas de la procédure.
 */
function editorialDuPays(countryCode: string): string | null {
  for (const [cle, edito] of Object.entries(EDITORIAL)) {
    if (cle.startsWith(`${countryCode}/`)) return edito.pays;
  }
  return null;
}
