// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { ouvertureDemandee } from "@/domain/destinations/ouverture";
import { ChoixDeDestination } from "@/app/(app)/(dossier)/dossiers/nouveau/ChoixDeDestination";
import type { FicheDestination } from "@/domain/destinations/fiche";

/**
 * R-4, S.237 — `/dossiers/nouveau` sans destination présélectionnait la
 * première fiche publiée et annonçait « Ta destination est choisie ». Le
 * dossier fige la règle ouverte (INV-3) : un candidat venu du comparateur
 * ou de la confirmation de paiement ouvrait une procédure qu'il n'avait
 * pas choisie.
 *
 * Relevé avant correction (page.tsx) :
 *     (destination ? await ficheParSlugPubliee(destination) : null) ??
 *     (await fichesPubliees()).fiches[0]
 */
const fiche = (slug: string, pays: string, intitule: string) =>
  ({ slug, pays, intitule, code: slug.slice(0, 2).toUpperCase() }) as FicheDestination;

const ETUDES = fiche("pays-bas", "Pays-Bas", "Séjour études — permis VVR étudiant");
const EMPLOI = fiche("pays-bas-emploi", "Pays-Bas", "Travailleur hautement qualifié (kennismigrant)");
const SUISSE = fiche("suisse", "Suisse", "Séjour études — permis B");
const PUBLIEES = [ETUDES, EMPLOI, SUISSE];

describe("R-4 — l'ouverture ne choisit jamais la destination à la place du candidat", () => {
  it("retient la destination demandée quand elle est servie", () => {
    expect(ouvertureDemandee("suisse", SUISSE, PUBLIEES)).toEqual({ etat: "choisie", fiche: SUISSE });
  });

  it("sans destination, propose le choix au lieu de la première fiche", () => {
    const lue = ouvertureDemandee(undefined, null, PUBLIEES);
    expect(lue).toEqual({ etat: "a_choisir", fiches: PUBLIEES, introuvable: false });
  });

  it("une destination demandée mais non servie mène au choix, et le dit", () => {
    expect(ouvertureDemandee("belgique", null, PUBLIEES)).toEqual({
      etat: "a_choisir",
      fiches: PUBLIEES,
      introuvable: true,
    });
  });

  it("une seule fiche publiée ne vaut pas un choix fait", () => {
    expect(ouvertureDemandee(undefined, null, [SUISSE])).toEqual({
      etat: "a_choisir",
      fiches: [SUISSE],
      introuvable: false,
    });
  });

  it("sans aucune fiche publiée, rien n'est à choisir", () => {
    expect(ouvertureDemandee(undefined, null, [])).toEqual({ etat: "aucune" });
    expect(ouvertureDemandee("suisse", null, [])).toEqual({ etat: "aucune" });
  });

  it("la page ne prend plus la première fiche publiée", () => {
    const page = readFileSync("src/app/(app)/(dossier)/dossiers/nouveau/page.tsx", "utf8");
    expect(page).not.toMatch(/fiches\[0\]/u);
    expect(page).toContain("ouvertureDemandee(");
  });
});

describe("C-05 — écran de choix de la destination", () => {
  it("nomme chaque procédure et mène à son ouverture, sans formulaire", () => {
    render(<ChoixDeDestination fiches={PUBLIEES} introuvable={false} />);
    expect(screen.getByRole("heading", { level: 1, name: "Quel dossier veux-tu ouvrir ?" })).toBeDefined();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByText(/Ta destination est choisie/u)).toBeNull();
    const liens = screen.getAllByRole("link").filter((l) => l.getAttribute("href")?.includes("destination="));
    expect(liens.map((l) => l.getAttribute("href"))).toEqual([
      "/dossiers/nouveau?destination=pays-bas",
      "/dossiers/nouveau?destination=pays-bas-emploi",
      "/dossiers/nouveau?destination=suisse",
    ]);
    // O-1 : deux procédures d'un même pays se distinguent par leur intitulé.
    expect(liens[0]!.textContent).toContain(ETUDES.intitule);
    expect(liens[1]!.textContent).toContain("kennismigrant");
    expect(screen.getByRole("link", { name: "Comparer les destinations" }).getAttribute("href")).toBe(
      "/comparateur",
    );
  });

  it("dit qu'une destination demandée n'est pas ouverte, et quoi faire", () => {
    render(<ChoixDeDestination fiches={[SUISSE]} introuvable />);
    expect(screen.getByRole("status").textContent).toContain(
      "La destination demandée n'est pas ouverte en ce moment",
    );
    expect(screen.getByRole("status").textContent).toContain("Choisis");
  });

  it("ne dit rien d'une destination introuvable quand aucune n'était demandée", () => {
    render(<ChoixDeDestination fiches={PUBLIEES} introuvable={false} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
