import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * R-10 — le recalcul de la complétude réécrivait l'état lu sans condition
 * (revue du 21/12/2026, S.244).
 *
 * `recalculerCompletude` lit le dossier, calcule, puis écrit `status`. Entre
 * les deux, le candidat peut déclarer son dépôt (`PRET` → `SOUMIS`) ou clore
 * son dossier. L'écriture portait sur l'identifiant seul : elle remettait
 * `PRET` ou `ACTIF` sur un dossier figé, défaisant le dépôt ou la clôture
 * (RG-07.2 : un dossier déjà déposé ne bouge plus).
 */
const m = vi.hoisted(() => ({
  lire: vi.fn(),
  ecrireSi: vi.fn(),
  ecrire: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: { application: { findUnique: m.lire, updateMany: m.ecrireSi, update: m.ecrire } },
}));

import { recalculerCompletude } from "@/server/acces/dossiers";

const piece = (status: string) => ({
  code: "passeport",
  label: "Passeport",
  required: true,
  status,
});
const dossier = (status: string, etatPiece: string) => ({
  id: "dossier-1",
  status,
  readyAt: status === "PRET" ? new Date("2026-12-01T00:00:00Z") : null,
  suspendedAt: null,
  documents: [piece(etatPiece)],
  visaRule: { rules: {} },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.ecrireSi.mockResolvedValue({ count: 1 });
});

describe("R-10 — le recalcul n'écrit que sur l'état qu'il a lu", () => {
  it("l'écriture porte l'état lu dans sa condition", async () => {
    m.lire.mockResolvedValue(dossier("PRET", "ATTENDUE"));
    await recalculerCompletude("dossier-1");
    expect(m.ecrire).not.toHaveBeenCalled();
    expect(m.ecrireSi).toHaveBeenCalledTimes(1);
    const { where, data } = m.ecrireSi.mock.calls[0]![0];
    expect(where).toEqual({ id: "dossier-1", status: "PRET" });
    expect(data).toMatchObject({ status: "ACTIF", readyAt: null });
  });

  it("un dépôt déclaré entre la lecture et l'écriture n'est pas défait", async () => {
    m.lire
      .mockResolvedValueOnce(dossier("PRET", "ATTENDUE"))
      .mockResolvedValueOnce(dossier("SOUMIS", "ATTENDUE"));
    m.ecrireSi.mockResolvedValueOnce({ count: 0 });
    await recalculerCompletude("dossier-1");
    // Devancé : il relit, trouve le dossier figé, et n'écrit plus rien.
    expect(m.lire).toHaveBeenCalledTimes(2);
    expect(m.ecrireSi).toHaveBeenCalledTimes(1);
  });

  it("devancé par un état encore ouvert, il recalcule sur cet état", async () => {
    m.lire
      .mockResolvedValueOnce(dossier("ACTIF", "CONFORME"))
      .mockResolvedValueOnce(dossier("SUSPENDU", "CONFORME"));
    m.ecrireSi.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    await recalculerCompletude("dossier-1");
    expect(m.ecrireSi).toHaveBeenCalledTimes(2);
    const { where, data } = m.ecrireSi.mock.calls[1]![0];
    expect(where).toEqual({ id: "dossier-1", status: "SUSPENDU" });
    // Un dossier suspendu ne devient pas prêt : il garde son état.
    expect(data.status).toBe("SUSPENDU");
  });

  it("devancé sans fin, il s'arrête et le dit plutôt que d'écrire à l'aveugle", async () => {
    m.lire.mockResolvedValue(dossier("ACTIF", "CONFORME"));
    m.ecrireSi.mockResolvedValue({ count: 0 });
    await expect(recalculerCompletude("dossier-1")).rejects.toThrow(/dossier-1/u);
    expect(m.ecrire).not.toHaveBeenCalled();
  });

  it("un dossier figé à la lecture n'est toujours pas touché", async () => {
    m.lire.mockResolvedValue(dossier("SOUMIS", "CONFORME"));
    await recalculerCompletude("dossier-1");
    expect(m.ecrireSi).not.toHaveBeenCalled();
  });
});
