// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { CHAMPS_PROFIL, libelleAvancementProfil, type Profil as ProfilSaisi } from "@/domain/comptes/profil";
import { Profil } from "@/app/(app)/(dossier)/profil/Profil";

/**
 * R-6, S.239 — C-02 annonçait trois fois que le profil agit sur la
 * checklist :
 *
 *     « Profil complet. Ta checklist tient compte de toutes ces informations. »
 *     « Il manque 1 champ. Chaque champ rempli affine ta checklist. »
 *     « Ton parcours sert à adapter ta checklist […] »
 *
 * Or la checklist vient de la seule règle figée à l'ouverture (INV-3) :
 * `Profile` n'est lu que par l'écran du profil, la portabilité et la
 * suppression. Le candidat remplissait des champs sur la foi d'un effet
 * qui n'existe pas.
 */
const complet = Object.fromEntries(CHAMPS_PROFIL.map((c) => [c.cle, "x"])) as ProfilSaisi;

const fichiers = (dossier: string): string[] =>
  readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    return statSync(chemin).isDirectory() ? fichiers(chemin) : [chemin];
  });

describe("R-6 — le profil ne promet rien sur la checklist", () => {
  it("le décompte ne lie plus un champ à la checklist", () => {
    for (const profil of [{}, { nom: "Awa Koné" }, complet]) {
      const libelle = libelleAvancementProfil(profil);
      expect(libelle).not.toMatch(/affine|tient compte/u);
    }
    expect(libelleAvancementProfil(complet)).toMatch(/^Profil complet\./u);
    expect(libelleAvancementProfil({})).toMatch(/^Il manque 3 champs\./u);
  });

  it("dit d'où vient la checklist : la procédure choisie", () => {
    expect(libelleAvancementProfil({})).toContain("procédure choisie");
  });

  it("l'écran ne dit plus que le parcours adapte la checklist", () => {
    const { container } = render(<Profil initial={{}} />);
    const texte = container.textContent ?? "";
    expect(texte).not.toMatch(/adapter ta checklist|affine ta checklist|tient compte de toutes/u);
    // Ce qui était vrai reste dit.
    expect(texte).toContain("ne le transmet");
    expect(texte).toContain("procédure choisie");
  });

  /*
    La garde qui rend la phrase fausse : tant que rien ne lit `Profile`
    hors de ces trois fichiers, aucun écran ne peut annoncer un effet du
    profil. Le jour où le profil est branché, ce test rougit et la phrase
    se réécrit avec la preuve.
  */
  it("seuls le profil, la portabilité et la suppression lisent Profile", () => {
    const lecteurs = fichiers("src/server")
      .filter((f) => /\.tsx?$/u.test(f))
      /*
        R-7 (S.240) : l'inscription crée le profil avec le compte
        (`profile: { create }`, WF-02 étape 3). C'est une écriture, pas une
        lecture : elle est retirée avant de chercher les lecteurs, et
        seulement elle.
      */
      .filter((f) =>
        /\b(?:db|tx|transaction)\.profile\b|\bprofile:\s/u.test(
          readFileSync(f, "utf8").replaceAll("profile: { create: profil }", ""),
        ),
      )
      .sort();
    expect(lecteurs).toEqual([
      "src/server/acces/profil.ts",
      "src/server/acces/suppression.ts",
      "src/server/lecture/portabilite.ts",
    ]);
  });
});
