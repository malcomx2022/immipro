import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Utilisateurs } from "@/app/(admin)/utilisateurs/Utilisateurs";
import {
  FILTRES_COMPTE,
  MENTION_RECHERCHE_TRONQUEE,
  PAGE_COMPTES,
  filtrerComptes,
  mentionDEtendue,
  motsDeRecherche,
  rechercheEnBase,
  resumeComptes,
  reunirLesComptes,
  type Compte,
  type EtendueDesComptes,
} from "@/domain/backoffice/comptes";

/**
 * B-03 atteint tous les comptes — R-1, S.235.
 *
 * La lecture rendait les cinquante comptes les plus récents et l'écran
 * cherchait dans ceux-là. Ce que la base rend s'éprouve dans
 * `smoke:depot` ; ici, ce que le domaine décide et ce que l'écran fait de
 * la route.
 */
const appels: string[] = [];
let reponse: { ok: true; donnees: unknown } | { ok: false } = {
  ok: true,
  donnees: { comptes: [], tronquee: false },
};
vi.mock("@/lib/api", () => ({
  appeler: (url: string) => {
    appels.push(url);
    return Promise.resolve(
      reponse.ok
        ? reponse
        : {
            ok: false,
            echec: {
              titre: "Le serveur a refusé",
              corps: "Motif de test.",
              conserve: "Rien n'a changé.",
              action: "Réessayer",
              ton: "echec",
            },
          },
    );
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const compte = (id: string, nom: string, plus: Partial<Compte> = {}): Compte => ({
  id,
  nom,
  email: `${id}@exemple.test`,
  inscritLe: "2026-11-01",
  dossiers: 1,
  pack: "aucun",
  consentements: [],
  analysesUtilisees: 0,
  analysesTotal: 0,
  statut: "ACTIF",
  ...plus,
});

const PAGE = [compte("a", "Aline Koffi"), compte("b", "Bio Sanni")];
const DOYENNE = compte("z", "Doyenne Retrouvee", { inscritLe: "2025-02-01" });
const ETENDUE: EtendueDesComptes = { inscrits: 312, dossiers: 140, suppressions: 3, corrections: 2 };

describe("B-03 — le domaine dit ce que l'écran porte (R-1)", () => {
  it("cherche mot à mot, dans n'importe quel ordre", () => {
    expect(motsDeRecherche("  Koffi   ALINE ")).toEqual(["koffi", "aline"]);
    expect(filtrerComptes(PAGE, "TOUS", "koffi aline")).toHaveLength(1);
    expect(filtrerComptes(PAGE, "TOUS", "koffi sanni")).toHaveLength(0);
  });

  it("n'envoie la recherche en base que si l'écran ne tient pas tout", () => {
    expect(rechercheEnBase(2, undefined, "doyenne")).toBe(false);
    expect(rechercheEnBase(2, { ...ETENDUE, inscrits: 2 }, "doyenne")).toBe(false);
    expect(rechercheEnBase(2, ETENDUE, "d")).toBe(false);
    expect(rechercheEnBase(2, ETENDUE, " do ")).toBe(true);
  });

  it("dit l'étendue quand elle dépasse la liste, et se tait sinon", () => {
    expect(mentionDEtendue(2, { ...ETENDUE, inscrits: 2 })).toBeNull();
    expect(mentionDEtendue(2, undefined)).toBeNull();
    const mention = mentionDEtendue(PAGE_COMPTES, ETENDUE)!;
    expect(mention).toContain("sur 312 inscrits");
    expect(mention).toContain("tous ceux qui attendent un geste");
  });

  it("résume les comptes de la base, pas ceux de la page", () => {
    const resume = resumeComptes(PAGE, ETENDUE);
    expect(resume).toContain("312 comptes");
    expect(resume).toContain("140 dossiers actifs");
    expect(resume).toContain("3 demandes de suppression en cours");
    expect(resume).toContain("2 corrections de dépôt demandées");
    // Sans étendue, la liste reçue fait foi, comme avant.
    expect(resumeComptes(PAGE)).toContain("2 comptes");
  });

  it("réunit la page et la recherche sans doublon, la page d'abord", () => {
    const reunis = reunirLesComptes(PAGE, [compte("a", "Aline Koffi", { statut: "SUSPENDU" }), DOYENNE]);
    expect(reunis.map((c) => c.id)).toEqual(["a", "b", "z"]);
    expect(reunis[0]!.statut).toBe("ACTIF");
  });

  it("donne une file aux corrections de dépôt demandées", () => {
    expect(FILTRES_COMPTE).toContain("CORRECTION_DEMANDEE");
    const avecDemande = compte("c", "Cossi Dossou", {
      depots: [
        {
          dossierId: "d1",
          destination: "Pays-Bas",
          deposeLe: "2026-09-10",
          declareLe: "2026-09-12T10:00:00.000Z",
          demande: { id: "r1", deposeLe: "2026-09-01", explication: "Autre date.", demandeeLe: "2026-09-25T10:00:00.000Z" },
        },
      ],
    });
    expect(filtrerComptes([...PAGE, avecDemande], "CORRECTION_DEMANDEE", "").map((c) => c.id)).toEqual(["c"]);
  });
});

describe("B-03 — la recherche atteint tous les comptes (R-1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    appels.length = 0;
    reponse = { ok: true, donnees: { comptes: [DOYENNE], tronquee: false } };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const chercher = async (texte: string) => {
    fireEvent.change(screen.getByLabelText("Rechercher"), { target: { value: texte } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
  };

  it("dit ce que la liste porte, et compte la base dans l'en-tête", () => {
    const { container } = render(<Utilisateurs comptes={PAGE} etendue={ETENDUE} />);
    expect(container.textContent).toContain("sur 312 inscrits");
    expect(container.textContent).toContain("312 comptes");
    expect(container.textContent).toContain("2 sur 312");
  });

  it("demande à la route un compte que la page ne porte pas, et l'affiche", async () => {
    render(<Utilisateurs comptes={PAGE} etendue={ETENDUE} />);
    await chercher("doyenne retrouvee");
    expect(appels).toEqual(["/api/admin/utilisateurs?recherche=doyenne%20retrouvee"]);
    expect(screen.getAllByText("Doyenne Retrouvee").length).toBeGreaterThan(0);
    // Le compte trouvé est sélectionnable comme un autre : ses gestes sont là.
    expect(screen.getByRole("button", { name: "Suspendre le compte" })).toBeDefined();
  });

  it("n'annonce pas « aucun compte » avant la réponse de la base", async () => {
    render(<Utilisateurs comptes={PAGE} etendue={ETENDUE} />);
    fireEvent.change(screen.getByLabelText("Rechercher"), { target: { value: "doyenne" } });
    expect(screen.queryByText(/Aucun compte ne correspond/u)).toBeNull();
    expect(screen.getByText("Recherche dans tous les comptes…")).toBeDefined();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(screen.queryByText("Recherche dans tous les comptes…")).toBeNull();
  });

  it("dit qu'il en reste quand la recherche déborde la page", async () => {
    reponse = { ok: true, donnees: { comptes: [DOYENNE], tronquee: true } };
    render(<Utilisateurs comptes={PAGE} etendue={ETENDUE} />);
    await chercher("doyenne");
    expect(screen.getByText(MENTION_RECHERCHE_TRONQUEE)).toBeDefined();
  });

  it("dit l'échec de la recherche plutôt qu'une liste vide", async () => {
    reponse = { ok: false };
    render(<Utilisateurs comptes={PAGE} etendue={ETENDUE} />);
    await chercher("doyenne");
    expect(screen.getByText("Le serveur a refusé")).toBeDefined();
    expect(screen.queryByText(/Aucun compte ne correspond/u)).toBeNull();
    expect(screen.getByText(/ne montre que ce qui était déjà chargé/u)).toBeDefined();
  });

  it("reste dans l'écran quand la liste est complète ou la recherche trop courte", async () => {
    const { unmount } = render(<Utilisateurs comptes={PAGE} etendue={{ ...ETENDUE, inscrits: 2 }} />);
    await chercher("zzzz");
    expect(appels).toHaveLength(0);
    expect(screen.getByText(/Aucun compte ne correspond à « zzzz »/u)).toBeDefined();
    unmount();

    render(<Utilisateurs comptes={PAGE} etendue={ETENDUE} />);
    await chercher("d");
    expect(appels).toHaveLength(0);
  });
});

describe("B-03 — gardes de source (R-1)", () => {
  const lecture = readFileSync("src/server/lecture/backoffice.ts", "utf8");
  const route = readFileSync("src/app/api/admin/utilisateurs/route.ts", "utf8");
  const page = readFileSync("src/app/(admin)/utilisateurs/page.tsx", "utf8");

  it("la lecture ne borne plus les comptes qui attendent un geste", () => {
    const corps = lecture.slice(lecture.indexOf("export async function comptes("), lecture.indexOf("export async function etendueDesComptes"));
    expect(corps).toContain("ATTEND_UN_GESTE");
    expect(corps).toContain("PAGE_COMPTES + 1");
    expect(corps).not.toMatch(/take: 50/u);
    expect(lecture).toContain("deletionRequestedAt: { not: null }");
    expect(lecture).toMatch(/correctionsDeDepot: \{ some: \{ status: "EN_ATTENTE"/u);
  });

  it("la route dit qu'une recherche est tronquée, et la page passe l'étendue", () => {
    expect(route).toContain("tronquee");
    expect(route).toContain("PAGE_COMPTES");
    expect(page).toContain("etendueDesComptes()");
    expect(page).toContain("etendue={etendue}");
  });
});
