import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";

/**
 * La lecture de session qu'appelle l'en-tête public — S.253. Publique, et
 * muette sur le compte : elle rend une adresse d'espace, ou rien.
 */
const lire = (f: string) => sansCommentaires(readFileSync(f, "utf8"));

describe("GET /api/comptes/session", () => {
  const source = lire("src/app/api/comptes/session/route.ts");
  const get = source.slice(source.indexOf("export const GET"), source.indexOf("export const POST"));

  it("est publique : un visiteur reçoit une réponse, pas un refus", () => {
    expect(get).toMatch(/acces: "public"/u);
    expect(get).toMatch(/limite: "lecture"/u);
  });

  it("ne rend que l'adresse de l'espace — ni adresse email, ni rôle, ni identifiant", () => {
    expect(get).toMatch(
      /return \{ espace: acteur \? espaceDuCompte\(acteur\.role, acteur\.emailVerifie\) : null \};/u,
    );
    expect(get).not.toMatch(/acteur\.(email\b|id\b)/u);
  });

  it("le gabarit public ne lit pas la session : ses pages en cache le restent", () => {
    const gabarit = lire("src/app/(public)/layout.tsx");
    expect(gabarit).not.toMatch(/acteurCourant|cookies\(/u);
    expect(lire("src/components/layout/Header.tsx")).not.toMatch(/acteurCourant|cookies\(/u);
  });
});
