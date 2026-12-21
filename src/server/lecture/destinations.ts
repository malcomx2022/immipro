import type { VisaRule } from "@prisma/client";
import { db } from "@/lib/db";
import {
  mentionDe,
  payload,
  reglePubliieParSlug,
  reglesPubliees,
  versFiche,
  versionsDesDestinations,
} from "@/server/acces/regles";
import {
  SANS_OBJET,
  aUnParcoursDEtudes,
  type FicheDestination,
  type Mention,
} from "@/domain/destinations/fiche";
import { versXOF, MENTION_NON_COMPARABLE, type DeviseSource } from "@/domain/format/change";

/**
 * Lecture des destinations, partagée par les pages serveur et les routes.
 *
 * Une seule assemblée, deux points d'entrée. Les routes existent pour les
 * écrans interactifs et pour un client qui ne serait pas cette application ;
 * une page serveur, elle, appelle directement — passer par HTTP pour
 * s'interroger soi-même coûte un aller-retour, oblige à réémettre le cookie
 * de session, et fait dépendre le rendu de sa propre disponibilité.
 *
 * Ce qui compte est qu'il n'y ait **qu'une** assemblée : deux chemins vers
 * la même donnée divergent, et c'est l'écran qui finit par mentir.
 */

export interface FichesPubliees {
  fiches: FicheDestination[];
  mention: Mention | null;
}

export async function fichesPubliees(): Promise<FichesPubliees> {
  const regles = await reglesPubliees();
  const fiches = regles.map(versFiche).filter((f): f is FicheDestination => f !== null);
  return { fiches, mention: mentionLaPlusAncienne(fiches) };
}

/**
 * La mention d'un ensemble de fiches porte la **plus ancienne** vérification,
 * pas la plus récente. Un bloc de trois destinations dont l'une a été relue
 * il y a trois mois n'est pas « vérifié aujourd'hui » : la date affichée doit
 * être celle qui engage le moins.
 */
export function mentionLaPlusAncienne(fiches: readonly FicheDestination[]): Mention | null {
  if (fiches.length === 0) return null;
  const sources = [...new Set(fiches.map((f) => f.mention.source))].sort();
  const verifieeLe = fiches
    .map((f) => f.mention.verifieeLe)
    .sort()
    .at(0)!;
  return { source: sources.join(", "), verifieeLe };
}

export const ficheParSlugPubliee = async (slug: string): Promise<FicheDestination | null> => {
  const regle = await reglePubliieParSlug(slug);
  return regle ? versFiche(regle) : null;
};

export interface Vedette {
  fiche: FicheDestination;
  cout: string;
  fenetre: string;
}

export interface Vedettes {
  destinations: Vedette[];
  /**
   * Intitulé du bloc. Il suit la donnée : « les plus demandées » n'est
   * écrit que s'il y a de quoi le mesurer.
   */
  intitule: string;
  mention: Mention | null;
}

/**
 * Seuil en deçà duquel un classement par demande ne veut rien dire.
 *
 * Trente dossiers ouverts, c'est peu pour trancher entre trois pays ; en
 * deçà, l'ordre reflèterait le hasard des premiers inscrits. Le bloc
 * s'appelle alors « Destinations couvertes », ce qui est exactement vrai, au
 * lieu d'annoncer une popularité que personne n'a mesurée. C'est la même
 * discipline que partout ailleurs ici : le mot suit la donnée.
 */
export const DOSSIERS_POUR_CLASSER = 30;

/**
 * La demande d'une destination, toutes versions de sa règle confondues.
 *
 * ── Le classement ne comptait qu'une version sur n ─────────────────────
 *
 * Il rapprochait les dossiers de la règle **publiée** du jour, par
 * identifiant. Or un dossier fige la version sur laquelle il a été ouvert
 * (INV-3), et une publication archive la précédente : le lendemain d'une
 * republication, tous les dossiers d'une destination cessent de compter
 * pour elle. RG-14.1 impose une relecture régulière — cela arrive donc
 * tout le temps, et non par accident.
 *
 * Constaté en exécution, Pays-Bas republié une fois, vingt dossiers restés
 * sur la version d'avant et deux sur la nouvelle, Suisse jamais republiée
 * avec dix :
 *
 *     intitulé  : Destinations les plus demandées
 *     ordre     : Suisse > Pays-Bas
 *     demande réelle : Pays-Bas 22 · Suisse 10
 *
 * La destination est le couple pays / procédure, pas une de ses versions.
 * La demande se compte donc sur toutes les règles de ce couple, quel que
 * soit leur état : ce qui est publié décide de ce qui s'affiche, pas de ce
 * qui s'est demandé.
 */
