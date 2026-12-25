import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AchatFerme } from "@/app/(app)/paiement/AchatFerme";
import { refusDAchatSurDossier } from "@/domain/payments/achat";

/**
 * R-14 (S.248) — l'écran rendu à la place du choix du pack et du
 * récapitulatif quand le dossier est déposé ou clôturé.
 */
describe("R-14 — l'achat refusé sur un dossier figé", () => {
  it("dit la raison du domaine, que rien n'a été débité, et où aller", () => {
    const message = refusDAchatSurDossier({ type: "recharge" }, "SOUMIS")!;
    const { container } = render(<AchatFerme dossierId="nl-1" message={message} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Ce dossier n'accepte plus cet achat",
    );
    expect(container.textContent).toContain(message);
    expect(container.textContent).toContain("Rien n'a été débité.");
    expect(screen.getByRole("link", { name: "Revenir à mon dossier" }).getAttribute("href")).toBe(
      "/dossiers/nl-1",
    );
    expect(
      screen.getByRole("link", { name: "Ouvrir un nouveau dossier" }).getAttribute("href"),
    ).toBe("/dossiers/nouveau");
    // Aucun moyen de payer sur cet écran.
    expect(screen.queryByRole("button")).toBeNull();
  });
});
