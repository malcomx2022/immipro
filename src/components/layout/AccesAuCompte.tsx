"use client";

import Link from "next/link";
import { useEspaceDuCompte } from "./espace";

/**
 * Les accès au compte de la barre publique — revue du 21/12/2026, § 4.3,
 * S.253.
 *
 * Un candidat connecté qui revenait sur une page publique n'y trouvait que
 * « Connexion » et « Créer un compte » : rien ne le ramenait à son espace,
 * et « Connexion » lui rouvrait un formulaire. Connecté, les deux cèdent la
 * place à « Mon espace ».
 *
 * Le rendu du serveur est celui du visiteur — la barre ne lit pas la
 * session, pour que les pages publiques en cache le restent — et la
 * bascule se fait après l'affichage.
 */
export function AccesAuCompte() {
  const espace = useEspaceDuCompte();

  if (espace) {
    return (
      <Link
        href={espace}
        className="flex min-h-touch items-center rounded-md border border-ink-300 px-5 text-14 font-semibold text-ink-900 hover:bg-ink-100"
      >
        Mon espace
      </Link>
    );
  }

  return (
    <>
      <Link
        href="/connexion"
        className="flex min-h-touch items-center rounded-md px-3.5 text-14 font-semibold text-ink-900 hover:bg-ink-100"
      >
        Connexion
      </Link>
      <Link
        href="/inscription"
        className="hidden min-h-touch items-center rounded-md border border-ink-300 px-5 text-14 font-semibold text-ink-900 hover:bg-ink-100 md:flex"
      >
        Créer un compte
      </Link>
    </>
  );
}
