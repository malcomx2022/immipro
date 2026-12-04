import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { filtrePourCandidat } from "@/server/acces/regles";
import { evaluerConditions, moisEntre } from "@/domain/dossiers/verification";
import {
  classer,
  POIDS,
  COMPOSANTES_ABSENTES,
  COMPOSANTES_PESEES,
  MENTION_MONTANTS_NON_PUBLIES,
  perimetreDuClassement,
  type DestinationEvaluable,
} from "@/domain/simulateur/classement";
import { versEvaluable } from "@/server/vue/destinations";
import { REGLES_DE_REFERENCE } from "../prisma/seed/visa-rules.data";
import { visaRulesSchema } from "@/domain/rules/schema";
import type { Reponses } from "@/domain/simulateur/questions";
import { versXOF, convertible, MENTION_HORS_CLASSEMENT } from "@/domain/format/change";
import { verdictDeConnexion, aBloquer, libelleEchec, ESSAIS_AVANT_BLOCAGE } from "@/domain/comptes/connexion";
import { comparer } from "@/server/jobs/divergence";
import { sansCommentaires } from "@/domain/copy/source";
import { refusDuFichier } from "@/domain/dossiers/televersement";
import { dateAuPlusTot } from "@/domain/dossiers/echeancier";
import { z } from "zod";
// L'import installe la table de messages française, comme pour une route.
import "@/server/http/messages-zod";

/**
 * Invariants tenus par la couche serveur.
 *
 * Ce fichier lit aussi les routes **comme un texte**, sans les exécuter :
 * c'est le même garde-fou de dérive que `schema-domaine`, appliqué à
 * l'API. Une route ajoutée sans passer par le composeur, ou une dispense de
 * limitation prise sans signature, échoue ici plutôt qu'en production.
 */

function fichiersDeRoute(dir = "src/app/api", acc: string[] = []): string[] {
  for (const nom of readdirSync(dir)) {
    const chemin = join(dir, nom);
    if (statSync(chemin).isDirectory()) fichiersDeRoute(chemin, acc);
    else if (nom === "route.ts") acc.push(chemin);
  }
  return acc;
}

/** Tous les fichiers TypeScript d'une arborescence, chemins en barres obliques. */
function fichiers(dir: string, acc: string[] = []): string[] {
  for (const nom of readdirSync(dir)) {
    const chemin = join(dir, nom);
    if (statSync(chemin).isDirectory()) fichiers(chemin, acc);
    else if (/\.tsx?$/u.test(nom)) acc.push(chemin.replace(/\\/gu, "/"));
  }
  return acc;
}

const ROUTES = fichiersDeRoute();
const lire = (f: string) => readFileSync(f, "utf8");

