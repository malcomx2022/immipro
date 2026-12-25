"use client";

import { useEffect, useState } from "react";
import { appeler } from "@/lib/api";
import { cheminInterne } from "@/domain/comptes/suite";

/**
 * L'espace du compte connecté, vu depuis une page publique — S.253.
 *
 * `null` tant qu'on ne sait pas, et pour un visiteur : l'en-tête rendu par
 * le serveur est celui du visiteur, et il le reste si la route échoue ou si
 * le réseau manque. Rien n'est jamais retiré sur un doute.
 *
 * L'en-tête et son menu mobile le demandent tous deux au montage : une
 * seule requête les sert, le temps qu'elle aboutisse. Elle n'est pas
 * gardée au-delà — une connexion ou une déconnexion change la réponse.
 */
let enCours: Promise<string | null> | null = null;

const demander = (): Promise<string | null> => {
  enCours ??= appeler<{ espace: string | null }>("/api/comptes/session")
    .then((resultat) => (resultat.ok ? cheminInterne(resultat.donnees?.espace) : null))
    .catch(() => null)
    .finally(() => {
      enCours = null;
    });
  return enCours;
};

export function useEspaceDuCompte(): string | null {
  const [espace, setEspace] = useState<string | null>(null);
  useEffect(() => {
    let actif = true;
    void demander().then((adresse) => {
      if (actif) setEspace(adresse);
    });
    return () => {
      actif = false;
    };
  }, []);
  return espace;
}
