import type { FicheDestination } from "./fiche";

/**
 * Ce que C-05 montre selon la destination demandée (R-4, S.237).
 *
 * La page prenait la première fiche publiée dès qu'aucune destination
 * n'était demandée, ou que celle demandée n'était plus servie, et l'écran
 * annonçait « Ta destination est choisie ». Or le dossier fige la règle
 * qu'il ouvre (INV-3) : la plateforme choisissait la procédure à la place
 * du candidat, par ordre de liste.
 *
 * Une destination n'est « choisie » que si elle a été demandée **et**
 * qu'elle est servie. Dans tous les autres cas le candidat choisit, y
 * compris quand une seule fiche est publiée : une liste d'une ligne reste
 * un geste de sa part, pas une décision prise pour lui.
 */
export type OuvertureDemandee =
  | { etat: "aucune" }
  | { etat: "choisie"; fiche: FicheDestination }
  | {
      etat: "a_choisir";
      fiches: readonly FicheDestination[];
      /** Une destination était demandée, elle n'est pas servie. */
      introuvable: boolean;
    };

export function ouvertureDemandee(
  demandee: string | undefined,
  /** La fiche servie pour la destination demandée, s'il y en a une. */
  trouvee: FicheDestination | null,
  publiees: readonly FicheDestination[],
): OuvertureDemandee {
  if (demandee && trouvee) return { etat: "choisie", fiche: trouvee };
  if (publiees.length === 0) return { etat: "aucune" };
  return { etat: "a_choisir", fiches: publiees, introuvable: Boolean(demandee) };
}
