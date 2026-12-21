import Link from "next/link";
import { LienBouton } from "@/components/ui/LienBouton";
import { lienOuvrirUnDossier } from "@/domain/comptes/entree-dossier";
import type { FicheDestination } from "@/domain/destinations/fiche";

/**
 * C-05 — choix de la destination, quand aucune n'est retenue (R-4, S.237).
 *
 * Le comparateur, la confirmation de paiement et les liens publics sans
 * fiche arrivent ici sans destination. L'écran ne présume rien : il nomme
 * chaque procédure servie, pays **et** intitulé (O-1 : un pays peut en
 * publier plusieurs), et chaque ligne mène à l'ouverture de celle-là.
 * Rien n'est créé avant le formulaire de date.
 */
export function ChoixDeDestination({
  fiches,
  introuvable,
}: {
  fiches: readonly FicheDestination[];
  introuvable: boolean;
}) {
  return (
    <div className="mx-auto flex w-full max-w-decision flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-col gap-2">
        <h1
          id="contenu"
          tabIndex={-1}
          className="text-pretty text-24 font-semibold text-ink-900 outline-none md:text-32"
        >
          Quel dossier veux-tu ouvrir ?
        </h1>
        <p className="text-pretty text-16 text-ink-700">
          Un dossier suit la procédure choisie à son ouverture. Choisis-la ici,
          la date vient ensuite.
        </p>
      </div>

      {introuvable ? (
        <p role="status" className="text-pretty rounded-lg bg-ink-100 p-4 text-14 text-ink-700">
          La destination demandée n&apos;est pas ouverte en ce moment. Choisis
          parmi celles qui le sont.
        </p>
      ) : null}

      <ul className="flex flex-col gap-3">
        {fiches.map((fiche) => (
          <li key={fiche.slug}>
            <Link
              href={lienOuvrirUnDossier(true, fiche.slug)}
              className="flex min-h-action flex-col gap-1 rounded-lg border border-ink-300 p-4 hover:border-ink-500"
            >
              <span className="text-16 font-semibold text-ink-900">{fiche.pays}</span>
              <span className="text-pretty text-14 text-ink-700">{fiche.intitule}</span>
            </Link>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-2 border-t border-ink-300 pt-4">
        <p className="text-pretty text-13 text-ink-500">
          Tu hésites ? Le comparateur met les exigences publiées côte à côte.
        </p>
        <LienBouton href="/comparateur" variante="secondaire" className="md:self-start">
          Comparer les destinations
        </LienBouton>
      </div>
    </div>
  );
}
