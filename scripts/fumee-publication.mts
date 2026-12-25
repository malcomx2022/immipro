/**
 * La publication d'une règle, de bout en bout — WF-14 étapes 4 et 5, WF-11.
 *
 * ── Ce qu'elle tient, et pourquoi il fallait une base ───────────────
 *
 * Deux défauts se touchaient sur le même objet : la **valeur** d'une
 * condition bloquante.
 *
 * La comparaison de versions ne regardait que les codes. Un seuil qui
 * passe de 4 357 € à 1 000 € garde le sien, et la propagation sortait donc
 * sans prévenir personne — sur le changement que RG-14.3 annonce comme le
 * plus régulier du produit, « les montants IND changent au 1er janvier ».
 *
 * Et WF-14 §4 — « relecture par un second opérateur pour toute
 * modification de condition bloquante » — n'avait aucun mécanisme : les
 * quatre garde-fous de la publication laissaient passer une version qui
 * divise un seuil par quatre, écrite et publiée par la même personne.
 *
 * Le second ne s'éprouve qu'en publiant pour de bon : la décision lit la
 * version en base, la compare à celle en vigueur, et regarde qui a écrit.
 *
 *     DATABASE_URL=postgresql://…/postgres npm run smoke:publication
 */
import { spawnSync } from "node:child_process";
import { Client } from "pg";

const source = process.env.DATABASE_URL;
if (!source) {
  console.error("DATABASE_URL absente — le script a besoin d'un serveur, pas d'une base précise.");
  process.exit(1);
}

const nomBase = `immipro_publication_${process.pid}`;
const administration = new URL(source);
administration.pathname = "/postgres";
administration.searchParams.delete("schema");
const cible = new URL(source);
cible.pathname = `/${nomBase}`;
cible.searchParams.set("schema", "public");

const echecs: string[] = [];
const verifier = (condition: boolean, message: string): void => {
  console.log(condition ? `  ✓ ${message}` : `  ✗ ${message}`);
  if (!condition) echecs.push(message);
};

async function surLAdministration(texte: string): Promise<void> {
  const client = new Client({ connectionString: administration.toString() });
  await client.connect();
  try {
    await client.query(texte);
  } finally {
    await client.end();
  }
}

console.log(`Publication d'une règle sur une base jetable (${nomBase})`);
await surLAdministration(`DROP DATABASE IF EXISTS ${nomBase} WITH (FORCE)`);
await surLAdministration(`CREATE DATABASE ${nomBase}`);
process.env.DATABASE_URL = cible.toString();

const migration = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  encoding: "utf8",
  env: { ...process.env, DATABASE_URL: cible.toString() },
});
if (migration.status !== 0) {
  console.error(`${migration.stdout ?? ""}${migration.stderr ?? ""}`);
  await surLAdministration(`DROP DATABASE IF EXISTS ${nomBase} WITH (FORCE)`);
  process.exit(1);
}

const { db } = await import("../src/lib/db");
const { getQueue } = await import("../src/lib/queue");
const { publierLaRegle } = await import("../src/server/regles/publication");
const { propagerLaPublication, propagerSansRecouvrement, reprendreLesDivergences, DELAI_AVANT_REPRISE_MS } =
  await import("../src/server/jobs/divergence");
const { depublierLesFichesEchues } = await import("../src/server/jobs/veille");
const { recalculerCompletude } = await import("../src/server/acces/dossiers");
const { versDossier } = await import("../src/server/vue/dossier");
const { declarerLeDepot } = await import("../src/server/dossiers/parcours");
const { arbitrerLaDivergence } = await import("../src/server/dossiers/migration");
const { ouvrirDossier } = await import("../src/server/acces/dossiers");
const { remplacementDeLEcheancier } = await import("../src/server/dossiers/echeancier");
const { divergenceAArbitrer } = await import("../src/server/lecture/alertes");
const { dateDePeremption } = await import("../src/server/acces/pieces");
const { declasserLesPiecesEchues } = await import("../src/server/jobs/peremption");
const { payload } = await import("../src/server/acces/regles");
const { MENTION_EN_PAUSE } = await import("../src/domain/dossiers/dossier");
const { editorialDe } = await import("../src/lib/contenu/destinations");
const { REGLES_DE_REFERENCE } = await import("../prisma/seed/visa-rules.data");
const { enregistrerLesTextes } = await import("../src/server/regles/edition");
const { editionDeLaRegle, collecte, fichesSuivies } = await import(
  "../src/server/lecture/backoffice"
);
const { consignerLeReleve } = await import("../src/server/veille/releve");
const { programmerLaPublication, annulerLaProgrammation, publierLesProgrammations } =
  await import("../src/server/regles/programmation");
const { reglesPubliees } = await import("../src/server/acces/regles");
const { finsPrevuesSansRelais } = await import("../src/server/lecture/backoffice");
const { alertesDuCandidat } = await import("../src/server/lecture/alertes");
const { mentionDeLaCoupe } = await import("../src/domain/notifications/alerte");

const brute = REGLES_DE_REFERENCE.find(
  (r) => r.countryCode === "NL" && r.visaType === "emploi_kennismigrant",
)!;
const RULES = brute.rules as never as {
  conditions: { code: string; bloquant: boolean; valeur: number | string }[];
  pieces_requises: { code: string; libelle: string; obligatoire: boolean }[];
};
const SEUIL = "salaire_min_moins_30_ans";
const ACTUEL = RULES.conditions.find((c) => c.code === SEUIL)!.valeur as number;

const avecSeuil = (valeur: number) => ({
  ...(brute.rules as object),
  conditions: RULES.conditions.map((c) => (c.code === SEUIL ? { ...c, valeur } : c)),
});

/*
  La relecture des fixtures, relative au jour d'exécution — T-2, S.234.

  Elle valait le 01/01/2027 en dur : dès le lendemain, les versions « en
  ligne » de cette fumée n'étaient plus servies, et leurs brouillons ne se
  publiaient plus (S.233). La porte aurait rougi le 02/01/2027 sans qu'une
  ligne de code ait changé.

  Deux propriétés de l'ancienne date sont gardées, parce que des scénarios
  s'y appuient : elle est **à venir** le jour de l'exécution, et elle est
  **dépassée** à l'instant simulé du scénario RG-14.1, dont la passe de
  veille retire aussi les versions laissées en ligne par les blocs d'avant
  (P-01 compte sur ce retrait). Cent quatre-vingts jours : hors de
  l'horizon de la file B-01 (trente) et de celui des fins prévues
  (quatre-vingt-dix), que l'ancienne date ne franchissait qu'en décembre.
*/
const JOUR_MS = 86_400_000;
const MINUIT_UTC = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const RELECTURE_FIXTURE = new Date(MINUIT_UTC.getTime() + 180 * JOUR_MS);
/** L'instant simulé où la relecture des fixtures est dépassée. */
const APRES_LA_RELECTURE = new Date(RELECTURE_FIXTURE.getTime() + 90 * JOUR_MS + 8 * 3_600_000);

/**
 * Le calendrier des scénarios de publication programmée (S.227), posé sur
 * le jour d'exécution avec les écarts du cas réel : programmation à J,
 * fin prévue à J+27, relais à J+28, relecture du brouillon à J+87.
 */
const jourA = (n: number) => new Date(MINUIT_UTC.getTime() + n * JOUR_MS);
const isoA = (n: number) => jourA(n).toISOString().slice(0, 10);
const CALENDRIER_S227 = {
  programmeLe: new Date(MINUIT_UTC.getTime() + 10 * 3_600_000),
  jourMeme: isoA(0),
  fin: jourA(27),
  midiDeLaFin: new Date(jourA(27).getTime() + 12 * 3_600_000),
  veilleDuRelais: new Date(jourA(28).getTime() - 60_000),
  relais: isoA(28),
  minuitDuRelais: new Date(jourA(28).getTime() + 5_000),
  uneHeureApres: new Date(jourA(28).getTime() + 3_600_000),
  relecture: jourA(87),
  apresLaRelecture: isoA(118),
};

const REDACTEUR = { id: "", email: "veilleur@immipro.test" };
const AUTRE = { id: "", email: "admin@immipro.test" };

let rang = 0;

async function version(payload: unknown, statut: "PUBLISHED" | "DRAFT", ecritePar: string) {
  rang += 1;
  return db.visaRule.create({
    data: {
      countryCode: "NL",
      visaType: "emploi_kennismigrant",
      category: "EMPLOI",
      version: rang,
      effectiveFrom: new Date("2026-01-01"),
      rules: payload as never,
      sourceUrl: brute.sourceUrl,
      sourceTier: "OFFICIEL",
      verifiedAt: new Date(),
      verifiedBy: ecritePar,
      nextReviewAt: RELECTURE_FIXTURE,
      status: statut,
      // Ce qu'écrit une vraie mise en vigueur. Sans elle, la fixture décrit
      // une version publiée que personne n'a jamais mise en vigueur, et la
      // succession ne la trouve pas — à juste titre.
      publishedAt: statut === "PUBLISHED" ? new Date("2026-01-01") : null,
    },
  });
}

/** Un candidat, son dossier prêt, rattaché à la version en vigueur. */
async function dossierPret(regleId: string) {
  rang += 1;
  const user = await db.user.create({
    data: { email: `fumee-pub-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
  });
  const application = await db.application.create({
    data: { userId: user.id, visaRuleId: regleId, status: "ACTIF" },
  });
  await db.document.createMany({
    data: RULES.pieces_requises.map((p) => ({
      applicationId: application.id,
      code: p.code,
      label: p.libelle,
      family: p.obligatoire ? ("OBLIGATOIRE" as const) : ("COMPLEMENTAIRE" as const),
      required: p.obligatoire,
      status: "CONFORME" as const,
    })),
  });
  await recalculerCompletude(application.id);
  return { user, application };
}

const codeDe = (erreur: unknown): string => {
  const porte = erreur as { echec?: { code?: unknown; corps?: unknown } } | null;
  return porte?.echec?.code ? String(porte.echec.code) : String(erreur);
};
const corpsDe = (erreur: unknown): string => {
  const porte = erreur as { echec?: { corps?: unknown } } | null;
  return String(porte?.echec?.corps ?? "");
};

/**
 * Un journal qui refuse une action, le temps d'un scénario — R-15, S.249.
 * Un déclencheur sur la table du journal lève une erreur pour l'action
 * nommée : c'est la panne de base entre une écriture et sa trace, rendue
 * reproductible. `retablir` le retire.
 */
/**
 * Une panne de base sur les lignes d'un seul dossier, le temps d'un
 * scénario — S.251. Rend de quoi la lever.
 */
const panneEnBase = async (
  table: string,
  moment: "INSERT" | "UPDATE",
  condition: string,
): Promise<() => Promise<void>> => {
  await db.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION fumee_panne_s251() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'panne de base (fumee)'; END $$ LANGUAGE plpgsql`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER fumee_s251 BEFORE ${moment} ON "${table}" FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION fumee_panne_s251()`,
  );
  return async () => {
    await db.$executeRawUnsafe(`DROP TRIGGER fumee_s251 ON "${table}"`);
  };
};

const journalEnPanne = async (action: string): Promise<() => Promise<void>> => {
  await db.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION fumee_journal_en_panne() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'journal en panne (fumee)'; END $$ LANGUAGE plpgsql`,
  );
  await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS fumee_panne ON "AuditLog"`);
  await db.$executeRawUnsafe(
    `CREATE TRIGGER fumee_panne BEFORE INSERT ON "AuditLog" FOR EACH ROW WHEN (NEW.action = '${action}') EXECUTE FUNCTION fumee_journal_en_panne()`,
  );
  return async () => {
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS fumee_panne ON "AuditLog"`);
  };
};

