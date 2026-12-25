import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";

/**
 * R-11 — les passes de conservation et d'inactivité écrivaient sur une
 * lecture périmée (revue du 21/12/2026, S.245).
 *
 * Chaque passe lit ses dossiers en tête, puis écrit dossier par dossier,
 * parfois après un courrier. L'écriture portait sur l'identifiant seul :
 * une purge restait programmée après « l'instruction continue », un dossier
 * déposé pendant la passe repassait `ABANDONNE`. Les deux scénarios de
 * conservation sont éprouvés sur PostgreSQL réel (`smoke:conservation`) ;
 * l'abandon, qui n'envoie aucun courrier, l'est ici.
 */
const m = vi.hoisted(() => ({
  dossiers: vi.fn(),
  dejaRelance: vi.fn(),
  ecrireSi: vi.fn(),
  notifier: vi.fn(),
  ecrire: vi.fn(),
}));
vi.mock("@/lib/db", () => {
  const tx = {
    application: { updateMany: m.ecrireSi, update: m.ecrire },
    notification: { create: m.notifier },
  };
  return {
    db: {
      application: { findMany: m.dossiers, update: m.ecrire, updateMany: m.ecrireSi },
      notification: { count: m.dejaRelance, create: m.notifier },
      $transaction: (arg: unknown) =>
        typeof arg === "function" ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as []),
    },
  };
});
vi.mock("@/server/courrier", () => ({ envoyerRelanceDeBrouillon: vi.fn() }));

import { traiterLesBrouillonsInactifs } from "@/server/jobs/inactivite";

const MAINTENANT = new Date("2026-12-25T08:00:00Z");
const inactif = {
  id: "dossier-1",
  userId: "candidat-1",
  createdAt: new Date("2025-01-01T00:00:00Z"),
  status: "ACTIF",
  readyAt: null,
  suspendedAt: null,
  visaRule: { countryCode: "NL", visaType: "ETUDES" },
  user: { email: "candidat@exemple.test" },
  documents: [],
  deadlines: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  m.dossiers.mockResolvedValue([inactif]);
  m.dejaRelance.mockResolvedValue(1);
});

describe("R-11 — l'abandon pour inactivité n'écrit que sur l'état lu", () => {
  it("l'écriture porte l'état lu, et la notification vient avec elle", async () => {
    m.ecrireSi.mockResolvedValue({ count: 1 });
    const bilan = await traiterLesBrouillonsInactifs(MAINTENANT);
    expect(m.ecrire).not.toHaveBeenCalled();
    expect(m.ecrireSi.mock.calls[0]![0].where).toEqual({
      id: "dossier-1",
      status: "ACTIF",
      purgedAt: null,
    });
    expect(m.ecrireSi.mock.calls[0]![0].data.status).toBe("ABANDONNE");
    expect(m.notifier).toHaveBeenCalledTimes(1);
    expect(bilan.abandons).toBe(1);
  });

  it("un dossier déposé ou clos pendant la passe n'est ni abandonné ni notifié", async () => {
    m.ecrireSi.mockResolvedValue({ count: 0 });
    const bilan = await traiterLesBrouillonsInactifs(MAINTENANT);
    expect(m.notifier).not.toHaveBeenCalled();
    expect(bilan.abandons).toBe(0);
    expect(bilan.incidents).toEqual([]);
  });
});

describe("R-11 — aucune passe n'écrit un dossier sur son seul identifiant", () => {
  it.each(["src/server/jobs/conservation.ts", "src/server/jobs/inactivite.ts"])(
    "%s",
    (fichier) => {
      const source = sansCommentaires(readFileSync(fichier, "utf8"));
      expect(source).not.toMatch(/application\.update\(/u);
      expect(source).toMatch(/application\.updateMany\(/u);
    },
  );

  it("le préavis d'un dépôt est conditionné à la fin de conservation lue", () => {
    const source = sansCommentaires(readFileSync("src/server/jobs/conservation.ts", "utf8"));
    expect(source).toMatch(/purgeDueAt: null,\s*retentionUntil: dossier\.retentionUntil/u);
    expect(source).toMatch(/status: "SUSPENDU",\s*suspendedAt: dossier\.suspendedAt/u);
  });
});
