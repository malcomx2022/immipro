import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/connexion` pour un compte déjà connecté — S.254. La page rouvrait le
 * formulaire à quelqu'un dont la session est ouverte (relevé en S.253) : il
 * est mené où une connexion l'aurait mené.
 */
const acteurCourant = vi.fn();
vi.mock("@/server/securite/page", () => ({ acteurCourant: () => acteurCourant() }));
vi.mock("next/navigation", () => ({
  redirect: (adresse: string) => {
    throw new Error(`REDIRECTION ${adresse}`);
  },
}));
vi.mock("@/app/(auth)/connexion/Connexion", () => ({ Connexion: () => null }));

const ouvrir = async (suite?: string) => {
  const { default: Page } = await import("@/app/(auth)/connexion/page");
  return Page({ searchParams: Promise.resolve(suite === undefined ? {} : { suite }) });
};
const compte = (role: string, emailVerifie = true) => ({ id: "u1", role, emailVerifie });

beforeEach(() => acteurCourant.mockReset());

describe("/connexion, session ouverte", () => {
  it("un candidat est mené à son tableau de bord", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT"));
    await expect(ouvrir()).rejects.toThrow("REDIRECTION /tableau-de-bord");
  });

  it("un compte interne est mené au back-office", async () => {
    acteurCourant.mockResolvedValue(compte("ADMIN"));
    await expect(ouvrir()).rejects.toThrow("REDIRECTION /veille");
  });

  it("la suite demandée est suivie quand elle est interne", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT"));
    await expect(ouvrir("/dossiers/nouveau")).rejects.toThrow("REDIRECTION /dossiers/nouveau");
  });

  it("une suite externe n'est pas suivie", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT"));
    await expect(ouvrir("https://ailleurs.test/")).rejects.toThrow("REDIRECTION /tableau-de-bord");
    await expect(ouvrir("//ailleurs.test")).rejects.toThrow("REDIRECTION /tableau-de-bord");
  });

  it("une suite qui ramène à la connexion n'est pas suivie : pas de boucle", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT"));
    await expect(ouvrir("/connexion")).rejects.toThrow("REDIRECTION /tableau-de-bord");
  });

  it("adresse non vérifiée : la vérification, suite gardée", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT", false));
    await expect(ouvrir("/dossiers/nouveau")).rejects.toThrow(
      "REDIRECTION /verification?suite=%2Fdossiers%2Fnouveau",
    );
  });
});

describe("/connexion, sans session", () => {
  it("le formulaire est rendu, rien n'est redirigé", async () => {
    acteurCourant.mockResolvedValue(null);
    await expect(ouvrir("/dossiers/nouveau")).resolves.toBeTruthy();
  });
});
