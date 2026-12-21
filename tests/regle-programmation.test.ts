import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HORIZON_PROGRAMMATION_JOURS,
  dateProposee,
  jourLisible,
  lendemain,
  motifDeLaPublicationProgrammee,
  programmationDue,
  verifierLaDate,
} from "@/domain/rules/programmation";
import { finsSansRelais, suiteFinPrevue, type VersionPourRelais } from "@/domain/backoffice/veille";
import { refusDeRelectureEchue } from "@/domain/backoffice/regle";
import { filtrePourCandidat } from "@/server/acces/regles";

/**
 * S.227 — publication programmée d'une version de règle (WF-14 §5, C-13).
 *
 * Le cas qui l'a fait naître : la version NL 2026 porte sa fin prévue au
 * 31/12/2026 ; la version 2027 doit prendre le relais le 01/01/2027, ni
 * avant (montants pas encore en vigueur), ni après (la destination
 * disparaît du filtre candidat à minuit).
 */
describe("la date d'une programmation (domaine)", () => {
  it("propose le lendemain de la fin prévue, tant qu'il est à venir", () => {
    expect(dateProposee("2026-12-31", "2026-12-04")).toBe("2027-01-01");
    expect(dateProposee("2026-12-31", "2027-01-01")).toBeNull();
    expect(dateProposee(null, "2026-12-04")).toBeNull();
  });

  it("le lendemain franchit les mois et les années", () => {
    expect(lendemain("2026-12-31")).toBe("2027-01-01");
    expect(lendemain("2028-02-28")).toBe("2028-02-29");
  });

  it("accepte le 1er janvier quand la relecture le couvre", () => {
    expect(verifierLaDate("2027-01-01", "2026-12-04", "2027-03-03")).toEqual({
      ok: true,
      le: "2027-01-01",
    });
  });

  it("refuse le jour même et le passé, en disant quoi faire", () => {
    for (const le of ["2026-12-04", "2026-12-01"]) {
      const lu = verifierLaDate(le, "2026-12-04", "2027-03-03");
      expect(lu.ok).toBe(false);
      expect(!lu.ok && lu.message).toMatch(/Dès maintenant/u);
    }
  });

  it("refuse une date illisible ou inexistante", () => {
    expect(verifierLaDate("", "2026-12-04", "2027-03-03").ok).toBe(false);
    expect(verifierLaDate("2027-02-31", "2026-12-04", "2027-03-03").ok).toBe(false);
    expect(verifierLaDate("01/01/2027", "2026-12-04", "2027-03-03").ok).toBe(false);
  });

  it(`refuse au-delà de ${HORIZON_PROGRAMMATION_JOURS} jours`, () => {
    expect(verifierLaDate("2027-12-05", "2026-12-04", "2028-06-01").ok).toBe(true);
    expect(verifierLaDate("2027-12-06", "2026-12-04", "2028-06-01").ok).toBe(false);
  });

  /**
   * Le piège du 03/12 : le brouillon recopie l'échéance de la v1 (01/12,
   * déjà passée). Publié tel quel, RG-14.1 le masquerait aussitôt.
   */
  it("refuse une date postérieure à la relecture du brouillon, et renvoie au relevé", () => {
    const lu = verifierLaDate("2027-01-01", "2026-12-04", "2026-12-01");
    expect(lu.ok).toBe(false);
    expect(!lu.ok && lu.message).toMatch(/relevé « À jour »/u);
    expect(!lu.ok && lu.message).toMatch(/RG-14\.1/u);
  });

  it("est due le jour dit et après, jamais avant", () => {
    expect(programmationDue("2027-01-01", "2026-12-31")).toBe(false);
    expect(programmationDue("2027-01-01", "2027-01-01")).toBe(true);
    expect(programmationDue("2027-01-01", "2027-01-02")).toBe(true);
  });

  it("se lit en français et laisse sa trace au journal", () => {
    expect(jourLisible("2027-01-01")).toBe("1er janvier 2027");
    expect(jourLisible("2026-12-15")).toBe("15 décembre 2026");
    expect(motifDeLaPublicationProgrammee("2027-01-01", "Montants IND 2027")).toBe(
      "Publication programmée au 2027-01-01 : Montants IND 2027",
    );
  });
});

describe("l'alerte C-13 lit la programmation (B-01)", () => {
  const v1: VersionPourRelais = {
    id: "nl-1",
    code: "NL",
    procedure: "NL:etudes_mvv_vvr",
    pays: "Pays-Bas",
    libelle: "Études",
    version: 1,
    statut: "PUBLISHED",
    publieeLe: "2026-01-01T00:00:00.000Z",
    finPrevue: "2026-12-31",
  };
  const v2 = (programmeeLe: string | null): VersionPourRelais => ({
    ...v1,
    id: "nl-2",
    version: 2,
    statut: "DRAFT",
    publieeLe: null,
    finPrevue: null,
    programmeeLe,
  });

  it("un relais programmé au lendemain de la fin ne sonne plus", () => {
    expect(finsSansRelais([v1, v2("2027-01-01")], "2026-12-04")).toEqual([]);
  });

  it("un brouillon non programmé sonne toujours, et le geste nomme la programmation", () => {
    const [fin] = finsSansRelais([v1, v2(null)], "2026-12-04");
    expect(fin?.brouillonSuivant).toBe(2);
    expect(fin?.programmeeLe).toBeNull();
    expect(suiteFinPrevue(fin!)).toMatch(/programme sa publication au lendemain/u);
  });

  it("un relais programmé trop tard sonne, et dit l'interruption", () => {
    const [fin] = finsSansRelais([v1, v2("2027-01-05")], "2026-12-04");
    expect(fin?.programmeeLe).toBe("2027-01-05");
    expect(suiteFinPrevue(fin!)).toMatch(/programmée au 05\/01\/2027/u);
    expect(suiteFinPrevue(fin!)).toMatch(/Avance la date/u);
  });
});

