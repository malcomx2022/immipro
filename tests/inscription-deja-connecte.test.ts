import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/inscription` pour un compte déjà connecté — S.255. La page menait tout
 * compte sans suite au tableau de bord candidat, compte interne compris :
 * elle suit désormais la règle de la connexion (S.211, S.254).
 */
const acteurCourant = vi.fn();
vi.mock("@/server/securite/page", () => ({ acteurCourant: () => acteurCourant() }));
vi.mock("next/navigation", () => ({
  redirect: (adresse: string) => {
    throw new Error(`REDIRECTION ${adresse}`);
  },
}));
vi.mock("@/server/juridique/lecture", () => ({ pagesPubliees: async () => [] }));
vi.mock("@/app/(auth)/inscription/Inscription", () => ({ Inscription: () => null }));

const ouvrir = async (suite?: string) => {
  const { default: Page } = await import("@/app/(auth)/inscription/page");
  return Page({ searchParams: Promise.resolve(suite === undefined ? {} : { suite }) });
};
const compte = (role: string, emailVerifie = true) => ({ id: "u1", role, emailVerifie });

beforeEach(() => acteurCourant.mockReset());

describe("/inscription, session ouverte", () => {
  it("un compte interne est mené au back-office, pas au tableau de bord candidat", async () => {
    for (const role of ["VEILLEUR", "ADMIN", "SUPER_ADMIN"]) {
      acteurCourant.mockResolvedValue(compte(role));
      await expect(ouvrir()).rejects.toThrow("REDIRECTION /veille");
    }
  });

  it("un candidat est mené à son tableau de bord", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT"));
    await expect(ouvrir()).rejects.toThrow("REDIRECTION /tableau-de-bord");
  });

  it("la suite demandée est suivie, pour tout rôle (« Choisir un pack », 06/10)", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT"));
    await expect(ouvrir("/dossiers/nouveau")).rejects.toThrow("REDIRECTION /dossiers/nouveau");
    acteurCourant.mockResolvedValue(compte("ADMIN"));
    await expect(ouvrir("/dossiers/nouveau")).rejects.toThrow("REDIRECTION /dossiers/nouveau");
  });

  it("une suite externe n'est pas suivie", async () => {
    acteurCourant.mockResolvedValue(compte("ADMIN"));
    await expect(ouvrir("https://ailleurs.test/")).rejects.toThrow("REDIRECTION /veille");
  });

  it("adresse non vérifiée : la vérification, suite gardée", async () => {
    acteurCourant.mockResolvedValue(compte("CANDIDAT", false));
    await expect(ouvrir("/dossiers/nouveau")).rejects.toThrow(
      "REDIRECTION /verification?suite=%2Fdossiers%2Fnouveau",
    );
  });
});

describe("/inscription, sans session", () => {
  it("le formulaire est rendu", async () => {
    acteurCourant.mockResolvedValue(null);
    await expect(ouvrir("/dossiers/nouveau")).resolves.toBeTruthy();
  });
});
