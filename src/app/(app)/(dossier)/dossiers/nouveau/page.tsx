import type { Metadata } from "next";
import { ChoixDeDestination } from "./ChoixDeDestination";
import { OuvertureDossier } from "./OuvertureDossier";
import { ouvertureDemandee } from "@/domain/destinations/ouverture";
import { fichesPubliees, ficheParSlugPubliee } from "@/server/lecture/destinations";
import { reglePubliieParSlug, payload } from "@/server/acces/regles";
import { exigerCandidat } from "@/server/securite/page";

/**
 * C-05 — Ouverture de dossier. WF-04.
 *
 * Une date suffit, la destination étant choisie. L'aperçu de la checklist est gratuit, et
 * l'écran dit ce qu'ouvrir un dossier n'est pas : aucune démarche auprès de
 * l'administration (INV-1).
 *
 * La destination et l'aperçu sont résolus ici, côté serveur : l'écran de
 * saisie n'a pas à connaître le référentiel, et les trois pièces montrées
 * sont les trois premières pièces obligatoires de la règle, pas une liste
 * écrite à la main qui divergerait de la checklist réellement créée.
 *
 * R-4, S.237 — sans destination demandée et servie, la page propose le
 * choix. Elle ne retient jamais une fiche à la place du candidat : le
 * dossier fige la règle qu'il ouvre (INV-3).
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ouvrir un dossier",
  description: "Une date suffit pour générer ta checklist et ton échéancier.",
};

export default async function PageNouveauDossier({
  searchParams,
}: {
  searchParams: Promise<{ destination?: string }>;
}) {
  await exigerCandidat("/dossiers/nouveau");
  const { destination } = await searchParams;

  const ouverture = ouvertureDemandee(
    destination,
    destination ? await ficheParSlugPubliee(destination) : null,
    (await fichesPubliees()).fiches,
  );

  if (ouverture.etat === "aucune") return <OuvertureDossier fiche={null} apercu={[]} />;
  if (ouverture.etat === "a_choisir") {
    return <ChoixDeDestination fiches={ouverture.fiches} introuvable={ouverture.introuvable} />;
  }
  const { fiche } = ouverture;

  const regle = await reglePubliieParSlug(fiche.slug);
  const apercu = regle
    ? payload(regle)
        .pieces_requises.filter((p) => p.obligatoire)
        .slice(0, 3)
        .map((p) => p.libelle)
    : [];

  return <OuvertureDossier fiche={fiche} apercu={apercu} />;
}
