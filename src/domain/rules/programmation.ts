/**
 * Publication programmée d'une version de règle — S.227, WF-14 §5, C-13.
 *
 * ── Le besoin ───────────────────────────────────────────────────────────
 *
 * La publication prend effet au clic (`effectiveFrom` = le jour même). Or
 * les montants néerlandais changent au 1er janvier, et la version 2026
 * porte sa fin prévue au 31/12 : le filtre candidat la retire le
 * lendemain. Publier en décembre affichait les montants 2027 avant leur
 * entrée en vigueur ; attendre le 1er janvier laissait la destination
 * disparaître entre minuit et le clic.
 *
 * Un administrateur programme donc la publication à un jour donné ; la
 * passe horaire du worker la fait ce jour-là, avec les mêmes contrôles
 * qu'au clic (`publierLaRegle`), rejoués au moment de publier.
 *
 * Ce module ne dit que ce qui se décide sans base : quelle date est
 * recevable, quand une programmation est due, et quelle date proposer.
 * Les jours sont des jours civils UTC, comme `filtrePourCandidat`.
 */

const MS_PAR_JOUR = 86_400_000;

/** Au-delà d'un an, ce n'est plus une programmation : c'est un oubli annoncé. */
export const HORIZON_PROGRAMMATION_JOURS = 366;

const FORMAT_JOUR = /^\d{4}-\d{2}-\d{2}$/u;

function lire(jour: string): number | null {
  if (!FORMAT_JOUR.test(jour)) return null;
  const t = Date.parse(`${jour}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  // `Date.parse` accepte le 31/02 en le reportant : on le refuse.
  return new Date(t).toISOString().slice(0, 10) === jour ? t : null;
}

/**
 * Le jour civil **UTC** d'un instant. C'est le jour des règles, et non
 * celui du fuseau d'affichage : `filtrePourCandidat` retire une version à
 * fin prévue à minuit UTC, et la programmation doit prendre le relais au
 * même instant. Ailleurs, « aujourd'hui » reste le jour de Cotonou.
 */
export const jourUtc = (instant: Date): string =>
  new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate()))
    .toISOString()
    .slice(0, 10);

/** « 1er janvier 2027 », sans dépendre du fuseau du serveur. */
export function jourLisible(jour: string): string {
  const t = lire(jour);
  if (t === null) return jour;
  const d = new Date(t);
  const mois = [
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
  ][d.getUTCMonth()]!;
  const quantieme = d.getUTCDate() === 1 ? "1er" : String(d.getUTCDate());
  return `${quantieme} ${mois} ${d.getUTCFullYear()}`;
}

/** Le lendemain d'un jour ISO court. */
export function lendemain(jour: string): string {
  const t = lire(jour);
  if (t === null) throw new Error(`Jour illisible : ${jour}`);
  return new Date(t + MS_PAR_JOUR).toISOString().slice(0, 10);
}

/**
 * La date proposée par B-02 : le lendemain de la fin prévue de la version
 * en vigueur, quand elle est encore à venir. C'est le jour où le filtre
 * candidat cesse d'afficher la version en vigueur, donc celui où la
 * suivante doit prendre le relais. Sans fin prévue, rien n'est proposé.
 */
export function dateProposee(finPrevue: string | null, aujourdhui: string): string | null {
  if (finPrevue === null) return null;
  const relais = lendemain(finPrevue);
  return relais > aujourdhui ? relais : null;
}

export type DateDeProgrammation =
  | { ok: true; le: string }
  | { ok: false; message: string };

/**
 * La date est-elle recevable ? Chaque refus dit quoi faire.
 *
 * - Strictement après aujourd'hui : un jour passé ou le jour même se
 *   publie tout de suite, et la passe horaire le ferait dans l'heure sans
 *   que personne ne l'ait voulu ainsi.
 * - Dans l'année qui vient.
 * - Pas après la prochaine relecture du brouillon : la version publiée
 *   serait aussitôt masquée au candidat (RG-14.1). Le brouillon recopie
 *   l'échéance de la version dont il part, souvent déjà dépassée : c'est
 *   le relevé « À jour » qui la repousse.
 */
export function verifierLaDate(
  le: string,
  aujourdhui: string,
  relectureLe: string,
): DateDeProgrammation {
  const t = lire(le);
  if (t === null) {
    return { ok: false, message: "Saisis une date au format jour / mois / année." };
  }
  if (le <= aujourdhui) {
    return {
      ok: false,
      message:
        "Choisis une date à partir de demain. Pour publier aujourd'hui, choisis « Dès maintenant ».",
    };
  }
  const joursDEcart = Math.round((t - (lire(aujourdhui) ?? t)) / MS_PAR_JOUR);
  if (joursDEcart > HORIZON_PROGRAMMATION_JOURS) {
    return {
      ok: false,
      message: `Une publication se programme au plus ${HORIZON_PROGRAMMATION_JOURS} jours à l'avance. Choisis une date plus proche.`,
    };
  }
  if (relectureLe < le) {
    return {
      ok: false,
      message: `La relecture de ce brouillon est due le ${jourLisible(relectureLe)}, avant la date de publication. Fais d'abord le relevé « À jour » de ce brouillon dans la veille : publiée telle quelle, la version serait aussitôt masquée au candidat (RG-14.1).`,
    };
  }
  return { ok: true, le };
}

/** La programmation est due le jour dit et après, jamais avant. */
export function programmationDue(le: string, aujourdhui: string): boolean {
  return le <= aujourdhui;
}

/** Le motif inscrit au journal par la publication que la passe fait. */
export function motifDeLaPublicationProgrammee(le: string, motif: string): string {
  return `Publication programmée au ${le} : ${motif}`;
}
