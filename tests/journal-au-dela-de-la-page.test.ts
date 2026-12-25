import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";
import { PAGE_JOURNAL, mentionDeTroncature } from "@/domain/backoffice/audit";

/**
 * R-12 — le journal lisait deux cents lignes puis filtrait dans le
 * navigateur, sans dire qu'il tronquait (revue du 21/12/2026, S.246).
 *
 * Les deux cents lignes étaient les plus récentes **du journal**, pas de la
 * période ni de la catégorie : la période et la catégorie se lisent
 * désormais dans la requête, et la lecture rend le nombre d'écritures que
 * ce périmètre compte.
 */
const m = vi.hoisted(() => ({ lignes: vi.fn(), compte: vi.fn(), comptes: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    auditLog: { findMany: m.lignes, count: m.compte },
    user: { findMany: m.comptes },
  },
}));

import { journalDeLaVue } from "@/server/lecture/backoffice";

const PERIODE = { du: "2026-09-01", au: "2026-09-30" };

beforeEach(() => {
  vi.clearAllMocks();
  m.lignes.mockResolvedValue([]);
  m.compte.mockResolvedValue(0);
  m.comptes.mockResolvedValue([]);
});

describe("R-12 — la lecture d'écran du journal", () => {
  it("lit la page dans la période, et compte la période entière", async () => {
    m.compte.mockResolvedValue(1340);
    const vue = await journalDeLaVue(PERIODE, []);
    const lecture = m.lignes.mock.calls[0]![0];
    expect(lecture.take).toBe(PAGE_JOURNAL);
    expect(lecture.where.createdAt.gte).toBeInstanceOf(Date);
    expect(lecture.where.createdAt.lt).toBeInstanceOf(Date);
    expect(m.compte.mock.calls[0]![0].where).toEqual(lecture.where);
    expect(vue.total).toBe(1340);
  });

  it("une catégorie nommée se lit sur ses actions", async () => {
    await journalDeLaVue(PERIODE, ["PAIEMENT"]);
    const actions = m.lignes.mock.calls[0]![0].where.action.in as string[];
    expect(actions).toContain("paiement.rapprochement.manuel");
    expect(actions).not.toContain("consultant.creation");
  });

  it("« Comptes » recueille aussi les actions sans catégorie connue", async () => {
    await journalDeLaVue(PERIODE, ["COMPTE"]);
    const exclues = m.lignes.mock.calls[0]![0].where.action.notIn as string[];
    expect(exclues).toContain("paiement.rapprochement.manuel");
    expect(exclues).not.toContain("consultant.creation");
  });

  it("sans catégorie, aucune action n'est écartée", async () => {
    await journalDeLaVue(PERIODE, []);
    expect(m.lignes.mock.calls[0]![0].where.action).toBeUndefined();
  });
});

describe("R-12 — ce que l'écran dit de son étendue", () => {
  it("rien quand tout est affiché", () => {
    expect(mentionDeTroncature(12, 12)).toBeNull();
  });

  it("le nombre affiché, le nombre de la période, et où trouver le reste", () => {
    const mention = mentionDeTroncature(200, 1340)!;
    expect(mention).toContain("200");
    expect(mention).toContain((1340).toLocaleString("fr-FR"));
    expect(mention).toMatch(/catégorie/u);
    expect(mention).toMatch(/export/u);
  });

  it("la page et la route passent par la lecture bornée à la période", () => {
    for (const fichier of [
      "src/app/(admin)/journal/page.tsx",
      "src/app/api/admin/journal/route.ts",
    ]) {
      expect(sansCommentaires(readFileSync(fichier, "utf8")), fichier).toContain(
        "journalDeLaVue(",
      );
    }
  });
});
