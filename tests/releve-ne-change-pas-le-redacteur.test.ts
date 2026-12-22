import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * R-9 — un relevé « À jour » faisait d'un tiers le rédacteur d'un brouillon
 * qu'il n'avait pas écrit (revue du 21/12/2026, S.243).
 *
 * `VisaRule.verifiedBy` porte deux choses selon la fiche. Sur une version
 * mise en vigueur, c'est qui a relu la source (RG-14.4). Sur un brouillon
 * jamais publié, c'est qui l'a écrit : `publierLaRegle` le compare au
 * publicateur pour exiger un second opérateur (WF-14 § 4), et le journal de
 * publication le cite comme rédacteur. Le relevé écrasait ce nom : le
 * rédacteur pouvait alors publier son propre texte après le relevé d'un
 * collègue, et le journal nommait le collègue.
 */
const m = vi.hoisted(() => ({
  trouver: vi.fn(),
  maj: vi.fn(),
  releve: vi.fn(),
  dernier: vi.fn(),
  journaliser: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    visaRule: { findUnique: m.trouver, update: m.maj },
    sourceCheck: { create: m.releve, findFirst: m.dernier },
  },
}));
vi.mock("@/server/acces/journal", () => ({ journaliser: m.journaliser }));

import { consignerLeReleve } from "@/server/veille/releve";

const JOUR = new Date("2026-12-22T10:00:00Z");
const REDACTEUR = "redacteur@immipro.test";
const VEILLEUR = { id: "veilleur-id", email: "veilleur@immipro.test" };

const fiche = (surcharge: Record<string, unknown>) => ({
  id: "rule_nl_etudes_v2",
  status: "DRAFT",
  publishedAt: null,
  sourceUrl: "https://ind.nl/",
  countryCode: "NL",
  visaType: "ETUDES",
  version: 2,
  verifiedBy: REDACTEUR,
  nextReviewAt: new Date("2026-12-01T00:00:00Z"),
  ...surcharge,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.maj.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    verifiedAt: data.verifiedAt,
    nextReviewAt: data.nextReviewAt,
  }));
});

describe("R-9 — le relevé de veille ne change pas le rédacteur d'un brouillon", () => {
  it("un brouillon jamais publié garde son rédacteur ; les dates de relecture avancent", async () => {
    m.trouver.mockResolvedValue(fiche({}));
    const releve = await consignerLeReleve("rule_nl_etudes_v2", "A_JOUR", undefined, VEILLEUR, JOUR);
    const { data } = m.maj.mock.calls[0]![0];
    expect(data).not.toHaveProperty("verifiedBy");
    expect(data.verifiedAt).toEqual(new Date("2026-12-22T00:00:00Z"));
    expect(data.nextReviewAt > JOUR).toBe(true);
    expect(releve.republiee).toBe(false);
  });

  it("et le relevé reste attribué : le journal nomme le veilleur et le rédacteur conservé", async () => {
    m.trouver.mockResolvedValue(fiche({}));
    await consignerLeReleve("rule_nl_etudes_v2", "A_JOUR", undefined, VEILLEUR, JOUR);
    expect(m.journaliser).toHaveBeenCalledTimes(1);
    expect(m.journaliser).toHaveBeenCalledWith(
      expect.objectContaining({
        acteurId: VEILLEUR.id,
        action: "regle.releve-brouillon",
        cible: "visaRule:rule_nl_etudes_v2",
        details: expect.objectContaining({ redigeePar: REDACTEUR }),
      }),
    );
  });

  it("une version en vigueur porte toujours qui a relu la source (RG-14.4)", async () => {
    m.trouver.mockResolvedValue(
      fiche({ status: "PUBLISHED", publishedAt: new Date("2026-06-01T00:00:00Z") }),
    );
    await consignerLeReleve("rule_nl_etudes_v2", "A_JOUR", undefined, VEILLEUR, JOUR);
    expect(m.maj.mock.calls[0]![0].data.verifiedBy).toBe(VEILLEUR.email);
    expect(m.journaliser).not.toHaveBeenCalled();
  });

  it("une version dépubliée par échéance revient en ligne au nom de qui l'a relue", async () => {
    m.trouver.mockResolvedValue(fiche({ publishedAt: new Date("2026-06-01T00:00:00Z") }));
    const releve = await consignerLeReleve("rule_nl_etudes_v2", "A_JOUR", undefined, VEILLEUR, JOUR);
    expect(releve.republiee).toBe(true);
    expect(m.maj.mock.calls[0]![0].data).toMatchObject({
      verifiedBy: VEILLEUR.email,
      status: "PUBLISHED",
    });
  });
});
