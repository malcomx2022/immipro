import { cookies, headers } from "next/headers";
import type { ZodType } from "zod";
// L'import installe la table de messages française (effet de bord assumé :
// aucune route ne peut répondre sans être passée par le composeur).
import "./messages-zod";
import type { Role } from "@prisma/client";
import { EchecHttp, echec } from "./echecs";
import { origineAdmise } from "./origine";
import { json, reponseEchec, type OptionsReponse, type Public } from "./reponse";
import { adresseDeLAppelant, cleDAppel, consommer, type NomRegle } from "./limites";
import { COOKIE_SESSION, lireSession, type Acteur } from "@/server/securite/session";
import { journaliser } from "@/server/acces/journal";
import { exigeSecondFacteur, rolesAuMoins, type RoleDeCompte } from "@/domain/comptes/hierarchie";
import { SECOND_FACTEUR_REQUIS } from "@/domain/comptes/deux-facteurs";
import { ADRESSE_NON_VERIFIEE } from "@/domain/echecs/catalogue";

/**
 * Composition d'une route d'API.
 *
 * Chaque route se réduit à sa décision métier. Tout ce qui l'entoure — qui
 * appelle, ce qui est reçu, ce qui est compté, ce qui est renvoyé en cas
 * d'échec — est décidé ici, une fois, pour que trente-cinq routes ne
 * décident pas trente-cinq fois.
 *
 * Trois invariants du projet deviennent structurels :
 *
 * - **DOC-12 §16 règle 3.** Le public de la réponse découle du niveau
 *   d'accès. Une route candidat ne peut pas renvoyer de code technique.
 * - **Règle d'architecture 5.** Une route n'est dispensée de limitation de
 *   débit qu'en se déclarant `webhook`, et ce nom impose de fournir une
 *   vérification de signature — le type l'exige, et un test relit les
 *   fichiers pour que la dispense ne se prenne pas autrement.
 * - **RG-15.3.** Le rôle exigé est déclaré, jamais vérifié dans le corps du
 *   traitement où on l'oublie.
 */

export type Acces =
  | "public"
  | "candidat"
  | "candidat_verifie"
  | "veilleur"
  | "admin"
  | "super_admin";

/**
 * Rôles acceptés par niveau d'accès, lus dans la hiérarchie (S.210) :
 * SUPER_ADMIN ⊃ ADMIN ⊃ VEILLEUR. Un super-administrateur passe partout.
 */
const ROLES_ADMIS: Record<Exclude<Acces, "public">, readonly Role[]> = {
  candidat: rolesAuMoins("CANDIDAT"),
  candidat_verifie: rolesAuMoins("CANDIDAT"),
  veilleur: rolesAuMoins("VEILLEUR"),
  admin: rolesAuMoins("ADMIN"),
  super_admin: rolesAuMoins("SUPER_ADMIN"),
};

/** Les niveaux du back-office : ceux qui exigent le second facteur d'un compte interne (S.215). */
const ACCES_INTERNES: ReadonlySet<Acces> = new Set(["veilleur", "admin", "super_admin"]);

const PUBLIC_PAR_ACCES: Record<Acces, Public> = {
  public: "candidat",
  candidat: "candidat",
  candidat_verifie: "candidat",
  veilleur: "operateur",
  admin: "operateur",
  super_admin: "operateur",
};

export interface Contexte<C, Q> {
  /** Corps validé. `undefined` quand la route n'en attend pas. */
  corps: C;
  /** Paramètres de requête validés. */
  requete: Q;
  /** Segments dynamiques de l'URL. */
  params: Record<string, string>;
  /** Acteur authentifié. `null` sur une route publique. */
  acteur: Acteur | null;
  requeteBrute: Request;
}

export interface Definition<C, Q> {
  /** Nom stable, utilisé pour la clé de limitation et le journal. */
  nom: string;
  acces: Acces;
  /**
   * Régime de limitation, ou `webhook` pour en être dispensé. La dispense
   * n'est jamais gratuite : elle oblige à passer `signature`.
   */
  limite: NomRegle | "webhook";
  /**
   * Vérification d'origine d'un webhook. Obligatoire dès que `limite` vaut
   * `webhook`, interdite sinon — un appel authentifié par cookie n'a pas de
   * signature à vérifier, et en accepter une brouillerait la question de
   * savoir ce qui autorise quoi.
   */
  signature?: (requete: Request, corpsBrut: string) => Promise<boolean> | boolean;
  corps?: ZodType<C>;
  requete?: ZodType<Q>;
  /** Mise en cache publique. Réservée aux données non nominatives. */
  cachePublicSecondes?: number;
  traiter: (ctx: Contexte<C, Q>) => Promise<unknown>;
}

type DefinitionValide<C, Q> = Definition<C, Q> &
  ({ limite: "webhook"; signature: NonNullable<Definition<C, Q>["signature"]> } | { limite: NomRegle; signature?: never });

