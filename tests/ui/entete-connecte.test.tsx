import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Header } from "@/components/layout/Header";
import { espaceDuCompte } from "@/domain/comptes/suite";

/**
 * L'en-tête public d'un candidat connecté — revue du 21/12/2026, § 4.3,
 * S.253. Il n'offrait que « Connexion » et « Créer un compte » : rien ne
 * ramenait à l'espace, et « Connexion » rouvrait un formulaire.
 */
const repondre = (charge: unknown, statut = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(charge), { status: statut })),
  );

afterEach(() => vi.unstubAllGlobals());

describe("l'espace d'un compte", () => {
  it("le tableau de bord pour un candidat, le back-office pour un compte interne", () => {
    expect(espaceDuCompte("CANDIDAT", true)).toBe("/tableau-de-bord");
    expect(espaceDuCompte("VEILLEUR", true)).toBe("/veille");
    expect(espaceDuCompte("SUPER_ADMIN", true)).toBe("/veille");
  });

  it("la vérification tant que l'adresse n'est pas confirmée", () => {
    expect(espaceDuCompte("CANDIDAT", false)).toMatch(/^\/verification/u);
  });
});

describe("en-tête public", () => {
  it("connecté : « Mon espace » remplace la connexion et l'inscription", async () => {
    repondre({ espace: "/tableau-de-bord" });
    render(<Header />);
    const lien = await screen.findByRole("link", { name: "Mon espace" });
    expect(lien).toHaveAttribute("href", "/tableau-de-bord");
    expect(screen.queryByRole("link", { name: "Connexion" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Créer un compte" })).toBeNull();
  });

  it("connecté : le menu mobile mène aussi à l'espace", async () => {
    repondre({ espace: "/veille" });
    render(<Header />);
    await screen.findByRole("link", { name: "Mon espace" });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const feuille = screen.getByRole("dialog", { name: "Menu" });
    expect(within(feuille).getByRole("link", { name: "Mon espace" })).toHaveAttribute(
      "href",
      "/veille",
    );
    expect(within(feuille).queryByRole("link", { name: "Créer un compte" })).toBeNull();
    expect(within(feuille).queryByRole("link", { name: "Connexion" })).toBeNull();
  });

  it("adresse non vérifiée : « Mon espace » mène à la vérification", async () => {
    repondre({ espace: espaceDuCompte("CANDIDAT", false) });
    render(<Header />);
    expect(await screen.findByRole("link", { name: "Mon espace" })).toHaveAttribute(
      "href",
      espaceDuCompte("CANDIDAT", false),
    );
  });

  it("visiteur : les deux accès restent", async () => {
    const appel = vi.fn(async () => new Response(JSON.stringify({ espace: null }), { status: 200 }));
    vi.stubGlobal("fetch", appel);
    render(<Header />);
    await waitFor(() => expect(appel).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Connexion" })).toHaveAttribute("href", "/connexion");
    expect(screen.queryByRole("link", { name: "Mon espace" })).toBeNull();
  });

  it("la route en échec ou hors ligne ne retire rien : l'en-tête reste celui du visiteur", async () => {
    const appel = vi.fn(async () => {
      throw new Error("hors ligne");
    });
    vi.stubGlobal("fetch", appel);
    render(<Header />);
    await waitFor(() => expect(appel).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Connexion" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Mon espace" })).toBeNull();
  });

  it("une adresse qui n'est pas interne n'est pas suivie", async () => {
    const appel = vi.fn(
      async () => new Response(JSON.stringify({ espace: "https://ailleurs.test/" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", appel);
    render(<Header />);
    await waitFor(() => expect(appel).toHaveBeenCalled());
    expect(screen.queryByRole("link", { name: "Mon espace" })).toBeNull();
  });
});