describe("toutes les routes passent par le composeur", () => {
  it("il y a des routes à vérifier", () => {
    expect(ROUTES.length).toBeGreaterThan(20);
  });

  // Sans exemption : `/api/health` y passe aussi depuis la revue M10.
  it.each(ROUTES)(
    "%s déclare son accès et son régime de débit",
    (fichier) => {
      const source = lire(fichier);
      expect(source).toMatch(/route\(\{/u);
      expect(source).toMatch(/acces:\s*"(public|candidat|candidat_verifie|veilleur|admin|super_admin)"/u);
      expect(source).toMatch(/limite:\s*"(lecture|sensible|attente|critique|webhook)"/u);
      // Un gestionnaire écrit à la main contournerait tout le socle.
      expect(source).not.toMatch(/export\s+(async\s+)?function\s+(GET|POST|PUT|DELETE|PATCH)/u);
    },
  );
});

describe("règle d'architecture 5 — webhooks", () => {
  const webhooks = ROUTES.filter((f) => lire(f).includes('limite: "webhook"'));

  it("les seules routes exemptées de limitation sont les webhooks", () => {
    expect(webhooks.map((f) => f.replace(/\\/gu, "/")).sort()).toEqual([
      "src/app/api/webhooks/fedapay/route.ts",
      "src/app/api/webhooks/stripe/route.ts",
    ]);
  });

  it.each(webhooks)("%s vérifie une signature", (fichier) => {
    expect(lire(fichier)).toMatch(/signature:\s*signature/u);
  });

  it("aucune route hors webhooks/ ne prend la dispense", () => {
    const hors = webhooks.filter((f) => !f.replace(/\\/gu, "/").includes("/api/webhooks/"));
    expect(hors).toEqual([]);
  });
});

describe("arbitrage C-09 et INV-6 — ce qui ne franchit pas la frontière", () => {
  const INTERDITS_EN_ROUTE = ["internalScore", "tokensIA", ".interne"];

  // Les commentaires sont retirés : c'est ce que le code **fait** qui est
  // vérifié, pas ce qu'il dit. Sans cela, le commentaire qui explique
  // pourquoi le barème ne sort pas déclenche lui-même l'alerte.
  const code = (f: string) => sansCommentaires(lire(f));

  it.each(ROUTES.filter((f) => !f.includes("admin")))(
    "%s ne sérialise ni barème interne ni quota de jetons",
    (fichier) => {
      for (const interdit of INTERDITS_EN_ROUTE) {
        expect(code(fichier)).not.toContain(interdit);
      }
    },
  );

  it("la vue candidat d'un dossier n'a pas de champ où loger un barème", () => {
    expect(code("src/server/vue/dossier.ts")).not.toContain("internalScore");
  });

  it("l'extracteur de code retire bien les commentaires sans perdre le code", () => {
    const echantillon = 'const a = 1; // internalScore\nconst b = "internalScore";';
    expect(sansCommentaires(echantillon)).not.toContain("// internalScore");
    expect(sansCommentaires(echantillon)).toContain('"internalScore"');
  });
});

describe("INV-4 — le filtrage est dans la requête", () => {
  const filtre = filtrePourCandidat(new Date("2026-09-19T12:00:00Z"));

  it("exclut la source secondaire", () => {
    expect(filtre.sourceTier).toEqual({ not: "SECONDAIRE" });
  });

  it("ne retient que les règles publiées", () => {
    expect(filtre.status).toBe("PUBLISHED");
  });

  it("écarte une fiche dont la relecture est dépassée — RG-14.1", () => {
    expect(filtre.nextReviewAt).toEqual({ gte: new Date("2026-09-19T00:00:00Z") });
  });

  it("écarte une version qui n'est plus en vigueur", () => {
    expect(filtre.effectiveFrom).toEqual({ lte: new Date("2026-09-19T00:00:00Z") });
    expect(filtre.OR).toEqual([
      { effectiveTo: null },
      { effectiveTo: { gte: new Date("2026-09-19T00:00:00Z") } },
    ]);
  });

  /**
   * ── Le garde-fou promettait plus que sa portée ──────────────────────
   *
   * Il s'appelait « seul le module d'accès et le back-office interrogent
   * le référentiel » et ne balayait que `src/app/api/**`. Tout
   * `src/server/**` lui échappait — et c'est là que vivait la seule
   * requête non filtrée du dépôt, `nomDeLaDestination`, qui lisait
   * `visaRule` avec le seul `status: "PUBLISHED"`.
   *
   * Elle n'a jamais rien laissé fuir : personne ne l'appelait, l'annuaire
   * utilisant une table en mémoire. Elle aurait fui le jour où quelqu'un
   * l'aurait appelée, et le garde-fou ne l'aurait pas dit.
   *
   * ── Pourquoi une liste, et pas une interdiction ─────────────────────
   *
   * Tous les lecteurs non filtrés ne sont pas fautifs, et les interdire
   * tous casserait le référentiel lui-même. Chacun est nommé avec sa
   * raison : c'est ce qui rend la liste relisible, et ce qui oblige à
   * justifier une entrée nouvelle plutôt qu'à l'ajouter.
   */
  const LECTEURS_LEGITIMES: Readonly<Record<string, string>> = {
    "src/server/acces/regles.ts":
      "le module d'accès — il **porte** `filtrePourCandidat` et c'est sa raison d'être",
    "src/server/lecture/backoffice.ts":
      "le back-office voit tout, y compris les sources secondaires : c'est son travail",
    "src/server/regles/publication.ts":
      "la publication cherche le prédécesseur d'une version, publiée ou non",
    "src/server/regles/programmation.ts":
      "la publication programmée (S.227) lit le brouillon à programmer et les brouillons dont le jour est venu ; elle publie par `publierLaRegle` et ne sert rien à un candidat",
    "src/server/regles/edition.ts":
      "l'enregistrement de B-02 lit toutes les versions d'une procédure pour savoir laquelle écrire, et n'en sert aucune à un candidat",
    "src/server/jobs/divergence.ts":
      "la propagation doit voir la règle qu'elle vient de publier",
    "src/server/dossiers/migration.ts":
      "il passe par `filtrePourCandidat`, et lit en plus les versions écartées pour dire pourquoi",
    "src/server/lecture/alertes.ts":
      "il passe par `filtrePourCandidat` pour décider ce qu'une migration bloquée annonce",
    "src/app/api/health/route.ts":
      "l'état de service compte les divergences encore à propager (revue M8) : un nombre et une ancienneté, aucune règle servie",
    "src/server/veille/releve.ts":
      "le relevé de WF-14 lit la fiche que le veilleur consulte, brouillon compris : c'est le sien, pas celui d'un candidat",
    "src/server/exploitation/diagnostic-donnees.ts":
      "le diagnostic des données (RF-4, S.149) lit les libellés de toutes les versions pour reconnaître un reclassement hors référentiel ; il n'en sert aucune à un candidat et ne sort que des identifiants techniques",
  };

  it("aucun lecteur du référentiel hors de la liste, sur tout le serveur", () => {
    const interrogent = fichiers("src/server")
      .concat(ROUTES)
      /*
        La parenthèse d'appel est obligatoire dans le motif, et ce n'est pas
        un détail : sans elle, `visaRule.count` correspondait à l'intérieur
        de `dossier.visaRule.countryCode`, et ce garde-fou accusait deux
        fichiers corrects à son premier passage. C'est la faute que le
        commentaire de `B-07` raconte — « deux critères syntaxiques qui
        accusaient du code correct » — refaite ici.
      */
      .filter((f) =>
        /visaRule\.(findMany|findFirst|findUnique|findUniqueOrThrow|findFirstOrThrow|count|aggregate|groupBy)\s*\(/u.test(
          sansCommentaires(lire(f)),
        ),
      )
      .filter((f) => !f.includes("/admin/"));

    const inconnus = interrogent.filter((f) => !(f in LECTEURS_LEGITIMES));
    expect(inconnus).toEqual([]);
  });

  /*
    L'autre moitié : une entrée de la liste qui disparaît n'a plus de
    raison d'y être. Sans cette assertion, la liste enfle d'anciens noms
    et cesse de dire quoi que ce soit.
  */
  it("la liste ne garde aucun nom mort", () => {
    const disparus = Object.keys(LECTEURS_LEGITIMES).filter((f) => !existsSync(f));
    expect(disparus).toEqual([]);
  });
});

/**
 * RG-10.4 — la plateforme n'écrit plus à un compte qui a demandé l'oubli.
 *
 * `server/acces/suppression.ts` énonce la règle et nomme ses coupables :
 * « **Les deux** passes de nuit ne regardaient que `deletedAt` […] on
 * invite à revenir quelqu'un qui vient de demander à partir. » Il y en
 * avait trois. La péremption des pièces écrivait sans filtre — constaté
 * en exécution, compte dont la suppression était demandée depuis deux
 * jours :
 *
 *     SONDE RG-10.4 : notifications reçues = 1
 *       [ECHEANCE] Passeport : la validité est dépassée
 *       « … Téléverse une version à jour pour la remplacer. »
 *
 * ── Pourquoi un garde-fou de texte, et pas un essai de plus ─────────
 *
 * Parce que le défaut n'est pas dans une règle, il est dans une **omission**.
 * Les trois passes sont trois fichiers, et la quatrième sera un
 * quatrième : elle recopiera celui de ses voisins que son auteur aura
 * ouvert, et rien ne dira qu'elle a ouvert le mauvais. Un essai de
 * comportement par passe garde les trois qui existent ; celui-ci garde
 * celles qui n'existent pas encore.
 *
 * Même forme que la liste des lecteurs du référentiel ci-dessus, et pour
 * la même raison : toutes les écritures ne sont pas fautives, les
 * interdire toutes casserait le produit, et chaque dispense se nomme avec
 * son motif. C'est ce qui oblige à justifier une entrée nouvelle plutôt
 * qu'à l'ajouter.
 */
describe("RG-10.4 — aucune passe n'écrit à un compte qui a demandé l'oubli", () => {
  /**
   * Les écritures déclenchées par le geste du candidat lui-même.
   *
   * Elles ne l'invitent pas à revenir : elles répondent à ce qu'il vient
   * de faire. Un verdict d'analyse sur une pièce qu'il a déposée la
   * minute d'avant n'est pas une relance, et la demande de suppression
   * ferme déjà ses sessions — la purge emportera la ligne. Ce qui les
   * distingue est vérifiable : la file ne les planifie pas, elle les
   * reçoit.
   */
  const REACTIVES: Readonly<Record<string, string>> = {
    "src/server/jobs/analyse.ts":
      "postée par le balayage d'une pièce que le candidat vient de déposer — un verdict n'est pas une relance",
    "src/server/jobs/balayage.ts":
      "postée par le dépôt lui-même, et par la reprise de quarantaine du même dépôt",
  };

  /*
    `db.` ou `tx.` : une passe qui écrit sa notification dans une
    transaction écrit au candidat tout autant (le verdict d'analyse le
    fait depuis le 07/10/2026). Ne chercher que `db.` la ferait sortir
    du recensement sans que rien ne change pour le candidat.
  */
  const ECRIVAINS = fichiers("src/server/jobs").filter((f) =>
    /\b(?:db|tx)\.notification\.create(Many)?\s*\(/u.test(sansCommentaires(lire(f))),
  );

  it("il y a des passes à vérifier", () => {
    expect(ECRIVAINS.length).toBeGreaterThanOrEqual(4);
  });

  it("toute passe qui écrit au candidat filtre le compte, ou se nomme réactive", () => {
    const sansFiltre = ECRIVAINS.filter(
      (f) => !/COMPTE_JOIGNABLE|deletionRequestedAt/u.test(sansCommentaires(lire(f))),
    );
    expect(sansFiltre.filter((f) => !(f in REACTIVES))).toEqual([]);
  });

  /*
    L'autre moitié : une dispense qui s'est mise à filtrer, ou dont le
    fichier a disparu, n'a plus de raison d'être là. Sans elle, la liste
    enfle d'anciens noms et cesse de dire quoi que ce soit.
  */
  it("la liste des réactives ne garde aucun nom mort", () => {
    const mortes = Object.keys(REACTIVES).filter(
      (f) => !existsSync(f) || !ECRIVAINS.includes(f),
    );
    expect(mortes).toEqual([]);
  });
});

describe("RG-06.1 et RG-06.3 — vérifications déterministes", () => {
  const passeport = [
    {
      code: "passeport_validite_min",
      operateur: "gte" as const,
      valeur: 6,
      unite: "mois",
      message_echec: "Fais renouveler ton passeport avant de déposer.",
      bloquant: true,
    },
  ];

  it("le message dit la mesure, l'exigence, puis le geste", () => {
    const verdict = evaluerConditions(passeport, { passeport_validite_min: 4 });
    expect(verdict.verdict).toBe("A_CORRIGER");
    expect(verdict.corps).toContain("4 mois constaté");
    expect(verdict.corps).toContain("6 mois exigé");
    expect(verdict.corps).toContain("Fais renouveler ton passeport");
  });

  it("jamais « non conforme » seul", () => {
    const verdict = evaluerConditions(passeport, { passeport_validite_min: 4 });
    expect(verdict.corps).not.toMatch(/^document non conforme/iu);
    expect(verdict.corps.length).toBeGreaterThan(40);
  });

  it("une pièce qui passe est conforme", () => {
    expect(evaluerConditions(passeport, { passeport_validite_min: 8 }).verdict).toBe("CONFORME");
  });

  it("aucun champ lu : hors sujet, avec le reclassement en action", () => {
    const verdict = evaluerConditions(passeport, { passeport_validite_min: null });
    expect(verdict.verdict).toBe("HORS_SUJET");
    expect(verdict.corps).toContain("reclasse");
  });

  it("une valeur illisible n'est pas écrite en tiret", () => {
    const verdict = evaluerConditions(
      [{ ...passeport[0]!, operateur: "gte" as const }],
      { passeport_validite_min: 2, autre: 1 },
    );
    expect(verdict.corps).not.toContain("—");
  });

  it("le nombre de mois est la mesure de RG-06.3", () => {
    expect(moisEntre("2026-09-19", "2027-03-19")).toBe(6);
    expect(moisEntre("2026-09-19", "2027-01-18")).toBe(3);
  });
});

describe("WF-01 — classement des destinations", () => {
  const base = {
    code: "NL",
    slug: "pays-bas",
    pays: "Pays-Bas",
    categorie: "ETUDES" as const,
    niveauLangueMin: "B2",
    languesAcceptees: ["en"],
    coutPremiereAnneeXOF: 8_000_000,
    montantsPublies: true,
    delaiTraitementJours: 90,
    permisEmployeurRequis: true,
    dispositifApresDiplome: "Zoekjaar",
    dureeApresDiplomeMois: 12,
  };

  it("le filtrage strict passe avant la pondération", () => {
    // Budget large, mais langue insuffisante : la destination sort, elle
    // n'est pas compensée.
    const resultat = classer([base], { objectif: "Étudier", langue: "B1 — intermédiaire", budget: "Plus de 12 millions F" });
    expect(resultat.retenues).toHaveLength(0);
    expect(resultat.ecartees[0]?.ecart).toContain("B2 exigé");
  });

  it("le motif d'exclusion est un fait chiffré, jamais un pronostic", () => {
    const resultat = classer([base], { objectif: "Étudier", langue: "B2 — avancé", budget: "Moins de 4 millions F" });
    expect(resultat.ecartees[0]?.motif).not.toMatch(/profil|chances|adapté/iu);
    expect(resultat.ecartees[0]?.ecart).toMatch(/\d/u);
  });

  it("aucune destination retenue ne renvoie tout de même les plus proches — RG-01.3", () => {
    const resultat = classer([base], { objectif: "Travailler" });
    expect(resultat.aucuneNePasse).toBe(true);
    expect(resultat.ecartees.length).toBeGreaterThan(0);
  });

  it("le permis employeur est dit au rang où la destination apparaît — RG-03.3", () => {
    const resultat = classer([base], { objectif: "Étudier", langue: "C1 et plus", budget: "Plus de 12 millions F" });
    expect(resultat.retenues[0]?.motifs.some((m) => m.texte.includes("permis"))).toBe(true);
  });

  it("le nombre pondéré reste interne", () => {
    const resultat = classer([base], { objectif: "Étudier", langue: "C1 et plus", budget: "Plus de 12 millions F" });
    const retenue = resultat.retenues[0]!;
    expect(retenue.interne.note).toBeGreaterThan(0);
    expect(JSON.stringify(retenue.motifs)).not.toContain(String(retenue.interne.note));
  });

  it("les composantes sans source sont déclarées absentes, pas inventées", () => {
    expect(COMPOSANTES_ABSENTES).toContain("qualité de vie");
    expect(COMPOSANTES_ABSENTES).toContain("coût de la vie");
    expect(Object.keys(POIDS)).toEqual(["langue", "budget", "facilite", "debouches"]);
  });

  /**
   * I.B, tranché le 20/09/2026 — un budget non comparable sort du
   * classement de sa destination, il n'y entre pas pour une valeur
   * moyenne.
   *
   * Avant, une destination dont le coût est publié en francs suisses
   * recevait la moitié des points de la composante budget sans les avoir
   * mérités — dix sur vingt — pendant qu'une destination au budget
   * réellement mesuré et défavorable en recevait moins. Le hasard de la
   * monnaie de publication décidait d'un rang.
   */
  it("un coût non converti retire le budget du classement, sans le remplacer", () => {
    const reponses = { objectif: "Étudier", langue: "C1 et plus", budget: "Plus de 12 millions F" };
    const comparable = classer([base], reponses).retenues[0]!;
    const incomparable = classer([{ ...base, coutPremiereAnneeXOF: null }], reponses).retenues[0]!;

    expect(comparable.interne.detail.budget).not.toBeNull();
    expect(comparable.causeBudget).toBeNull();

    expect(incomparable.interne.detail.budget).toBeNull();
    expect(incomparable.causeBudget).toBe("monnaie");
    // Les autres composantes valent la même chose : seule leur part change.
    expect(incomparable.interne.detail.langue).toBe(comparable.interne.detail.langue);
  });

  /**
   * La note est renormalisée sur ce qui reste, comme les quatre composantes
   * disponibles le sont sur les six de DOC-11 — la même opération, appliquée
   * destination par destination.
   */
  it("la note se calcule sur les seules composantes pesées", () => {
    const sansBudget = classer([{ ...base, coutPremiereAnneeXOF: null }], {
      objectif: "Étudier",
      langue: "C1 et plus",
    }).retenues[0]!;

    const { langue, facilite, debouches } = sansBudget.interne.detail;
    const attendue = Math.round(
      ((langue! + facilite! + debouches!) / (POIDS.langue + POIDS.facilite + POIDS.debouches)) * 100,
    );
    expect(sansBudget.interne.note).toBe(attendue);
  });

  /**
   * Rien de publié n'est pas un coût de zéro — I.C.
   *
   * La scolarité et les ressources absentes donnaient `0 + 0 = 0`, et ce
   * zéro était lu comme un fait : la composante budget était pesée, le
   * quotient `budget / 0` valait l'infini, la destination obtenait les
   * vingt points et l'écran l'annonçait en raison favorable. Constaté en
   * exécution sur la procédure kennismigrant du référentiel, dont
   * l'autorité ne publie ni l'un ni l'autre :
   *
   *     1. Pays-Bas — coût lu 0 · budget pesé 20 sur 20
   *          + Première année estimée à 0 F, 3 000 000 F de marge sur
   *            ton budget.
   *
   * Le comparateur écrit « Non publié » de la même destination, et la
   * fiche « Montants non publiés par l'autorité ». Le classement en
   * faisait la moins chère de toutes.
   */
  it("une destination sans montant publié n'est pas la moins chère", () => {
    const reponses = { objectif: "Étudier", langue: "C1 et plus", budget: "Moins de 4 millions F" };
    const sansMontant = classer(
      [{ ...base, coutPremiereAnneeXOF: null, montantsPublies: false }],
      reponses,
    ).retenues[0]!;

    expect(sansMontant.interne.detail.budget).toBeNull();
    expect(sansMontant.causeBudget).toBe("non-publie");
    // Et la réserve dit la bonne absence : pas un taux de change manquant.
    expect(sansMontant.reserve).toBe(MENTION_MONTANTS_NON_PUBLIES);
    expect(sansMontant.reserve).not.toBe(MENTION_HORS_CLASSEMENT);
    // Aucun motif ne chiffre une première année qui n'a pas été publiée.
    for (const motif of sansMontant.motifs) {
      expect(motif.texte).not.toMatch(/Première année estimée/u);
    }
  });

  /**
   * Et l'assemblage depuis le référentiel rend bien `null`, sur la règle
   * réelle qui a nommé le défaut. Une fixture écrite à la main aurait pu
   * porter le champ sans que la lecture le pose.
   */
  it("le référentiel réel : aucun montant publié rend un coût nul", () => {
    const kennismigrant = REGLES_DE_REFERENCE.find(
      (r) => r.visaType === "emploi_kennismigrant",
    )!;
    const evaluable = versEvaluable({
      countryCode: kennismigrant.countryCode,
      visaType: kennismigrant.visaType,
      category: kennismigrant.category,
      rules: kennismigrant.rules,
    } as never)!;

    expect(evaluable.montantsPublies).toBe(false);
    expect(evaluable.coutPremiereAnneeXOF).toBeNull();
  });

  /**
   * Un candidat qui n'a pas déclaré de budget n'a pas de budget à comparer
   * non plus. Deux causes, la même conséquence : la composante sort, elle
   * ne se remplit pas au jugé.
   */
  it("un budget non déclaré sort de la même façon", () => {
    const sansReponse = classer([base], { objectif: "Étudier", langue: "C1 et plus" }).retenues[0]!;
    expect(sansReponse.interne.detail.budget).toBeNull();
    expect(sansReponse.causeBudget).toBe("non-declare");
  });

  /**
   * La conséquence assumée de la décision, écrite ici pour qu'elle ne
   * surprenne personne.
   *
   * Exclure une composante, ce n'est pas la mettre à zéro : une
   * destination dont le budget n'est pas évaluable est classée sur ses
   * autres critères, et peut donc passer devant une destination identique
   * dont le budget, lui, a été mesuré et trouvé médiocre. C'est ce que
   * « incomplet mais honnêtement qualifié » veut dire — et la réserve
   * affichée à côté du rang le dit au candidat.
   */
  it("une destination non évaluable sur le budget est classée sur le reste", () => {
    const mesuree = { ...base, coutPremiereAnneeXOF: 12_836_580 };
    const inevaluable = { ...mesuree, code: "CH", slug: "suisse", pays: "Suisse", coutPremiereAnneeXOF: null };

    const { retenues } = classer([mesuree, inevaluable], {
      objectif: "Étudier",
      langue: "C1 et plus",
      budget: "Plus de 12 millions F",
    });

    // Le budget des Pays-Bas est mesuré et médiocre ; celui de la Suisse
    // n'est pas mesurable. La seconde passe devant, sur les trois autres.
    expect(retenues.map((r) => r.destination.pays)).toEqual(["Suisse", "Pays-Bas"]);
    expect(retenues[0]!.causeBudget).toBe("monnaie");
  });

  /**
   * I.A — le classement dit ce qu'il a pesé et ce qu'il n'a pas pu peser.
   * Les deux phrases sont dérivées de `POIDS` et de la liste reçue : c'est
   * ce qui permet de brancher un indice demain sans relire l'écran.
   */
  it("les critères pesés sont nommés dans l'ordre de leur poids", () => {
    expect(COMPOSANTES_PESEES).toEqual([
      "le niveau de langue exigé",
      "le budget de la première année",
      "la facilité administrative",
      "les débouchés après le diplôme",
    ]);
  });

  it("la phrase nomme les critères comparés sans citer aucune part", () => {
    const { peses } = perimetreDuClassement(COMPOSANTES_ABSENTES);
    expect(peses).toContain("quatre critères publiés");
    expect(peses).toContain("le niveau de langue exigé");
    expect(peses).toContain("les débouchés après le diplôme");
    // Arbitrage C-09 : la part de chaque critère ordonne, elle ne s'affiche pas.
    expect(peses).not.toMatch(/\d/u);
  });

  it("ce qui manque est dit, avec la raison", () => {
    const { absentes } = perimetreDuClassement(COMPOSANTES_ABSENTES);
    expect(absentes).toBe(
      "Deux critères prévus n'y entrent pas, faute d'une source datée : qualité de vie et coût de la vie.",
    );
  });

  it("un seul critère manquant s'accorde au singulier", () => {
    expect(perimetreDuClassement(["coût de la vie"]).absentes).toBe(
      "Un critère prévu n'y entre pas, faute d'une source datée : coût de la vie.",
    );
  });

  /**
   * I.B, suite — la réserve ne couvrait qu'une des deux causes.
   *
   * Le domaine retirait bien le budget du classement dans les deux cas, et
   * un test le vérifiait déjà. Mais la route décidait seule de la phrase à
   * afficher, par un prédicat qui exigeait en plus que le coût ne soit pas
   * converti : un candidat qui n'avait pas répondu à la question du budget
   * recevait un classement où le budget ne comptait pas, en silence.
   */
  const reponsesCompletes = { objectif: "Étudier", langue: "C1 et plus", budget: "Plus de 12 millions F" };
  const sansMonnaie = { ...base, coutPremiereAnneeXOF: null };
  const retenue = (destination: DestinationEvaluable, reponses: Reponses) =>
    classer([destination], reponses).retenues[0]!;

  it("les deux causes sont distinguées, pas seulement constatées", () => {
    expect(retenue(base, reponsesCompletes).causeBudget).toBeNull();
    expect(retenue(sansMonnaie, reponsesCompletes).causeBudget).toBe("monnaie");
    expect(retenue(base, { objectif: "Étudier", langue: "C1 et plus" }).causeBudget).toBe(
      "non-declare",
    );
  });

  it("la réserve se déduit de la cause, elle n'est pas recomposée ailleurs", () => {
    expect(retenue(base, reponsesCompletes).reserve).toBeNull();
    expect(retenue(sansMonnaie, reponsesCompletes).reserve).toBe(MENTION_HORS_CLASSEMENT);
    expect(retenue(base, { objectif: "Étudier", langue: "C1 et plus" }).reserve).not.toBeNull();
  });

  it("un budget non déclaré porte sa réserve, avec le montant et l'action", () => {
    const { reserve } = retenue(base, { objectif: "Étudier", langue: "C1 et plus" });

    expect(reserve).not.toBeNull();
    // Le montant est formaté par `Intl` : l'espace du millier est insécable,
    // et l'écrire à la main ferait échouer un test pourtant juste.
    expect(reserve).toContain(`${new Intl.NumberFormat("fr-FR").format(8_000_000)} F`);
    expect(reserve).toContain("Modifie tes réponses");
    // Ce n'est pas la phrase de la monnaie : la cause n'est pas la même, et
    // celle-ci se lève.
    expect(reserve).not.toBe(MENTION_HORS_CLASSEMENT);
  });

  /**
   * L'ordre des causes a une conséquence. Quand le coût n'est pas
   * convertible, répondre à la question du budget n'y changerait rien :
   * inviter le candidat à le faire serait lui promettre un effet qui ne
   * viendra pas.
   */
  it("la monnaie l'emporte sur le budget non déclaré", () => {
    const r = retenue(sansMonnaie, { objectif: "Étudier", langue: "C1 et plus" });
    expect(r.causeBudget).toBe("monnaie");
    expect(r.reserve).toBe(MENTION_HORS_CLASSEMENT);
  });

  it("un budget pesé n'a rien à réserver", () => {
    expect(retenue(base, reponsesCompletes).reserve).toBeNull();
  });

  /**
   * Un motif est une comparaison faite ; `favorable` dit de quel côté elle
   * est tombée, jamais « on n'a pas comparé ».
   *
   * La branche fautive écrivait « Première année estimée à 8 000 000 F. »
   * avec la pastille défavorable. Elle était inatteignable pour un budget
   * déclaré — `filtrageStrict` écarte déjà les destinations hors budget — et
   * ne servait donc qu'au candidat qui n'en avait pas déclaré : le seul à
   * qui le coût était opposé sans avoir été comparé à quoi que ce soit.
   */
  it("le budget n'a de motif que là où il a été pesé", () => {
    for (const reponses of [reponsesCompletes, { objectif: "Étudier", langue: "C1 et plus" }]) {
      for (const r of classer([base, sansMonnaie], reponses).retenues) {
        const compare = r.motifs.some((m) => m.texte.includes("de marge sur ton budget"));
        // Le motif dit une comparaison faite : il apparaît quand la
        // composante a été pesée, et seulement là. La première version de
        // cette assertion ne refusait que la pastille défavorable — une
        // marge négative annoncée comme favorable lui échappait.
        expect(compare).toBe(r.causeBudget === null);
        for (const m of r.motifs) {
          if (m.texte.includes("de marge sur ton budget")) expect(m.favorable).toBe(true);
        }
      }
    }
  });

  it("une destination hors budget est écartée, jamais retenue avec une marge négative", () => {
    const resultat = classer([base], { objectif: "Étudier", langue: "C1 et plus", budget: "Moins de 4 millions F" });
    expect(resultat.retenues).toHaveLength(0);
    expect(resultat.ecartees[0]!.ecart).toContain("au-dessus de ton budget");
  });

  /**
   * Une implémentation, pas deux. La route demande la phrase au domaine ;
   * si elle se remet à la composer, c'est ici que ça se voit — et c'est
   * exactement par là que la cause manquante était entrée.
   */
  it("la route ne recompose pas la réserve", () => {
    const route = sansCommentaires(lire("src/app/api/simulations/route.ts"));
    expect(route).toContain("r.reserve");
    expect(route).not.toContain("MENTION_HORS_CLASSEMENT");
    expect(route).not.toContain("causeBudget");
  });

  /**
   * Le jour où les six composantes ont une source, la phrase disparaît
   * d'elle-même : l'écran n'a pas de « sauf si » à retirer à la main.
   */
  it("plus rien ne manque, plus rien n'est dit", () => {
    expect(perimetreDuClassement([]).absentes).toBeNull();
  });

  /**
   * Le champ envoyé que personne ne lit.
   *
   * `composantesAbsentes` sortait de la route depuis le premier jour et
   * n'apparaissait dans aucune interface de P-03 : ni le typage ni l'écran
   * ne le voyaient. Le test compare donc les clés rendues par la route aux
   * clés déclarées par l'écran, et refuse qu'elles divergent — dans un sens
   * comme dans l'autre.
   */
  it("P-03 déclare exactement ce que /api/simulations renvoie", () => {
    const route = lire("src/app/api/simulations/route.ts");
    const rendu = route.slice(route.indexOf("    return {"));
    const envoyees = [...rendu.matchAll(/^ {6}(\w+):/gmu)].map((m) => m[1]!).sort();

    const ecran = lire("src/app/(public)/resultats/Resultats.tsx");
    const bloc = ecran.slice(ecran.indexOf("interface Classement {"));
    const declarees = [...bloc.slice(0, bloc.indexOf("\n}")).matchAll(/^ {2}(\w+)[?]?:/gmu)]
      .map((m) => m[1]!)
      .sort();

    expect(envoyees).toContain("composantesAbsentes");
    expect(declarees).toEqual(envoyees);
  });
});

describe("conversion de devises", () => {
  it("la parité fixe du franc CFA est utilisable", () => {
    expect(versXOF(100, "EUR")).toBe(65_596);
    expect(convertible("EUR")).toBe(true);
  });

  it("une monnaie sans parité sûre ne se convertit pas au hasard", () => {
    expect(versXOF(100, "CHF")).toBeNull();
    expect(versXOF(100, "AED")).toBeNull();
  });
});

describe("A-02 — blocage de connexion", () => {
  const maintenant = new Date("2026-09-19T10:00:00Z");

  it("le compte se bloque au cinquième échec", () => {
    expect(aBloquer(ESSAIS_AVANT_BLOCAGE - 1)).toBe(false);
    expect(aBloquer(ESSAIS_AVANT_BLOCAGE)).toBe(true);
  });

  it("le message annonce ce qui reste avant le blocage", () => {
    const verdict = verdictDeConnexion(2, null, maintenant);
    expect(verdict.essaisRestants).toBe(3);
    expect(libelleEchec(verdict)).toContain("3 essais");
  });

  it("pendant le blocage, le message dit quand ça rouvre", () => {
    const verdict = verdictDeConnexion(5, new Date("2026-09-19T10:10:00Z"), maintenant);
    expect(verdict.bloque).toBe(true);
    expect(libelleEchec(verdict)).toContain("10 minutes");
  });

  it("le message ne dit jamais lequel des deux champs est en cause", () => {
    const verdict = verdictDeConnexion(1, null, maintenant);
    expect(libelleEchec(verdict)).not.toMatch(/adresse inconnue|compte introuvable|mot de passe faux/iu);
  });
});

describe("WF-11 — impact d'une publication", () => {
  const regle = (rules: unknown) =>
    ({ rules, countryCode: "NL", visaType: "etudes", version: 1 }) as never;

  const payloadDe = (modifs: Record<string, unknown> = {}) => ({
    libelle: "Séjour études",
    langues_acceptees: ["en"],
    niveau_langue_min: "B2",
    frais_scolarite: null,
    frais_dossier: null,
    preuve_fonds: { valeur: 1000, devise: "EUR", periodicite: "mensuel" },
    delai_traitement_jours: { min: 60, max: 90 },
    travail_autorise: {
      autorise: true,
      limite_hebdomadaire_heures: 16,
      plein_temps_vacances: true,
      delai_carence_mois: null,
      permis_employeur_requis: true,
    },
    apres_etudes: {
      dispositif: "Zoekjaar",
      duree_mois: 12,
      renouvelable: false,
      delai_depot_apres_diplome_mois: 3,
      travail_pendant_recherche_heures: null,
    },
    conditions: [
      {
        code: "fonds_min",
        operateur: "gte",
        valeur: 1000,
        message_echec: "Complète ton relevé.",
        bloquant: true,
      },
    ],
    pieces_requises: [
      { code: "passeport", libelle: "Passeport", obligatoire: true, traduction_assermentee: false, legalisation: false },
    ],
    reserves: [],
    ...modifs,
  });

  it("un montant relevé est majeur, pas critique", () => {
    const { impact } = comparer(
      regle(payloadDe()),
      regle(payloadDe({ preuve_fonds: { valeur: 1200, devise: "EUR", periodicite: "mensuel" } })),
    );
    expect(impact).toBe("MAJEUR");
  });

  it("un dispositif supprimé est critique", () => {
    const { impact } = comparer(regle(payloadDe()), regle(payloadDe({ apres_etudes: null })));
    expect(impact).toBe("CRITIQUE");
  });

  it("une condition bloquante perdue est critique au même titre", () => {
    const { impact } = comparer(regle(payloadDe()), regle(payloadDe({ conditions: [] })));
    expect(impact).toBe("CRITIQUE");
  });

  it("rien de changé reste mineur", () => {
    const { impact, diff } = comparer(regle(payloadDe()), regle(payloadDe()));
    expect(impact).toBe("MINEUR");
    expect(diff).toEqual([]);
  });
});

describe("messages de validation — aucune chaîne en anglais", () => {
  it("un identifiant mal formé est refusé en français", () => {
    const lu = z.object({ id: z.string().uuid() }).safeParse({ id: "pas-un-identifiant" });
    expect(lu.success).toBe(false);
    if (!lu.success) {
      expect(lu.error.issues[0]?.message).not.toMatch(/invalid|expected|must|string/iu);
      expect(lu.error.issues[0]?.message).toContain("Identifiant");
    }
  });

  it.each([
    [z.string().min(10), "court"],
    [z.number(), "pas un nombre"],
    [z.object({ a: z.string() }), {}],
    [z.enum(["a", "b"]), "c"],
    [z.string().url(), "pas une url"],
    [z.string().max(3), "beaucoup trop long"],
    // S.165 — trois codes que la table ne traduisait pas, et qui sortaient
    // en anglais sous zod 3 : union discriminée, littéral, union de types.
    [z.discriminatedUnion("type", [z.object({ type: z.literal("a") })]), { type: "b" }],
    [z.literal("docx"), "pdf"],
    [z.union([z.number(), z.array(z.string())]), true],
    [z.record(z.string(), z.string()), "pas un objet"],
  ])("le message par défaut est français (%#)", (schema, valeur) => {
    const lu = schema.safeParse(valeur);
    expect(lu.success).toBe(false);
    if (!lu.success) {
      for (const probleme of lu.error.issues) {
        expect(probleme.message).not.toMatch(
          /\b(invalid|expected|received|required|must contain|at least|at most|string|number)\b/iu,
        );
      }
    }
  });
});

/**
 * Zod 4 — S.165, M19 étape 4. La montée a été rejouée sur 9 350 entrées
 * contre zod 3 : mêmes acceptations, mêmes données, et deux écarts de
 * message voulus. Ces tests tiennent ce qui pourrait se perdre ensuite.
 */
describe("zod 4 — ce que la montée garde et ce qu'elle dit mieux", () => {
  const message = (schema: z.ZodType, valeur: unknown) => {
    const lu = schema.safeParse(valeur);
    return lu.success ? null : lu.error.issues[0]?.message;
  };

  it("un choix absent est un champ attendu ; un choix inconnu dit les valeurs permises", () => {
    const choix = z.object({ devise: z.enum(["XOF", "EUR"]) });
    expect(message(choix, {})).toBe("Ce champ est attendu.");
    expect(message(choix, { devise: "USD" })).toBe("Valeurs acceptées : XOF, EUR.");
    expect(message(choix, { devise: 3 })).toBe("Valeurs acceptées : XOF, EUR.");
  });

  it("une union discriminée nomme ses valeurs, sous le champ discriminant", () => {
    const geste = z.discriminatedUnion("geste", [
      z.object({ geste: z.literal("publier") }),
      z.object({ geste: z.literal("retirer") }),
    ]);
    const lu = geste.safeParse({ geste: "effacer" });
    expect(lu.success).toBe(false);
    if (!lu.success) {
      expect(lu.error.issues[0]?.path).toEqual(["geste"]);
      expect(lu.error.issues[0]?.message).toBe("Valeurs acceptées : publier, retirer.");
    }
  });

  it("une union de types dit ce qu'elle accepte, une valeur permise d'abord", () => {
    expect(message(z.union([z.number(), z.string(), z.array(z.string())]), true)).toBe(
      "Ce champ attend un nombre, du texte ou une liste.",
    );
    expect(message(z.union([z.enum(["A", "B"]), z.array(z.enum(["A", "B"]))]), "C")).toBe(
      "Valeurs acceptées : A, B.",
    );
  });

  it("un message propre au schéma l'emporte sur la table", () => {
    const accord = z.literal(true, { error: "Le partage du dossier demande ton accord explicite." });
    expect(message(accord, false)).toBe("Le partage du dossier demande ton accord explicite.");
    expect(message(z.string().email("Vérifie l'adresse."), "a@b")).toBe("Vérifie l'adresse.");
  });

  it("les identifiants restent lus comme sous zod 3 : `z.guid()`, jamais `.uuid()` strict", () => {
    // Accepté par zod 3, refusé par le `.uuid()` de zod 4 (version 1,
    // variante hors RFC) : la montée ne doit refuser aucun identifiant.
    expect(z.guid().safeParse("0B8E3F6C-3B1A-1C2E-1F1D-6A7B8C9D0E1F").success).toBe(true);
    expect(message(z.guid(), "pas-un-identifiant")).toContain("Identifiant attendu");
    const sources = ROUTES.map((r) => readFileSync(r, "utf8"));
    expect(sources.filter((s) => /\.uuid\(\)/u.test(s))).toEqual([]);
  });

  it("un `z.unknown()` posé comme champ reste facultatif, comme sous zod 3", () => {
    for (const fichier of ROUTES) {
      const source = readFileSync(fichier, "utf8");
      expect(source, fichier).not.toMatch(/^\s{4,}\w+: z\.unknown\(\),$/mu);
    }
  });

  it("les règles de référence se relisent toutes, défauts compris (INV-3)", () => {
    for (const regle of REGLES_DE_REFERENCE) {
      const lu = visaRulesSchema.safeParse(regle.rules);
      expect(lu.success, `${regle.countryCode}/${regle.visaType}`).toBe(true);
    }
  });
});

describe("un conseil ne s'affiche que sous la pièce qu'il concerne", () => {
  it("le refus de format ne parle pas d'application bancaire sous un passeport", () => {
    const refus = refusDuFichier({ nom: "passeport.heic", octets: 240_000 });
    expect(refus).toBeTruthy();
    expect(refus).not.toContain("bancaire");
    // Il reste actionnable : il dit ce qui est accepté.
    expect(refus).toContain("PDF");
  });
});

describe("WF-09 — la date « au plus tôt » se calcule depuis le dépôt", () => {
  it("une pièce de trois mois se demande trois mois avant le dépôt, pas avant la rentrée", () => {
    // Le défaut corrigé : calculée depuis la date cible (1er septembre), la
    // date tombait deux jours avant le dépôt du 3 juin — trop tard pour une
    // pièce qui met trois semaines à venir.
    expect(dateAuPlusTot("2027-06-03", 3)).toBe("2027-03-03");
    expect(dateAuPlusTot("2027-09-01", 3)).toBe("2027-06-01");
  });
});
