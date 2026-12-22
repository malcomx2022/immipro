// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * R-8 — B-08 « Publier » publiait le texte en base, pas celui de l'écran
 * (revue du 21/12/2026, S.242).
 *
 * La route de publication relit le document en base. Une correction saisie
 * et non enregistrée n'y était pas : l'écran affichait « Publié » sous un
 * texte qui n'était pas en ligne. B-02 a connu le même défaut (C-10) :
 * publier enregistre d'abord.
 */
const mocks = vi.hoisted(() => ({ appeler: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api", () => ({ appeler: mocks.appeler }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { EditionContenu } from "@/app/(admin)/contenus/[id]/EditionContenu";

const DOCUMENT = {
  id: "doc-synthetique",
  genre: "GUIDE",
  etat: "BROUILLON",
  slug: "pays-bas",
  titre: "Étudier aux Pays-Bas",
  fautes: 0,
  corpsLisible: true,
  source: "https://ind.nl/",
  verifieeLe: "2026-12-01",
  chapeau: "Ce qu'il faut préparer.",
  corps: {
    blocs: [{ type: "paragraphe", texte: "Texte d'origine." }],
    appel: { titre: "Simule", texte: "Six questions.", action: "Simuler", href: "/simulateur" },
  },
  pays: "NL",
  rubrique: null,
  auteur: null,
  refus: [],
  sommaire: [],
  duree: null,
  versions: [],
} as unknown as Parameters<typeof EditionContenu>[0]["document"];

const appels = () =>
  mocks.appeler.mock.calls.map(([, options]) => ({
    methode: options?.methode ?? "POST",
    corps: options?.corps,
  }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.appeler.mockImplementation(async (_url: string, options: { methode?: string }) =>
    options?.methode === "PUT"
      ? { ok: true, donnees: { enregistre: true } }
      : { ok: true, donnees: { etat: "PUBLIE" } },
  );
});

function corrigerEtPublier() {
  render(<EditionContenu document={DOCUMENT} />);
  // Deux champs « Titre » : celui du document, puis celui de l'appel.
  fireEvent.change(screen.getAllByLabelText("Titre")[0]!, {
    target: { value: "Étudier aux Pays-Bas en 2027" },
  });
  fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Montants 2027" } });
  fireEvent.click(screen.getByRole("button", { name: "Publier" }));
}

describe("R-8 — B-08 publie ce que l'écran montre", () => {
  it("« Publier » enregistre la saisie avant de publier", async () => {
    corrigerEtPublier();
    await waitFor(() => expect(mocks.appeler).toHaveBeenCalledTimes(2));
    const [enregistrement, publication] = appels();
    expect(enregistrement!.methode).toBe("PUT");
    expect(enregistrement!.corps.titre).toBe("Étudier aux Pays-Bas en 2027");
    expect(publication!.methode).toBe("POST");
    expect(publication!.corps).toMatchObject({ action: "publier", motif: "Montants 2027" });
    expect(await screen.findByText("Publié — /guides/pays-bas")).toBeInTheDocument();
  });

  it("un enregistrement refusé ne publie rien, et l'écran ne dit pas « Publié »", async () => {
    mocks.appeler.mockResolvedValueOnce({
      ok: false,
      echec: { titre: "Enregistrement refusé", corps: "Le titre est trop long.", action: "Corriger" },
    });
    corrigerEtPublier();
    expect(await screen.findByText("Le titre est trop long.")).toBeInTheDocument();
    expect(mocks.appeler).toHaveBeenCalledTimes(1);
    expect(appels()[0]!.methode).toBe("PUT");
    expect(screen.queryByText(/^Publié/u)).toBeNull();
    // Le motif reste saisi : rien n'a été publié, le geste est à refaire.
    expect(screen.getByLabelText("Motif")).toHaveValue("Montants 2027");
  });

  it("« Retirer de la publication » n'enregistre pas la saisie en cours", async () => {
    render(<EditionContenu document={{ ...DOCUMENT, etat: "PUBLIE" } as typeof DOCUMENT} />);
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Texte périmé" } });
    fireEvent.click(screen.getByRole("button", { name: "Retirer de la publication" }));
    await waitFor(() => expect(mocks.appeler).toHaveBeenCalledTimes(1));
    expect(appels()[0]).toMatchObject({ methode: "POST", corps: { action: "retirer" } });
  });
});
