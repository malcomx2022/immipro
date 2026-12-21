import { readFileSync } from "node:fs";
import type { VisaRule } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { versFiche } from "@/server/acces/regles";
import { SANS_OBJET, aUnParcoursDEtudes } from "@/domain/destinations/fiche";
import { celluleDuComparateur, reperesDeVedette } from "@/server/lecture/destinations";
import { REGLES_DE_REFERENCE } from "../prisma/seed/visa-rules.data";

/**
 * Une fiche suit la catégorie de sa procédure — R-3, S.236.
 *
 * `versFiche` ne lisait pas `category` : la procédure d'emploi des
 * Pays-Bas était rendue avec « Travail étudiant », « Après le diplôme » et
 * « Frais de scolarité : Non communiqué », sous la mention de sa source
 * officielle (INV-8) : la source était citée pour des rubriques qu'elle ne
 * porte pas.
 */
const regle = (visaType: string): VisaRule => {
  const brute = REGLES_DE_REFERENCE.find((r) => r.visaType === visaType)!;
  return {
    ...brute,
    id: `test-${visaType}`,
    effectiveFrom: new Date(brute.effectiveFrom),
    effectiveTo: null,
    verifiedAt: new Date(brute.verifiedAt),
    nextReviewAt: new Date(brute.nextReviewAt),
    publishedAt: new Date(brute.verifiedAt),
  } as unknown as VisaRule;
};

const EMPLOI = regle("emploi_kennismigrant");
const ETUDES = regle("etudes_mvv_vvr");

describe("R-3 — la fiche suit la catégorie de la procédure", () => {
  it("seule la catégorie « études » a un parcours d'études", () => {
    expect(aUnParcoursDEtudes("ETUDES")).toBe(true);
    for (const autre of ["EMPLOI", "FAMILLE", "RECHERCHE_EMPLOI"]) {
      expect(aUnParcoursDEtudes(autre), autre).toBe(false);
    }
  });

  it("une procédure d'emploi n'a ni travail étudiant, ni après-diplôme, ni frais de scolarité", () => {
    const fiche = versFiche(EMPLOI)!;
    expect(fiche.travailEtudiant).toBeNull();
    expect(fiche.apresDiplome).toBeNull();
    expect(fiche.reperes.map((r) => r.intitule)).not.toContain("Frais de scolarité");
    expect(JSON.stringify(fiche)).not.toMatch(/Frais de scolarité|pendant les études|après le diplôme/iu);
    // Ce que la procédure publie reste : délai, seuils bloquants, employeur reconnu.
    expect(fiche.reperes.map((r) => r.intitule)).toContain("Délai de traitement");
    expect(fiche.conditions.some((c) => /référent reconnu/u.test(c.valeur))).toBe(true);
  });

  it("une procédure d'études garde ses rubriques, inchangées", () => {
    const fiche = versFiche(ETUDES)!;
    expect(fiche.travailEtudiant).toMatch(/L'employeur doit obtenir un permis de travail/u);
    expect(fiche.apresDiplome).toMatch(/mois/u);
    expect(fiche.reperes.map((r) => r.intitule)).toEqual([
      "Frais de scolarité",
      "Ressources à prouver",
      "Délai de traitement",
    ]);
  });

  it("le comparateur dit « sans objet » sur les lignes d'études d'une procédure d'emploi", () => {
    const emploi = celluleDuComparateur(EMPLOI, versFiche(EMPLOI)!);
    expect(emploi.travail).toBe(SANS_OBJET);
    expect(emploi.apres).toBe(SANS_OBJET);
    expect(emploi.cout).toBe(SANS_OBJET);
    expect(emploi.delai).toBe("14 à 90 jours");
    const etudes = celluleDuComparateur(ETUDES, versFiche(ETUDES)!);
    expect(etudes.travail).not.toBe(SANS_OBJET);
    expect(etudes.apres).toMatch(/mois/u);
  });

  it("la carte d'accueil n'attribue pas à l'autorité des montants qu'elle n'a pas à publier", () => {
    const emploi = reperesDeVedette(EMPLOI);
    expect(emploi.cout).not.toMatch(/non publiés/iu);
    expect(emploi.fenetre).not.toMatch(/diplôme/iu);
    expect(emploi.fenetre).toBe("Délai d'instruction : 14 à 90 jours");
    const etudes = reperesDeVedette(ETUDES);
    expect(etudes.cout).toMatch(/^Environ /u);
    expect(etudes.fenetre).toMatch(/après diplôme/iu);
  });
});

describe("R-3 — les écrans ne posent pas de rubrique d'études en dur", () => {
  const publique = readFileSync("src/app/(public)/destinations/[slug]/page.tsx", "utf8");
  const detaillee = readFileSync("src/app/(app)/(dossier)/fiches/[slug]/FicheDetaillee.tsx", "utf8");
  const accueil = readFileSync("src/app/(public)/page.tsx", "utf8");

  it("P-04 ne rend « Travail étudiant » et « Après le diplôme » que si la fiche les porte", () => {
    expect(publique).toMatch(/fiche\.travailEtudiant !== null \?/u);
    expect(publique).toMatch(/fiche\.apresDiplome !== null \?/u);
  });

  it("C-04 et l'accueil ne rendent pas de ligne vide", () => {
    expect(detaillee).toMatch(/fiche\.travailEtudiant !== null \?/u);
    expect(detaillee).toMatch(/fiche\.apresDiplome !== null \?/u);
    expect(accueil).toMatch(/cout \?/u);
    expect(accueil).toMatch(/fenetre \?/u);
  });
});