/**
 * Signature attendue par l'App Router. Le contexte est requis et ses
 * paramètres sont une promesse depuis Next 15 ; les routes sans segment
 * dynamique en reçoivent une qui se résout sur un objet vide.
 */
type Gestionnaire = (
  requete: Request,
  contexte: { params: Promise<Record<string, string>> },
) => Promise<Response>;

export function route<C = undefined, Q = undefined>(
  definition: DefinitionValide<C, Q>,
): Gestionnaire {
  const destinataire = PUBLIC_PAR_ACCES[definition.acces];

  return async function gestionnaire(requeteBrute, contexte) {
    /**
     * À qui parle la réponse d'échec.
     *
     * La route déclare son public, mais c'est l'appelant qui le reçoit — et
     * les deux ne coïncident pas toujours. Un candidat qui frappe une
     * adresse du back-office reçoit un refus de la part d'une route
     * « opérateur » : lui servir le code et le diagnostic parce que la
     * *route* est réservée aux opérateurs, alors que *lui* n'en est pas un,
     * retourne la règle 3 contre elle-même.
     *
     * Le public part donc au plus bas et ne monte qu'une fois l'appelant
     * reconnu : rôle suffisant pour une route back-office, signature
     * vérifiée pour un webhook. Tant que l'origine n'est pas prouvée,
     * l'appelant est quelconque et n'a droit à rien de plus qu'un écran
     * public — dire « signature_invalide » avec un service et un horodatage
     * à qui n'a pas le secret lui apprend la forme de ce qu'il faut deviner.
     */
    let destinataireEffectif: Public = "candidat";

    try {
      const params = (await contexte?.params) ?? {};

      // ── Origine ─────────────────────────────────────────────
      // Le corps brut est lu avant toute chose pour un webhook : la
      // signature porte sur les octets reçus, pas sur l'objet reparsé,
      // qui aurait perdu l'ordre des clés et les espaces.
      let corpsBrut: string | null = null;
      if (definition.limite === "webhook") {
        corpsBrut = await requeteBrute.text();
        const valide = await definition.signature(requeteBrute, corpsBrut);
        if (!valide) {
          /*
            Une signature refusée ne laisse aucune ligne en base : sans
            cette trace, « aucun webhook reçu » et « reçu mais refusé »
            se confondaient au diagnostic (S.116). Ni le corps ni les
            en-têtes : seulement le fait, et l'heure que le journal porte.
          */
          console.warn(`[webhook:${definition.nom}] signature refusée`);
          throw echec("signature_invalide");
        }
        destinataireEffectif = "operateur";
      }

      // ── Origine du navigateur ───────────────────────────────
      // Revue F2 : une requête qui modifie et vient d'une autre origine est
      // refusée avant que la session soit lue. Un webhook en est exempté :
      // son origine se prouve par la signature, pas par le navigateur.
      if (
        definition.limite !== "webhook" &&
        !origineAdmise({
          methode: requeteBrute.method,
          origine: requeteBrute.headers.get("origin"),
          secFetchSite: requeteBrute.headers.get("sec-fetch-site"),
          hote: requeteBrute.headers.get("host"),
          appUrl: process.env.APP_URL,
        })
      ) {
        throw echec("origine_refusee");
      }

      // ── Acteur ──────────────────────────────────────────────
      let acteur: Acteur | null = null;
      if (definition.acces !== "public" && definition.limite !== "webhook") {
        const magasin = await cookies();
        acteur = await lireSession(magasin.get(COOKIE_SESSION)?.value);
        if (!acteur) throw echec("authentification_requise");
        if (!ROLES_ADMIS[definition.acces].includes(acteur.role)) {
          if (definition.acces === "super_admin") {
            await refusDuSommet(definition.nom, acteur);
          }
          throw echec("droits_insuffisants");
        }
        destinataireEffectif = destinataire;
        // S.215 : un compte interne n'agit au back-office qu'avec son second
        // facteur actif. Il garde ses routes candidat — dont celle qui l'active.
        if (
          ACCES_INTERNES.has(definition.acces) &&
          exigeSecondFacteur(acteur.role as RoleDeCompte) &&
          acteur.secondFacteurActif !== true
        ) {
          throw echec("etat_incompatible", { corps: SECOND_FACTEUR_REQUIS });
        }
        if (definition.acces === "candidat_verifie" && !acteur.emailVerifie) {
          // R-5 : le refus mène à l'écran qui confirme et renvoie le code.
          throw echec("etat_incompatible", ADRESSE_NON_VERIFIEE);
        }
      } else if (definition.acces === "public" && definition.limite !== "webhook") {
        // Une route publique lit tout de même la session quand elle existe :
        // la page d'accueil montre « mes dossiers » à qui est connecté.
        // Pas un webhook : le fournisseur n'a pas de session, et son
        // origine est déjà prouvée par la signature (S.109).
        const magasin = await cookies();
        acteur = await lireSession(magasin.get(COOKIE_SESSION)?.value);
      }

      // ── Débit ───────────────────────────────────────────────
      if (definition.limite !== "webhook") {
        const entetes = await headers();
        const adresse = adresseDeLAppelant(entetes);
        const verdict = consommer(
          cleDAppel(definition.nom, acteur?.id ?? null, adresse),
          definition.limite,
        );
        if (!verdict.autorise) {
          return reponseEchec(echec("trop_de_requetes"), destinataireEffectif);
        }
      }

      // ── Entrée ──────────────────────────────────────────────
      const requete = lireRequete(definition, requeteBrute);
      const corps = await lireCorps(definition, requeteBrute, corpsBrut);

      // ── Traitement ──────────────────────────────────────────
      const resultat = await definition.traiter({
        corps,
        requete,
        params,
        acteur,
        requeteBrute,
      });

      if (resultat instanceof Response) return resultat;
      const options: OptionsReponse = definition.cachePublicSecondes
        ? { cachePublicSecondes: definition.cachePublicSecondes }
        : {};
      return json(resultat, options);
    } catch (erreur) {
      return versReponse(erreur, destinataireEffectif, definition.nom);
    }
  };
}

