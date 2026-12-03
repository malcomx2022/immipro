// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DELAI_DE_REVUE_SIMULEE,
  SQL_REVUE_SIMULEE,
  jourDuBanc,
  parametresDeLaRevueSimulee,
  revueSimulee,
} from "../scripts/recette/revue-simulee";
import { filtrePourCandidat } from "@/server/acces/regles";
import { REGLES_DE_REFERENCE } from "../prisma/seed/visa-rules.data";
import { HORIZON_VEILLE_JOURS } from "@/domain/backoffice/veille";

/**
 * S.226 — le banc repousse une revue échue dans sa seule base jetable.
 * La graine garde ses dates réelles (INV-8), la vérification n'est pas
 * simulée, et la fin prévue (C-13) n'est pas prolongée.
 */
describe("S.226 — revue simulée du banc", () => {
  const le03 = new Date("2026-12-03T23:30:00Z");

  it("pose la revue à quinze jours du jour civil, comme le filtre candidat le compte", () => {
    expect(jourDuBanc(le03).toISOString()).toBe("2026-12-03T00:00:00.000Z");
    expect(revueSimulee(le03).toISOString()).toBe("2026-12-18T00:00:00.000Z");
    expect(parametresDeLaRevueSimulee(le03)).toEqual(["2026-12-18", "2026-12-03"]);
    expect(DELAI_DE_REVUE_SIMULEE).toBe(15);
  });

  it("la revue simulée passe le filtre candidat, une revue d'hier non", () => {
    const filtre = filtrePourCandidat(le03) as { nextReviewAt: { gte: Date } };
    expect(revueSimulee(le03).getTime()).toBeGreaterThanOrEqual(filtre.nextReviewAt.gte.getTime());
    expect(new Date("2026-12-02").getTime()).toBeLessThan(filtre.nextReviewAt.gte.getTime());
  });

  it("la fiche reste dans la file B-01 : la revue tient sous l'horizon de veille", () => {
    expect(DELAI_DE_REVUE_SIMULEE).toBeGreaterThan(0);
    expect(DELAI_DE_REVUE_SIMULEE).toBeLessThan(HORIZON_VEILLE_JOURS);
  });

  it("n'écrit que l'échéance des fiches publiées dont la revue est passée", () => {
    const sql = SQL_REVUE_SIMULEE.replace(/\s+/gu, " ");
    expect(sql).toMatch(/^UPDATE "VisaRule" SET "nextReviewAt" = \$1::date WHERE /u);
    expect(sql).toContain(`status = 'PUBLISHED'`);
    expect(sql).toContain(`"nextReviewAt" < $2::date`);
    // Ni la vérification (INV-8), ni la fin prévue (C-13), ni le statut.
    expect(sql).not.toMatch(/verifiedAt|verifiedBy|effectiveTo|SET[^W]*status/u);
  });

  it("la graine garde ses dates réelles : le banc ne les réécrit pas", () => {
    const nl = REGLES_DE_REFERENCE.find((r) => r.countryCode === "NL");
    expect(nl?.nextReviewAt).toBe("2026-12-01");
    const graine = readFileSync("prisma/seed/visa-rules.ts", "utf8");
    expect(graine).not.toMatch(/revue-simulee|revueSimulee/u);
  });

  it("le banc l'applique à sa base jetable, après la graine des règles", () => {
    const banc = readFileSync("scripts/recette/banc.mts", "utf8");
    const graine = banc.indexOf(`prisma/seed/visa-rules.ts`);
    const revue = banc.indexOf("client.query<{ countryCode");
    expect(graine).toBeGreaterThan(0);
    expect(revue).toBeGreaterThan(graine);
    expect(banc.slice(revue - 400, revue)).toContain("cible.toString()");
  });
});
