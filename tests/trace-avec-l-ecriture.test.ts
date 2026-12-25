import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";

/**
 * R-15 — la trace tient avec l'écriture qu'elle décrit (revue du
 * 21/12/2026, S.249).
 *
 * Quatre sites écrivaient d'abord, journalisaient ensuite, parfois en
 * avalant l'échec : un remboursement partait chez le fournisseur avant sa
 * ligne ; une règle publiée, un contenu en ligne corrigé, un texte
 * juridique validé pouvaient rester sans trace. Le comportement se prouve
 * sur PostgreSQL (`smoke:publication`, `smoke:juridique`,
 * `smoke:remboursement`, journal mis en panne par un déclencheur) ; ces
 * gardes tiennent la forme qui le produit.
 */
const lire = (f: string) => sansCommentaires(readFileSync(f, "utf8"));

/** Tout appel à `journaliser` du fichier passe la transaction en cours. */
const tousDansLaTransaction = (source: string): boolean => {
  const appels = source.match(/journaliser\(/gu)?.length ?? 0;
  const dansTx = source.match(/journaliser\(\s*\{[\s\S]*?\n\s*\},\s*tx,?\s*\)/gu)?.length ?? 0;
  return appels > 0 && appels === dansTx;
};

describe("R-15 — un remboursement est tracé avant de partir", () => {
  it("l'obligation et sa ligne s'écrivent ensemble, sur l'état lu", () => {
    const source = lire("src/server/acces/paiements.ts");
    const ouverture = source.slice(
      source.indexOf("export async function ouvrirUnRemboursement("),
    );
    expect(ouverture).toMatch(
      /db\.\$transaction\(async \(tx\) => \{[\s\S]*?tx\.transaction\.updateMany\(\{\s*where: \{ id: transactionId, refundDueAt: null, refundedAt: null \}[\s\S]*?if \(count !== 1\) return false;\s*if \(trace\) await journaliser\(trace, tx\);/u,
    );
  });

  it.each([
    "src/app/api/admin/paiements/[reference]/remboursement/route.ts",
    "src/server/consultations/annulation.ts",
    "src/server/acces/suppression.ts",
  ])("%s : la décision est tracée à l'ouverture, avant l'envoi", (fichier) => {
    const source = lire(fichier);
    const decision = source.indexOf('etape: "decision"');
    const ouverture = source.indexOf("ouvrirUnRemboursement(");
    const envoi = source.indexOf("initierLeRemboursement(", ouverture);
    expect(decision).toBeGreaterThan(-1);
    expect(ouverture).toBeGreaterThan(-1);
    // La trace est un argument de l'ouverture, et l'envoi vient après.
    expect(decision).toBeGreaterThan(ouverture);
    expect(decision).toBeLessThan(envoi);
    // L'issue de l'envoi a sa ligne, et son échec n'est plus avalé en silence.
    expect(source).toContain('etape: "envoi"');
    expect(source).not.toMatch(/\.catch\(\(\) => undefined\);\s*\}\s*\}\s*return/u);
  });

  it("le geste de support ne journalise plus « après coup » seulement", () => {
    const route = lire("src/app/api/admin/paiements/[reference]/remboursement/route.ts");
    expect(route.match(/journaliser\(/gu)?.length).toBe(1);
    expect(route.indexOf("journaliser(")).toBeGreaterThan(route.indexOf("initierLeRemboursement("));
    expect(route).not.toContain(".catch(");
  });
});

describe("R-15 — publication de règle, contenu et textes juridiques", () => {
  it("la publication d'une règle journalise dans sa transaction", () => {
    const source = lire("src/server/regles/publication.ts");
    const publier = source.slice(source.indexOf("export async function publierLaRegle("));
    const transaction = publier.slice(publier.indexOf("db.$transaction(async (tx) => {"));
    const bloc = transaction.slice(0, transaction.indexOf("\n  });"));
    expect(bloc).toContain('status: "PUBLISHED"');
    expect(bloc).toContain('action: "regle.publication"');
    expect(tousDansLaTransaction(bloc)).toBe(true);
    expect(publier).not.toContain("db.$transaction([");
  });

  it("les textes juridiques n'avalent plus l'échec de leur trace", () => {
    const source = lire("src/server/juridique/ecriture.ts");
    expect(source).not.toContain(".catch(() => undefined)");
    expect(tousDansLaTransaction(source)).toBe(true);
    for (const action of ["juridique.variables", "juridique.publication", "juridique.validation"]) {
      expect(source).toContain(`action: "${action}"`);
    }
  });

  it("un contenu en ligne change avec sa version et sa ligne, ou pas du tout", () => {
    const source = lire("src/app/api/admin/contenus/[id]/route.ts");
    expect(source).not.toContain(".catch(() => undefined)");
    expect(source).not.toContain("db.editorialDoc.update");
    expect(tousDansLaTransaction(source)).toBe(true);
    // Les quatre écritures : correction, retrait, restauration, publication.
    expect(source.match(/db\.\$transaction\(async \(tx\) => \{/gu)?.length).toBe(4);
    expect(source.match(/journaliser\(/gu)?.length).toBe(4);
    // La version s'écrit dans la transaction de l'appelant.
    expect(source.match(/enregistrerUneVersion\(/gu)?.length).toBe(3);
    expect(source.match(/enregistrerUneVersion\([\s\S]*?tx,?\s*\)/gu)?.length).toBe(3);
  });

  it("`enregistrerUneVersion` accepte la transaction de l'appelant", () => {
    const source = lire("src/server/acces/editorial.ts");
    expect(source).toMatch(/client\?: Prisma\.TransactionClient/u);
    expect(source).toMatch(/return client \? ecrire\(client\) : db\.\$transaction\(ecrire\);/u);
  });
});
