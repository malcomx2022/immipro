import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sansCommentaires } from "@/domain/copy/source";
import { refusDePublierCetEtat } from "@/domain/backoffice/regle";
import { corpsDuProfil } from "@/domain/comptes/profil";
import { suiteDuRecapitulatif } from "@/domain/payments/achat";

/**
 * Les mineurs de la revue du 21/12/2026, § 4.3 — S.250.
 *
 * Six des neuf : état de la version à publier, source vidée d'un contenu
 * en ligne, écart ancien en B-01, nom redécoupé par C-02, refus de
 * programmation dont le journal échoue, suite de reconnexion du
 * récapitulatif. Les comportements en base se prouvent dans
 * `smoke:publication`.
 */
const lire = (f: string) => sansCommentaires(readFileSync(f, "utf8"));

describe("une version ne se publie que depuis l'état de brouillon", () => {
  it("un brouillon se publie, une version en vigueur ou archivée non", () => {
    expect(refusDePublierCetEtat("DRAFT")).toBeNull();
    expect(refusDePublierCetEtat("PUBLISHED")).toMatch(/déjà en vigueur/u);
    expect(refusDePublierCetEtat("ARCHIVED")).toMatch(/archivée/u);
  });

  it("chaque refus dit quoi faire", () => {
    expect(refusDePublierCetEtat("PUBLISHED")).toMatch(/version suivante/u);
    expect(refusDePublierCetEtat("ARCHIVED")).toMatch(/nouvelle version/u);
    expect(refusDePublierCetEtat("AUTRE")).not.toBeNull();
  });

  it("le contrôle de publication l'oppose avant tout autre", () => {
    const source = lire("src/server/regles/publication.ts");
    const controle = source.slice(source.indexOf("export async function controlerLaPublication("));
    const etat = controle.indexOf("refusDePublierCetEtat(regle.status)");
    expect(etat).toBeGreaterThan(-1);
    expect(etat).toBeLessThan(controle.indexOf("peutEtrePubliee("));
  });
});

describe("C-02 ne redécoupe pas un nom qu'on n'a pas touché", () => {
  it("le nom intact ne part pas : les deux colonnes restent ce qu'elles étaient", () => {
    const corps = corpsDuProfil(
      { nom: "Jean Marie Dupont", diplome: "Licence" },
      "Jean Marie Dupont",
    );
    expect(corps).not.toHaveProperty("prenom");
    expect(corps).not.toHaveProperty("nom");
    expect(corps.diplome).toBe("Licence");
  });

  it("aux blancs près", () => {
    expect(corpsDuProfil({ nom: "  Jean  Marie Dupont " }, "Jean Marie Dupont")).not.toHaveProperty(
      "nom",
    );
  });

  it("un nom modifié part, vidé compris", () => {
    expect(corpsDuProfil({ nom: "Awa Sow" }, "Awa Diallo")).toMatchObject({
      prenom: "Awa",
      nom: "Sow",
    });
    expect(corpsDuProfil({ nom: "" }, "Awa Diallo")).toMatchObject({ prenom: "", nom: "" });
  });

  it("sans nom lu, le découpage reste celui d'avant", () => {
    expect(corpsDuProfil({ nom: "Awa Diallo Sow" })).toMatchObject({
      prenom: "Awa",
      nom: "Diallo Sow",
    });
  });

  it("l'écran passe le nom qu'il a reçu", () => {
    expect(lire("src/app/(app)/(dossier)/profil/Profil.tsx")).toMatch(
      /corpsDuProfil\(profil, initial\.nom \?\? ""\)/u,
    );
  });
});

describe("la reconnexion depuis le récapitulatif revient au même achat", () => {
  it("la suite porte le dossier, l'achat et la devise", () => {
    expect(suiteDuRecapitulatif({ dossier: "d-1", achat: "essentiel", devise: "XOF" })).toBe(
      "/paiement/recapitulatif?dossier=d-1&achat=essentiel&devise=XOF",
    );
    expect(suiteDuRecapitulatif({ dossier: "d-1", achat: "recharge" })).toBe(
      "/paiement/recapitulatif?dossier=d-1&achat=recharge",
    );
  });

  it("une devise inconnue ne voyage pas, et sans dossier il n'y a rien à porter", () => {
    expect(suiteDuRecapitulatif({ dossier: "d-1", achat: "recharge", devise: "USD" })).toBe(
      "/paiement/recapitulatif?dossier=d-1&achat=recharge",
    );
    expect(suiteDuRecapitulatif({ achat: "recharge" })).toBe("/paiement/recapitulatif");
  });

  it("la page s'en sert pour sa garde", () => {
    expect(lire("src/app/(app)/paiement/recapitulatif/page.tsx")).toMatch(
      /exigerCandidat\(\s*suiteDuRecapitulatif\(\{ dossier, achat: parametre, devise \}\),?\s*\)/u,
    );
  });
});

describe("formes tenues", () => {
  it("un contenu en ligne dont on vide la source reçoit un refus qui dit quoi faire", () => {
    const route = lire("src/app/api/admin/contenus/[id]/route.ts");
    const put = route.slice(route.indexOf("export const PUT"), route.indexOf("export const POST"));
    const refus = put.indexOf('echec("publication_refusee"');
    expect(refus).toBeGreaterThan(-1);
    // Avant l'écriture.
    expect(refus).toBeLessThan(put.indexOf("db.$transaction("));
    expect(put).toMatch(/corps\.source\?\.trim\(\) \? \[\] : \["la source"\]/u);
    expect(put).toMatch(/corps\.verifieeLe \? \[\] : \["la date de vérification"\]/u);
  });

  it("B-01 lit le dernier relevé abouti de chaque source, pas le dernier écart", () => {
    const lecture = lire("src/server/lecture/backoffice.ts");
    const file = lecture.slice(
      lecture.indexOf("export async function fichesSuivies("),
      lecture.indexOf("export async function finsPrevuesSansRelais("),
    );
    expect(file).not.toMatch(/difference: \{ not: null \}/u);
    expect(file).toMatch(/reachable: true/u);
    expect(file).toMatch(/distinct: \["sourceUrl"\]/u);
  });

  it("un refus de programmation non consigné n'interrompt pas la passe", () => {
    const source = lire("src/server/regles/programmation.ts");
    const refus = source.slice(source.indexOf("const raison = erreur.echec.corps;"));
    expect(refus).toMatch(
      /try \{\s*await db\.\$transaction\(async \(tx\) => \{[\s\S]*?"regle\.publication\.programmation_refusee"[\s\S]*?bilan\.refusees\.push\(regle\.id\);\s*\} catch \(panne\) \{\s*bilan\.incidents\.push\(/u,
    );
  });
});