async function demandeParSlug(
  publiees: readonly VisaRule[],
): Promise<Map<string, number>> {
  const couples = publiees.map((r) => ({ countryCode: r.countryCode, visaType: r.visaType }));
  if (couples.length === 0) return new Map();

  // Toutes les versions des couples affichés — archivées comprises. La
  // lecture passe par le module d'accès, seul du serveur à interroger le
  // référentiel pour un candidat (INV-4) ; elle n'en rend que des
  // identifiants, et rien de ce qui est compté ne s'affiche.
  const versions = await versionsDesDestinations(couples);
  const slugParVersion = new Map<string, string>();
  for (const publiee of publiees) {
    const fiche = versFiche(publiee);
    if (!fiche) continue;
    for (const version of versions) {
      if (version.countryCode === publiee.countryCode && version.visaType === publiee.visaType) {
        slugParVersion.set(version.id, fiche.slug);
      }
    }
  }

  const ouverts = await db.application.groupBy({
    by: ["visaRuleId"],
    where: { visaRuleId: { in: [...slugParVersion.keys()] } },
    _count: { _all: true },
  });

  const demande = new Map<string, number>();
  for (const publiee of publiees) {
    const slug = versFiche(publiee)?.slug;
    if (slug) demande.set(slug, demande.get(slug) ?? 0);
  }
  for (const ouvert of ouverts) {
    const slug = ouvert.visaRuleId ? slugParVersion.get(ouvert.visaRuleId) : undefined;
    if (slug) demande.set(slug, (demande.get(slug) ?? 0) + ouvert._count._all);
  }
  return demande;
}

export async function destinationsEnVedette(combien = 3): Promise<Vedettes> {
  const { fiches } = await fichesPubliees();
  if (fiches.length === 0) return { destinations: [], intitule: "Destinations couvertes", mention: null };

  const regles = await reglesPubliees();
  const demande = await demandeParSlug(regles);
  const reglePar = new Map<string, VisaRule>();
  for (const regle of regles) {
    const fiche = versFiche(regle);
    if (fiche && !reglePar.has(fiche.slug)) reglePar.set(fiche.slug, regle);
  }

  /*
    Le seuil porte sur les dossiers qui **nourrissent** le classement, et
    non sur tous ceux de la base. Il se comptait sur l'ensemble des
    dossiers portant une règle, destinations retirées comprises : trente
    dossiers pouvaient donc ouvrir un classement que deux d'entre eux
    alimentaient. « Trente dossiers ouverts, c'est peu pour trancher entre
    trois pays » ne dit rien d'autre — encore faut-il que ce soient les
    trente de ces pays-là.
  */
  const total = [...demande.values()].reduce((n, compte) => n + compte, 0);
  const classable = total >= DOSSIERS_POUR_CLASSER;
  const ordonnees = classable
    ? [...fiches].sort((a, b) => (demande.get(b.slug) ?? 0) - (demande.get(a.slug) ?? 0))
    : fiches;

  const retenues = ordonnees.slice(0, combien);
  return {
    destinations: retenues.map((fiche) => ({
      fiche,
      ...reperesDeVedette(reglePar.get(fiche.slug)),
    })),
    intitule: classable ? "Destinations les plus demandées" : "Destinations couvertes",
    mention: mentionLaPlusAncienne(retenues),
  };
}

/**
 * Coût de la première année, en francs CFA. Quand la monnaie de publication
 * n'a pas de parité sûre, la phrase le dit au lieu d'un montant approché.
 */
/**
 * Les deux lignes d'une carte d'accueil — R-3, S.236.
 *
 * Un séjour d'études annonce son coût annuel et sa fenêtre après diplôme.
 * Une autre procédure n'a ni l'un ni l'autre : la carte disait « Montants
 * non publiés par l'autorité » et « Aucun dispositif après le diplôme »
 * d'une procédure d'emploi, c'est-à-dire un reproche à l'autorité pour un
 * montant qu'elle n'a pas à publier. Elle porte alors le délai
 * d'instruction, que toute procédure publie, ou rien.
 */