try {
  /* Les deux comptes du back-office. */
  const redacteur = await db.user.create({
    data: { email: REDACTEUR.email, role: "VEILLEUR" },
  });
  const autre = await db.user.create({ data: { email: AUTRE.email, role: "ADMIN" } });
  REDACTEUR.id = redacteur.id;
  AUTRE.id = autre.id;

  console.log("\nWF-14 §4 — celui qui a écrit la version ne la publie pas seul");
  {
    const v1 = await version(brute.rules, "PUBLISHED", REDACTEUR.email);
    const v2 = await version(avecSeuil(1000), "DRAFT", REDACTEUR.email);

    let refuse = false;
    let corps = "";
    try {
      await publierLaRegle(v2.id, REDACTEUR, "Alignement sur la circulaire");
    } catch (erreur) {
      refuse = codeDe(erreur) === "etat_incompatible";
      corps = corpsDe(erreur);
    }
    verifier(refuse, `le rédacteur ne peut pas publier sa propre version (${corps.slice(0, 60)}…)`);
    verifier(corps.includes(SEUIL), "et le refus nomme la condition en cause");

    const apres = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(apres.status === "DRAFT", `la version reste en brouillon (${apres.status})`);
    const enVigueur = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    verifier(enVigueur.status === "PUBLISHED", "et la version en vigueur n'est pas archivée");

    /* Un second opérateur, et elle passe. */
    const publiee = await publierLaRegle(v2.id, AUTRE, "Relue et publiée");
    verifier(publiee.publiee === v2.id, "un second opérateur la publie");
    verifier(publiee.archivee === v1.id, "la version en vigueur est archivée");
    verifier(publiee.divergenceMiseEnFile, "et la divergence part en file");

    const journal = await db.auditLog.findFirst({
      where: { action: "regle.publication", target: `visaRule:${v2.id}` },
    });
    const details = journal?.metadata as { redigeePar?: string; bloquantesTouchees?: string[] } | null;
    verifier(
      details?.redigeePar === REDACTEUR.email,
      `le journal garde qui a rédigé (${details?.redigeePar})`,
    );
    verifier(
      (details?.bloquantesTouchees ?? []).includes(SEUIL),
      "et ce qui a bougé parmi les bloquantes — la preuve de diligence de RG-14.4",
    );
  }

  console.log("\nWF-14 §4 — une version qui ne touche aucune bloquante se publie seule");
  {
    rang += 10; // une autre procédure, pour ne pas croiser la précédente
    const socle = await db.visaRule.create({
      data: {
        countryCode: "CH", visaType: "etudes_permis_b", category: "ETUDES", version: 1,
        effectiveFrom: new Date("2026-01-01"),
        rules: REGLES_DE_REFERENCE.find((r) => r.countryCode === "CH")!.rules as never,
        sourceUrl: "https://exemple.test/ch", sourceTier: "INSTITUTIONNEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const ch = REGLES_DE_REFERENCE.find((r) => r.countryCode === "CH")!.rules as never as {
      conditions: { code: string; bloquant: boolean; message_echec: string }[];
    };
    const facultative = ch.conditions.find((c) => !c.bloquant)!;
    const v2 = await db.visaRule.create({
      data: {
        countryCode: "CH", visaType: "etudes_permis_b", category: "ETUDES", version: 2,
        effectiveFrom: new Date("2026-01-01"),
        rules: {
          ...(REGLES_DE_REFERENCE.find((r) => r.countryCode === "CH")!.rules as object),
          conditions: ch.conditions.map((c) =>
            c.code === facultative.code
              ? { ...c, message_echec: `${c.message_echec} Précision ajoutée.` }
              : c,
          ),
        } as never,
        sourceUrl: "https://exemple.test/ch", sourceTier: "INSTITUTIONNEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "DRAFT",
      },
    });
    /*
      Le refus est nommé plutôt que laissé filer : une clarification de
      formulation qui exigerait un second opérateur ferait de la relecture
      une formalité qu'on apprend à contourner.
    */
    let publiee: Awaited<ReturnType<typeof publierLaRegle>> | null = null;
    let refus = "";
    try {
      publiee = await publierLaRegle(v2.id, REDACTEUR, "Précision de formulation");
    } catch (erreur) {
      refus = corpsDe(erreur) || String(erreur);
    }
    verifier(
      publiee !== null,
      `le rédacteur publie lui-même une clarification${refus ? ` (refusée : ${refus.slice(0, 70)}…)` : ""}`,
    );
    verifier(publiee?.archivee === socle.id, "et la version précédente est archivée");
  }

  console.log("\nINV-1 — une formulation refusée n'entre pas en base, par aucun chemin");
  {
    /*
      Une règle entre en base par deux chemins : cette publication, et la
      graine qui charge le référentiel livré. Ils appliquaient des
      contrôles différents — la graine ignorait le vocabulaire —, et le
      référentiel portait donc « moins de 50 % de ses crédits annuels »
      dans un `message_echec`, c'est-à-dire une phrase que le candidat lit
      sur sa pièce et que cette route refuse.

      Les deux appellent `refusDuReferentiel` désormais. Ce bloc éprouve
      le chemin de la publication, sur le texte exact qui était en base.
    */
    rang += 10;
    const v1 = await version(brute.rules, "PUBLISHED", REDACTEUR.email);
    const fautif = {
      ...(brute.rules as object),
      conditions: RULES.conditions.map((c) =>
        c.code === SEUIL
          ? { ...c, message_echec: "Moins de 50 % du salaire de référence." }
          : c,
      ),
    };
    const v2 = await version(fautif, "DRAFT", REDACTEUR.email);

    let refus = "";
    try {
      await publierLaRegle(v2.id, AUTRE, "Tentative avec un pourcentage");
    } catch (erreur) {
      refus = corpsDe(erreur);
    }
    verifier(refus !== "", `la publication est refusée (${refus.slice(0, 50)}…)`);
    verifier(refus.includes("50 %"), "et le refus cite l'extrait fautif");
    verifier(
      /message_echec/u.test(refus),
      "et le chemin où il se trouve, pour que l'auteur sache quoi reprendre",
    );

    const relu = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(relu.status === "DRAFT", `la version reste en brouillon (${relu.status})`);
    const enVigueur = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    verifier(enVigueur.status === "PUBLISHED", "et la version en vigueur n'est pas archivée");
  }

  console.log("\nWF-11 — un seuil relevé met les dossiers en pause et écrit à chacun");
  {
    rang += 10;
    const v1 = await db.visaRule.create({
      data: {
        countryCode: "AE", visaType: "etudes_residence_etudiante", category: "ETUDES", version: 1,
        effectiveFrom: new Date("2026-01-01"), rules: brute.rules as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const p = await dossierPret(v1.id);
    const v2 = await db.visaRule.create({
      data: {
        countryCode: "AE", visaType: "etudes_residence_etudiante", category: "ETUDES", version: 2,
        effectiveFrom: new Date("2026-01-01"), rules: avecSeuil(ACTUEL + 1500) as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "DRAFT",
      },
    });

    await publierLaRegle(v2.id, AUTRE, "Montants IND au 1er janvier");
    const bilan = await propagerLaPublication(v2.id);
    verifier(
      bilan.critiques === 1,
      `le seuil relevé met le dossier en pause (${JSON.stringify(bilan)})`,
    );
    const dossier = await db.application.findUniqueOrThrow({
      where: { id: p.application.id },
    });
    verifier(dossier.status === "SUSPENDU", `le dossier est suspendu (${dossier.status})`);

    /*
      Et ce que le candidat lit sur son dossier. L'état existait en base et
      n'avait pas de mot à l'écran : le bandeau disait « Actif », la
      prochaine action « Rien ne bloque un dépôt » — sur le seul dossier
      dont le dépôt était bloqué —, et le refus du dépôt l'envoyait
      chercher des pièces manquantes qu'il n'avait pas.
    */
    const avecPieces = await db.application.findUniqueOrThrow({
      where: { id: p.application.id },
      include: { documents: true, visaRule: true },
    });
    const vue = versDossier(
      avecPieces,
      avecPieces.documents,
      /*
        La fiche éditoriale vient de la règle **du dossier** : recopier un
        couple pays/type en dur, c'est ce qui avait laissé passer un
        `editorialDe("AE")` à un seul argument, masqué par le `as never` —
        la fiche rendue était `undefined`, et le nom de destination avec.
      */
      editorialDe(
        avecPieces.visaRule!.countryCode,
        avecPieces.visaRule!.visaType,
      ) as never,
      avecPieces.visaRule,
      "2026-09-22",
    );
    verifier(vue.statut === "EN_PAUSE", `le bandeau dit la pause (${vue.statut})`);
    verifier(
      vue.completude.palier === "COMPLET",
      `alors que rien ne manque à la checklist (${vue.completude.palier})`,
    );
    verifier(
      vue.prochaineAction === MENTION_EN_PAUSE,
      `et la prochaine action dit quoi faire (${vue.prochaineAction.slice(0, 40)}…)`,
    );

    let refus = "";
    try {
      await declarerLeDepot(avecPieces, { deposeLe: new Date().toISOString().slice(0, 10) });
    } catch (erreur) {
      refus = corpsDe(erreur);
    }
    verifier(refus === MENTION_EN_PAUSE, `« Je dépose » dit la pause (${refus.slice(0, 40)}…)`);
    verifier(
      !refus.includes("pièces obligatoires"),
      "et n'envoie pas chercher des pièces qui ne manquent pas",
    );

    const migration = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: p.application.id },
    });
    const diff = migration.diff as { champ: string; avant: unknown; apres: unknown }[];
    verifier(
      diff.some((c) => c.champ === `condition.${SEUIL}.valeur`),
      `l'arbitrage montre le seuil, des deux côtés (${JSON.stringify(diff[0] ?? {})})`,
    );
  }

  console.log("\nRG-14.1 — une fiche dépubliée pour retard reste la version en vigueur");
  {
    /*
      Deux passes justes, prises séparément, et un défaut à leur rencontre.

      La veille de 3 h repasse en `DRAFT` une fiche dont la relecture est
      dépassée : elle cesse de s'afficher, mais elle reste la version que
      des dossiers ont figée. La publication de la suivante cherchait son
      prédécesseur par `status = 'PUBLISHED'` et n'en trouvait plus : elle
      se croyait première, n'archivait rien, ne mettait aucune divergence
      en file. Le candidat dont le seuil montait n'apprenait rien.

      La relecture par défaut étant de quatre-vingt-dix jours, tout retard
      du veilleur ouvre la fenêtre — et une version se publie précisément
      quand il vient de relire.
    */
    rang += 10;
    const v1 = await db.visaRule.create({
      data: {
        countryCode: "CA", visaType: "emploi_kennismigrant", category: "EMPLOI", version: 1,
        effectiveFrom: new Date("2026-01-01"), rules: brute.rules as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
        // Relecture dépassée : c'est ce que la veille cherche.
        nextReviewAt: new Date("2026-09-01"), status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const p = await dossierPret(v1.id);
    const v2 = await db.visaRule.create({
      data: {
        countryCode: "CA", visaType: "emploi_kennismigrant", category: "EMPLOI", version: 2,
        effectiveFrom: new Date("2026-01-01"), rules: avecSeuil(ACTUEL + 1500) as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "DRAFT",
      },
    });

    const depubliees = await depublierLesFichesEchues(new Date("2026-09-22"));
    verifier(depubliees >= 1, `la veille dépublie la fiche en retard (${depubliees})`);
    const demotee = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    verifier(demotee.status === "DRAFT", `elle repasse en brouillon (${demotee.status})`);
    verifier(
      demotee.publishedAt !== null && demotee.effectiveTo === null,
      "mais elle reste en vigueur : sa mise en vigueur tient, sa fin n'est pas posée",
    );

    const publiee = await publierLaRegle(v2.id, AUTRE, "Montants IND au 1er janvier");
    verifier(publiee.archivee === v1.id, `la version dépubliée est bien archivée (${publiee.archivee})`);
    verifier(publiee.divergenceMiseEnFile, "et la divergence part en file");

    const bilan = await propagerLaPublication(v2.id);
    verifier(bilan.critiques === 1, `le dossier est prévenu (${JSON.stringify(bilan)})`);
    const dossier = await db.application.findUniqueOrThrow({
      where: { id: p.application.id },
    });
    verifier(dossier.status === "SUSPENDU", `et mis en pause (${dossier.status})`);

    const close = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    verifier(
      close.effectiveTo !== null,
      "la version remplacée porte enfin sa date de fin — la diligence de RG-14.4",
    );

    /*
      Et la chaîne continue : une v3 doit trouver la v2 comme
      prédécesseur. C'est la publication qui a posé la mise en vigueur de
      la v2 — si elle ne l'écrivait pas, la succession s'arrêterait à la
      première version publiée par le produit lui-même.
    */
    const v2EnVigueur = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(
      v2EnVigueur.publishedAt !== null,
      "la publication pose la mise en vigueur de la version qu'elle publie",
    );

    const v3 = await db.visaRule.create({
      data: {
        countryCode: "CA", visaType: "emploi_kennismigrant", category: "EMPLOI", version: 3,
        effectiveFrom: new Date("2026-01-01"), rules: avecSeuil(ACTUEL + 2000) as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "DRAFT",
      },
    });
    const troisieme = await publierLaRegle(v3.id, AUTRE, "Second relèvement");
    verifier(
      troisieme.archivee === v2.id,
      `la v3 trouve la v2 comme prédécesseur (${troisieme.archivee === v2.id ? "oui" : troisieme.archivee})`,
    );

    /*
      Enfin, une republication de la même version ne réécrit pas sa date
      d'entrée en vigueur : c'est elle qui ordonne la succession, et la
      déplacer à chaque remise en ligne ferait passer une vieille version
      devant une plus récente.
    */
    const dateDOrigine = (
      await db.visaRule.findUniqueOrThrow({ where: { id: v3.id } })
    ).publishedAt!;
    await db.visaRule.update({ where: { id: v3.id }, data: { status: "DRAFT" } });
    await publierLaRegle(v3.id, AUTRE, "Remise en ligne après relecture");
    const rechargee = await db.visaRule.findUniqueOrThrow({ where: { id: v3.id } });
    verifier(
      rechargee.publishedAt?.getTime() === dateDOrigine.getTime(),
      `la republication garde la date d'origine (${rechargee.publishedAt?.toISOString()})`,
    );
  }

  console.log("\nWF-11 — un seuil abaissé prévient sans mettre en pause");
  {
    rang += 10;
    const v1 = await db.visaRule.create({
      data: {
        countryCode: "DE", visaType: "emploi_kennismigrant", category: "EMPLOI", version: 1,
        effectiveFrom: new Date("2026-01-01"), rules: brute.rules as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const p = await dossierPret(v1.id);
    const v2 = await db.visaRule.create({
      data: {
        countryCode: "DE", visaType: "emploi_kennismigrant", category: "EMPLOI", version: 2,
        effectiveFrom: new Date("2026-01-01"), rules: avecSeuil(ACTUEL - 1500) as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "DRAFT",
      },
    });

    await publierLaRegle(v2.id, AUTRE, "Seuil abaissé par l'IND");
    const bilan = await propagerLaPublication(v2.id);
    verifier(
      bilan.alertes === 1 && bilan.critiques === 0,
      `le dossier est prévenu sans être mis en pause (${JSON.stringify(bilan)})`,
    );
    const dossier = await db.application.findUniqueOrThrow({
      where: { id: p.application.id },
    });
    verifier(dossier.status === "PRET", `et il reste prêt à déposer (${dossier.status})`);
  }
  /*
    ── C-7, revue S.183 : une fin prévue n'est pas un remplacement ─────

    La graine livre les règles NL avec `effectiveTo` au 31/12/2026 : la fin
    de validité des montants de l'année, que T-02 affiche (« applicable
    jusqu'au »). La publication cherchait son prédécesseur parmi les
    versions à `effectiveTo` nul : elle ne trouvait rien, n'archivait rien
    et ne prévenait aucun dossier — sur le changement que RG-14.3 annonce,
    « les montants IND changent au 1er janvier ». Remplacée veut dire
    archivée, comme le dit déjà `estEnVigueur` côté B-02.
  */
  for (const [cas, finPrevue] of [
    ["à venir", new Date("2099-12-31")],
    ["déjà passée — les montants de l'année suivante publiés en janvier", new Date("2026-01-31")],
  ] as const) {
    console.log(`\nC-7 — une version à fin prévue (${cas}) est bien remplacée`);
    rang += 10;
    const socle = {
      countryCode: "NL" as const,
      visaType: `emploi_fin_prevue_${rang}`,
      category: "EMPLOI" as const,
      effectiveFrom: new Date("2025-01-01"),
      sourceUrl: brute.sourceUrl,
      sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date(),
      nextReviewAt: new Date("2099-01-01"),
    };
    const v1 = await db.visaRule.create({
      data: {
        ...socle, version: 1, rules: brute.rules as never, verifiedBy: "graine",
        status: "PUBLISHED", publishedAt: new Date("2025-01-01"), effectiveTo: finPrevue,
      },
    });
    const p = await dossierPret(v1.id);
    const v2 = await db.visaRule.create({
      data: {
        ...socle, version: 2, rules: avecSeuil(ACTUEL - 1) as never,
        verifiedBy: REDACTEUR.email, status: "DRAFT",
      },
    });

    const publiee = await publierLaRegle(v2.id, AUTRE, "Montants de l'année suivante");
    verifier(publiee.archivee === v1.id, `la version à fin prévue est reconnue et archivée (${publiee.archivee})`);
    verifier(publiee.divergenceAPropager, "et la divergence est due");
    const ancienne = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    verifier(ancienne.status === "ARCHIVED", `l'ancienne quitte la vigueur (${ancienne.status})`);
    verifier(
      ancienne.effectiveTo?.getTime() === finPrevue.getTime(),
      "sa fin prévue reste celle que T-02 annonce, pas la date de publication",
    );
    const enVigueur = await db.visaRule.count({
      where: { countryCode: "NL", visaType: socle.visaType, status: "PUBLISHED" },
    });
    verifier(enVigueur === 1, `une seule version publiée pour la procédure (${enVigueur})`);
    const bilan = await propagerLaPublication(v2.id);
    verifier(bilan.alertes === 1, `le dossier figé sur l'ancienne est prévenu (${JSON.stringify(bilan)})`);
    const migration = await db.ruleMigration.findFirst({
      where: { applicationId: p.application.id, toRuleId: v2.id },
    });
    verifier(migration !== null, "et un arbitrage lui est proposé");
  }

  console.log("\nC-7 — une version à fin prévue, dépubliée par l'échéance, revient en ligne au relevé");
  {
    rang += 10;
    const fiche = await db.visaRule.create({
      data: {
        countryCode: "NL", visaType: `emploi_releve_fin_prevue_${rang}`, category: "EMPLOI",
        version: 1, effectiveFrom: new Date("2026-01-01"), effectiveTo: new Date("2099-12-31"),
        rules: brute.rules as never, sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date("2026-01-01"), verifiedBy: "graine",
        nextReviewAt: new Date("2026-02-01"), status: "DRAFT", publishedAt: new Date("2026-01-01"),
      },
    });
    const releve = await consignerLeReleve(
      fiche.id, "A_JOUR", undefined, { id: REDACTEUR.id, email: REDACTEUR.email },
      new Date("2026-03-01T08:00:00Z"),
    );
    const relue = await db.visaRule.findUniqueOrThrow({ where: { id: fiche.id } });
    verifier(releve.republiee && relue.status === "PUBLISHED", `relue « à jour », elle est republiée (${relue.status})`);
  }

  console.log("\nRG-09.3 — un délai modifié prévient, et le recalcul suit l'arbitrage");
  {
    /*
      Le second défaut de ce lot, et celui qu'aucun test pur n'atteint :
      migrer changeait la version figée et la checklist, jamais
      l'échéancier. Le dossier repartait sur une règle annonçant 150 jours
      d'instruction avec des dates calculées sur 90.
    */
    rang += 10;
    const DELAI = (max: number) => ({ ...(brute.rules as object), delai_traitement_jours: { min: 60, max } });
    /*
      Et une pièce obligatoire de plus, pour éprouver la seconde moitié de
      ce que l'écran d'arbitrage montre. Le libellé compte autant que le
      code : c'est lui que le candidat lit, et le diff stocké ne le porte
      pas.
    */
    const PIECE_EN_PLUS = {
      code: "assurance_maladie",
      libelle: "Assurance maladie",
      obligatoire: true,
      traduction_assermentee: false,
      legalisation: false,
    };
    const AVEC_PIECE = (max: number) => ({
      ...DELAI(max),
      pieces_requises: [...RULES.pieces_requises, PIECE_EN_PLUS],
    });
    const v1 = await db.visaRule.create({
      data: {
        countryCode: "BE", visaType: "emploi_kennismigrant", category: "EMPLOI", version: 1,
        effectiveFrom: new Date("2026-01-01"), rules: DELAI(90) as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });

    const user = await db.user.create({
      data: { email: `fumee-delai-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const CIBLE = new Date("2027-09-01T00:00:00Z");
    const ouvert = await ouvrirDossier(user.id, v1.id, CIBLE);
    await db.application.update({ where: { id: ouvert.id }, data: { status: "ACTIF" } });

    const jour = (d: Date) => d.toISOString().slice(0, 10);
    const depotDe = async () =>
      jour(
        (await db.deadline.findFirstOrThrow({
          where: { applicationId: ouvert.id, code: "depot" },
        })).dueAt,
      );

    const avant = await depotDe();
    verifier(avant === "2027-06-03", `le dépôt est calculé sur 90 jours (${avant})`);

    /*
      Une échéance déjà faite : elle doit traverser le recalcul. Une
      donnée détruite par un recalcul ne se retrouve pas.
    */
    await db.deadline.updateMany({
      where: { applicationId: ouvert.id, code: "depot" },
      data: { doneAt: new Date("2026-10-01") },
    });

    /*
      Le second candidat s'ouvre **avant** la publication : elle archive
      v1, et `ouvrirDossier` ne sert que les versions en vigueur. Une
      fixture qui l'ouvrirait après décrirait un dossier que personne ne
      peut ouvrir.
    */
    rang += 1;
    const autre = await db.user.create({
      data: { email: `fumee-delai-b-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const conserve = await ouvrirDossier(autre.id, v1.id, CIBLE);
    await db.application.update({ where: { id: conserve.id }, data: { status: "ACTIF" } });

    const v2 = await db.visaRule.create({
      data: {
        countryCode: "BE", visaType: "emploi_kennismigrant", category: "EMPLOI", version: 2,
        effectiveFrom: new Date("2026-01-01"), rules: AVEC_PIECE(150) as never,
        sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
        verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
        nextReviewAt: RELECTURE_FIXTURE, status: "DRAFT",
      },
    });
    await publierLaRegle(v2.id, AUTRE, "Délai d'instruction allongé par l'autorité");

    const bilan = await propagerLaPublication(v2.id);
    verifier(
      bilan.dossiers === 2 && bilan.alertes === 2,
      `les deux candidats sont prévenus (${JSON.stringify(bilan)})`,
    );
    verifier(bilan.critiques === 0, "et aucun dossier n'est mis en pause pour autant");

    const alerte = await db.notification.findFirstOrThrow({
      where: { applicationId: ouvert.id, kind: "REGLEMENTATION" },
    });
    verifier(
      alerte.body.includes("60–150 jours") && alerte.body.includes("avance de 60 jours"),
      "et l'alerte dit le nouveau délai et l'avance qu'il impose",
    );

    /*
      INV-8 de bout en bout. L'alerte citait sa source sans la date de
      vérification — « source : ind.nl » seul, sur l'écran qui annonce
      qu'une règle a changé. Trois choses se vérifient ici et nulle part
      ailleurs : que la propagation écrit les deux, qu'elles désignent la
      **nouvelle** version et non la règle figée du dossier, et que la
      lecture les rend ensemble jusqu'à la phrase affichée.
    */
    {
      const { alertesDuCandidat } = await import("../src/server/lecture/alertes");
      const { libelleContexte } = await import("../src/domain/notifications/alerte");
      const neuve = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });

      verifier(
        alerte.sourceUrl === neuve.sourceUrl &&
          alerte.sourceVerifiedAt?.toISOString().slice(0, 10) ===
            neuve.verifiedAt.toISOString().slice(0, 10),
        `la source et sa date viennent de la version publiée (${alerte.sourceVerifiedAt?.toISOString().slice(0, 10)})`,
      );

      const lues = await alertesDuCandidat(alerte.userId);
      const lue = lues.alertes.find((a) => a.id === alerte.id);
      const phrase = lue ? libelleContexte(lue, new Date()) : "";
      verifier(
        phrase.includes("source :") && phrase.includes("vérifiée le"),
        `et la ligne affichée porte les deux (« ${phrase} »)`,
      );
    }

    // INV-3 : rien n'a bougé tant qu'il n'a pas tranché.
    verifier(
      (await depotDe()) === avant,
      "tant qu'il n'a pas tranché, son échéancier ne bouge pas (INV-3)",
    );

    const migration = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: ouvert.id, toRuleId: v2.id },
    });
    /*
      Ce que l'écran d'arbitrage T-02 recevra, lu depuis le référentiel
      réel. Le délai y est facultatif : sans cette vérification, il
      pourrait cesser de remonter sans que rien ne le signale, et les deux
      cartes afficheraient « non renseigné » pour toujours.
    */
    const vue = await divergenceAArbitrer(migration.id, user.id);
    // R-13 (S.247), INV-8 : la mention est celle de la version proposée.
    verifier(
      vue.mention.source === new URL(v2.sourceUrl).hostname.replace(/^www\./u, "") &&
        vue.mention.verifieeLe === v2.verifiedAt.toISOString().slice(0, 10),
      `l'arbitrage porte la source officielle et la vérification de la version proposée (${JSON.stringify(vue.mention)})`,
    );
    verifier(
      vue.ancienne.delai?.max === 90 && vue.nouvelle.delai?.max === 150,
      `l'arbitrage reçoit les deux délais (${JSON.stringify([vue.ancienne.delai, vue.nouvelle.delai])})`,
    );
    verifier(
      vue.pieces.ajoutees.length === 1 &&
        vue.pieces.ajoutees[0]?.libelle === "Assurance maladie",
      `et la pièce exigée en plus, avec son libellé (${JSON.stringify(vue.pieces.ajoutees)})`,
    );

    const dossier = await db.application.findUniqueOrThrow({ where: { id: ouvert.id } });
    await arbitrerLaDivergence(dossier, migration.id, "MIGRER");

    const apres = await depotDe();
    verifier(apres === "2027-04-04", `migrer recalcule l'échéancier (${apres})`);

    const ligne = await db.deadline.findFirstOrThrow({
      where: { applicationId: ouvert.id, code: "depot" },
    });
    verifier(
      ligne.doneAt !== null,
      "et une échéance déjà faite le reste après recalcul",
    );

    // Et le dossier qui conserve garde sa version, donc son calendrier.
    const m2 = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: conserve.id, toRuleId: v2.id },
    });
    await arbitrerLaDivergence(
      await db.application.findUniqueOrThrow({ where: { id: conserve.id } }),
      m2.id,
      "CONSERVER",
    );
    const depotConserve = jour(
      (await db.deadline.findFirstOrThrow({
        where: { applicationId: conserve.id, code: "depot" },
      })).dueAt,
    );
    verifier(
      depotConserve === "2027-06-03",
      `conserver sa version garde son calendrier (${depotConserve})`,
    );

    /*
      WF-09 étape 4 — l'autre appelant du remplacement, jusqu'ici couvert
      par rien du tout. Ce que la route PUT exécute, sans la couche HTTP :
      le même couple, dans la même transaction. Extraire une décision sans
      éprouver ses deux appelants n'aurait déplacé le défaut que d'un cran.
    */
    const regleConservee = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    const REPORTEE = new Date("2027-11-01T00:00:00Z");
    await db.$transaction([
      ...(await remplacementDeLEcheancier(conserve.id, payload(regleConservee), REPORTEE)),
      db.application.update({ where: { id: conserve.id }, data: { targetDate: REPORTEE } }),
    ]);
    const replanifie = jour(
      (await db.deadline.findFirstOrThrow({
        where: { applicationId: conserve.id, code: "depot" },
      })).dueAt,
    );
    verifier(
      replanifie === "2027-08-03",
      `replanifier recalcule sur la version figée, pas sur la publiée (${replanifie})`,
    );
  }
  console.log("\nRG-14.1 — une version retirée ne se propose plus, et ne s'accepte plus");
  {
    /*
      « Une donnée non relue ne peut pas continuer à se présenter comme
      fiable. » La veille dépubliait, et l'arbitrage proposait quand même :
      le candidat acceptait, et son dossier se figeait sur une règle DRAFT.
      `ouvrirDossier` la refuse pourtant — la plateforme refusait d'y
      commencer et acceptait d'y aller.
    */
    rang += 10;
    const commune = {
      countryCode: "IT" as const, visaType: "emploi_kennismigrant" as const,
      category: "EMPLOI" as const, effectiveFrom: new Date("2026-01-01"),
      rules: brute.rules as never, sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      publishedAt: new Date("2026-01-01"),
    };
    const ancienne = await db.visaRule.create({
      data: { ...commune, version: 1, nextReviewAt: new Date("2029-01-01"),
        status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    // Relecture dépassée : c'est elle que la veille va retirer.
    const visee = await db.visaRule.create({
      data: { ...commune, version: 2, nextReviewAt: RELECTURE_FIXTURE, status: "PUBLISHED" },
    });

    const MOMENT = APRES_LA_RELECTURE;
    rang += 1;
    const candidat = await db.user.create({
      data: { email: `fumee-veille-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const sien = await db.application.create({
      data: { userId: candidat.id, visaRuleId: ancienne.id, status: "ACTIF" },
    });
    const aArbitrer = await db.ruleMigration.create({
      data: {
        applicationId: sien.id, fromRuleId: ancienne.id, toRuleId: visee.id,
        impact: "MAJEUR", diff: [] as never, alertedAt: MOMENT,
      },
    });

    verifier(
      (await divergenceAArbitrer(aArbitrer.id, candidat.id)).blocage === "AUCUN",
      "tant qu'elle est en vigueur, la migration est proposée",
    );

    const retirees = await depublierLesFichesEchues(MOMENT);
    verifier(retirees >= 1, `la veille retire la version visée (${retirees})`);

    verifier(
      (await divergenceAArbitrer(aArbitrer.id, candidat.id)).blocage === "EN_RELECTURE",
      "l'écran ne la propose plus, et dit que la relecture est en cause",
    );

    const dossierDuCandidat = await db.application.findUniqueOrThrow({ where: { id: sien.id } });
    const refus = await arbitrerLaDivergence(dossierDuCandidat, aArbitrer.id, "MIGRER", MOMENT)
      .then(() => null)
      .catch((e: { echec?: { corps?: string } }) => e.echec?.corps ?? "refus sans motif");
    verifier(
      refus?.includes("nos veilleurs la revérifient") === true,
      `et le serveur la refuse, avec son motif (${refus?.slice(0, 44)}…)`,
    );
    verifier(
      (await db.application.findUniqueOrThrow({ where: { id: sien.id } })).visaRuleId ===
        ancienne.id,
      "le dossier garde sa version",
    );

    /* « Conserver » reste ouvert : c'est le choix sûr, et il met fin à la pause. */
    const garde = await arbitrerLaDivergence(
      await db.application.findUniqueOrThrow({ where: { id: sien.id } }),
      aArbitrer.id,
      "CONSERVER",
      MOMENT,
    );
    verifier(garde.decision === "CONSERVER", "et conserver reste possible");
  }
  console.log("\nWF-11 — le dossier resté deux versions en arrière est rattrapé");
  {
    /*
      La propagation ne visait que les dossiers de la version
      immédiatement précédente. Un candidat qui n'arbitre pas restait sur
      v1 : la publication de v3 ciblait les dossiers de v2, et il
      n'entendait plus jamais parler de rien. Depuis que migrer vers une
      version archivée est refusé (RG-14.1), il était même sans issue —
      sa seule divergence pointait une v2 que v3 avait archivée.
    */
    rang += 10;
    const socle = {
      countryCode: "PT" as const, visaType: "etudes_mvv_vvr" as const,
      category: "ETUDES" as const, effectiveFrom: new Date("2026-01-01"),
      sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      nextReviewAt: new Date("2029-01-01"), publishedAt: new Date("2026-01-01"),
    };
    const avecFonds = (valeur: number) => ({
      ...(brute.rules as object),
      preuve_fonds: { valeur, devise: "EUR", periodicite: "annuel" },
    });

    const un = await db.visaRule.create({
      data: { ...socle, version: 1, rules: avecFonds(10000) as never,
        status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    rang += 1;
    const distrait = await db.user.create({
      data: { email: `fumee-succ-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const sonDossier = await db.application.create({
      data: { userId: distrait.id, visaRuleId: un.id, status: "ACTIF" },
    });

    /*
      Et un candidat qui a demandé l'oubli. Une alerte réglementaire part
      par courrier : RG-10.4 vaut ici comme pour les passes de nuit, et
      cette passe-ci ne filtrait rien.
    */
    rang += 1;
    const partant = await db.user.create({
      data: {
        email: `fumee-succ-partant-${rang}-${process.pid}@exemple.test`,
        role: "CANDIDAT",
        deletionRequestedAt: new Date("2027-03-30"),
      },
    });
    const dossierDuPartant = await db.application.create({
      data: { userId: partant.id, visaRuleId: un.id, status: "ACTIF" },
    });

    const deux = await db.visaRule.create({
      data: { ...socle, version: 2, rules: avecFonds(12000) as never, status: "PUBLISHED" },
    });
    verifier(
      (await propagerLaPublication(deux.id)).alertes === 1,
      "v2 le prévient",
    );
    verifier(
      (await db.notification.count({ where: { applicationId: dossierDuPartant.id } })) === 0,
      "et celui qui a demandé l'oubli n'est pas prévenu (RG-10.4)",
    );

    /* Il n'arbitre pas. v3 paraît. */
    await db.visaRule.update({
      where: { id: deux.id },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-09-01") },
    });
    const trois = await db.visaRule.create({
      data: { ...socle, version: 3, rules: avecFonds(15000) as never, status: "PUBLISHED" },
    });
    const bilanTrois = await propagerLaPublication(trois.id);
    verifier(
      bilanTrois.alertes === 1,
      `et v3 le rattrape, deux versions plus loin (${JSON.stringify(bilanTrois)})`,
    );

    const vers3 = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: sonDossier.id, toRuleId: trois.id },
    });
    verifier(
      vers3.fromRuleId === un.id,
      "la divergence part de SA version, pas de celle que v3 remplace",
    );

    /*
      Et le diff qu'il lit est celui de v1 à v3 : lui montrer v2→v3 lui
      cacherait la moitié de ce qui a changé pour lui. 10 000 → 15 000, et
      non 12 000 → 15 000.
    */
    const lignes = vers3.diff as unknown as { champ: string; avant: unknown; apres: unknown }[];
    const fonds = lignes.find((l) => l.champ === "preuve_fonds");
    verifier(
      fonds?.avant === 10000 && fonds?.apres === 15000,
      `et il porte l'écart depuis sa version (${JSON.stringify(fonds)})`,
    );

    verifier(
      (await divergenceAArbitrer(vers3.id, distrait.id)).blocage === "AUCUN",
      "cette fois, il peut migrer",
    );

    /*
      Et la divergence morte dit la **vraie** cause. v2 n'est pas en
      relecture — la sienne est au 2029 — elle est remplacée. Annoncer une
      vérification ferait attendre une remise en vigueur qui n'aura jamais
      lieu, alors qu'une divergence arbitrable l'attend déjà.
    */
    const vers2 = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: sonDossier.id, toRuleId: deux.id },
    });
    verifier(
      (await divergenceAArbitrer(vers2.id, distrait.id)).blocage === "REMPLACEE",
      `la comparaison morte se dit remplacée, non en relecture (${(await divergenceAArbitrer(vers2.id, distrait.id)).blocage})`,
    );
    const motifServeur = await arbitrerLaDivergence(
      await db.application.findUniqueOrThrow({ where: { id: sonDossier.id } }),
      vers2.id,
      "MIGRER",
    )
      .then(() => null)
      .catch((e: { echec?: { corps?: string } }) => e.echec?.corps ?? "");
    verifier(
      motifServeur?.includes("plus récente") === true &&
        motifServeur?.includes("revérifi") === false,
      `et le serveur dit la même chose (${motifServeur?.slice(0, 46)}…)`,
    );

    /*
      L'écran ouvre la divergence qui vise la version la plus récente. La
      plus ancienne non arbitrée lui présentait d'abord une comparaison
      morte, qu'il devait écarter avant de voir celle qui compte.
    */
    const ouverte = await db.ruleMigration.findFirstOrThrow({
      where: { decision: null, application: { userId: distrait.id } },
      orderBy: { toRule: { version: "desc" } },
      include: { toRule: true },
    });
    verifier(
      ouverte.toRule.version === 3,
      `et l'écran ouvre celle qui compte (v${ouverte.toRule.version})`,
    );
  }

  console.log("\nWF-11 — migrer accepte la nouvelle version en entier, pas seulement ses pièces neuves");
  {
    /*
      L'arbitrage n'ajoutait que les pièces dont le **code** était inconnu.
      Une pièce qui survit gardait donc le libellé, le caractère
      obligatoire, le remède et la durée de validité de l'ancienne version
      — alors que l'écran de divergence l'annonce « ajoutée » dès qu'elle
      devient obligatoire. L'écran promettait une ligne que la migration
      ne posait pas.

      Ce bloc ouvre son propre pays : les dossiers des blocs précédents
      vivent sur les mêmes procédures, et une propagation vise toutes les
      versions antérieures.
    */
    rang += 10;
    const socle = {
      countryCode: "MA" as const, visaType: "etudes_mvv_vvr" as const,
      category: "ETUDES" as const, effectiveFrom: new Date("2026-01-01"),
      sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      nextReviewAt: new Date("2029-01-01"), publishedAt: new Date("2026-01-01"),
    };
    const PIECES = (brute.rules as never as {
      pieces_requises: { code: string; libelle: string; obligatoire: boolean }[];
    }).pieces_requises;
    const avecDiplome = (diplome: Record<string, unknown>) => ({
      ...(brute.rules as object),
      pieces_requises: PIECES.map((x) => (x.code === "diplome" ? { ...x, ...diplome } : x)),
    });

    /*
      v1 est en vigueur le temps que le dossier s'ouvre dessus :
      `ouvrirDossier` est le seul créateur de dossiers, et il refuse une
      version archivée. Une fixture qui poserait un dossier sur une v1
      déjà retirée décrirait un état que le produit ne sait pas produire.
    */
    const v1 = await db.visaRule.create({
      data: {
        ...socle, version: 1, status: "PUBLISHED",
        rules: avecDiplome({ obligatoire: false, libelle: "Diplôme" }) as never,
      },
    });

    rang += 1;
    const candidat = await db.user.create({
      data: { email: `fumee-pub-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const dossier = await ouvrirDossier(candidat.id, v1.id, new Date("2027-09-01"));
    await db.application.update({ where: { id: dossier.id }, data: { status: "ACTIF" } });

    await db.visaRule.update({
      where: { id: v1.id },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    const v2 = await db.visaRule.create({
      data: {
        ...socle, version: 2, status: "PUBLISHED",
        rules: avecDiplome({
          obligatoire: true,
          libelle: "Diplôme le plus élevé, légalisé",
          validite_mois: 6,
          nature: "demarche",
        }) as never,
      },
    });

    const initiale = await db.document.findFirstOrThrow({
      where: { applicationId: dossier.id, code: "diplome" },
    });
    verifier(
      !initiale.required && initiale.validityMonths === null,
      `sur la v1, le diplôme est complémentaire et ne périme pas (obligatoire=${initiale.required})`,
    );

    /* Le candidat a déjà fourni sa pièce, déposée le 1er mai, et elle est conforme. */
    const DEPOSE = new Date("2026-05-01T09:00:00Z");
    await db.documentVersion.create({
      data: {
        documentId: initiale.id, rank: 1, objectKey: "cle-diplome",
        uploadedAt: DEPOSE, scanState: "SAINE", scannedAt: DEPOSE,
      },
    });
    await db.document.update({
      where: { applicationId_code: { applicationId: dossier.id, code: "diplome" } },
      data: { status: "CONFORME", feedback: "Lisible et complet." },
    });

    await propagerLaPublication(v2.id);
    const migration = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: dossier.id, toRuleId: v2.id },
    });
    const vue = await divergenceAArbitrer(migration.id, candidat.id);
    verifier(
      vue.pieces.ajoutees.some((x) => x.code === "diplome"),
      `l'écran annonce le diplôme parmi les pièces gagnées (${vue.pieces.ajoutees.map((x) => x.code).join(", ")})`,
    );

    const frais = await db.application.findUniqueOrThrow({ where: { id: dossier.id } });
    const rendu = await arbitrerLaDivergence(frais, migration.id, "MIGRER");
    verifier(
      rendu.piecesAjoutees.includes("Diplôme le plus élevé, légalisé"),
      `et l'arbitrage rend la même pièce (${JSON.stringify(rendu.piecesAjoutees)})`,
    );
    /*
      Et elle seule : réaligner toute la checklist ferait nommer au
      candidat des pièces qui n'ont pas bougé, et la mention de
      confirmation n'apprendrait plus rien.
    */
    verifier(
      rendu.piecesAjoutees.length === 1,
      `et rien d'autre — les pièces inchangées ne sont pas nommées (${rendu.piecesAjoutees.length})`,
    );

    const apres = await db.document.findFirstOrThrow({
      where: { applicationId: dossier.id, code: "diplome" },
    });
    verifier(
      apres.required && apres.family === "OBLIGATOIRE",
      `la pièce devenue obligatoire l'est en base (obligatoire=${apres.required}, ${apres.family})`,
    );
    verifier(
      apres.remedy === "DEMARCHE",
      `le remède suit la nouvelle version (${apres.remedy})`,
    );
    verifier(
      apres.validityMonths === 6,
      `et sa durée de validité aussi (${apres.validityMonths})`,
    );
    verifier(
      apres.label === "Diplôme le plus élevé, légalisé",
      `le libellé décrit l'exigence du dossier (« ${apres.label} »)`,
    );

    /* RG-11.1 — on ajoute et on réaligne, on ne retire pas. */
    verifier(
      apres.status === "CONFORME" && apres.feedback === "Lisible et complet.",
      `ce que le candidat a produit traverse intact (${apres.status})`,
    );
    /*
      La péremption, elle, n'appartient pas au candidat : elle se déduit de
      sa date de dépôt et de la durée que la règle annonce. La pièce ne
      périmait pas, la v2 lui donne six mois, et six mois après le 1er mai
      font le 1er novembre. La laisser nulle aurait dit « ne périme
      jamais » sous une règle qui la borne.
    */
    verifier(
      apres.expiresAt?.toISOString().slice(0, 10) === "2026-11-01",
      `et sa péremption se recalcule depuis son dépôt (${apres.expiresAt?.toISOString().slice(0, 10)})`,
    );
    const total = await db.document.count({ where: { applicationId: dossier.id } });
    verifier(total === PIECES.length, `aucune pièce n'est retirée (${total})`);
  }

  console.log("\nWF-11 — la pièce que la nouvelle version ne demande plus cesse de bloquer");
  {
    /*
      Le symétrique du bloc précédent, et aussi silencieux. Une pièce
      absente de `pieces_requises` n'était ni créée ni réalignée : elle
      restait obligatoire et requise, donc comptée parmi les requises par
      `computeCompleteness`. L'écran disait « ta checklist perd : Diplôme
      — elle ne se demande plus », le candidat migrait, et son dossier
      restait ACTIF pour une pièce que plus personne ne réclame.
    */
    rang += 10;
    const socle = {
      countryCode: "SN" as const, visaType: "emploi_kennismigrant" as const,
      category: "EMPLOI" as const, effectiveFrom: new Date("2026-01-01"),
      sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      nextReviewAt: new Date("2029-01-01"), publishedAt: new Date("2026-01-01"),
    };
    const PIECES_K = (brute.rules as never as {
      pieces_requises: { code: string; libelle: string; obligatoire: boolean }[];
    }).pieces_requises;

    const v1 = await db.visaRule.create({
      data: {
        ...socle, version: 1, status: "PUBLISHED",
        rules: {
          ...(brute.rules as object),
          pieces_requises: PIECES_K.map((x) =>
            x.code === "diplome" ? { ...x, obligatoire: true } : x,
          ),
        } as never,
      },
    });

    rang += 1;
    const candidat = await db.user.create({
      data: { email: `fumee-pub-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const dossier = await ouvrirDossier(candidat.id, v1.id, new Date("2027-09-01"));
    await db.application.update({ where: { id: dossier.id }, data: { status: "ACTIF" } });

    /* Tout est fourni, sauf le diplôme — que la v2 va cesser d'exiger. */
    await db.document.updateMany({
      where: { applicationId: dossier.id, code: { not: "diplome" } },
      data: { status: "CONFORME" },
    });
    await recalculerCompletude(dossier.id);
    const avant = await db.application.findUniqueOrThrow({ where: { id: dossier.id } });
    verifier(
      avant.status === "ACTIF",
      `le diplôme manquant empêche le dossier d'être prêt (${avant.status})`,
    );

    await db.visaRule.update({
      where: { id: v1.id },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    const v2 = await db.visaRule.create({
      data: {
        ...socle, version: 2, status: "PUBLISHED",
        rules: {
          ...(brute.rules as object),
          pieces_requises: PIECES_K.filter((x) => x.code !== "diplome"),
        } as never,
      },
    });
    await propagerLaPublication(v2.id);

    const migration = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: dossier.id, toRuleId: v2.id },
    });
    const vue = await divergenceAArbitrer(migration.id, candidat.id);
    verifier(
      vue.pieces.retirees.some((x) => x.code === "diplome" && !x.encoreDemandee),
      `l'écran annonce le diplôme retiré et plus demandé (${JSON.stringify(vue.pieces.retirees)})`,
    );

    const frais = await db.application.findUniqueOrThrow({ where: { id: dossier.id } });
    const rendu = await arbitrerLaDivergence(frais, migration.id, "MIGRER");
    verifier(
      rendu.piecesLiberees.includes("Diplôme"),
      `et l'arbitrage la rend parmi les pièces libérées (${JSON.stringify(rendu.piecesLiberees)})`,
    );

    await recalculerCompletude(dossier.id);
    const doc = await db.document.findFirstOrThrow({
      where: { applicationId: dossier.id, code: "diplome" },
    });
    verifier(
      !doc.required && doc.family === "COMPLEMENTAIRE",
      `la pièce ne bloque plus (obligatoire=${doc.required}, ${doc.family})`,
    );
    verifier(doc.status === "ATTENDUE", `et sa ligne reste — RG-11.1 (${doc.status})`);

    const apres = await db.application.findUniqueOrThrow({ where: { id: dossier.id } });
    verifier(
      apres.status === "PRET" && apres.readyAt !== null,
      `le dossier devient prêt sur une exigence que plus personne ne réclame (${apres.status})`,
    );
  }

  console.log("\nRG-06.6 — une durée de validité qui change ne passe plus en silence");
  {
    /*
      `comparerLesVersions` ne regardait pas la durée de validité. Une
      version qui ne changeait qu'elle rendait `MINEUR` avec un diff vide,
      et la propagation passe son chemin sur ce couple : aucune
      divergence, aucune notification, et un dossier qui gardait
      l'ancienne durée pour toujours — l'arbitrage étant le seul chemin
      qui réaligne sa checklist.

      Le sens compte : raccourcie, elle rend périmée le jour du dépôt une
      pièce demandée à la date que l'échéancier annonçait.
    */
    rang += 10;
    const socle = {
      countryCode: "CI" as const, visaType: "etudes_mvv_vvr" as const,
      category: "ETUDES" as const, effectiveFrom: new Date("2026-01-01"),
      sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      nextReviewAt: new Date("2029-01-01"), publishedAt: new Date("2026-01-01"),
    };
    const PIECES_V = (brute.rules as never as {
      pieces_requises: { code: string; libelle: string; obligatoire: boolean }[];
    }).pieces_requises;
    const avecValidite = (valeur: number) => ({
      ...(brute.rules as object),
      pieces_requises: PIECES_V.map((x) =>
        x.code === "diplome" ? { ...x, obligatoire: true, validite_mois: valeur } : x,
      ),
    });

    const v1 = await db.visaRule.create({
      data: { ...socle, version: 1, status: "PUBLISHED", rules: avecValidite(6) as never },
    });

    rang += 1;
    const candidat = await db.user.create({
      data: { email: `fumee-pub-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const dossier = await ouvrirDossier(candidat.id, v1.id, new Date("2027-09-01"));
    await db.application.update({ where: { id: dossier.id }, data: { status: "ACTIF" } });

    const initiale = await db.document.findFirstOrThrow({
      where: { applicationId: dossier.id, code: "diplome" },
    });
    verifier(initiale.validityMonths === 6, `la pièce vaut six mois (${initiale.validityMonths})`);

    await db.visaRule.update({
      where: { id: v1.id },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    const v2 = await db.visaRule.create({
      data: { ...socle, version: 2, status: "PUBLISHED", rules: avecValidite(3) as never },
    });

    /* La seule différence entre les deux versions est cette durée. */
    const bilan = await propagerLaPublication(v2.id);
    verifier(
      bilan.alertes === 1,
      `la publication prévient, alors qu'elle ne change qu'une durée (${JSON.stringify(bilan)})`,
    );

    const migration = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: dossier.id, toRuleId: v2.id },
    });
    verifier(migration.impact === "MAJEUR", `elle gêne sans rendre inéligible (${migration.impact})`);

    const vue = await divergenceAArbitrer(migration.id, candidat.id);
    const ligne = vue.pieces.validites.find((x) => x.code === "diplome");
    verifier(
      ligne?.avant === 6 && ligne.apres === 3,
      `l'écran porte les deux durées avant qu'il tranche (${JSON.stringify(ligne)})`,
    );

    const frais = await db.application.findUniqueOrThrow({ where: { id: dossier.id } });
    await arbitrerLaDivergence(frais, migration.id, "MIGRER");
    const apres = await db.document.findFirstOrThrow({
      where: { applicationId: dossier.id, code: "diplome" },
    });
    verifier(
      apres.validityMonths === 3,
      `et la checklist porte la nouvelle durée après migration (${apres.validityMonths})`,
    );
  }

  console.log("\nRG-06.6 — une pièce déposée ne reste pas conforme sous une durée raccourcie");
  {
    /*
      `expiresAt` est calculée **au dépôt**. Migrer vers une version qui
      raccourcit la durée la laissait telle quelle, et les deux se
      contredisaient sur le même écran : « valable 3 mois » d'un côté, une
      péremption de 2027 de l'autre, statut conforme. La pièce était
      périmée depuis deux mois, la passe de péremption ne trouvait rien, et
      le dossier pouvait être déclaré prêt dessus.
    */
    rang += 10;
    const socle = {
      countryCode: "CM" as const, visaType: "etudes_mvv_vvr" as const,
      category: "ETUDES" as const, effectiveFrom: new Date("2026-01-01"),
      sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      nextReviewAt: new Date("2029-01-01"), publishedAt: new Date("2026-01-01"),
    };
    const PIECES_P = (brute.rules as never as {
      pieces_requises: { code: string; libelle: string; obligatoire: boolean }[];
    }).pieces_requises;
    const avecValidite = (valeur: number) => ({
      ...(brute.rules as object),
      pieces_requises: PIECES_P.map((x) =>
        x.code === "diplome" ? { ...x, obligatoire: true, validite_mois: valeur } : x,
      ),
    });

    /* Déposé il y a cinq mois, sous une règle qui donnait douze mois. */
    const DEPOSE = new Date("2026-04-22T10:00:00Z");
    const MAINTENANT = new Date("2026-09-22T10:00:00Z");

    const v1 = await db.visaRule.create({
      data: { ...socle, version: 1, status: "PUBLISHED", rules: avecValidite(12) as never },
    });
    rang += 1;
    const candidat = await db.user.create({
      data: { email: `fumee-pub-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const dossier = await ouvrirDossier(candidat.id, v1.id, new Date("2027-09-01"));
    await db.application.update({ where: { id: dossier.id }, data: { status: "ACTIF" } });

    const piece = await db.document.findFirstOrThrow({
      where: { applicationId: dossier.id, code: "diplome" },
    });
    await db.documentVersion.create({
      data: {
        documentId: piece.id, rank: 1, objectKey: "cle",
        uploadedAt: DEPOSE, scanState: "SAINE", scannedAt: DEPOSE,
      },
    });
    await db.document.update({
      where: { id: piece.id },
      data: { status: "CONFORME", expiresAt: dateDePeremption(12, DEPOSE) },
    });
    const initiale = await db.document.findUniqueOrThrow({ where: { id: piece.id } });
    verifier(
      initiale.expiresAt?.toISOString().slice(0, 10) === "2027-04-22",
      `la pièce déposée périme dans un an (${initiale.expiresAt?.toISOString().slice(0, 10)})`,
    );

    await db.visaRule.update({
      where: { id: v1.id },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    const v2 = await db.visaRule.create({
      data: { ...socle, version: 2, status: "PUBLISHED", rules: avecValidite(3) as never },
    });
    await propagerLaPublication(v2.id, MAINTENANT);

    const migration = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: dossier.id, toRuleId: v2.id },
    });
    const frais = await db.application.findUniqueOrThrow({ where: { id: dossier.id } });
    await arbitrerLaDivergence(frais, migration.id, "MIGRER", MAINTENANT);

    const apres = await db.document.findUniqueOrThrow({ where: { id: piece.id } });
    verifier(
      apres.expiresAt?.toISOString().slice(0, 10) === "2026-07-22",
      `la péremption se recalcule depuis le dépôt, pas depuis l'ancienne date (${apres.expiresAt?.toISOString().slice(0, 10)})`,
    );

    /*
      Et la suite ne s'invente pas ici : la passe de péremption reprend la
      pièce avec le message actionnable qu'elle sait déjà écrire.
    */
    /*
      RG-10.4 — et elle n'écrit rien à qui a demandé l'oubli.

      `acces/suppression.ts` énonce la règle et nomme « les deux passes de
      nuit » qui l'ignoraient. Il y en avait trois : celle-ci écrivait sans
      filtre. Le corps qu'elle envoie finit par « Téléverse une version à
      jour pour la remplacer » — une consigne d'agir, adressée à quelqu'un
      qui vient de demander à partir.

      Le compte est dans l'état que la règle vise : suppression demandée,
      anonymisation pas encore faite, donc `deletedAt` nul. C'est celui
      qu'ouvre une panne du stockage objet, et il peut durer jusqu'à la
      reprise du lendemain.
    */
    const partant = await db.user.create({
      data: {
        email: `fumee-perem-oubli-${process.pid}@exemple.test`,
        role: "CANDIDAT",
        deletionRequestedAt: new Date(MAINTENANT.getTime() - 2 * 86400000),
      },
    });
    const sonDossier = await db.application.create({
      data: { userId: partant.id, visaRuleId: v1.id, status: "ACTIF" },
    });
    const saPiece = await db.document.create({
      data: {
        applicationId: sonDossier.id,
        code: "passeport",
        label: "Passeport",
        family: "OBLIGATOIRE",
        required: true,
        status: "CONFORME",
        expiresAt: new Date(MAINTENANT.getTime() - 3 * 86400000),
      },
    });

    const bilan = await declasserLesPiecesEchues(MAINTENANT);
    const final = await db.document.findUniqueOrThrow({ where: { id: piece.id } });
    verifier(
      bilan.pieces === 1 && final.status === "EXPIREE" && final.remedy === "REMPLACER",
      `la passe du jour la déclasse et dit quoi faire (${final.status}/${final.remedy}, ${JSON.stringify(bilan)})`,
    );

    verifier(
      (await db.notification.count({ where: { userId: partant.id } })) === 0,
      "et celui qui a demandé l'oubli ne reçoit rien (RG-10.4)",
    );
    /*
      Ni ne voit sa pièce retouchée : le filtre porte sur le dossier, pas
      sur la seule notification. Déclasser la pièce d'un compte qui s'en
      va n'apprend rien à personne — elle est sur le chemin de la purge,
      et rien n'efface `deletionRequestedAt`.
    */
    verifier(
      (await db.document.findUniqueOrThrow({ where: { id: saPiece.id } })).status === "CONFORME",
      "ni ne voit sa pièce retouchée par une passe qui ne le concerne plus",
    );
    verifier(
      bilan.pieces === 1,
      `et le bilan ne la compte pas (${JSON.stringify(bilan)})`,
    );

    /*
      S.251 — une pièce dont l'alerte échoue n'arrête pas la passe, et
      n'est pas déclassée sans que le candidat soit prévenu.
    */
    console.log("\nS.251 — une alerte refusée n'arrête pas la péremption des autres pièces");
    const pieceEchue = async (suffixe: string) => {
      const user = await db.user.create({
        data: { email: `fumee-perem-${suffixe}-${process.pid}@exemple.test`, role: "CANDIDAT" },
      });
      const dossier = await db.application.create({
        data: { userId: user.id, visaRuleId: v1.id, status: "ACTIF" },
      });
      const document = await db.document.create({
        data: {
          applicationId: dossier.id,
          code: "passeport",
          label: "Passeport",
          family: "OBLIGATOIRE",
          required: true,
          status: "CONFORME",
          expiresAt: new Date(MAINTENANT.getTime() - 3 * 86400000),
        },
      });
      return { user, dossier, document };
    };
    // Le premier lu est celui qui échoue : avant, la passe levait sur lui.
    const enPanne = await pieceEchue("panne");
    const saine = await pieceEchue("saine");
    const lever = await panneEnBase(
      "Notification",
      "INSERT",
      `NEW."applicationId" = '${enPanne.dossier.id}'`,
    );
    let tombee = false;
    let partiel: Awaited<ReturnType<typeof declasserLesPiecesEchues>> | null = null;
    try {
      partiel = await declasserLesPiecesEchues(MAINTENANT);
    } catch {
      tombee = true;
    } finally {
      await lever();
    }
    verifier(!tombee, "la passe va à son terme");
    verifier(
      partiel?.incidents.length === 1 && partiel.incidents[0]!.includes(enPanne.document.id),
      `la pièce en échec est nommée au bilan (${JSON.stringify(partiel?.incidents)})`,
    );
    verifier(
      (await db.document.findUniqueOrThrow({ where: { id: saine.document.id } })).status ===
        "EXPIREE" && (await db.notification.count({ where: { userId: saine.user.id } })) === 1,
      "l'autre pièce est déclassée, et son candidat prévenu",
    );
    verifier(
      (await db.document.findUniqueOrThrow({ where: { id: enPanne.document.id } })).status ===
        "CONFORME",
      "la pièce dont l'alerte a échoué n'est pas déclassée en silence",
    );
    const reprisePerem = await declasserLesPiecesEchues(MAINTENANT);
    verifier(
      reprisePerem.incidents.length === 0 &&
        reprisePerem.pieces === 1 &&
        (await db.document.findUniqueOrThrow({ where: { id: enPanne.document.id } })).status ===
          "EXPIREE" &&
        (await db.notification.count({ where: { userId: enPanne.user.id } })) === 1,
      `la passe suivante la déclasse et prévient (${JSON.stringify(reprisePerem)})`,
    );
  }

  /*
    ── B-02 n'écrit jamais dans la version qu'un dossier a figée ────────

    `editionDeLaRegle` rendait `versions.find(DRAFT) ?? cible`, et rien
    dans `src/` ne créait de version : sur une procédure publiée sans
    brouillon, l'écran ouvrait la ligne en vigueur, l'appelait
    « brouillon », et l'enregistrement la réécrivait. C'est la ligne que
    `Application.visaRuleId` fige — INV-3.
  */
  console.log("\nB-02 ouvre la version suivante au lieu de réécrire celle en vigueur");
  {
    /*
      Sa propre procédure : les cas précédents ont laissé des versions —
      dont des brouillons — sur `NL/emploi_kennismigrant`, et ce cas-ci
      décrit précisément une procédure qui n'en a aucun.
    */
    const enVigueur = await db.visaRule.create({
      data: {
        countryCode: "NL",
        visaType: "etudes_sans_brouillon",
        category: "ETUDES",
        version: 1,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date("2026-01-01"),
        verifiedBy: REDACTEUR.email,
        nextReviewAt: new Date("2029-01-01"),
        status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const { application } = await dossierPret(enVigueur.id);
    const libelleGele = payload(enVigueur).libelle;

    const vueAvant = (await editionDeLaRegle(enVigueur.id))!;
    verifier(!vueAvant.brouillonExistant, "aucun brouillon n'existe, et la vue le dit");
    verifier(
      vueAvant.versionAEcrire === 2,
      `elle annonce la version qui s'ouvrira (${vueAvant.versionAEcrire})`,
    );

    const ecrit = await enregistrerLesTextes(
      enVigueur.id,
      {
        champ: "textes",
        libelleCandidat: "Permis de travail hautement qualifié (2027)",
        reserveCandidat: "Une réserve reformulée",
      },
      { email: REDACTEUR.email },
    );
    verifier(ecrit.versionOuverte, "l'enregistrement ouvre la version suivante");
    verifier(ecrit.id !== enVigueur.id, "il n'écrit pas dans la ligne en vigueur");
    verifier(ecrit.statut === "DRAFT", `la nouvelle naît en brouillon (${ecrit.statut})`);

    const relue = await db.visaRule.findUniqueOrThrow({ where: { id: enVigueur.id } });
    verifier(
      payload(relue).libelle === libelleGele,
      "la version que le dossier a figée n'a pas bougé — INV-3",
    );
    verifier(relue.status === "PUBLISHED", "et elle reste en vigueur");
    verifier(
      (await db.application.findUniqueOrThrow({ where: { id: application.id } })).visaRuleId ===
        enVigueur.id,
      "le dossier lit toujours la même version",
    );

    /* Le second enregistrement continue le brouillon, il n'en ouvre pas un autre. */
    const encore = await enregistrerLesTextes(
      enVigueur.id,
      { champ: "textes", libelleCandidat: "Permis de travail (2027)", reserveCandidat: "" },
      { email: REDACTEUR.email },
    );
    verifier(!encore.versionOuverte, "le second enregistrement continue le brouillon");
    verifier(encore.id === ecrit.id, "et écrit dans la même ligne");

    const vueApres = (await editionDeLaRegle(enVigueur.id))!;
    verifier(vueApres.brouillonExistant, "la vue voit désormais un brouillon");
    verifier(
      vueApres.brouillon.version === ecrit.version,
      `et montre celui qui vient d'être ouvert (v${vueApres.brouillon.version})`,
    );

    /* Et la publication met en vigueur la nouvelle, en archivant l'ancienne. */
    const publiee = await publierLaRegle(ecrit.id, AUTRE, "Relevé de la source du jour");
    verifier(publiee.publiee === ecrit.id, "la publication met en vigueur le brouillon");
    verifier(publiee.archivee === enVigueur.id, "et archive celle qui l'était");
    verifier(
      (await db.application.findUniqueOrThrow({ where: { id: application.id } })).visaRuleId ===
        enVigueur.id,
      "le dossier garde la sienne : publier ne migre personne (INV-3)",
    );
  }
  /*
    ── B-02 : publier ne fait pas du publieur le rédacteur — R-O03, S.183 ──

    « Publier enregistre d'abord » : l'écran renvoie les textes avant de
    publier, pour ne jamais mettre en vigueur un texte que l'écran ne montre
    pas. Cet enregistrement réécrivait `verifiedBy` même sans rien changer :
    l'administrateur qui relisait la version d'un veilleur en devenait le
    rédacteur, et WF-14 §4 refusait sa publication. Une modification de
    condition bloquante ne pouvait donc jamais être publiée depuis B-02.
    Relevé par la recette navigateur R-O03.
  */
  console.log("\nB-02 — un enregistrement sans changement ne fait pas du publieur le rédacteur");
  {
    const enVigueur = await db.visaRule.create({
      data: {
        countryCode: "NL",
        visaType: "emploi_second_lecteur",
        category: "EMPLOI",
        version: 1,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date("2026-01-01"),
        verifiedBy: "graine",
        nextReviewAt: new Date("2029-01-01"),
        status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const ecrit = await enregistrerLesTextes(
      enVigueur.id,
      { champ: "payload", payload: avecSeuil(ACTUEL - 1) as never },
      { email: REDACTEUR.email },
    );
    const textesDuBrouillon = async () => {
      const vue = (await editionDeLaRegle(enVigueur.id))!;
      return {
        champ: "textes" as const,
        libelleCandidat: vue.brouillon.libelleCandidat,
        reserveCandidat: vue.brouillon.reserveCandidat,
      };
    };
    const redacteurDu = async () =>
      (await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } })).verifiedBy;
    verifier((await redacteurDu()) === REDACTEUR.email, "le veilleur rédige le seuil abaissé");

    /* Un texte réellement modifié par l'administrateur : il devient rédacteur, et ne publie pas seul. */
    const modifies = await textesDuBrouillon();
    await enregistrerLesTextes(
      enVigueur.id,
      { ...modifies, libelleCandidat: `${modifies.libelleCandidat} (relu)` },
      AUTRE,
    );
    verifier((await redacteurDu()) === AUTRE.email, "un texte modifié fait de l'administrateur le rédacteur");
    let refuse = false;
    try {
      await publierLaRegle(ecrit.id, AUTRE, "Publication de sa propre version");
    } catch (erreur) {
      refuse = codeDe(erreur) === "etat_incompatible";
    }
    verifier(refuse, "et WF-14 §4 refuse alors sa publication");

    /* Le veilleur reprend la main ; l'administrateur publie par le chemin de l'écran. */
    const repris = await textesDuBrouillon();
    await enregistrerLesTextes(
      enVigueur.id,
      { ...repris, libelleCandidat: modifies.libelleCandidat },
      { email: REDACTEUR.email },
    );
    verifier((await redacteurDu()) === REDACTEUR.email, "le veilleur redevient le rédacteur");
    const avant = await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } });
    const inchange = await enregistrerLesTextes(enVigueur.id, await textesDuBrouillon(), AUTRE);
    verifier(inchange.id === ecrit.id, "l'enregistrement de l'écran vise le brouillon");
    const apres = await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } });
    verifier(apres.verifiedBy === REDACTEUR.email, `sans changement, le rédacteur reste le veilleur (${apres.verifiedBy})`);
    verifier(
      apres.verifiedAt?.getTime() === avant.verifiedAt?.getTime(),
      "et rien n'est réécrit, pas même la date de vérification",
    );
    const publiee = await publierLaRegle(ecrit.id, AUTRE, "Relue par l'administrateur");
    verifier(publiee.publiee === ecrit.id, "l'administrateur, second lecteur, publie depuis B-02");
  }
  /*
    ── B-02 : un seuil se modifie depuis l'écran — C-12, S.186 ──────────

    B-02 ne montrait ni n'éditait les valeurs des conditions : le seuil
    s'écrivait par la branche `payload`, que l'écran n'emploie pas. La
    branche `textes` porte désormais les seuils modifiés, recollés sur la
    ligne en base. Ce qu'on vérifie ici est la chaîne entière : seuil saisi,
    version ouverte, autres champs intacts, relecture exigée, publication
    par un second opérateur, divergence pour le dossier figé.
  */
  console.log("\nB-02 — un seuil saisi à l'écran ouvre la version, et sa publication se relit (C-12)");
  {
    const enVigueur = await db.visaRule.create({
      data: {
        countryCode: "NL",
        visaType: "emploi_seuil_b02",
        category: "EMPLOI",
        version: 1,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date("2026-01-01"),
        verifiedBy: "graine",
        nextReviewAt: new Date("2029-01-01"),
        status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const p = await dossierPret(enVigueur.id);
    const vue = (await editionDeLaRegle(enVigueur.id))!;
    const lue = vue.brouillon.conditions.find((c) => c.code === SEUIL);
    verifier(lue?.valeur === ACTUEL && lue.modifiable, `B-02 lit le seuil de ${SEUIL} (${String(lue?.valeur)})`);
    verifier(
      vue.brouillon.conditions.length === RULES.conditions.length,
      `et chaque condition de la version (${vue.brouillon.conditions.length})`,
    );

    const ecrit = await enregistrerLesTextes(
      enVigueur.id,
      {
        champ: "textes",
        libelleCandidat: vue.brouillon.libelleCandidat,
        reserveCandidat: vue.brouillon.reserveCandidat,
        seuils: { [SEUIL]: ACTUEL + 200 },
      },
      { email: REDACTEUR.email },
    );
    verifier(ecrit.versionOuverte && ecrit.version === 2, "le seuil saisi ouvre la version 2");
    const ouverte = await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } });
    const lu = payload(ouverte);
    verifier(
      lu.conditions.find((c) => c.code === SEUIL)?.valeur === ACTUEL + 200,
      "le brouillon porte le seuil relevé",
    );
    verifier(
      JSON.stringify(lu.conditions.filter((c) => c.code !== SEUIL)) ===
        JSON.stringify(payload(enVigueur).conditions.filter((c) => c.code !== SEUIL)),
      "et les autres conditions sont celles de la base",
    );
    const vigueurIntacte = await db.visaRule.findUniqueOrThrow({ where: { id: enVigueur.id } });
    verifier(
      payload(vigueurIntacte).conditions.find((c) => c.code === SEUIL)?.valeur === ACTUEL,
      "la version en vigueur n'est pas touchée (INV-3)",
    );

    const apresVue = (await editionDeLaRegle(enVigueur.id))!;
    const ligne = apresVue.brouillon.conditions.find((c) => c.code === SEUIL);
    verifier(ligne?.valeur === ACTUEL + 200, "B-02 relit le seuil du brouillon");

    let refusInconnue = "";
    try {
      await enregistrerLesTextes(
        enVigueur.id,
        { champ: "textes", libelleCandidat: vue.brouillon.libelleCandidat, reserveCandidat: vue.brouillon.reserveCandidat, seuils: { disparue: 3 } },
        { email: REDACTEUR.email },
      );
    } catch (erreur) {
      refusInconnue = `${codeDe(erreur)} ${corpsDe(erreur)}`;
    }
    verifier(
      refusInconnue.startsWith("champs_invalides") && refusInconnue.includes("disparue"),
      "un seuil pour une condition absente est refusé, nommé",
    );

    let refuse = "";
    try {
      await publierLaRegle(ecrit.id, REDACTEUR, "Seuil relevé par le veilleur seul");
    } catch (erreur) {
      refuse = corpsDe(erreur);
    }
    verifier(refuse.includes(SEUIL), "le rédacteur du seuil ne publie pas seul (WF-14 §4)");

    /*
      R-9 (S.243) : le relevé d'un collègue ne lève pas ce refus. Avant, il
      faisait du collègue le rédacteur : le rédacteur publiait alors son
      propre seuil, et c'est au collègue que la publication était refusée.
    */
    await consignerLeReleve(ecrit.id, "A_JOUR", undefined, AUTRE);
    let refuseApresReleve = "";
    try {
      await publierLaRegle(ecrit.id, REDACTEUR, "Seuil relevé, source relue par un collègue");
    } catch (erreur) {
      refuseApresReleve = corpsDe(erreur);
    }
    verifier(
      refuseApresReleve.includes(SEUIL),
      "après le relevé « à jour » d'un collègue, le rédacteur du seuil ne publie toujours pas seul (R-9)",
    );
    await db.sourceCheck.deleteMany({
      where: { sourceUrl: (await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } })).sourceUrl },
    });

    const publiee = await publierLaRegle(ecrit.id, AUTRE, "Relu par un second opérateur");
    verifier(publiee.publiee === ecrit.id && publiee.divergenceMiseEnFile, "un second opérateur publie, la divergence part");
    await propagerLaPublication(ecrit.id);
    const migration = await db.ruleMigration.findFirst({
      where: { applicationId: p.application.id, toRuleId: ecrit.id },
    });
    verifier(migration !== null, `le dossier figé sur la version 1 est prévenu (${migration?.impact ?? "aucune"})`);
  }
  /*
    ── Une version dépubliée par l'échéance reste figée — revue C1 ─────

    RG-14.1 repasse en `DRAFT` une version en vigueur dont la relecture
    est dépassée. Elle reste celle des dossiers qui l'ont figée. Choisie
    comme brouillon par son seul statut, B-02 la réécrivait en place ; et
    la version suivante, qui recopie son échéance dépassée, était remise
    en ligne par un simple relevé, sans `publierLaRegle`.
  */
  console.log("\nUne version dépubliée par l'échéance n'est ni réécrite ni remplacée par un relevé (C1)");
  {
    const v1 = await db.visaRule.create({
      data: {
        countryCode: "NL",
        visaType: "etudes_depubliee",
        category: "ETUDES",
        version: 1,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date("2026-01-01"),
        verifiedBy: REDACTEUR.email,
        nextReviewAt: new Date("2026-03-01"),
        status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    const { application } = await dossierPret(v1.id);
    const libelleGele = payload(v1).libelle;

    await depublierLesFichesEchues(new Date("2026-09-22"));
    const depubliee = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    verifier(depubliee.status === "DRAFT", "l'échéance a retiré la v1 de l'affichage");

    const vue = (await editionDeLaRegle(v1.id))!;
    verifier(!vue.brouillonExistant, "B-02 ne la prend pas pour un brouillon");
    verifier(vue.versionAEcrire === 2, `et annonce la version qui s'ouvrira (${vue.versionAEcrire})`);

    const ecrit = await enregistrerLesTextes(
      v1.id,
      {
        champ: "textes",
        libelleCandidat: "Études aux Pays-Bas (2027)",
        reserveCandidat: "Une réserve reformulée",
      },
      { email: REDACTEUR.email },
    );
    verifier(ecrit.versionOuverte && ecrit.id !== v1.id, "l'enregistrement ouvre la v2");
    verifier(
      payload(await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } })).libelle === libelleGele,
      "la version dépubliée que le dossier a figée n'a pas bougé — INV-3",
    );

    const parLaBase = await db.visaRule
      .update({ where: { id: v1.id }, data: { rules: { libelle: "réécrite" } as never } })
      .then(() => "écrite")
      .catch((e: unknown) => String(e));
    verifier(
      parLaBase.includes("INV-3"),
      `et la base refuse de la réécrire par un autre chemin (${
        parLaBase.includes("INV-3") ? "refus INV-3" : parLaBase.slice(0, 80)
      })`,
    );

    const releve = await consignerLeReleve(ecrit.id, "A_JOUR", undefined, REDACTEUR);
    const v2 = await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } });
    verifier(
      !releve.republiee && v2.status === "DRAFT" && v2.publishedAt === null,
      `un relevé ne met pas en ligne un brouillon jamais publié (${v2.status})`,
    );

    /*
      R-9 (S.243) : le relevé d'un tiers ne fait pas de lui le rédacteur.
      AUTRE relève « à jour » le brouillon écrit par REDACTEUR ; REDACTEUR
      reste le rédacteur. Le refus de publication qui en dépend est éprouvé
      plus haut, sur le brouillon au seuil modifié : celui-ci n'est qu'une
      clarification, que son rédacteur publie seul.
    */
    await consignerLeReleve(ecrit.id, "A_JOUR", undefined, AUTRE);
    const apresTiers = await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } });
    verifier(
      apresTiers.verifiedBy === REDACTEUR.email,
      `le relevé d'un tiers laisse le rédacteur du brouillon (${apresTiers.verifiedBy})`,
    );
    verifier(
      (await db.auditLog.count({
        where: { action: "regle.releve-brouillon", target: `visaRule:${ecrit.id}`, actorId: AUTRE.id },
      })) === 1,
      "le relevé du tiers est au journal, à son nom",
    );

    const publiee = await publierLaRegle(ecrit.id, AUTRE, "Relevé de la source du jour");
    verifier(publiee.archivee === v1.id, "c'est la publication qui remplace la v1, en l'archivant");
    verifier(publiee.divergenceMiseEnFile, "et la divergence part vers les dossiers");
    verifier(
      (await db.application.findUniqueOrThrow({ where: { id: application.id } })).visaRuleId ===
        v1.id,
      "le dossier garde la v1 jusqu'à ce qu'il tranche (INV-3)",
    );

    // Le relevé a écrit sa ligne dans `SourceCheck`. Le bloc WF-14 qui
    // suit part d'une table vide : on lui rend l'état qu'il décrit.
    await db.sourceCheck.deleteMany({ where: { sourceUrl: v2.sourceUrl } });
  }
  console.log("\nWF-11 — le dossier mis en pause est retrouvé par la publication suivante");
  {
    /*
      La passe ne visait que les dossiers `ACTIF` et `PRET`. Or elle écrit
      `SUSPENDU` elle-même : une divergence critique met le dossier en
      pause « le temps que tu regardes ». S'il ne regardait pas, la
      publication suivante ne le voyait plus.

      Exécuté avant correction :

          v2 : {"dossiers":1,"alertes":1,"critiques":1}   dossier → SUSPENDU
          v3 : {"dossiers":0,"alertes":0,"critiques":0}
          divergences du dossier : [{"vers":"v2","impact":"CRITIQUE"}]
          à « migrer » : « une version plus récente est entrée en vigueur
                           depuis : c'est elle qui t'est proposée »
          dossier → SUSPENDU

      Elle ne lui était pas proposée. Sa seule divergence visait une v2 que
      v3 venait d'archiver, et migrer vers une version archivée est refusé
      (RG-14.1). Il ne lui restait que « conserver », donc figer son
      dossier sur une v1 vieille de deux versions — après avoir lu le
      contraire.

      C'est le défaut que le bloc précédent corrige pour la **version**, et
      que le filtre d'**état** rouvrait pour la seule classe d'impact que
      la passe met en pause : la plus grave.
    */
    rang += 10;
    const socle = {
      countryCode: "TN" as const, visaType: "emploi_kennismigrant" as const,
      category: "EMPLOI" as const, effectiveFrom: new Date("2026-01-01"),
      sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      nextReviewAt: new Date("2029-01-01"), publishedAt: new Date("2026-01-01"),
    };

    const un = await db.visaRule.create({
      data: { ...socle, version: 1, rules: avecSeuil(ACTUEL) as never,
        status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    rang += 1;
    const enPause = await db.user.create({
      data: { email: `fumee-pause-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const sonDossier = await db.application.create({
      data: { userId: enPause.id, visaRuleId: un.id, status: "ACTIF" },
    });

    // v2 durcit le seuil : impact critique, donc mise en pause.
    const deux = await db.visaRule.create({
      data: { ...socle, version: 2, rules: avecSeuil(ACTUEL + 500) as never, status: "PUBLISHED" },
    });
    verifier((await propagerLaPublication(deux.id)).critiques === 1, "v2 le met en pause");
    verifier(
      (await db.application.findUniqueOrThrow({ where: { id: sonDossier.id } })).status ===
        "SUSPENDU",
      "et son dossier est bien suspendu",
    );

    /* Il ne regarde pas. v3 paraît, et durcit encore. */
    await db.visaRule.update({
      where: { id: deux.id },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-09-01") },
    });
    const trois = await db.visaRule.create({
      data: { ...socle, version: 3, rules: avecSeuil(ACTUEL + 900) as never, status: "PUBLISHED" },
    });
    const bilan = await propagerLaPublication(trois.id);
    verifier(
      bilan.dossiers === 1 && bilan.alertes === 1,
      `et v3 le retrouve, en pause (${JSON.stringify(bilan)})`,
    );

    const vers3 = await db.ruleMigration.findFirst({
      where: { applicationId: sonDossier.id, toRuleId: trois.id },
    });
    verifier(vers3 !== null, "une divergence vers v3 l'attend");
    verifier(
      vers3?.fromRuleId === un.id,
      "et elle part de SA version, pas de celle que v3 remplace",
    );

    /*
      Le message du refus devient vrai. « C'est elle qui t'est proposée »
      désignait, avant, une proposition inexistante.
    */
    const vers2 = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: sonDossier.id, toRuleId: deux.id },
    });
    const motif = await arbitrerLaDivergence(
      await db.application.findUniqueOrThrow({ where: { id: sonDossier.id } }),
      vers2.id,
      "MIGRER",
    )
      .then(() => null)
      .catch((e: { echec?: { corps?: string } }) => e.echec?.corps ?? "");
    verifier(
      motif?.includes("plus récente") === true,
      `la v2 archivée se refuse, en annonçant la plus récente (${motif?.slice(0, 40)}…)`,
    );

    verifier(
      (await divergenceAArbitrer(vers3!.id, enPause.id)).blocage === "AUCUN",
      "et celle-là, il peut l'arbitrer",
    );
    const suite = await arbitrerLaDivergence(
      await db.application.findUniqueOrThrow({ where: { id: sonDossier.id } }),
      vers3!.id,
      "MIGRER",
    );
    const repris = await db.application.findUniqueOrThrow({ where: { id: sonDossier.id } });
    verifier(
      suite.decision === "MIGRER" && repris.status !== "SUSPENDU" &&
        repris.visaRuleId === trois.id,
      `la pause se lève et le dossier passe sur v3 (${repris.status})`,
    );
  }
  console.log("\nWF-14 — le relevé du veilleur s'écrit, et seul « à jour » vérifie");
  {
    /*
      `SourceCheck` porte `checkedAt`, `reachable`, `attempts` et
      `difference` ; `collecte()` les lit et l'écran les affiche. **Seule
      la graine de démonstration en écrivait.** En production la table
      restait vide, et trois phrases promettaient un collecteur :

          « le relevé automatique des sources n'a pas encore tourné »
          « Les 14 sources ont répondu ce matin et aucune ne diverge »
          « La prochaine collecte est programmée demain »
    */
    rang += 10;
    const socle = {
      countryCode: "SN" as const, visaType: "etudes_mvv_vvr" as const,
      category: "ETUDES" as const, effectiveFrom: new Date("2026-01-01"),
      sourceUrl: "https://veille.exemple.test/regle-sn", sourceTier: "OFFICIEL" as const,
      verifiedAt: new Date("2026-01-01"), verifiedBy: REDACTEUR.email,
      nextReviewAt: new Date("2026-02-01"), publishedAt: new Date("2026-01-01"),
    };
    const fiche = await db.visaRule.create({
      data: { ...socle, version: 1, rules: brute.rules as never, status: "PUBLISHED" },
    });
    const veilleur = { id: REDACTEUR.id, email: REDACTEUR.email };

    verifier((await collecte()) === null, "aucun relevé au départ : la lecture rend l'absence");

    /* Un écart vu : consigné, mais la fiche n'est pas vérifiée pour autant. */
    const ecart = await consignerLeReleve(
      fiche.id, "A_ARBITRER", "Le seuil passe de 4 357 à 4 500 EUR au 1er janvier.", veilleur,
      new Date("2026-09-20T08:00:00Z"),
    );
    verifier(ecart.relueLe === null, `un écart ne vaut pas vérification (${ecart.relueLe})`);
    const apresEcart = await db.visaRule.findUniqueOrThrow({ where: { id: fiche.id } });
    verifier(
      apresEcart.verifiedAt.getTime() === socle.verifiedAt.getTime() &&
        apresEcart.nextReviewAt.getTime() === socle.nextReviewAt.getTime(),
      "et les dates de relecture ne bougent pas — RG-14.4",
    );
    const vue = (await fichesSuivies()).find((f) => f.id === fiche.id);
    verifier(
      vue?.ecart?.includes("4 500") === true,
      `la file affiche l'écart consigné (${vue?.ecart?.slice(0, 32)}…)`,
    );

    /*
      Une source muette : les tentatives se comptent. Les instants sont
      passés, et distincts — trois écritures dans la même milliseconde
      rendraient l'ordre des relevés indécidable, ce qui n'arrive pas
      quand ils viennent de trois requêtes.
    */
    const t0 = new Date("2026-09-20T08:00:00Z");
    await consignerLeReleve(
      fiche.id, "PERIME", "Le site répond 503 depuis ce matin.", veilleur,
      new Date(t0.getTime() + 60_000),
    );
    const secondSilence = await consignerLeReleve(
      fiche.id, "PERIME", "Toujours 503.", veilleur, new Date(t0.getTime() + 120_000),
    );
    verifier(secondSilence.relueLe === null, "un silence ne vaut pas vérification non plus");
    const releve = await collecte();
    verifier(
      releve?.injoignable?.tentatives === 2,
      `les silences qui se suivent se comptent (${releve?.injoignable?.tentatives})`,
    );
    verifier(
      releve?.injoignable?.derniereReussite !== "jamais",
      "et la dernière réussite est celle du relevé d'écart, qui, lui, a joint la source",
    );

    /* Et « à jour », qui seule vérifie. */
    const ajour = await consignerLeReleve(
      fiche.id, "A_JOUR", undefined, veilleur, new Date(t0.getTime() + 180_000),
    );
    verifier(ajour.relueLe !== null, `« à jour » vérifie (${ajour.relueLe})`);
    const apres = await db.visaRule.findUniqueOrThrow({ where: { id: fiche.id } });
    verifier(
      apres.verifiedBy === REDACTEUR.email && apres.nextReviewAt > socle.nextReviewAt,
      "la preuve de diligence est posée et l'échéance repoussée",
    );
    const final = await collecte();
    verifier(
      final !== null && final.injoignable === undefined,
      "la source répond de nouveau : plus d'incident",
    );
    // La file se lit à l'heure du relevé, celle du scénario (S.226) : lue
    // au jour réel, l'échéance posée (20/09 + 90 j = 19/12) tombe depuis
    // le 19/11 sous l'horizon de trente jours, et la fiche y restait.
    verifier(
      (await fichesSuivies(new Date(t0.getTime() + 180_000))).find((f) => f.id === fiche.id) ===
        undefined,
      "et la fiche sort de la file, sa relecture étant faite",
    );

    /* Sans note, une conclusion qui en demande une est refusée. */
    const nu = await consignerLeReleve(fiche.id, "A_ARBITRER", "   ", veilleur)
      .then(() => "acceptée")
      .catch((e: { echec?: { code?: string } }) => e.echec?.code ?? "?");
    verifier(nu === "champs_invalides", `un écart sans texte est refusé (${nu})`);
  }

  // ── T-01 : la coupe à cinquante ne mange plus les non lues ─────────
  /*
    L'ordre était `[{ readAt: "asc" }, { createdAt: "desc" }]`, et il
    disait l'inverse de son intention : en PostgreSQL, `ASC` place les
    `NULL` en dernier, donc les non lues partaient en fin de liste et
    `take: 50` les coupait avant tout le reste. La route comptait ensuite
    ses non lues sur cette page-là, et le bandeau annonçait « Aucune
    alerte non lue » à quelqu'un qui en avait.

    Une fumée, parce que c'est le tri de PostgreSQL qui est en cause : un
    essai sur un tableau trié en mémoire n'aurait jamais reproduit le
    défaut — JavaScript, lui, range `null` en premier.
  */
  console.log("\nT-01 — la coupe à cinquante ne coupe pas les non lues");
  {
    const lecteur = await db.user.create({
      data: {
        email: `alertes-${process.pid}@exemple.test`,
        role: "CANDIDAT",
        emailVerified: new Date(),
      },
    });
    const JOUR = 86_400_000;
    const origine = Date.parse("2026-01-01T00:00:00Z");
    for (let i = 0; i < 55; i += 1) {
      await db.notification.create({
        data: {
          userId: lecteur.id,
          kind: "ECHEANCE",
          title: `lue ${i}`,
          body: "…",
          createdAt: new Date(origine + i * JOUR),
          readAt: new Date(origine + i * JOUR + 3_600_000),
        },
      });
    }
    for (let i = 0; i < 3; i += 1) {
      await db.notification.create({
        data: {
          userId: lecteur.id,
          kind: "REGLEMENTATION",
          title: `non lue ${i}`,
          body: "…",
          createdAt: new Date(origine + (100 + i) * JOUR),
        },
      });
    }

    const page = await alertesDuCandidat(lecteur.id);
    const nonLuesServies = page.alertes.filter((a) => !a.lue).length;
    verifier(page.alertes.length === 50, `la page en sert cinquante (${page.alertes.length})`);
    verifier(nonLuesServies === 3, `les trois non lues y sont (${nonLuesServies})`);
    // Le compte est celui du compte, pas de la page : tiré de la page, il
    // redevenait faux dès la première coupe.
    verifier(page.nonLues === 3, `le compte des non lues est celui du compte (${page.nonLues})`);
    verifier(page.total === 58, `et le total dit ce qui existe (${page.total})`);
    const coupe = mentionDeLaCoupe(page.alertes.length, page.total);
    verifier(
      (coupe ?? "").startsWith("8 alertes plus anciennes"),
      `la page dit ce qu'elle ne montre pas (« ${coupe} »)`,
    );
  }

  /*
    WF-11 — un seuil relevé déclasse la pièce qui ne le tient plus.

    Le réalignement rendait à la checklist les propriétés de la nouvelle
    version et laissait le verdict des pièces intact. Sur une version qui
    **relève** un seuil — le cas même de WF-11 — le dossier restait donc
    prêt sur une pièce que l'autorité refuserait. Constaté en exécution
    avant correction, passeport courant sept mois après la rentrée visée,
    exigence portée de six à douze :

        avant       PRET
        publication SUSPENDU, le candidat est prévenu
        il migre
        passeport   CONFORME · dossier PRET · ce qui manque []

    Une fumée : le re-jugement lit ce qui est en base et s'écrit dans la
    transaction de l'arbitrage. Rien de cela n'existe hors d'une base.
  */
  console.log("\nWF-11 — migrer re-juge les pièces déjà lues sur les nouveaux seuils");
  {
    /*
      Ce bloc ouvre sa propre procédure : la condition qui bouge doit être
      seule à décider. Les seuils de salaire kennismigrant forment un
      groupe d'alternatives — en relever un laisse le groupe satisfait par
      un autre, ce qui est juste et ne prouve rien ici. La validité du
      passeport néerlandais, elle, se juge seule.
    */
    const { checklistDepuis } = await import("../src/server/acces/dossiers");
    const etudesNL = REGLES_DE_REFERENCE.find((r) => r.visaType === "etudes_mvv_vvr")!;
    const socle = etudesNL.rules as unknown as {
      conditions: { code: string; valeur: unknown }[];
    };
    const avecValidite = (mois: number) => ({
      ...(etudesNL.rules as object),
      conditions: socle.conditions.map((c) =>
        c.code === "passeport_validite_min" ? { ...c, valeur: mois } : c,
      ),
    });

    let numero = 800;
    const version = async (mois: number) => {
      numero += 1;
      // Comme une vraie mise en vigueur : la précédente est archivée.
      await db.visaRule.updateMany({
        where: { countryCode: "NL", visaType: "etudes_mvv_vvr", status: "PUBLISHED" },
        data: { status: "ARCHIVED", effectiveTo: new Date("2026-09-01") },
      });
      return db.visaRule.create({
        data: {
          countryCode: "NL", visaType: "etudes_mvv_vvr", category: "ETUDES", version: numero,
          effectiveFrom: new Date("2026-01-01"), rules: avecValidite(mois) as never,
          sourceUrl: etudesNL.sourceUrl, sourceTier: "OFFICIEL",
          verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
          nextReviewAt: RELECTURE_FIXTURE, status: "PUBLISHED",
          publishedAt: new Date("2026-01-01"),
        },
      });
    };
    const lire = (id: string) => db.application.findUniqueOrThrow({ where: { id } });

    const v1 = await version(6);
    rang += 1;
    const candidat = await db.user.create({
      data: { email: `fumee-rejuge-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
    });
    const dossier = await db.application.create({
      data: {
        userId: candidat.id,
        visaRuleId: v1.id,
        status: "ACTIF",
        // La rentrée visée : c'est le repère des durées.
        targetDate: new Date("2027-09-01"),
        documents: { create: checklistDepuis(etudesNL.rules as never) },
      },
    });
    await db.document.updateMany({
      where: { applicationId: dossier.id },
      data: { status: "CONFORME" },
    });
    /*
      Le passeport a été lu : la date brute est en base, sous le code de la
      condition. Valable jusqu'au 1er avril 2028, soit sept mois après la
      rentrée visée — au-dessus de six, en dessous de douze.
    */
    await db.document.update({
      where: { applicationId_code: { applicationId: dossier.id, code: "passeport" } },
      data: {
        analyzedAt: new Date("2026-09-01"),
        extracted: { passeport_validite_min: "2028-04-01" } as never,
      },
    });
    await recalculerCompletude(dossier.id);
    verifier(
      (await lire(dossier.id)).status === "PRET",
      `le dossier est prêt sur la version d'avant (${(await lire(dossier.id)).status})`,
    );

    // L'IND porte l'exigence de six à douze mois.
    const v2 = await version(12);
    await propagerLaPublication(v2.id);
    verifier(
      (await lire(dossier.id)).status === "SUSPENDU",
      "le dossier est mis en pause par la publication",
    );

    const divergence = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: dossier.id, decision: null },
    });
    await arbitrerLaDivergence(await lire(dossier.id), divergence.id, "MIGRER");

    const passeport = await db.document.findFirstOrThrow({
      where: { applicationId: dossier.id, code: "passeport" },
    });
    verifier(
      passeport.status === "A_CORRIGER",
      `la pièce qui ne tient plus le seuil est déclassée (${passeport.status})`,
    );
    verifier(
      (passeport.feedback ?? "").includes("12 mois"),
      `et le message porte le seuil neuf (« ${passeport.feedback} »)`,
    );
    verifier(passeport.remedy === "REMPLACER", `le remède suit l'état réel (${passeport.remedy})`);
    const apres = await lire(dossier.id);
    verifier(
      apres.status !== "PRET" && apres.readyAt === null,
      `et le dossier n'est plus prêt à déposer (${apres.status})`,
    );

    /*
      Et le mouvement inverse : une version qui redescend l'exigence relève
      la pièce. Migrer accepte la nouvelle version en entier, dans les deux
      sens — sans rien redemander au candidat.
    */
    const v3 = await version(3);
    await propagerLaPublication(v3.id);
    const retour = await db.ruleMigration.findFirstOrThrow({
      where: { applicationId: dossier.id, decision: null },
    });
    await arbitrerLaDivergence(await lire(dossier.id), retour.id, "MIGRER");
    verifier(
      (
        await db.document.findFirstOrThrow({
          where: { applicationId: dossier.id, code: "passeport" },
        })
      ).status === "CONFORME",
      "une exigence redescendue relève la pièce sans rien redemander",
    );
    verifier(
      (await db.aiUsage.count({ where: { applicationId: dossier.id } })) === 0,
      "et aucun jeton n'a été consommé par les deux re-jugements (INV-6)",
    );
  }

  /*
    P-01 — la demande d'une destination survit à la republication de sa règle.

    Le classement de la page d'accueil rapprochait les dossiers de la règle
    **publiée** du jour, par identifiant. Un dossier fige sa version (INV-3)
    et une publication archive la précédente : le lendemain d'une
    republication, tous les dossiers d'une destination cessaient de compter
    pour elle. RG-14.1 impose une relecture régulière — cela arrive donc
    tout le temps.

    Ce bloc est le dernier, et il repart d'une base de dossiers vide : le
    classement se mesure sur une population, et celle des blocs précédents
    la rendrait illisible. Il publie par le vrai chemin, `publierLaRegle`,
    parce que c'est lui qui archive la version d'avant — une ligne
    `ARCHIVED` écrite à la main décrirait l'état sans prouver qu'on y arrive.
  */
  console.log("\nP-01 — republier une règle n'efface pas la demande de sa destination");
  {
    const { destinationsEnVedette, DOSSIERS_POUR_CLASSER } = await import(
      "../src/server/lecture/destinations"
    );
    await db.application.deleteMany({});

    /** Un dossier de plus sur cette version. */
    async function dossiersSur(regleId: string, combien: number) {
      for (let i = 0; i < combien; i += 1) {
        rang += 1;
        const candidat = await db.user.create({
          data: { email: `fumee-vedette-${rang}-${process.pid}@exemple.test`, role: "CANDIDAT" },
        });
        await db.application.create({ data: { userId: candidat.id, visaRuleId: regleId } });
      }
    }

    // La destination néerlandaise, republiée : l'essentiel de ses dossiers
    // reste figé sur la version d'avant.
    const nlV1 = await version(avecSeuil(ACTUEL), "PUBLISHED", AUTRE.email);
    await dossiersSur(nlV1.id, DOSSIERS_POUR_CLASSER - 5);

    /*
      Ce que fait une publication à la version d'avant, et que les blocs
      plus haut de ce fichier éprouvent sur `publierLaRegle` lui-même :
      elle l'archive. Ici on part de cet état, parce que ce qui est en
      cause est la lecture — un dossier figé sur une version archivée
      compte-t-il encore pour sa destination ?
    */
    await db.visaRule.update({
      where: { id: nlV1.id },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    const nlV2 = await version(avecSeuil(ACTUEL), "PUBLISHED", AUTRE.email);
    await dossiersSur(nlV2.id, 1);

    // Une seconde destination, jamais republiée, avec moins de dossiers.
    const ch = REGLES_DE_REFERENCE.find((r) => r.countryCode === "CH")!;
    rang += 1;
    const suisse = await db.visaRule.create({
      data: {
        countryCode: ch.countryCode,
        visaType: ch.visaType,
        category: ch.category as never,
        version: 900 + rang,
        effectiveFrom: new Date("2026-01-01"),
        rules: ch.rules as never,
        sourceUrl: ch.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date(),
        verifiedBy: AUTRE.email,
        nextReviewAt: RELECTURE_FIXTURE,
        status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    await dossiersSur(suisse.id, 10);

    const vedettes = await destinationsEnVedette();
    const ordre = vedettes.destinations.map((d) => d.fiche.pays);
    verifier(
      vedettes.intitule === "Destinations les plus demandées",
      `le classement a de quoi se dire classement (« ${vedettes.intitule} »)`,
    );
    verifier(
      ordre.indexOf("Pays-Bas") < ordre.indexOf("Suisse"),
      `la destination republiée garde sa demande (${ordre.join(" > ")})`,
    );

    /*
      Et le seuil porte sur les dossiers qui nourrissent le classement. Il
      se comptait sur tous ceux de la base : trente dossiers sur une
      destination retirée ouvraient un classement que deux alimentaient.
    */
    await db.application.deleteMany({});
    await db.visaRule.updateMany({
      where: { countryCode: "NL", visaType: "emploi_kennismigrant", status: "PUBLISHED" },
      data: { status: "ARCHIVED", effectiveTo: new Date("2026-06-01") },
    });
    await dossiersSur(nlV1.id, DOSSIERS_POUR_CLASSER);
    await dossiersSur(suisse.id, 2);
    const maigre = await destinationsEnVedette();
    verifier(
      maigre.intitule === "Destinations couvertes",
      `un classement que deux dossiers alimentent ne s'annonce pas (« ${maigre.intitule} »)`,
    );
  }

  console.log("\nWF-11 — une mise en file perdue ne perd plus la divergence (revue M8)");
  {
    const regle = (version: number, payload: unknown, statut: "PUBLISHED" | "DRAFT") =>
      db.visaRule.create({
        data: {
          countryCode: "AE", visaType: "emploi_reprise_m8", category: "EMPLOI", version,
          effectiveFrom: new Date("2026-01-01"), rules: payload as never,
          sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
          verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
          nextReviewAt: RELECTURE_FIXTURE, status: statut,
          publishedAt: statut === "PUBLISHED" ? new Date("2026-01-01") : null,
        },
      });
    const v1 = await regle(1, brute.rules, "PUBLISHED");
    const p = await dossierPret(v1.id);
    const v2 = await regle(2, avecSeuil(ACTUEL + 1500), "DRAFT");

    // La mise en file échoue : `send` rend `null`, ce que pg-boss fait sur
    // une file inconnue, et `poster` lève — comme sur une base qui coupe
    // entre la transaction et la mise en file.
    const file = await getQueue();
    const envoi = file.send.bind(file);
    file.send = (async () => null) as typeof file.send;
    let publiee: Awaited<ReturnType<typeof publierLaRegle>> | null = null;
    let levee = "";
    try {
      publiee = await publierLaRegle(v2.id, AUTRE, "Seuil relevé, file coupée");
    } catch (erreur) {
      levee = codeDe(erreur);
    }
    file.send = envoi;
    verifier(publiee !== null, `la publication répond, elle est faite (${levee || "sans erreur"})`);
    verifier(
      publiee?.divergenceAPropager === true && publiee.divergenceMiseEnFile === false,
      "et la réponse dit que la propagation partira à la reprise",
    );
    const posee = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(posee.status === "PUBLISHED", "la version est en vigueur");
    verifier(posee.divergenceDueAt !== null, "la dette de propagation est en base");

    const tot = await reprendreLesDivergences(new Date());
    const encore = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(
      encore.divergenceDueAt !== null && tot.incidents.every((i) => !i.startsWith(v2.id)),
      "avant quinze minutes, la reprise laisse la main au job",
    );

    const plusTard = new Date(Date.now() + DELAI_AVANT_REPRISE_MS + 60_000);
    const reprise = await reprendreLesDivergences(plusTard);
    verifier(reprise.aReprendre === 0, `la reprise propage (${JSON.stringify(reprise)})`);
    const apres = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(apres.divergenceDueAt === null, "la passe complète efface la dette");
    const dossier = await db.application.findUniqueOrThrow({ where: { id: p.application.id } });
    verifier(dossier.status === "SUSPENDU", `le dossier est prévenu et mis en pause (${dossier.status})`);
    const alertes = () =>
      db.notification.count({ where: { applicationId: p.application.id, kind: "REGLEMENTATION" } });
    verifier((await alertes()) === 1, "une alerte, une seule");

    const seconde = await reprendreLesDivergences(plusTard);
    verifier(seconde.versions === 0, `la reprise suivante ne retrouve plus rien (${seconde.versions})`);
    const rejeu = await propagerSansRecouvrement(v2.id, plusTard);
    verifier(rejeu?.dejaAlertes === 1 && rejeu.alertes === 0, "un rejeu saute le dossier déjà prévenu");
    verifier((await alertes()) === 1, "et n'écrit aucune seconde alerte");
  }

  console.log("\nWF-11 — deux passes simultanées ne préviennent qu'une fois (revue M8)");
  {
    const regle = (version: number, payload: unknown, statut: "PUBLISHED" | "DRAFT") =>
      db.visaRule.create({
        data: {
          countryCode: "AE", visaType: "emploi_verrou_m8", category: "EMPLOI", version,
          effectiveFrom: new Date("2026-01-01"), rules: payload as never,
          sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
          verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
          nextReviewAt: RELECTURE_FIXTURE, status: statut,
          publishedAt: statut === "PUBLISHED" ? new Date("2026-01-01") : null,
        },
      });
    const v1 = await regle(1, brute.rules, "PUBLISHED");
    const p = await dossierPret(v1.id);
    const v2 = await regle(2, avecSeuil(ACTUEL + 1500), "DRAFT");
    await publierLaRegle(v2.id, AUTRE, "Seuil relevé, deux passes");
    const [a, b] = await Promise.all([propagerSansRecouvrement(v2.id), propagerSansRecouvrement(v2.id)]);
    verifier((a === null) !== (b === null), "une passe tient la version, l'autre s'efface");
    const alertes = await db.notification.count({
      where: { applicationId: p.application.id, kind: "REGLEMENTATION" },
    });
    verifier(alertes === 1, `une alerte, une seule (${alertes})`);
  }

  console.log("\nS.227 — une publication programmée prend le relais le jour dit, pas avant");
  {
    /*
      Le cas qui l'a fait naître : la v1 porte sa fin prévue au 31/12 ; la
      v2 (montants de l'année suivante) doit être visible le 01/01, ni avant
      ni après. Les instants sont simulés : la passe et la vérification de
      date prennent `maintenant` en paramètre.

      Le calendrier est celui du cas réel (programmation le 04/12, fin le
      31/12, relais le 01/01, relecture le 01/03), décalé pour partir du
      jour d'exécution — `CALENDRIER_S227`. En dur, la lecture finale, faite
      au jour réel, cessait de servir la v2 le 02/03/2027 (T-2, S.234).
    */
    const COUPLE = { countryCode: "AE", visaType: "emploi_programme_s227" };
    const regle = (
      version: number,
      payload: unknown,
      statut: "PUBLISHED" | "DRAFT",
      autres: Record<string, unknown> = {},
    ) =>
      db.visaRule.create({
        data: {
          ...COUPLE, category: "EMPLOI", version,
          effectiveFrom: new Date("2026-01-01"), rules: payload as never,
          sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
          verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
          nextReviewAt: CALENDRIER_S227.relecture, status: statut,
          publishedAt: statut === "PUBLISHED" ? new Date("2026-01-01") : null,
          ...autres,
        },
      });
    const v1 = await regle(1, brute.rules, "PUBLISHED", { effectiveTo: CALENDRIER_S227.fin });
    const p = await dossierPret(v1.id);
    const v2 = await regle(2, avecSeuil(ACTUEL + 1500), "DRAFT");
    const le4dec = CALENDRIER_S227.programmeLe;
    const RELAIS = CALENDRIER_S227.relais;
    const refus = async (geste: () => Promise<unknown>) => {
      try {
        await geste();
        return "";
      } catch (erreur) {
        return `${codeDe(erreur)} ${corpsDe(erreur)} ${JSON.stringify((erreur as { champs?: unknown }).champs ?? {})}`;
      }
    };

    verifier(
      (await refus(() => programmerLaPublication(v2.id, REDACTEUR, "Montants 2027", RELAIS, le4dec))).includes("etat_incompatible"),
      "le rédacteur ne programme pas seul une bloquante modifiée (WF-14 §4)",
    );
    verifier(
      /Dès maintenant/u.test(await refus(() => programmerLaPublication(v2.id, AUTRE, "Montants 2027", CALENDRIER_S227.jourMeme, le4dec))),
      "le jour même est refusé, et le refus renvoie à « Dès maintenant »",
    );
    verifier(
      /relevé/u.test(await refus(() => programmerLaPublication(v2.id, AUTRE, "Montants 2027", CALENDRIER_S227.apresLaRelecture, le4dec))),
      "une date au-delà de la relecture du brouillon est refusée, et renvoie au relevé",
    );
    verifier(
      (await refus(() => programmerLaPublication(v1.id, AUTRE, "Montants 2027", RELAIS, le4dec))).includes("etat_incompatible"),
      "une version déjà mise en vigueur ne se programme pas",
    );
    const prog = await programmerLaPublication(v2.id, AUTRE, "Montants 2027", RELAIS, le4dec);
    verifier(prog.le === RELAIS, `un administrateur programme le lendemain de la fin (${prog.le})`);
    let tenue = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(
      tenue.status === "DRAFT" && tenue.publicationPrevueParId === AUTRE.id,
      "rien n'est publié ; le brouillon porte le jour, l'auteur et le motif",
    );
    verifier(
      (await db.auditLog.count({ where: { action: "regle.publication.programmee", target: `visaRule:${v2.id}` } })) === 1,
      "la programmation est au journal",
    );
    verifier(
      (await finsPrevuesSansRelais(le4dec)).every((f) => f.id !== v1.id),
      "B-01 ne sonne plus : le relais est programmé au lendemain de la fin",
    );

    // La base elle-même refuse une programmation sur une version publiée.
    let contrainte = "";
    try {
      await db.visaRule.update({
        where: { id: v1.id },
        data: {
          publicationPrevueLe: new Date(`${RELAIS}T00:00:00Z`),
          publicationPrevueParId: AUTRE.id,
          publicationPrevueMotif: "interdit",
        },
      });
    } catch (erreur) {
      contrainte = String(erreur);
    }
    verifier(/visa_rule_programmation_brouillon/u.test(contrainte), "la base refuse une programmation hors brouillon");

    const veille31 = await publierLesProgrammations(CALENDRIER_S227.veilleDuRelais);
    tenue = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(veille31.dues === 0 && tenue.status === "DRAFT", "la veille du relais à 23 h 59 UTC, rien n'est publié");
    const visibles31 = (await reglesPubliees(CALENDRIER_S227.midiDeLaFin)).filter(
      (r) => r.visaType === COUPLE.visaType,
    );
    verifier(
      visibles31.length === 1 && visibles31[0]!.id === v1.id,
      "le jour de la fin prévue, le candidat lit la v1",
    );

    const minuit = CALENDRIER_S227.minuitDuRelais;
    const passe = await publierLesProgrammations(minuit);
    verifier(
      passe.publiees.includes(v2.id) && passe.incidents.length === 0,
      `la passe de minuit publie la v2 (${JSON.stringify(passe)})`,
    );
    const [ancienne, nouvelle] = await Promise.all([
      db.visaRule.findUniqueOrThrow({ where: { id: v1.id } }),
      db.visaRule.findUniqueOrThrow({ where: { id: v2.id } }),
    ]);
    verifier(
      ancienne.status === "ARCHIVED" && ancienne.effectiveTo?.getTime() === CALENDRIER_S227.fin.getTime(),
      "la v1 est archivée et garde sa fin prévue",
    );
    verifier(
      nouvelle.status === "PUBLISHED" &&
        nouvelle.publicationPrevueLe === null &&
        nouvelle.divergenceDueAt !== null,
      "la v2 est en vigueur, la programmation levée, la divergence en dette",
    );
    const journal = await db.auditLog.findFirst({
      where: { action: "regle.publication", target: `visaRule:${v2.id}` },
    });
    verifier(
      journal?.actorId === AUTRE.id && journal.reason === `Publication programmée au ${RELAIS} : Montants 2027`,
      "la publication est au journal, au nom de qui a programmé",
    );
    // Le jour de la publication réelle : la fumée tourne aujourd'hui, la
    // version est donc visible à partir d'aujourd'hui. Le relais du 01/01
    // se lit sur ce que le filtre retient le lendemain de la fin prévue.
    const visibles = (await reglesPubliees(new Date())).filter((r) => r.visaType === COUPLE.visaType);
    verifier(visibles.length === 1 && visibles[0]!.id === v2.id, "le candidat lit la v2, et elle seule");
    const reprise = await reprendreLesDivergences(new Date(Date.now() + DELAI_AVANT_REPRISE_MS + 60_000));
    verifier(reprise.aReprendre === 0, "la divergence part comme après un clic");
    const dossier = await db.application.findUniqueOrThrow({ where: { id: p.application.id } });
    verifier(dossier.visaRuleId === v1.id, "le dossier ouvert garde sa version (INV-3)");
    const encore = await publierLesProgrammations(CALENDRIER_S227.uneHeureApres);
    verifier(encore.dues === 0, "la passe suivante ne retrouve rien");
  }

  console.log("\nS.227 — modifier, annuler, ou perdre son auteur lève la programmation");
  {
    const COUPLE = { countryCode: "AE", visaType: "emploi_levee_s227" };
    const regle = (version: number, payload: unknown, statut: "PUBLISHED" | "DRAFT") =>
      db.visaRule.create({
        data: {
          ...COUPLE, category: "EMPLOI", version,
          effectiveFrom: new Date("2026-01-01"), rules: payload as never,
          sourceUrl: brute.sourceUrl, sourceTier: "OFFICIEL",
          verifiedAt: new Date(), verifiedBy: REDACTEUR.email,
          nextReviewAt: CALENDRIER_S227.relecture, status: statut,
          publishedAt: statut === "PUBLISHED" ? new Date("2026-01-01") : null,
          effectiveTo: statut === "PUBLISHED" ? CALENDRIER_S227.fin : null,
        },
      });
    const le4dec = CALENDRIER_S227.programmeLe;
    const RELAIS = CALENDRIER_S227.relais;
    const v1 = await regle(1, brute.rules, "PUBLISHED");
    const v2 = await regle(2, avecSeuil(ACTUEL + 1500), "DRAFT");

    await programmerLaPublication(v2.id, AUTRE, "Montants 2027", RELAIS, le4dec);
    const textes = await editionDeLaRegle(v2.id);
    const ecrit = await enregistrerLesTextes(
      v2.id,
      {
        champ: "textes",
        libelleCandidat: `${textes!.brouillon.libelleCandidat} (2027)`,
        reserveCandidat: textes!.brouillon.reserveCandidat,
      },
      REDACTEUR,
    );
    let lue = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(
      ecrit.programmationLevee === true && lue.publicationPrevueLe === null,
      "une écriture dans le brouillon lève la programmation, et le dit",
    );
    verifier(
      (await db.auditLog.count({ where: { action: "regle.publication.programmation_annulee", target: `visaRule:${v2.id}` } })) === 1,
      "la levée est au journal",
    );
    verifier(
      (await finsPrevuesSansRelais(le4dec)).some((f) => f.id === v1.id),
      "et B-01 sonne de nouveau",
    );

    await programmerLaPublication(v2.id, AUTRE, "Montants 2027", RELAIS, le4dec);
    await annulerLaProgrammation(v2.id, AUTRE);
    lue = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(lue.publicationPrevueLe === null && lue.status === "DRAFT", "l'annulation lève la date et garde le brouillon");

    // L'auteur perd son rôle : la passe refuse, lève et le dit, sans publier.
    await programmerLaPublication(v2.id, AUTRE, "Montants 2027", RELAIS, le4dec);
    await db.user.update({ where: { id: AUTRE.id }, data: { role: "VEILLEUR" } });
    const passe = await publierLesProgrammations(CALENDRIER_S227.minuitDuRelais);
    await db.user.update({ where: { id: AUTRE.id }, data: { role: "ADMIN" } });
    lue = await db.visaRule.findUniqueOrThrow({ where: { id: v2.id } });
    verifier(
      passe.refusees.includes(v2.id) && lue.status === "DRAFT" && lue.publicationPrevueLe === null,
      "un auteur qui n'est plus administrateur : rien n'est publié, la programmation est levée",
    );
    const refusee = await db.auditLog.findFirst({
      where: { action: "regle.publication.programmation_refusee", target: `visaRule:${v2.id}` },
    });
    verifier(/plus un administrateur actif/u.test(refusee?.reason ?? ""), "et le journal dit pourquoi");
    const v1Lue = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    verifier(v1Lue.status === "PUBLISHED", "la v1 n'est pas archivée");
  }

  /*
    R-2 (revue de lancement du 21/12/2026, S.233). La version suivante
    s'ouvre en recopiant l'échéance de relecture de celle dont elle part :
    ouverte depuis une fiche échue, elle naît échue. Publiée « dès
    maintenant », elle passait `PUBLISHED` avec une relecture dépassée :
    le filtre candidat (RG-14.1) ne la servait pas, la version en vigueur
    était archivée, la divergence partait vers les dossiers, et la passe
    de veille la repassait en brouillon dans la nuit. La destination
    disparaissait par le geste même qui devait la remettre en ligne.

    Les dates sont relatives au jour de l'exécution : une date en dur
    ferait rougir la porte le jour où elle passe.
  */
  console.log("\nUne version à relecture échue ne se publie pas avant son relevé (R-2)");
  {
    const JOUR = 86_400_000;
    const minuit = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const COUPLE = { countryCode: "NL", visaType: "etudes_relecture_echue" };
    const v1 = await db.visaRule.create({
      data: {
        ...COUPLE,
        category: "ETUDES",
        version: 1,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date("2026-01-01"),
        verifiedBy: REDACTEUR.email,
        nextReviewAt: new Date(minuit.getTime() - 10 * JOUR),
        status: "PUBLISHED",
        publishedAt: new Date("2026-01-01"),
      },
    });
    await dossierPret(v1.id);
    await depublierLesFichesEchues(new Date());

    const ecrit = await enregistrerLesTextes(
      v1.id,
      {
        champ: "textes",
        libelleCandidat: "Études aux Pays-Bas (relue)",
        reserveCandidat: "Une réserve reformulée",
      },
      { email: REDACTEUR.email },
    );
    const nee = await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } });
    verifier(
      nee.status === "DRAFT" && nee.nextReviewAt < minuit,
      "la version suivante naît avec l'échéance dépassée de celle dont elle part",
    );

    const refus = await publierLaRegle(ecrit.id, AUTRE, "Publication avant relevé")
      .then(() => "publiée")
      .catch((e: unknown) => (e as { echec?: { corps?: string } }).echec?.corps ?? String(e));
    verifier(
      /relecture/iu.test(refus) && /À jour/u.test(refus) && /veille/iu.test(refus),
      `la publication immédiate est refusée, et le refus dit quoi faire (${refus.slice(0, 90)})`,
    );
    const v1Apres = await db.visaRule.findUniqueOrThrow({ where: { id: v1.id } });
    const v2Apres = await db.visaRule.findUniqueOrThrow({ where: { id: ecrit.id } });
    verifier(v1Apres.status !== "ARCHIVED", `la version en vigueur n'est pas archivée (${v1Apres.status})`);
    verifier(
      v2Apres.status === "DRAFT" && v2Apres.publishedAt === null && v2Apres.divergenceDueAt === null,
      `rien n'est publié ni dû aux dossiers (${v2Apres.status})`,
    );
    verifier(
      (await db.auditLog.count({
        where: { action: "regle.publication", target: `visaRule:${ecrit.id}` },
      })) === 0,
      "et le journal ne porte aucune publication",
    );

    await consignerLeReleve(ecrit.id, "A_JOUR", undefined, REDACTEUR);
    const publiee = await publierLaRegle(ecrit.id, AUTRE, "Relevé de la source du jour");
    verifier(publiee.archivee === v1.id, "après le relevé « À jour », la publication remplace la v1");
    const servies = (await reglesPubliees(new Date())).filter(
      (r) => r.visaType === COUPLE.visaType,
    );
    verifier(
      servies.length === 1 && servies[0]!.id === ecrit.id,
      `et la version publiée est celle que le candidat lit (${servies.length})`,
    );

    // La borne : une relecture due aujourd'hui n'est pas échue, le filtre
    // candidat la sert encore ce jour-là.
    const v3 = await db.visaRule.create({
      data: {
        ...COUPLE,
        category: "ETUDES",
        version: 3,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date(),
        verifiedBy: REDACTEUR.email,
        nextReviewAt: minuit,
        status: "DRAFT",
      },
    });
    const duJour = await publierLaRegle(v3.id, AUTRE, "Relecture due ce jour");
    verifier(duJour.publiee === v3.id, "une relecture due aujourd'hui se publie encore");
    verifier(
      (await reglesPubliees(new Date())).some((r) => r.id === v3.id),
      "et le candidat la lit ce jour-là",
    );

    /*
      La passe programmée rejoue le contrôle le jour où elle publie. Une
      programmation ne dépasse jamais la relecture ; mais une passe en
      retard de plusieurs jours peut la trouver échue.
    */
    const v4 = await db.visaRule.create({
      data: {
        ...COUPLE,
        category: "ETUDES",
        version: 4,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date(),
        verifiedBy: REDACTEUR.email,
        nextReviewAt: new Date(minuit.getTime() + 2 * JOUR),
        status: "DRAFT",
      },
    });
    const demain = new Date(minuit.getTime() + JOUR).toISOString().slice(0, 10);
    await programmerLaPublication(v4.id, AUTRE, "Relais programmé", demain);
    const enRetard = await publierLesProgrammations(new Date(minuit.getTime() + 5 * JOUR));
    const v4Lue = await db.visaRule.findUniqueOrThrow({ where: { id: v4.id } });
    verifier(
      enRetard.refusees.includes(v4.id) && v4Lue.status === "DRAFT" && v4Lue.publicationPrevueLe === null,
      "une passe programmée en retard ne publie pas une relecture échue entre-temps",
    );
    const consigne = await db.auditLog.findFirst({
      where: { action: "regle.publication.programmation_refusee", target: `visaRule:${v4.id}` },
    });
    verifier(/relecture/iu.test(consigne?.reason ?? ""), "et le journal dit pourquoi");
    verifier(
      (await db.visaRule.findUniqueOrThrow({ where: { id: v3.id } })).status === "PUBLISHED",
      "la version en vigueur reste en ligne",
    );

    /*
      R-15 (S.249) : la publication et sa ligne de journal tiennent
      ensemble. La ligne venait après la transaction : journal en panne,
      la version passait en vigueur, la précédente était archivée, et
      rien ne disait qui avait publié (RG-14.4).
    */
    console.log("\nR-15 — une publication sans sa trace n'a pas lieu");
    const v5 = await db.visaRule.create({
      data: {
        ...COUPLE,
        category: "ETUDES",
        version: 5,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date(),
        verifiedBy: REDACTEUR.email,
        nextReviewAt: new Date(minuit.getTime() + 30 * JOUR),
        status: "DRAFT",
      },
    });
    const retablir = await journalEnPanne("regle.publication");
    let tombee = false;
    try {
      await publierLaRegle(v5.id, AUTRE, "Publication pendant une panne du journal");
    } catch {
      tombee = true;
    } finally {
      await retablir();
    }
    const v5Lue = await db.visaRule.findUniqueOrThrow({ where: { id: v5.id } });
    const v3Lue = await db.visaRule.findUniqueOrThrow({ where: { id: v3.id } });
    verifier(tombee, "journal en panne : la publication échoue");
    verifier(
      v5Lue.status === "DRAFT" && v5Lue.publishedAt === null && v5Lue.divergenceDueAt === null,
      `la version reste un brouillon, sans dette de propagation (${v5Lue.status})`,
    );
    verifier(
      v3Lue.status === "PUBLISHED",
      `la version en vigueur n'est pas archivée (${v3Lue.status})`,
    );
    const reprise = await publierLaRegle(v5.id, AUTRE, "Publication après la panne");
    verifier(
      reprise.publiee === v5.id && reprise.archivee === v3.id,
      "le journal revenu, le même geste publie",
    );
    verifier(
      (await db.auditLog.count({
        where: { action: "regle.publication", target: `visaRule:${v5.id}` },
      })) === 1,
      "et le journal porte une publication, une seule",
    );

    /*
      Les mineurs de la revue du 21/12 (S.250) qui se prouvent en base :
      l'état de la version à publier, le refus de programmation dont le
      journal échoue, l'écart ancien en B-01.
    */
    console.log("\nS.250 — une version en vigueur ou archivée ne se publie pas");
    const avantRejeu = await db.visaRule.findUniqueOrThrow({ where: { id: v5.id } });
    const publicationsJournalisees = () =>
      db.auditLog.count({
        where: {
          action: "regle.publication",
          target: { in: [`visaRule:${v5.id}`, `visaRule:${v3.id}`] },
        },
      });
    const publicationsAvant = await publicationsJournalisees();
    let refusEnVigueur = "";
    try {
      await publierLaRegle(v5.id, AUTRE, "Seconde publication de la version en vigueur");
    } catch (erreur) {
      refusEnVigueur = `${codeDe(erreur)} ${corpsDe(erreur)}`;
    }
    verifier(
      /^etat_incompatible .*déjà en vigueur/u.test(refusEnVigueur),
      `une version en vigueur est refusée, et le refus le dit (${refusEnVigueur.slice(0, 60)})`,
    );
    let refusArchivee = "";
    try {
      await publierLaRegle(v3.id, AUTRE, "Republication d'une version archivée");
    } catch (erreur) {
      refusArchivee = `${codeDe(erreur)} ${corpsDe(erreur)}`;
    }
    verifier(
      /^etat_incompatible .*archivée/u.test(refusArchivee),
      `une version archivée est refusée, et le refus le dit (${refusArchivee.slice(0, 60)})`,
    );
    const apresRejeu = await db.visaRule.findUniqueOrThrow({ where: { id: v5.id } });
    const v3Apres = await db.visaRule.findUniqueOrThrow({ where: { id: v3.id } });
    verifier(
      apresRejeu.status === "PUBLISHED" &&
        apresRejeu.publishedAt?.getTime() === avantRejeu.publishedAt?.getTime() &&
        v3Apres.status === "ARCHIVED",
      "rien n'a bougé : la version en vigueur le reste, à sa date, l'archivée aussi",
    );
    verifier(
      (await publicationsJournalisees()) === publicationsAvant,
      "et aucune publication de plus n'est journalisée",
    );

    console.log("\nS.250 — un refus de programmation non consigné n'interrompt pas la passe");
    const instantEchu = new Date(minuit.getTime() + 60 * JOUR);
    const v6 = await db.visaRule.create({
      data: {
        ...COUPLE,
        category: "ETUDES",
        version: 6,
        effectiveFrom: new Date("2026-01-01"),
        rules: RULES as never,
        sourceUrl: brute.sourceUrl,
        sourceTier: "OFFICIEL",
        verifiedAt: new Date(),
        verifiedBy: REDACTEUR.email,
        // Échue à l'instant de la passe : le contrôle refusera (RG-14.1).
        nextReviewAt: new Date(minuit.getTime() + 30 * JOUR),
        status: "DRAFT",
        publicationPrevueLe: new Date(minuit.getTime() + 20 * JOUR),
        publicationPrevueParId: AUTRE.id,
        publicationPrevueMotif: "Relais programmé, refusé le jour venu",
      },
    });
    const retablirRefus = await journalEnPanne("regle.publication.programmation_refusee");
    let passeTombee = false;
    let enPanne: Awaited<ReturnType<typeof publierLesProgrammations>> | null = null;
    try {
      enPanne = await publierLesProgrammations(instantEchu);
    } catch {
      passeTombee = true;
    } finally {
      await retablirRefus();
    }
    verifier(!passeTombee, "journal en panne : la passe va à son terme");
    verifier(
      enPanne?.incidents.some((i) => i.startsWith(v6.id)) === true &&
        enPanne.refusees.includes(v6.id) === false,
      "le refus non consigné est un incident de la passe, pas un refus compté",
    );
    verifier(
      (await db.visaRule.findUniqueOrThrow({ where: { id: v6.id } })).publicationPrevueLe !== null,
      "et la programmation n'est pas levée sans sa trace",
    );
    const repriseRefus = await publierLesProgrammations(instantEchu);
    const v6Lue = await db.visaRule.findUniqueOrThrow({ where: { id: v6.id } });
    verifier(
      repriseRefus.refusees.includes(v6.id) &&
        v6Lue.publicationPrevueLe === null &&
        v6Lue.status === "DRAFT",
      "le journal revenu, la passe suivante lève la programmation",
    );
    verifier(
      (await db.auditLog.count({
        where: {
          action: "regle.publication.programmation_refusee",
          target: `visaRule:${v6.id}`,
        },
      })) === 1,
      "et la consigne, une fois",
    );

    console.log("\nS.250 — un écart suivi d'un « À jour » ne s'affiche plus en B-01");
    const veilleurS250 = { id: REDACTEUR.id, email: REDACTEUR.email };
    const t250 = new Date(minuit.getTime() + 61 * JOUR);
    const dansLaFile = async (quand: Date) =>
      (await fichesSuivies(quand)).find((f) => f.id === v5.id);
    await consignerLeReleve(
      v5.id, "A_ARBITRER", "Le montant mensuel passe à 4 800 EUR.", veilleurS250, t250,
    );
    verifier(
      (await dansLaFile(t250))?.ecart?.includes("4 800") === true,
      "l'écart relevé s'affiche sur la fiche",
    );
    await consignerLeReleve(
      v5.id, "PERIME", "La page de la source ne répond pas.", veilleurS250,
      new Date(t250.getTime() + 60_000),
    );
    verifier(
      (await dansLaFile(new Date(t250.getTime() + 120_000)))?.ecart?.includes("4 800") === true,
      "une source injoignable ne ferme pas l'écart",
    );
    const aJour250 = await consignerLeReleve(
      v5.id, "A_JOUR", undefined, veilleurS250, new Date(t250.getTime() + 180_000),
    );
    // La fiche quitte la file ; elle y revient à l'approche de sa relecture.
    const retour = new Date(`${aJour250.prochaineLe}T00:00:00Z`);
    const revenue = await dansLaFile(retour);
    verifier(revenue !== undefined, "à l'approche de la relecture suivante, la fiche revient dans la file");
    verifier(
      revenue?.ecart === undefined,
      `sans l'écart d'avant le relevé « À jour » (${revenue?.ecart ?? "aucun"})`,
    );
  }

} catch (erreur) {
  console.error(`\n✗ ${erreur instanceof Error ? erreur.stack : String(erreur)}`);
  echecs.push("exception");
} finally {
  /*
    La publication poste un job : pg-boss tient donc ses propres
    connexions sur la base jetable. Les laisser ouvertes fait échouer le
    `DROP` — et, pire, la coupure remonte en `error` non traité qui masque
    le bilan de la fumée.
  */
  await (await getQueue()).stop().catch(() => {});
  await db.$disconnect();
  await surLAdministration(`DROP DATABASE IF EXISTS ${nomBase} WITH (FORCE)`);
}

if (echecs.length > 0) {
  console.error(`\n${echecs.length} vérification(s) en échec.`);
  process.exit(1);
}
console.log("\nLa publication et la propagation tiennent.");
