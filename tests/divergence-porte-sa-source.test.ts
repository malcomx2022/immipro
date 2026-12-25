import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";

/**
 * R-13 — la feuille de divergence affichait « source : référentiel
 * ImmiPro » et la date de création de la ligne (revue du 21/12/2026,
 * S.247).
 *
 * INV-8 : toute information réglementaire affichée porte sa source et sa
 * date de vérification. T-02 montre un montant et un délai publiés par une
 * autorité : la mention est celle de la version proposée, sa source
 * officielle et le jour où elle a été vérifiée — ni le nom de la
 * plateforme, ni le jour où la ligne a été écrite en base.
 */
const m = vi.hoisted(() => ({ migration: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: { ruleMigration: { findFirst: m.migration }, visaRule: { count: vi.fn() } },
}));
vi.mock("@/server/acces/regles", () => ({
  filtrePourCandidat: () => ({}),
  payload: (regle: { rules: unknown }) => regle.rules,
  reglePubliee: async () => ({ id: "v2" }),
}));
vi.mock("@/lib/contenu/destinations", () => ({ editorialDe: () => ({ pays: "Pays-Bas" }) }));

import { divergenceAArbitrer } from "@/server/lecture/alertes";

const regle = (version: number, plus: object) => ({
  id: `v${version}`,
  version,
  countryCode: "NL",
  visaType: "ETUDES",
  rules: { pieces_requises: [], conditions: [], delai_traitement_jours: { min: 30, max: 90 } },
  effectiveFrom: new Date("2026-01-01T00:00:00Z"),
  effectiveTo: null,
  createdAt: new Date("2026-06-01T00:00:00Z"),
  sourceUrl: "https://www.ind.nl/etudes",
  verifiedAt: new Date("2026-05-20T00:00:00Z"),
  ...plus,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.migration.mockResolvedValue({
    id: "migration-1",
    impact: "MAJEUR",
    decision: null,
    application: { status: "ACTIF" },
    fromRule: regle(1, {}),
    toRule: regle(2, {
      // Écrite en base le 03/11, vérifiée à la source le 28/10.
      createdAt: new Date("2026-11-03T00:00:00Z"),
      sourceUrl: "https://www.ind.nl/en/residence-permits/study",
      verifiedAt: new Date("2026-10-28T00:00:00Z"),
    }),
  });
});

describe("R-13 — la divergence porte la source de la version proposée", () => {
  it("la source officielle et sa date de vérification, pas la création de la ligne", async () => {
    const vue = await divergenceAArbitrer("migration-1", "candidat-1");
    expect(vue.mention).toEqual({ source: "ind.nl", verifieeLe: "2026-10-28" });
    expect(vue.mention.verifieeLe).not.toBe(vue.nouvelle.publieeLe);
  });

  it("la page rend cette mention, sans nommer la plateforme comme source", () => {
    const page = sansCommentaires(
      readFileSync("src/app/(app)/(dossier)/notifications/page.tsx", "utf8"),
    );
    expect(page).not.toMatch(/référentiel ImmiPro/u);
    expect(page).not.toMatch(/verifieeLe: vue\.nouvelle\.publieeLe/u);
    expect(page).toMatch(/\.\.\.vue\.mention/u);
  });
});