export function reperesDeVedette(regle: VisaRule | undefined): { cout: string; fenetre: string } {
  if (!regle || aUnParcoursDEtudes(regle.category)) {
    return { cout: libelleCout(regle), fenetre: libelleFenetre(regle) };
  }
  const delai = payload(regle).delai_traitement_jours;
  return {
    cout: "",
    fenetre: delai ? `Délai d'instruction : ${delai.min} à ${delai.max} jours` : "",
  };
}

function libelleCout(regle: VisaRule | undefined): string {
  if (!regle) return MENTION_NON_COMPARABLE;
  const p = payload(regle);
  const scolarite = p.frais_scolarite
    ? versXOF(
        p.frais_scolarite.periodicite === "mensuel"
          ? p.frais_scolarite.min * 12
          : p.frais_scolarite.min,
        p.frais_scolarite.devise as DeviseSource,
      )
    : 0;
  const fonds = p.preuve_fonds
    ? versXOF(
        p.preuve_fonds.periodicite === "mensuel"
          ? p.preuve_fonds.valeur * 12
          : p.preuve_fonds.valeur,
        p.preuve_fonds.devise as DeviseSource,
      )
    : 0;
  if (scolarite === null || fonds === null) return MENTION_NON_COMPARABLE;
  const total = scolarite + fonds;
  if (total === 0) return "Montants non publiés par l'autorité.";
  // Arrondi à la centaine de milliers : le total est une somme d'ordres de
  // grandeur, l'écrire au franc près lui donnerait une précision qu'il n'a pas.
  const arrondi = Math.round(total / 100_000) * 100_000;
  return `Environ ${new Intl.NumberFormat("fr-FR").format(arrondi)} F par an, frais et vie courante`;
}

function libelleFenetre(regle: VisaRule | undefined): string {
  if (!regle) return "";
  const apres = payload(regle).apres_etudes;
  if (!apres?.dispositif) return "Aucun dispositif après le diplôme";
  return apres.duree_mois
    ? `Fenêtre après diplôme : ${apres.duree_mois} mois`
    : `Fenêtre après diplôme : ${apres.dispositif}`;
}

/**
 * Une cellule de tableau porte une valeur, pas une phrase. Le motif exact —
 * monnaie sans parité sûre, montants non publiés — vit sur la fiche, où il y
 * a la place de le lire. Dans le tableau, une phrase de trois lignes écrase
 * les colonnes voisines et rend la comparaison illisible.
 */
function coutEnCellule(libelle: string): string {
  if (libelle === MENTION_NON_COMPARABLE) return "Non comparable";
  if (libelle.startsWith("Montants non publiés")) return "Non publié";
  return libelle.replace(/^Environ /u, "").replace(/ par an.*$/u, "");
}

/** Critères comparés sur C-03, dans l'ordre où ils écartent une destination. */
export const CRITERES = [
  { cle: "cout", intitule: "Coût 1re année" },
  { cle: "ressources", intitule: "Ressources à prouver" },
  { cle: "travail", intitule: "Travail étudiant" },
  { cle: "apres", intitule: "Après diplôme" },
  { cle: "delai", intitule: "Délai d'instruction" },
  { cle: "langue", intitule: "Langue du cursus" },
  { cle: "frais", intitule: "Frais de demande" },
] as const;

export type CleCritere = (typeof CRITERES)[number]["cle"];

export interface Comparaison {
  fiches: FicheDestination[];
  valeurs: Record<string, Record<CleCritere, string>>;
  mention: Mention | null;
  /**
   * Le critère qui se lit de travers, expliqué **depuis le tableau affiché**
   * et non depuis un texte écrit à l'avance. Celui du prototype citait
   * l'Allemagne et le Canada, qui ne sont pas comparés ici : un encadré qui
   * parle de colonnes absentes fait douter de celles qui sont là.
   */
  lectureAttentive: { titre: string; texte: string } | null;
}

/**
 * Tableau du comparateur — C-03.
 *
 * Toutes les valeurs viennent du référentiel : le prototype les écrivait à
 * la main, et trois d'entre elles avaient déjà divergé de la fiche qu'elles
 * résumaient. Un comparateur qui contredit la fiche qu'il compare est pire
 * qu'un comparateur absent.
 */
