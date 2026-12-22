import { useSyncExternalStore } from "react";

/**
 * La `suite` portée par l'adresse courante, pour un écran rendu
 * statiquement — R-7.
 *
 * La connexion ne lit pas `useSearchParams` : cela la sortirait du rendu
 * statique pour un paramètre qui ne sert qu'à un lien. L'adresse est lue
 * comme une source externe : `null` au rendu serveur et pendant
 * l'hydratation, puis la valeur du navigateur. Ce qui est acceptable comme
 * suite reste décidé par `suiteInterne` (domaine), chez l'appelant.
 */
const sAbonner = (abonne: () => void): (() => void) => {
  window.addEventListener("popstate", abonne);
  return () => window.removeEventListener("popstate", abonne);
};
const lire = (): string | null => new URLSearchParams(window.location.search).get("suite");
const coteServeur = (): null => null;

export function useSuiteDeLAdresse(): string | null {
  return useSyncExternalStore(sAbonner, lire, coteServeur);
}
