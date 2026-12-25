import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";

/**
 * Une suppression de compte emporte tout contenu vivant, quoi que dise la
 * date de purge du dossier — revue du 21/12/2026, § 4.3, S.252.
 *
 * Le comportement se prouve en base (`smoke:conservation`) : un dossier
 * suspendu purgé à douze mois, une pièce redéposée, la suppression du
 * compte. Ici, la forme qui le tient.
 */
const lire = (f: string) => sansCommentaires(readFileSync(f, "utf8"));

describe("la purge sur demande ne se fie pas à la date de purge du dossier", () => {
  const purge = lire("src/server/jobs/purge.ts");
  const demande = purge.slice(purge.indexOf("export async function purgerSurDemande("));

  it("elle vise aussi un dossier daté purgé qui porte une version vivante", () => {
    expect(demande).toMatch(
      /where: \{ userId, OR: \[\{ purgedAt: null \}, PORTE_UNE_VERSION_VIVANTE\] \}/u,
    );
    expect(purge).toMatch(
      /PORTE_UNE_VERSION_VIVANTE = \{\s*documents: \{ some: \{ versions: \{ some: \{ purgedAt: null \} \} \} \},?\s*\}/u,
    );
  });

  it("et lui retire sa date : sans cela la purge ne le relirait pas", () => {
    expect(demande).toMatch(/data: \{ purgeDueAt: maintenant, purgedAt: null \}/u);
  });

  it("le compte n'est anonymisé que si plus aucun dossier ne porte de contenu", () => {
    const suppression = lire("src/server/acces/suppression.ts");
    const achever = suppression.slice(
      suppression.indexOf("export async function acheverLaSuppression("),
    );
    expect(achever).toMatch(
      /const restant = await db\.application\.count\(\{\s*where: \{ userId, OR: \[\{ purgedAt: null \}, PORTE_UNE_VERSION_VIVANTE\] \},\s*\}\);\s*if \(restant > 0\) \{/u,
    );
  });
});
