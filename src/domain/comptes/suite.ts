/**
 * La « suite » d'une connexion : l'adresse où revenir une fois connecté.
 *
 * ── Pourquoi un module ────────────────────────────────────────────────
 *
 * Relevé au contrôle du 02/10/2026 : un visiteur qui ouvrait
 * `/dossiers/nouveau?destination=suisse` sans session arrivait sur
 * `/connexion`, **sans** `?suite=`. La page posait bien sa suite, mais la
 * mise en page du groupe `(dossier)` exige une session elle aussi, sans
 * connaître l'adresse demandée — Next ne la donne pas à un gabarit —, et
 * c'est sa redirection qui partait la première. Après connexion, le
 * candidat tombait sur le tableau de bord et cherchait.
 *
 * L'adresse demandée est maintenant relevée par le proxy (`src/proxy.ts`) dans un
 * en-tête de requête, et la garde la lit quand on ne lui en donne pas.
 * Cette fonction décide de ce qui est acceptable comme suite, une fois,
 * pour les trois endroits qui en suivent une : la garde, l'écran de
 * connexion et l'écran de vérification.
 *
 * ── Ce qui est refusé ─────────────────────────────────────────────────
 *
 * Tout ce qui ferait de la connexion une redirection ouverte :
 * une adresse absolue, `//hôte` (relative au protocole) et `/\hôte`, que
 * les navigateurs lisent comme `//hôte`. Et les écrans du compte
 * eux-mêmes, où revenir n'aurait pas de sens : se reconnecter pour
 * retomber sur la connexion.
 *
 * Module pur : aucune dépendance à Prisma, Next ou au réseau.
 */
import { estInterne, estRole } from "./hierarchie";

export const EN_TETE_CHEMIN = "x-immipro-chemin";

const ECRANS_DU_COMPTE = ["/connexion", "/inscription", "/verification", "/mot-de-passe"];

/**
 * Une adresse de ce site, et rien d'autre — le filtre de `suiteInterne`,
 * sans l'exclusion des écrans du compte : « Mon espace » d'une adresse non
 * vérifiée mène à la vérification (S.253).
 */
export function cheminInterne(valeur: string | null | undefined): string | null {
  if (!valeur) return null;
  if (!valeur.startsWith("/") || valeur.startsWith("//") || valeur.includes("\\")) return null;
  if (/[\u0000-\u001f]/u.test(valeur)) return null;
  return valeur;
}

export function suiteInterne(valeur: string | null | undefined): string | null {
  if (!cheminInterne(valeur)) return null;
  if (!valeur) return null;
  const chemin = valeur.split(/[?#]/u)[0]!;
  if (ECRANS_DU_COMPTE.some((e) => chemin === e || chemin.startsWith(`${e}/`))) return null;
  return valeur;
}

/** Le premier écran du back-office : la veille, ouverte à tout compte interne. */
export const ACCUEIL_INTERNE = "/veille";
export const ACCUEIL_CANDIDAT = "/tableau-de-bord";

/**
 * Où aller après la connexion — S.211.
 *
 * Une adresse non vérifiée passe d'abord par la vérification : c'est elle
 * qui conditionne l'ouverture d'un dossier, et y buter trois écrans plus
 * loin est plus désagréable que d'y passer tout de suite. La vérification
 * garde la suite.
 *
 * Une suite explicite (une page protégée y a renvoyé) est toujours suivie,
 * pour tout rôle, si elle est interne (`suiteInterne`).
 *
 * Sans suite, un compte interne (veilleur et au-dessus) arrive sur le
 * back-office et non sur le tableau de bord candidat, qui n'en porte aucun
 * lien : l'équipe tapait l'adresse à la main. Un candidat, ou un rôle
 * inconnu, arrive sur le tableau de bord, comme avant.
 */
/**
 * L'écran de vérification, avec le retour à la page d'où l'on vient quand
 * elle est interne. Un seul constructeur pour la connexion et pour le lien
 * d'un refus (R-5) : les deux doivent ramener au même endroit.
 */
export function versLaVerification(suite: string | null | undefined): string {
  return avecSuite("/verification", suite);
}

/**
 * Un écran du compte, avec la suite à suivre quand elle est interne — R-7.
 *
 * Connexion, inscription et vérification se renvoient l'une à l'autre : la
 * suite doit survivre à chaque passage, sinon le candidat qui venait
 * d'ouvrir un dossier arrive sur un tableau de bord vide et cherche. Une
 * suite refusée par `suiteInterne` n'est pas portée du tout.
 */
export function avecSuite(ecran: string, suite: string | null | undefined): string {
  const retour = suiteInterne(suite);
  return retour ? `${ecran}?suite=${encodeURIComponent(retour)}` : ecran;
}

export function destinationApresConnexion(
  suite: string | null | undefined,
  emailVerifie: boolean,
  role?: string | null,
): string {
  const retour = suiteInterne(suite);
  if (!emailVerifie) {
    return versLaVerification(retour);
  }
  if (retour) return retour;
  return role && estRole(role) && estInterne(role) ? ACCUEIL_INTERNE : ACCUEIL_CANDIDAT;
}

/**
 * Où mène « Mon espace » — S.253. La même décision qu'après une connexion
 * sans suite : le back-office pour un compte interne, le tableau de bord
 * pour un candidat, la vérification tant que l'adresse n'est pas confirmée.
 */
export const espaceDuCompte = (role: string | null | undefined, emailVerifie: boolean): string =>
  destinationApresConnexion(null, emailVerifie, role);