export async function comparaison(slugs: readonly string[]): Promise<Comparaison> {
  const regles = await reglesPubliees();
  const retenues = regles.filter((r) => {
    const fiche = versFiche(r);
    return fiche !== null && slugs.includes(fiche.slug);
  });

  const valeurs: Record<string, Record<CleCritere, string>> = {};
  const fiches: FicheDestination[] = [];

  for (const regle of retenues) {
    const fiche = versFiche(regle);
    if (!fiche) continue;
    fiches.push(fiche);
    valeurs[fiche.slug] = celluleDuComparateur(regle, fiche);
  }

  return {
    fiches,
    valeurs,
    mention: mentionLaPlusAncienne(fiches),
    lectureAttentive: lectureAttentive(retenues),
  };
}

/**
 * La colonne d'une procédure dans le tableau de C-03.
 *
 * R-3, S.236 — trois lignes n'ont de sens que pour un séjour d'études :
 * le coût de la première année (scolarité et vie courante), le travail
 * étudiant et la suite après le diplôme. Sur une autre procédure, elles
 * disent « Sans objet » : « Aucun dispositif » ou « Non publié » auraient
 * affirmé quelque chose de la procédure.
 */
export function celluleDuComparateur(
  regle: VisaRule,
  fiche: FicheDestination,
): Record<CleCritere, string> {
  const p = payload(regle);
  const etudes = aUnParcoursDEtudes(regle.category);
  return {
    // Une cellule de tableau porte une valeur, pas une phrase. Le motif
    // de non-comparabilité est renvoyé au libellé court ; l'explication
    // entière vit sur la fiche, où il y a la place de la lire.
    cout: etudes ? coutEnCellule(libelleCout(regle)) : SANS_OBJET,
    ressources: p.preuve_fonds
      ? `${new Intl.NumberFormat("fr-FR").format(p.preuve_fonds.valeur)} ${p.preuve_fonds.devise}${
          p.preuve_fonds.periodicite === "mensuel" ? " / mois" : " / an"
        }`
      : "Non exigé",
    travail: fiche.travailEtudiant ?? SANS_OBJET,
    apres: !etudes
      ? SANS_OBJET
      : p.apres_etudes?.duree_mois
        ? `${p.apres_etudes.duree_mois} mois`
        : "Aucun dispositif",
    delai: p.delai_traitement_jours
      ? `${p.delai_traitement_jours.min} à ${p.delai_traitement_jours.max} jours`
      : "Non communiqué",
    langue: p.niveau_langue_min
      ? `${p.langues_acceptees.join(", ")} — ${p.niveau_langue_min}`
      : p.langues_acceptees.join(", "),
    frais: p.frais_dossier
      ? `${new Intl.NumberFormat("fr-FR").format(p.frais_dossier.valeur)} ${p.frais_dossier.devise}`
      : "Aucun",
  };
}

/**
 * RG-03.3 : le permis employeur est la ligne qui se lit de travers. Le droit
 * au travail appartient à l'employeur et non à l'étudiant, et beaucoup de
 * petits employeurs refusent la démarche. L'encadré ne le dit que si le
 * tableau montre réellement un contraste — sinon il n'explique rien.
 */
function lectureAttentive(regles: readonly VisaRule[]): Comparaison["lectureAttentive"] {
  const avec: string[] = [];
  const sans: string[] = [];
  for (const regle of regles) {
    const fiche = versFiche(regle);
    // L'encadré parle du travail étudiant : une procédure d'emploi n'y entre pas (R-3).
    if (!fiche || !aUnParcoursDEtudes(regle.category)) continue;
    (payload(regle).travail_autorise.permis_employeur_requis ? avec : sans).push(fiche.pays);
  }
  if (avec.length === 0) return null;

  const nommer = (liste: readonly string[]) => [...new Set(liste)].join(", ");
  const contraste =
    sans.length > 0
      ? ` En revanche, ${nommer(sans)} n'exige aucune autorisation séparée.`
      : "";

  return {
    titre: "Le travail étudiant se lit de près",
    texte: `${nommer(avec)} : c'est l'employeur qui demande le permis de travail à ton nom, et beaucoup de petits employeurs refusent cette démarche.${contraste}`,
  };
}

export const mentionDeLaRegle = mentionDe;
