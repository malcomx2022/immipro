// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { lienOuvrirUnDossier } from "@/domain/comptes/entree-dossier";
import { avecSuite } from "@/domain/comptes/suite";
import { libellesRepris, repriseDuSimulateur } from "@/domain/simulateur/reprise";

/**
 * R-7 — l'inscription perdait la suite et la destination, et les réponses
 * du simulateur n'étaient reprises nulle part (revue du 21/12/2026, S.240).
 *
 * WF-02 : déclencheur « ouvrir un dossier », étape 3 « reprise automatique
 * des réponses du simulateur dans le profil — le candidat ne resaisit
 * rien ». Avant correction, « Ouvrir un dossier » sur une fiche menait un
 * visiteur à `/inscription` nu, l'inscription à `/verification` nu, la
 * vérification au tableau de bord : la destination choisie était perdue.
 * Et l'écran disait « Tes réponses du simulateur sont conservées et
 * rattachées à ce compte » sans qu'aucun code ne les envoie.
 */
const mocks = vi.hoisted(() => ({
  appeler: vi.fn(),
  push: vi.fn(),
  trouver: vi.fn(),
  creer: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ appeler: mocks.appeler }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/db", () => ({ db: { user: { findUnique: mocks.trouver, create: mocks.creer } } }));
vi.mock("@/server/securite/secret", () => ({
  empreinte: vi.fn(async () => "empreinte_synthetique"),
}));

import { Inscription } from "@/app/(auth)/inscription/Inscription";
import { Connexion } from "@/app/(auth)/connexion/Connexion";
import { inscrire } from "@/server/acces/comptes";

const SUITE = "/dossiers/nouveau?destination=pays-bas-etudes";

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  mocks.appeler.mockResolvedValue({ ok: true, donnees: { etape: "verification" } });
  mocks.trouver.mockResolvedValue(null);
  mocks.creer.mockResolvedValue({ id: "synthetique" });
});

function remplirEtCreer() {
  fireEvent.change(screen.getByLabelText("Prénom et nom"), { target: { value: "Recette Suite" } });
  fireEvent.change(screen.getByLabelText("Adresse email"), {
    target: { value: "suite@immipro.test" },
  });
  fireEvent.change(screen.getByLabelText("Mot de passe", { exact: true }), {
    target: { value: "RecetteSuiteSynthetique" },
  });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Créer mon compte" }));
}

describe("R-7 — la suite traverse l'inscription", () => {
  it("un visiteur qui ouvre un dossier garde sa destination jusqu'à l'inscription", () => {
    expect(lienOuvrirUnDossier(false, "pays-bas-etudes")).toBe(
      `/inscription?suite=${encodeURIComponent(SUITE)}`,
    );
    expect(lienOuvrirUnDossier(false)).toBe("/inscription?suite=%2Fdossiers%2Fnouveau");
  });

  it("une suite externe ou vers un écran du compte n'est jamais portée", () => {
    expect(avecSuite("/verification", "https://exemple.test/")).toBe("/verification");
    expect(avecSuite("/verification", "//exemple.test")).toBe("/verification");
    expect(avecSuite("/connexion", "/inscription")).toBe("/connexion");
    expect(avecSuite("/connexion", SUITE)).toBe(`/connexion?suite=${encodeURIComponent(SUITE)}`);
  });

  it("l'inscription mène à la vérification avec la suite", async () => {
    render(<Inscription publiees={{}} suite={SUITE} />);
    remplirEtCreer();
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(`/verification?suite=${encodeURIComponent(SUITE)}`),
    );
  });

  it("sans suite, l'inscription mène à la vérification nue, comme avant", async () => {
    render(<Inscription publiees={{}} />);
    remplirEtCreer();
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/verification"));
  });

  it("« Se connecter » depuis l'inscription garde la suite", () => {
    render(<Inscription publiees={{}} suite={SUITE} />);
    expect(screen.getByRole("link", { name: "Se connecter" })).toHaveAttribute(
      "href",
      `/connexion?suite=${encodeURIComponent(SUITE)}`,
    );
  });

  it("« S'inscrire » depuis la connexion garde la suite de l'adresse", async () => {
    window.history.replaceState(null, "", `/connexion?suite=${encodeURIComponent(SUITE)}`);
    render(<Connexion />);
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "S'inscrire" })).toHaveAttribute(
        "href",
        `/inscription?suite=${encodeURIComponent(SUITE)}`,
      ),
    );
  });
});

