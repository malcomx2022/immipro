import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Connexion } from "./Connexion";
import { acteurCourant } from "@/server/securite/page";
import { destinationApresConnexion } from "@/domain/comptes/suite";

/**
 * A-02 — Connexion. WF-02.
 *
 * L'échec d'identification ne dit jamais lequel des deux champs est en
 * cause : le préciser renseignerait un attaquant sur l'existence du compte.
 */
export const metadata: Metadata = {
  title: "Connexion",
  description: "Connecte-toi à ton espace ImmiPro.",
};

/** La session se lit à chaque visite : la page ne peut pas être servie d'un cache. */
export const dynamic = "force-dynamic";

/**
 * Une personne déjà connectée n'a rien à ressaisir — S.254.
 *
 * La page rouvrait le formulaire sur une session ouverte (relevé en S.253).
 * Elle mène désormais où une connexion aurait mené
 * (`destinationApresConnexion`) : la suite demandée si elle est interne,
 * sinon le back-office pour un compte interne et le tableau de bord pour
 * un candidat ; la vérification tant que l'adresse n'est pas confirmée.
 * Une session échue ou fermée ne rend pas d'acteur : le formulaire reste.
 */
export default async function PageConnexion({
  searchParams,
}: {
  searchParams: Promise<{ suite?: string }>;
}) {
  const acteur = await acteurCourant();
  if (acteur !== null) {
    redirect(
      destinationApresConnexion((await searchParams).suite, acteur.emailVerifie, acteur.role),
    );
  }
  return <Connexion />;
}
