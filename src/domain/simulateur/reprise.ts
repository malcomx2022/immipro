import { QUESTIONS, type CleQuestion } from "./questions";

/**
 * Reprise des réponses du simulateur dans le profil — WF-02, étape 3.
 *
 * « Le candidat ne resaisit rien. » Les réponses restent sur l'appareil
 * tant que le visiteur n'a pas de compte (RG-01.1) ; l'inscription les
 * envoie, et le compte naît avec son profil.
 *
 * ── Ce qui est repris, et ce qui ne l'est pas ────────────────────────
 *
 * Le profil ne garde que ce que C-02 sait montrer et modifier : l'objectif,
 * le plus haut diplôme, le niveau d'anglais. Le budget est une tranche
 * (« 4 à 8 millions F ») là où la colonne attend un montant : en tirer un
 * nombre serait l'inventer. Le départ et l'accompagnement n'ont pas de
 * colonne. Ces trois réponses restent sur l'appareil, et l'écran ne dit
 * pas qu'elles sont gardées (R-7, revue du 21/12/2026).
 *
 * ── Seules les réponses proposées entrent ───────────────────────────
 *
 * Le stockage de session est une saisie comme une autre : une valeur que
 * le simulateur ne propose pas est écartée, sans refuser l'inscription —
 * faire échouer la création d'un compte sur une réponse périmée du
 * navigateur punirait le candidat pour une donnée qu'il ne voit pas.
 *
 * Module pur : aucune dépendance à Prisma, Next ou au réseau.
 */
export interface RepriseDuSimulateur {
  objectif?: string;
  diplome?: string;
  anglais?: string;
}

type CleReprise = keyof RepriseDuSimulateur;

/** La question du simulateur qui alimente chaque champ du profil. */
const SOURCES: readonly { champ: CleReprise; question: CleQuestion; libelle: string }[] = [
  { champ: "objectif", question: "objectif", libelle: "ton objectif" },
  { champ: "diplome", question: "diplome", libelle: "ton diplôme" },
  { champ: "anglais", question: "langue", libelle: "ton niveau d'anglais" },
];

/** Les clés de question que l'inscription envoie, et aucune autre. */
export const QUESTIONS_REPRISES: readonly CleQuestion[] = SOURCES.map((s) => s.question);

const proposee = (question: CleQuestion, valeur: unknown): valeur is string =>
  typeof valeur === "string" &&
  (QUESTIONS.find((q) => q.cle === question)?.options.includes(valeur) ?? false);

export function repriseDuSimulateur(reponses: unknown): RepriseDuSimulateur {
  if (typeof reponses !== "object" || reponses === null) return {};
  const lues = reponses as Record<string, unknown>;
  const reprise: RepriseDuSimulateur = {};
  for (const { champ, question } of SOURCES) {
    const valeur = lues[question];
    if (proposee(question, valeur)) reprise[champ] = valeur;
  }
  return reprise;
}

/**
 * Le sous-ensemble des réponses à envoyer : mêmes clés que le simulateur,
 * limitées à ce qui sera repris. Le reste ne quitte pas l'appareil.
 */
export function reponsesAEnvoyer(reponses: unknown): Partial<Record<CleQuestion, string>> {
  const reprise = repriseDuSimulateur(reponses);
  return Object.fromEntries(
    SOURCES.filter((s) => reprise[s.champ] !== undefined).map((s) => [s.question, reprise[s.champ]]),
  );
}

/** « ton objectif », « ton diplôme »… : ce que l'écran peut annoncer. */
export const libellesRepris = (reprise: RepriseDuSimulateur): string[] =>
  SOURCES.filter((s) => reprise[s.champ] !== undefined).map((s) => s.libelle);

/**
 * La phrase de l'inscription ; `null` quand il n'y a rien à reprendre —
 * l'écran ne promet pas une conservation qui n'a pas lieu.
 */
export function annonceDeReprise(reprise: RepriseDuSimulateur): string | null {
  const libelles = libellesRepris(reprise);
  if (libelles.length === 0) return null;
  if (libelles.length === 1) {
    return `Ta réponse du simulateur sur ${libelles[0]} est reprise dans ton profil : tu ne la resaisis pas.`;
  }
  const liste = `${libelles.slice(0, -1).join(", ")} et ${libelles.at(-1)}`;
  return `Tes réponses du simulateur sur ${liste} sont reprises dans ton profil : tu ne les resaisis pas.`;
}
