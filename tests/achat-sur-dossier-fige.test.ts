import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";
import { ETATS_FIGES, ETATS_OUVERTS } from "@/domain/dossiers/etat";
import { refusDAchatSurDossier, type Achat } from "@/domain/payments/achat";
import { ECHECS } from "@/domain/echecs/catalogue";

/**
 * R-14 — un paiement s'ouvrait sur un dossier figé ou archivé (revue du
 * 21/12/2026, S.248).
 *
 * Un dossier déposé ou clôturé n'accepte plus de pièce (INV-3, DOC-11
 * §2.1) : un pack, une recharge ou un passage à Dossier achetés dessus
 * créditent des analyses que rien ne peut plus consommer. Le refus est dit
 * avant le clic par les deux écrans du tunnel, et opposé par l'ouverture
 * elle-même, avant toute écriture.
 */
const ANALYSES: Achat[] = [
  { type: "pack", code: "essentiel" },
  { type: "recharge" },
  { type: "montee" },
];

describe("R-14 — ce qu'un dossier figé n'achète plus", () => {
  it.each(ETATS_FIGES)("%s : aucun achat d'analyses", (etat) => {
    for (const achat of ANALYSES) {
      expect(refusDAchatSurDossier(achat, etat), `${achat.type} / ${etat}`).not.toBeNull();
    }
  });

  it.each(ETATS_OUVERTS)("%s : l'achat reste ouvert", (etat) => {
    for (const achat of ANALYSES) {
      expect(refusDAchatSurDossier(achat, etat), `${achat.type} / ${etat}`).toBeNull();
    }
  });

  it("le refus dit pourquoi, et quoi faire", () => {
    const depose = refusDAchatSurDossier({ type: "recharge" }, "SOUMIS")!;
    expect(depose).toMatch(/déposé/u);
    expect(depose).toMatch(/analyse/u);
    const clos = refusDAchatSurDossier({ type: "pack", code: "essentiel" }, "ARCHIVE")!;
    expect(clos).toMatch(/clôturé/u);
    expect(clos).toMatch(/nouveau dossier/u);
  });

  it("une consultation ne crédite aucune analyse : elle n'est pas concernée", () => {
    for (const etat of ETATS_FIGES) {
      expect(refusDAchatSurDossier({ type: "consultation" }, etat)).toBeNull();
    }
  });

  it("le catalogue porte le refus, et dit que rien n'a été débité", () => {
    const entree = ECHECS.achat_sur_dossier_fige;
    expect(entree.statut).toBe(409);
    expect(entree.conserve).toMatch(/Rien n'a été débité/u);
  });
});

describe("R-14 — où le refus est opposé", () => {
  const lire = (f: string) => sansCommentaires(readFileSync(f, "utf8"));

  it("par l'ouverture du tunnel, avant la création de la transaction", () => {
    const source = lire("src/server/acces/paiements.ts");
    const ouverture = source.slice(source.indexOf("export async function ouvrirLeTunnel("));
    const refus = ouverture.indexOf("refusDAchatSurDossier(");
    const creation = ouverture.indexOf("creerOuReprendre(");
    expect(refus).toBeGreaterThan(-1);
    expect(refus).toBeLessThan(creation);
  });

  it.each([
    "src/app/(app)/paiement/pack/page.tsx",
    "src/app/(app)/paiement/recapitulatif/page.tsx",
  ])("%s le dit avant le clic", (fichier) => {
    expect(lire(fichier)).toContain("refusDAchatSurDossier(");
  });
});