describe("le câblage (lecture du source)", () => {
  const lire = (chemin: string) => readFileSync(chemin, "utf8");

  it("la publication lève la programmation dans l'écriture qui publie", () => {
    const publication = lire("src/server/regles/publication.ts");
    expect(publication).toMatch(/status: "PUBLISHED" as const,[\s\S]{0,400}publicationPrevueLe: null/u);
  });

  it("toute écriture dans le brouillon lève la programmation", () => {
    const edition = lire("src/server/regles/edition.ts");
    expect(edition).toMatch(/verifiedBy: acteur\.email,[\s\S]{0,400}publicationPrevueLe: null/u);
  });

  it("la base refuse une programmation hors d'un brouillon jamais publié", () => {
    const migration = lire(
      "prisma/migrations/20261204090000_publication_programmee/migration.sql",
    );
    expect(migration).toMatch(/"status" = 'DRAFT' AND "publishedAt" IS NULL/u);
  });

  it("les garde-fous du déploiement éprouvent les deux contraintes (S.228)", () => {
    const garde = lire("scripts/verifier-garde-fous.sql");
    for (const intitule of [
      "S.227 · une date de publication sans auteur ni motif",
      "S.227 · un auteur et un motif sans date",
      "S.227 · une version publiée qui garde sa programmation",
      "S.227 · un brouillon déjà mis en vigueur qui se programme",
      "S.227 · publier sans lever la programmation",
    ]) {
      expect(garde).toContain(`SELECT refuse('${intitule}'`);
    }
    expect(garde).toContain("SELECT passe('S.227 · un brouillon jamais publié se programme'");
    expect(garde).toContain("SELECT passe('S.227 · publier en levant la programmation'");
  });

  it("le worker passe à chaque heure pile", () => {
    const worker = lire("src/server/jobs/worker.ts");
    expect(worker).toMatch(/boss\.work\(JOBS\.PUBLICATION_PROGRAMMEE/u);
    expect(worker).toMatch(/boss\.schedule\(JOBS\.PUBLICATION_PROGRAMMEE, "0 \* \* \* \*"\)/u);
  });

  it("la route programme sur `le`, publie sans, et annule en DELETE (administrateur)", () => {
    const route = lire("src/app/api/admin/regles/[id]/route.ts");
    expect(route).toMatch(/programmerLaPublication\(/u);
    expect(route).toMatch(/export const DELETE = route\(\{[\s\S]{0,200}acces: "admin"/u);
  });
});

/**
 * R-2, S.233 — une version dont la relecture est échue ne se publie pas.
 *
 * Publiée « dès maintenant », elle passait `PUBLISHED` sans que le filtre
 * candidat la serve (RG-14.1) : la version en vigueur était archivée, la
 * divergence envoyée, et la passe de veille la repassait en brouillon.
 */
describe("une relecture échue retient la publication (R-2)", () => {
  it("refuse dès le lendemain de l'échéance, et dit quoi faire", () => {
    const refus = refusDeRelectureEchue("2026-12-01", "2026-12-02");
    expect(refus).toMatch(/échue depuis le 1er décembre 2026/u);
    expect(refus).toMatch(/relevé « À jour »/u);
    expect(refus).toMatch(/veille/u);
  });

  it("laisse passer le jour même et les jours d'avant", () => {
    expect(refusDeRelectureEchue("2026-12-01", "2026-12-01")).toBeNull();
    expect(refusDeRelectureEchue("2027-03-01", "2026-12-21")).toBeNull();
  });

  it("tient la même borne que le filtre candidat", () => {
    // Le filtre sert `nextReviewAt >= jour` : ce qui est refusé ici est
    // exactement ce qu'il ne servirait pas.
    const filtre = filtrePourCandidat(new Date("2026-12-02T15:00:00Z"));
    const borne = (filtre.nextReviewAt as { gte: Date }).gte.toISOString().slice(0, 10);
    expect(borne).toBe("2026-12-02");
    expect(refusDeRelectureEchue("2026-12-01", borne)).not.toBeNull();
    expect(refusDeRelectureEchue(borne, borne)).toBeNull();
  });

  it("le contrôle est opposé par `controlerLaPublication`, avant le prédécesseur", () => {
    const source = readFileSync("src/server/regles/publication.ts", "utf8");
    const controle = source.indexOf("refusDeRelectureEchue(");
    const predecesseur = source.indexOf("const veille = await db.visaRule.findFirst");
    expect(controle).toBeGreaterThan(0);
    expect(controle).toBeLessThan(predecesseur);
    // La passe programmée et la programmation rejouent le contrôle à leur horloge.
    const programmation = readFileSync("src/server/regles/programmation.ts", "utf8");
    expect(programmation).toMatch(/controlerLaPublication\(regle, publicateur, maintenant\)/u);
    expect(programmation).toMatch(/motifDeLaPublicationProgrammee\(le, motif\),\s+maintenant,/u);
  });
});
