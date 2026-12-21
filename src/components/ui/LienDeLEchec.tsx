"use client";

import { useSyncExternalStore } from "react";
import { LienBouton } from "./LienBouton";
import { suiteInterne } from "@/domain/comptes/suite";
import type { LienDEchec } from "@/domain/echecs/catalogue";

/**
 * Le lien que porte un échec (R-5, S.238).
 *
 * Quand le lien demande une suite, l'écran visé ramène à celui d'où l'on
 * vient : le candidat qui confirme son adresse depuis le dépôt d'une pièce
 * retrouve ce dépôt. L'adresse courante n'est connue que du navigateur,
 * elle est donc ajoutée après l'hydratation ; le lien simple vaut d'ici là.
 */
const sansAbonnement = () => () => {};
const adresseCourante = () => `${window.location.pathname}${window.location.search}`;
const adresseInconnue = () => null;

export function LienDeLEchec({ lien }: { lien: LienDEchec }) {
  // Nulle au rendu serveur et à l'hydratation, connue ensuite.
  const courante = useSyncExternalStore(sansAbonnement, adresseCourante, adresseInconnue);
  const retour = lien.suite ? suiteInterne(courante) : null;
  const href = retour ? `${lien.href}?suite=${encodeURIComponent(retour)}` : lien.href;

  return (
    <LienBouton href={href} variante="secondaire">
      {lien.libelle}
    </LienBouton>
  );
}