/**
 * Un appel aux gestes du sommet par un compte qui ne l'est pas — S.210.
 *
 * Il part au journal : un veilleur ou un candidat qui frappe la route
 * qui change les rôles n'a rien à y faire, et c'est le genre d'essai
 * qu'on veut relire. Le débit est compté **avant** l'écriture : sans
 * lui, n'importe quel compte connecté écrirait au journal autant de
 * lignes qu'il enverrait de requêtes. Au-delà, la réponse reste un refus
 * de droits, sans nouvelle ligne.
 */
async function refusDuSommet(nom: string, acteur: Acteur): Promise<void> {
  const entetes = await headers();
  const verdict = consommer(
    cleDAppel(`${nom}.refus`, acteur.id, adresseDeLAppelant(entetes)),
    "sensible",
  );
  if (!verdict.autorise) return;
  await journaliser({
    acteurId: acteur.id,
    action: "acces.refuse",
    cible: `route:${nom}`,
    motif: `Rôle ${acteur.role} insuffisant : geste réservé au super-administrateur.`,
    details: { role: acteur.role, route: nom },
  }).catch((erreur: unknown) => {
    // Le refus tient même si le journal ne répond pas : il est la réponse.
    console.warn(`[route:${nom}] refus non journalisé`, erreur);
  });
}

function lireRequete<C, Q>(definition: Definition<C, Q>, requete: Request): Q {
  if (!definition.requete) return undefined as Q;
  const brut = Object.fromEntries(new URL(requete.url).searchParams);
  const lu = definition.requete.safeParse(brut);
  if (!lu.success) throw echec("champs_invalides", { champs: parChamp(lu.error) });
  return lu.data;
}

async function lireCorps<C, Q>(
  definition: Definition<C, Q>,
  requete: Request,
  dejaLu: string | null,
): Promise<C> {
  if (!definition.corps) return undefined as C;
  let brut: unknown;
  try {
    const texte = dejaLu ?? (await requete.text());
    brut = texte.length === 0 ? undefined : JSON.parse(texte);
  } catch {
    throw echec("corps_illisible");
  }
  const lu = definition.corps.safeParse(brut);
  if (!lu.success) throw echec("champs_invalides", { champs: parChamp(lu.error) });
  return lu.data;
}

/**
 * Un message par champ, pas une liste globale.
 *
 * L'écran affiche l'erreur sous le champ concerné (bibliothèque de
 * composants, « Champs et Sélection ») : une liste en tête de page oblige à
 * retrouver soi-même lequel des huit champs est en cause.
 */
function parChamp(erreur: { issues: readonly { path: PropertyKey[]; message: string }[] }): Record<string, string> {
  const champs: Record<string, string> = {};
  for (const probleme of erreur.issues) {
    const cle = probleme.path.map(String).join(".") || "_";
    champs[cle] ??= probleme.message;
  }
  return champs;
}

/**
 * Tout ce qui n'est pas un échec du catalogue devient une indisponibilité.
 *
 * Le message d'origine ne sort jamais : une erreur Prisma cite le nom des
 * colonnes, une erreur réseau cite l'hôte interne. Ce qui est perdu pour
 * l'appelant est écrit dans le journal du serveur, où il est utile.
 */
function versReponse(erreur: unknown, destinataire: Public, nom: string): Response {
  if (erreur instanceof EchecHttp) return reponseEchec(erreur, destinataire);
  console.error(`[api:${nom}]`, erreur);
  return reponseEchec(
    echec("service_indisponible", {
      diagnostic: { service: nom, survenuA: new Date().toISOString() },
    }),
    destinataire,
  );
}
