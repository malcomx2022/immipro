/**
 * Le banc de recette locale — RF-5, S.156.
 *
 * L'application telle que l'image la lance (le serveur `standalone` de
 * Next, avec ses fichiers statiques à côté, et le worker de `dist/`), sur
 * une base jetable, avec des services simulés sur la boucle
 * locale : stockage S3 (dépôt présigné du navigateur compris), antivirus
 * (EICAR reconnue, le reste sain), courrier capturé. Un testeur — humain ou
 * navigateur piloté — y déroule les parcours de la matrice
 * (`docs/recette/matrice-v1.md`) sans toucher à un service réel.
 *
 *     npm run build                        # une fois, ou après un changement
 *     npm run recette:banc                 # http://localhost:3100
 *     npm run recette:banc -- --port 3200 --base immipro_recette2
 *
 * Option explicite `--parcours` : IA et checkout scriptés sur la boucle locale,
 * préchargeur interdisant les autres destinations HTTP. Aucune qualification
 * commerciale ; les identifiants du parent restent écartés.
 *
 * Option `--stockage-public https://localhost:<port>` (L6) : l'adresse que
 * le serveur signe et que le navigateur joint pour déposer, quand un relais
 * HTTPS local la sert devant le faux stockage — WebKit relève sinon le PUT
 * présigné vers https. Boucle locale seulement ; le worker garde l'adresse
 * interne.
 *
 * Par défaut, ce que le banc **ne simule pas** : la lecture par le modèle (aucune clé :
 * la pièce part en revue humaine, comme en production sans fournisseur),
 * le paiement (aucun rail : l'achat le dit), nginx et ses certificats. Les
 * lignes de la matrice qui en dépendent restent « non vérifié » ici.
 *
 * Les courriers sont écrits dans `.recette/courriers/` et leur code éventuel
 * est affiché : c'est ainsi que se lit le code de vérification d'un compte.
 * Ctrl-C arrête tout ; la base est gardée pour relire après coup, et
 * supprimée au lancement suivant.
 */
import path from "node:path";
import { fournisseursDuParcours } from "./fournisseurs-parcours";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { SMTPServer } from "smtp-server";
import { demarrerUnFauxStockage } from "../faux-stockage";
import { codeDuCourrier } from "./courrier";
import { environnementDuBanc } from "./environnement";
import { SQL_REVUE_SIMULEE, parametresDeLaRevueSimulee } from "./revue-simulee";
import { ProcessusDuBanc, verifierPortDisponible } from "./processus";

