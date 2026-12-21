// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ETATS_FIGES, ETATS_OUVERTS } from "@/domain/dossiers/etat";

/**
 * S.232 — une pièce à rédiger ne s'écrit plus sur un dossier figé.
 *
 * Réponse d'entretien, version et relecture ne lisaient que la propriété
 * du dossier. Sur un dossier déposé ou clôturé, la lettre restait
 * modifiable et les gestes payants débitaient encore le quota ; sur un
 * dossier archivé, déjà purgé, le texte écrit n'était plus jamais repris
 * par la purge, qui ne relit pas un dossier portant `purgedAt` (INV-5).
 */
const m = vi.hoisted(() => ({ documents: vi.fn() }));

vi.mock("@/lib/db", () => ({ db: { document: { findMany: m.documents } } }));

const { pieceAEcrire, pieceARediger } = await import("@/server/lecture/redaction");

const lettre = (status: string) => ({
  id: "doc-1",
  code: "lettre_motivation",
  label: "Lettre de motivation",
  required: true,
  _count: { interview: 3 },
  versions: [{ rank: 2 }],
  application: { status, visaRule: { countryCode: "NL" } },
});

const codeDe = (e: unknown) => (e as { echec?: { code?: string } }).echec?.code;

describe("S.232 — écriture d'une pièce à rédiger selon l'état du dossier", () => {
  beforeEach(() => m.documents.mockReset());

  it.each([...ETATS_FIGES])("dossier %s : l'écriture est refusée, « dossier_fige »", async (etat) => {
    m.documents.mockResolvedValue([lettre(etat)]);
    await expect(pieceAEcrire("d", "lettre-motivation", "u")).rejects.toSatisfy(
      (e) => codeDe(e) === "dossier_fige",
    );
  });

  it.each([...ETATS_FIGES])("dossier %s : la lecture et l'export restent ouverts", async (etat) => {
    m.documents.mockResolvedValue([lettre(etat)]);
    const piece = await pieceARediger("d", "lettre-motivation", "u");
    expect(piece.fige).toBe(true);
    expect(piece.dernierRang).toBe(2);
  });

  it.each([...ETATS_OUVERTS])("dossier %s : la pièce s'écrit", async (etat) => {
    m.documents.mockResolvedValue([lettre(etat)]);
    const piece = await pieceAEcrire("d", "lettre-motivation", "u");
    expect(piece.fige).toBe(false);
  });

  it("une pièce d'un autre candidat reste introuvable, avant toute question d'état", async () => {
    m.documents.mockResolvedValue([]);
    await expect(pieceAEcrire("d", "lettre-motivation", "u")).rejects.toSatisfy(
      (e) => codeDe(e) === "introuvable",
    );
  });

  /** Les trois écritures passent par la garde ; l'export, lui, reste une lecture. */
  it.each(["route.ts", "version/route.ts", "relecture/route.ts"])(
    "l'écriture %s passe par `pieceAEcrire`",
    (fichier) => {
      const source = readFileSync(`src/app/api/dossiers/[id]/redaction/[type]/${fichier}`, "utf8");
      expect(source).toContain("await pieceAEcrire(params.id!, params.type!, acteur!.id)");
      expect(source).not.toContain("await pieceARediger(");
    },
  );

  it("l'export reste ouvert sur un dossier figé", () => {
    const source = readFileSync("src/app/api/dossiers/[id]/redaction/[type]/export/route.ts", "utf8");
    expect(source).toContain("await pieceARediger(");
  });
});
