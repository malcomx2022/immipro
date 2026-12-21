// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { ADRESSE_NON_VERIFIEE } from "@/domain/echecs/catalogue";
import { versLaVerification } from "@/domain/comptes/suite";
import { echec, pourCandidat, pourOperateur } from "@/server/http/echecs";
import { BlocEchec } from "@/components/ui/BlocEchec";

/**
 * R-5, S.238 — treize routes exigent une adresse vérifiée. Leur refus
 * disait « Ton adresse email n'est pas encore confirmée. Le code t'a été
 * envoyé à l'inscription. » sous le titre et l'action de
 * `etat_incompatible` (« Revenir au dossier ») : ni lien vers la
 * vérification, ni moyen de redemander le code. Le candidat ne pouvait
 * agir qu'en connaissant l'adresse de l'écran.
 */
afterEach(cleanup);

const refus = () => echec("etat_incompatible", ADRESSE_NON_VERIFIEE);

describe("R-5 — le refus d'adresse non vérifiée mène à la vérification", () => {
  it("dit le fait, et où confirmer ou redemander le code", () => {
    const recu = pourCandidat(refus());
    expect(recu.corps).toContain("n'est pas encore confirmée");
    expect(recu.corps).toMatch(/redemander/u);
    expect(recu.action).toBe("Vérifier mon adresse");
    expect(recu.lien).toEqual({ href: "/verification", libelle: "Vérifier mon adresse", suite: true });
  });

  it("le lien suit aussi vers un écran du back-office", () => {
    expect(pourOperateur(refus()).lien?.href).toBe("/verification");
  });

  it("un échec ordinaire ne porte aucun lien", () => {
    expect(pourCandidat(echec("etat_incompatible")).lien).toBeUndefined();
    expect(pourCandidat(echec("etat_incompatible")).action).toBe("Revenir au dossier");
  });

  it("le composeur oppose ce refus, et plus une phrase sans issue", () => {
    const route = readFileSync("src/server/http/route.ts", "utf8");
    expect(route).toContain('echec("etat_incompatible", ADRESSE_NON_VERIFIEE)');
    expect(route).not.toContain("Le code t'a été envoyé à l'inscription.\"");
  });

  it("la vérification garde la page d'où l'on vient, si elle est interne", () => {
    expect(versLaVerification("/dossiers/nouveau?destination=suisse")).toBe(
      "/verification?suite=%2Fdossiers%2Fnouveau%3Fdestination%3Dsuisse",
    );
    expect(versLaVerification(null)).toBe("/verification");
    expect(versLaVerification("https://ailleurs.test")).toBe("/verification");
    expect(versLaVerification("/verification")).toBe("/verification");
  });
});

describe("BlocEchec — le lien d'un échec", () => {
  it("rend le lien, avec le retour à l'écran courant", async () => {
    window.history.pushState({}, "", "/dossiers/abc/depot?etape=2");
    render(<BlocEchec echec={pourCandidat(refus())} />);
    const lien = screen.getByRole("link", { name: "Vérifier mon adresse" });
    await waitFor(() =>
      expect(lien.getAttribute("href")).toBe(
        "/verification?suite=%2Fdossiers%2Fabc%2Fdepot%3Fetape%3D2",
      ),
    );
  });

  it("ne rend aucun lien pour un échec qui n'en porte pas", () => {
    render(<BlocEchec echec={pourCandidat(echec("etat_incompatible"))} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
