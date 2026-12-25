import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";
import { causeDeLIncident, echecDeLaPasse } from "@/server/jobs/incident";

/**
 * Purge, péremption et rappels ne s'arrêtent plus au premier échec de
 * base — revue du 21/12/2026, § 4.3, S.251.
 *
 * Le comportement se prouve en base : `smoke:purge`, `smoke:rappels` et
 * `smoke:publication` mettent un dossier en panne et regardent les
 * autres. Ici, la forme qui le tient, et ce que le worker en fait.
 */
const lire = (f: string) => sansCommentaires(readFileSync(f, "utf8"));

describe("ce qu'une passe retient d'un échec", () => {
  it("la cause est la dernière ligne non vide du message", () => {
    const erreur = new Error("Invalid `client.x.create()` invocation\n\n  ligne\nDatabase error. Code: P0001");
    expect(causeDeLIncident(erreur)).toBe("Database error. Code: P0001");
    expect(causeDeLIncident("texte nu")).toBe("texte nu");
    expect(causeDeLIncident(new Error(""))).toBe("cause inconnue");
  });

  it("sans incident, la tâche n'échoue pas", () => {
    expect(echecDeLaPasse("Purge non faite pour", { incidents: [] })).toBeNull();
  });

  it("avec incidents, l'échec les nomme tous", () => {
    expect(echecDeLaPasse("Purge non faite pour", { incidents: ["a : x", "b : y"] })).toBe(
      "Purge non faite pour : a : x | b : y",
    );
  });
});

describe("chaque passe isole ses dossiers", () => {
  it("la purge garde l'échec d'un dossier dans son bilan, et ne lève pas", () => {
    const source = lire("src/server/jobs/purge.ts");
    const passe = source.slice(
      source.indexOf("export async function purgerLesPiecesEchues("),
      source.indexOf("export async function purgerSurDemande("),
    );
    expect(passe).toMatch(/for \(const dossier of dossiers\) \{\s*try \{/u);
    expect(passe).toMatch(
      /\} catch \(erreur\) \{\s*bilan\.incidents\.push\(`\$\{dossier\.id\} : \$\{causeDeLIncident\(erreur\)\}`\);/u,
    );
    expect(passe).not.toMatch(/throw /u);
  });

  it("la péremption déclasse et prévient d'un seul geste, sur l'état lu", () => {
    const source = lire("src/server/jobs/peremption.ts");
    expect(source).toMatch(
      /db\.\$transaction\(async \(tx\) => \{\s*const \{ count \} = await tx\.document\.updateMany\(\{\s*where: \{ id: document\.id, status: "CONFORME", expiresAt: document\.expiresAt \}/u,
    );
    expect(source).toMatch(/await tx\.notification\.create\(/u);
    // Plus aucune écriture hors transaction dans la boucle.
    expect(source).not.toMatch(/await db\.document\.update\(/u);
    expect(source).not.toMatch(/await db\.notification\.create\(/u);
    expect(source).toMatch(/incidents\.push\(`pièce \$\{document\.id\}/u);
    expect(source).toMatch(/incidents\.push\(`dossier \$\{id\}/u);
  });

  it("les rappels ne lèvent plus sur un échec qui n'est pas un doublon", () => {
    const source = lire("src/server/jobs/rappels.ts");
    const passe = source.slice(source.indexOf("export async function envoyerLesRappels("));
    expect(passe).not.toMatch(/throw erreur/u);
    expect(passe).toMatch(/bilan\.incidents\.push\(`dossier \$\{dossier\.id\}/u);
    expect(source).toMatch(/bilan\.incidents\.push\(`courrier \$\{n\.id\}/u);
  });

  it("le worker écrit le bilan, puis fait échouer la tâche pour que la file rejoue", () => {
    const source = lire("src/server/jobs/worker.ts");
    for (const [tache, libelle, bilan] of [
      ["PURGE_RETENTION", "Purge non faite pour", "passe.purge"],
      ["PEREMPTION_PIECES", "Péremption non traitée pour", "bilan"],
      ["RAPPEL_ECHEANCIER", "Rappels non traités pour", "bilan"],
    ] as const) {
      const debut = source.indexOf(`boss.work(JOBS.${tache},`);
      const bloc = source.slice(debut, source.indexOf("await boss.work(", debut + 10));
      const journal = bloc.indexOf("console.info(");
      const echec = bloc.indexOf(`echecDeLaPasse("${libelle}", ${bilan})`);
      expect(journal, tache).toBeGreaterThan(-1);
      expect(echec, tache).toBeGreaterThan(journal);
      expect(bloc, tache).toMatch(/if \(echec\) throw new Error\(echec\);/u);
    }
  });
});