const arg = (nom: string, defaut: string) => {
  const i = process.argv.indexOf(`--${nom}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : defaut;
};
const PORT = Number(arg("port", "3100"));
const BASE = arg("base", "immipro_recette");
const STOCKAGE_PUBLIC = arg("stockage-public", "");
if (STOCKAGE_PUBLIC && !/^https:\/\/(localhost|127\.0\.0\.1):\d+$/u.test(STOCKAGE_PUBLIC)) {
  console.error(
    "✗ --stockage-public doit être une adresse https de la boucle locale, avec son port.",
  );
  process.exit(2);
}
if (!/^immipro_recette\w*$/u.test(BASE)) {
  console.error(
    "✗ --base doit commencer par immipro_recette : le banc supprime cette base à chaque lancement.",
  );
  process.exit(2);
}
if (!existsSync(".next/standalone/server.js") || !existsSync("dist/worker.js")) {
  console.error("✗ L'application n'est pas construite : lancer d'abord « npm run build ».");
  process.exit(2);
}
const source = process.env.DATABASE_URL;
if (!source) {
  console.error("✗ DATABASE_URL manque : le banc crée sa base à côté de celle-ci.");
  process.exit(2);
}

const administration = new URL(source);
administration.pathname = "/postgres";
administration.searchParams.delete("schema");
const cible = new URL(source);
cible.pathname = `/${BASE}`;
cible.searchParams.set("schema", "public");

async function surLAdministration(texte: string): Promise<void> {
  const client = new Client({ connectionString: administration.toString() });
  await client.connect();
  try {
    await client.query(texte);
  } finally {
    await client.end();
  }
}

const etape = (texte: string) => console.log(`\n▸ ${texte}`);
const fermetures: (() => Promise<void>)[] = [];
let arret: Promise<void> | undefined;
let codeSortie = 0;
const enfants = new ProcessusDuBanc((erreur) => {
  console.error(`✗ ${erreur.message}`);
  void terminer(1);
});
function terminer(code: number): Promise<void> {
  codeSortie = Math.max(codeSortie, code);
  arret ??= (async () => {
    await enfants.arreter();
    // Fermer aussi les services ouverts avant un échec de graine/démarrage.
    // Une connexion SMTP laissée ouverte ne doit pas empêcher l'arrêt.
    let borne: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(fermetures.map((fermer) => fermer())),
      new Promise<void>((ok) => {
        borne = setTimeout(ok, 3_000);
      }),
    ]);
    clearTimeout(borne);
    process.exit(codeSortie);
  })();
  return arret;
}
process.on("SIGINT", () => {
  void terminer(0);
});
process.on("SIGTERM", () => {
  void terminer(0);
});

async function demarrer(): Promise<void> {
  await verifierPortDisponible(PORT);
  const envAutorise = environnementDuBanc(process.env);

  /* ── La base ─────────────────────────────────────────────────────── */
  etape(`Base jetable ${BASE}`);
  await surLAdministration(`DROP DATABASE IF EXISTS ${BASE} WITH (FORCE)`);
  await surLAdministration(`CREATE DATABASE ${BASE}`);
  const envBase = { ...envAutorise, DATABASE_URL: cible.toString() };
  const migration = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    encoding: "utf8",
    env: envBase,
  });
  if (migration.status !== 0) {
    console.error(`${migration.stdout ?? ""}${migration.stderr ?? ""}`);
    throw new Error(
      "La migration du banc a échoué : vérifier DATABASE_URL et les journaux Prisma.",
    );
  }
  console.log("  ✓ migrations appliquées");

  /* ── Les services simulés ────────────────────────────────────────── */
  etape("Services simulés");
  const stockage = await demarrerUnFauxStockage();
  fermetures.push(stockage.arreter);
  console.log(
    `  ✓ stockage S3 : http://localhost:${stockage.port}${STOCKAGE_PUBLIC ? ` — présigné pour ${STOCKAGE_PUBLIC}` : ""}`,
  );

  const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
  const antivirus = createServer((requete, reponse) => {
    const morceaux: Buffer[] = [];
    requete.on("data", (b: Buffer) => morceaux.push(b));
    requete.on("end", () => {
      const infecte = Buffer.concat(morceaux)
        .toString("latin1")
        .includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
      reponse.writeHead(200, { "Content-Type": "application/json" });
      reponse.end(
        infecte ? '{"status":"infected","signature":"Eicar-Test-Signature"}' : '{"status":"clean"}',
      );
    });
  });
  fermetures.push(
    () =>
      new Promise<void>((ok) => {
        antivirus.closeAllConnections();
        antivirus.close(() => ok());
      }),
  );
  await new Promise<void>((ok, non) => {
    antivirus.once("error", non);
    antivirus.listen(0, "127.0.0.1", ok);
  });
  const portAntivirus = (antivirus.address() as { port: number }).port;
  console.log(
    `  ✓ antivirus : http://127.0.0.1:${portAntivirus}/scan — EICAR reconnue, le reste sain (${EICAR.length} octets d'EICAR pour l'essayer)`,
  );

  mkdirSync(".recette/courriers", { recursive: true });
  let numero = 0;
  const smtp = new SMTPServer({
    disabledCommands: ["AUTH", "STARTTLS"],
    authOptional: true,
    onData(flux, session, fini) {
      let contenu = "";
      flux.on("data", (bloc: Buffer) => (contenu += bloc.toString("utf8")));
      flux.on("end", () => {
        numero += 1;
        const vers = session.envelope.rcptTo.map((r) => r.address).join(", ");
        const fichier = `.recette/courriers/${String(numero).padStart(3, "0")}.eml`;
        writeFileSync(fichier, contenu);
        const code = codeDuCourrier(contenu);
        console.log(`  ✉ ${vers} — ${fichier}${code ? ` — code ${code}` : ""}`);
        fini();
      });
    },
  });
  fermetures.push(() => new Promise<void>((ok) => smtp.close(ok)));
  await new Promise<void>((ok, non) => {
    smtp.once("error", non);
    smtp.listen(0, "127.0.0.1", () => ok());
  });
  const portSmtp = (smtp.server.address() as { port: number }).port;
  console.log(`  ✓ courrier : smtp://127.0.0.1:${portSmtp} — capturé dans .recette/courriers/`);

  /* ── L'environnement de l'application ────────────────────────────── */
  const env: NodeJS.ProcessEnv = {
    ...envAutorise,
    NODE_ENV: "production",
    PORT: String(PORT),
    APP_URL: `http://localhost:${PORT}`,
    DATABASE_URL: cible.toString(),
    MINIO_ENDPOINT: "127.0.0.1",
    MINIO_PORT: String(stockage.port),
    MINIO_USE_SSL: "false",
    MINIO_ROOT_USER: "essai",
    MINIO_ROOT_PASSWORD: "essai-mot-de-passe",
    MINIO_BUCKET_DOCUMENTS: "immipro-documents",
    MINIO_BUCKET_QUARANTAINE: "immipro-quarantaine",
    MINIO_PUBLIC_URL: STOCKAGE_PUBLIC || `http://localhost:${stockage.port}`,
    ANTIVIRUS_URL: `http://127.0.0.1:${portAntivirus}/scan`,
    SMTP_URL: `smtp://127.0.0.1:${portSmtp}`,
    SMTP_FROM: "recette@immipro.test",
    ETAT_DE_SERVICE_JETON: randomBytes(16).toString("hex"),
    // S.214 : une clé jetable par banc ; la double authentification s'y éprouve.
    DEUX_FACTEURS_CLE: randomBytes(32).toString("base64"),
  };

  // Option explicite : les clés du parent restent neutralisées, les seules
  // valeurs ajoutées sont synthétiques et les destinations sur la boucle locale.
  const parcours = process.argv.includes("--parcours");
  if (parcours) {
    const faux = await fournisseursDuParcours(env.APP_URL!, stockage);
    fermetures.push(faux.arreter);
    const origine = `http://127.0.0.1:${faux.port}`;
    Object.assign(env, {
      RECETTE_PARCOURS_URL: origine,
      AI_FOURNISSEUR_EXTRACTION: "openai_compatible",
      AI_FOURNISSEUR_REDACTION: "openai_compatible",
      AI_OPENAI_URL: `${origine}/v1`,
      AI_OPENAI_MODEL: "recette-synthetique-L6",
      AI_OPENAI_API_KEY: "synthetique",
      AI_OPENAI_AUTH: "cle",
      AI_OPENAI_PDF: "file",
      AI_PIECES_SOUS_TRAITANT_AUTORISE: "openai_compatible",
      AI_OPENAI_ORIGINE_AUTORISEE: origine,
      PAIEMENT_FOURNISSEURS: "STRIPE",
      STRIPE_API_KEY: "sk_test_recette_locale",
      STRIPE_WEBHOOK_SECRET: faux.secret,
    });
    console.log(`  ✓ parcours scriptés uniquement locaux : ${origine} (aucun prestataire réel)`);
  }

  /* ── Le référentiel et le jeu de démonstration ───────────────────── */
  etape("Référentiel et jeu de démonstration");
  const motDePasse = randomBytes(9).toString("base64url");
  for (const [nom, commande] of [
    ["règles", ["npx", "tsx", "prisma/seed/visa-rules.ts"]],
    ["éditorial", ["npx", "tsx", "prisma/seed/editorial.ts"]],
    ["démonstration", ["npx", "tsx", "prisma/seed/demonstration.ts"]],
  ] as const) {
    const r = spawnSync(commande[0], commande.slice(1), {
      encoding: "utf8",
      env: { ...env, NODE_ENV: "development", SEED_DEMO_BASE: BASE, DEMO_MOT_DE_PASSE: motDePasse },
    });
    if (r.status !== 0) {
      console.error(`✗ graine ${nom} :\n${r.stdout ?? ""}${r.stderr ?? ""}`);
      throw new Error(`La graine ${nom} a échoué : vérifier son journal avant de relancer.`);
    }
    const comptes = (r.stdout ?? "").split("\n").filter((l) => l.startsWith("✓"));
    console.log(
      `  ✓ ${nom}${comptes.length ? `\n${comptes.map((l) => `      ${l}`).join("\n")}` : ""}`,
    );
  }
  console.log(`  Mot de passe des comptes de démonstration : ${motDePasse}`);

  // S.226 — la graine garde ses dates réelles de revue (INV-8) ; la base
  // jetable seule repousse une revue échue, sans toucher la vérification.
  {
    const client = new Client({ connectionString: cible.toString() });
    await client.connect();
    try {
      const parametres = parametresDeLaRevueSimulee(new Date());
      const { rows } = await client.query<{ countryCode: string; visaType: string; version: number }>(
        SQL_REVUE_SIMULEE,
        parametres,
      );
      const [echeance] = parametres;
      for (const r of rows) {
        console.log(
          `  ↻ revue simulée par le banc : ${r.countryCode}/${r.visaType} v${r.version} → ${echeance} (vérification de la graine inchangée)`,
        );
      }
    } finally {
      await client.end();
    }
  }

  /* ── L'application et le worker ──────────────────────────────────── */
  etape("Application et worker");
  const lancer = (nom: string, commande: string, args: string[]) => {
    const enfant = enfants.lancer(nom, commande, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    console.log(`  [${nom}] démarré (pid ${enfant.pid})`);
    enfant.stdout!.on("data", (b: Buffer) => process.stdout.write(`  [${nom}] ${b}`));
    enfant.stderr!.on("data", (b: Buffer) => process.stdout.write(`  [${nom}] ${b}`));
  };
  // Comme le Dockerfile : le `standalone` n'embarque ni `public/` ni `.next/static/`.
  cpSync("public", ".next/standalone/public", { recursive: true });
  cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
  env.HOSTNAME = "127.0.0.1";
  const prechargement = parcours
    ? ["--import", path.resolve("scripts/recette/transport-parcours.mjs")]
    : [];
  lancer("app", process.execPath, [...prechargement, ".next/standalone/server.js"]);
  lancer("worker", process.execPath, [...prechargement, "dist/worker.js"]);

  await enfants.attendrePret({
    url: `http://127.0.0.1:${PORT}/api/health`,
    jeton: env.ETAT_DE_SERVICE_JETON!,
    bloquantesPermises: ["paiements", "ouverture_paiement", "remboursement"],
  });
  console.log(`\n✓ Banc prêt : http://localhost:${PORT}`);
  console.log(
    `  Détail de l'état de service : /api/health avec l'en-tête « Authorization: Bearer ${env.ETAT_DE_SERVICE_JETON} »`,
  );
  console.log("  Ctrl-C pour arrêter.");
}

try {
  await demarrer();
} catch (erreur) {
  console.error(
    `✗ ${erreur instanceof Error ? erreur.message : "Le démarrage a échoué : vérifier le journal du banc."}`,
  );
  await terminer(1);
}