describe("R-7 — les réponses du simulateur alimentent le profil à la création", () => {
  it("ne reprend que ce que le profil sait garder, et que des réponses proposées", () => {
    expect(
      repriseDuSimulateur({
        objectif: "Étudier",
        diplome: "Licence",
        budget: "4 à 8 millions F",
        langue: "B2 — avancé",
        depart: "En 2028",
        famille: "Seul",
      }),
    ).toEqual({ objectif: "Étudier", diplome: "Licence", anglais: "B2 — avancé" });
    // Une valeur que le simulateur ne propose pas n'entre pas dans le profil.
    expect(repriseDuSimulateur({ objectif: "Autre chose", diplome: 12, langue: "" })).toEqual({});
    expect(repriseDuSimulateur(null)).toEqual({});
    expect(repriseDuSimulateur("texte")).toEqual({});
  });

  it("nomme ce qui est repris, et rien d'autre", () => {
    expect(libellesRepris({ objectif: "Étudier", anglais: "Débutant" })).toEqual([
      "ton objectif",
      "ton niveau d'anglais",
    ]);
    expect(libellesRepris({})).toEqual([]);
  });

  it("l'inscription envoie les réponses de la session", async () => {
    window.sessionStorage.setItem(
      "immipro.simulation",
      JSON.stringify({ objectif: "Étudier", diplome: "Licence", budget: "4 à 8 millions F" }),
    );
    render(<Inscription publiees={{}} />);
    remplirEtCreer();
    await waitFor(() => expect(mocks.appeler).toHaveBeenCalled());
    expect(mocks.appeler.mock.calls[0]![1].corps.simulation).toEqual({
      objectif: "Étudier",
      diplome: "Licence",
    });
  });

  it("l'écran n'annonce une reprise que s'il y a quoi reprendre", async () => {
    const { unmount } = render(<Inscription publiees={{}} />);
    expect(screen.queryByText(/simulateur/u)).toBeNull();
    remplirEtCreer();
    await waitFor(() => expect(mocks.appeler).toHaveBeenCalled());
    expect(mocks.appeler.mock.calls[0]![1].corps).not.toHaveProperty("simulation");
    unmount();

    window.sessionStorage.setItem("immipro.simulation", JSON.stringify({ diplome: "Master" }));
    render(<Inscription publiees={{}} />);
    expect(
      await screen.findByText(
        "Ta réponse du simulateur sur ton diplôme est reprise dans ton profil : tu ne la resaisis pas.",
      ),
    ).toBeInTheDocument();
  });

  it("le compte est créé avec son profil, dans la même écriture", async () => {
    await inscrire({
      email: "reprise@immipro.test",
      motDePasse: "RecetteSuiteSynthetique",
      reprise: { objectif: "Étudier", diplome: "Licence", anglais: "B2 — avancé" },
    });
    expect(mocks.creer).toHaveBeenCalledWith({
      data: expect.objectContaining({
        profile: {
          create: {
            objectif: "Étudier",
            highestDegree: "Licence",
            languages: { en: "B2 — avancé" },
          },
        },
      }),
    });
  });

  it("sans réponse reprise, aucun profil vide n'est créé", async () => {
    await inscrire({ email: "sans@immipro.test", motDePasse: "RecetteSuiteSynthetique", reprise: {} });
    expect(mocks.creer.mock.calls[0]![0].data).not.toHaveProperty("profile");
  });

  it("une adresse déjà inscrite ne reçoit rien : la seconde inscription n'écrit pas", async () => {
    mocks.trouver.mockResolvedValue({ id: "existant" });
    await inscrire({
      email: "existant@immipro.test",
      motDePasse: "RecetteSuiteSynthetique",
      reprise: { objectif: "Travailler" },
    });
    expect(mocks.creer).not.toHaveBeenCalled();
  });
});
