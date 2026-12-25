import { z } from "zod";
import { getPack, RECHARGE_ANALYSES, CONSULTATION, type Devise } from "./pricing";
import { CODE_MONTEE_DOSSIER } from "./montee";
import { estFige, type EtatStocke } from "@/domain/dossiers/etat";

/**
 * Ce qui s'achète, et comment cela se nomme d'un bout à l'autre.
 *
 * ── Ce qui n'allait pas ─────────────────────────────────────────────
 *
 * Le récapitulatif recevait `{ code, libelle, prix }` — trois chaînes
 * sans catégorie. Il la redevinait au moment d'envoyer, sur le code :
 *
 *     achat.code === "recharge" ? { type: "recharge" } : { type: "pack", code }
 *
 * Une consultation tombait donc dans la branche des packs. L'écran
 * affichait « Consultation de 45 minutes » et son prix, correctement, et
 * sérialisait `{ type: "pack", code: "consultation" }`. Rien ne s'en
 * plaignait : le serveur acceptait un pack nommé `consultation`,
 * enregistrait ce code, et `getPack("consultation")` ne rendant rien,
 * n'ouvrait aucun droit. Le montant partait, l'achat n'existait pas.
 *
 * Ce n'était pas une faute d'inattention : le type ne permettait pas de
 * mieux faire. `code: string` autorise toutes les catégories et n'en
 * décrit aucune, et la troisième est arrivée sans que rien n'oblige à
 * relire la conversion.
 *
 * ── Ce qui le remplace ──────────────────────────────────────────────
 *
 * Une union discriminée, portée par le domaine et partagée : l'écran, la
 * route et la couche d'accès nomment la même chose du même mot. La
 * catégorie ne se redevine plus, elle se transporte.
 *
 * Chaque fonction qui la traverse le fait par un `switch` exhaustif —
 * `jamais: never` en fin de liste. Une quatrième catégorie ne se
 * compilera pas tant qu'on n'aura pas dit, un par un : ce qu'elle coûte,
 * sous quel code elle s'enregistre, et si le récapitulatif peut l'ouvrir.
 * C'est la question qui n'a pas été posée pour la consultation.
 *
 * Module pur : aucune dépendance à Prisma, Next ou au réseau.
 */
export type Achat =
  | { type: "pack"; code: string }
  | { type: "recharge" }
  | { type: "consultation" }
  /**
   * Le passage d'Essentiel à Dossier sur un même dossier — S.88. Il ne
   * porte rien d'autre que sa catégorie : l'achat Essentiel d'origine et
   * le montant se retrouvent côté serveur, jamais reçus du navigateur.
   */
  | { type: "montee" };

export type CategorieDAchat = Achat["type"];

/**
 * Le corps que la route accepte — et rien d'autre.
 *
 * Il vit ici plutôt que dans la route pour que les deux extrémités
 * dérivent du même type : `z.infer` de ce schéma **est** `Achat`, et la
 * route le vérifie en confiant le résultat de l'analyse à une fonction
 * qui attend un `Achat`, sans conversion forcée. Un schéma qui
 * divergerait de l'union ne compilerait plus.
 */
export const schemaAchat = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pack"), code: z.string().min(1) }),
  z.object({ type: z.literal("recharge") }),
  z.object({ type: z.literal("consultation") }),
  z.object({ type: z.literal("montee") }),
]) satisfies z.ZodType<Achat>;

/**
 * Ce qui part sur le fil.
 *
 * On pourrait croire un `{ ...achat }` suffisant, puisque l'union a déjà
 * la forme attendue. Il ne l'est pas : le jour où une catégorie porte un
 * champ de plus — un libellé, un volume, un identifiant de créneau —, la
 * copie l'emporterait sans que personne l'ait voulu. Ici, ce qui n'est
 * pas écrit ne part pas.
 */
export function corpsDAchat(achat: Achat): Achat {
  switch (achat.type) {
    case "pack":
      return { type: "pack", code: achat.code };
    case "recharge":
      return { type: "recharge" };
    case "consultation":
      return { type: "consultation" };
    case "montee":
      return { type: "montee" };
    default: {
      const jamais: never = achat;
      throw new Error(`Achat non sérialisable : ${JSON.stringify(jamais)}`);
    }
  }
}

/**
 * Le paramètre `achat` d'une adresse, relu en catégorie.
 *
 * Un code inconnu rend `null` plutôt qu'un achat à zéro : c'est une
 * adresse fabriquée, et l'écran ne doit rien proposer de payer.
 */
export function achatDuParametre(parametre: string): Achat | null {
  if (parametre === "recharge") return { type: "recharge" };
  if (parametre === "consultation") return { type: "consultation" };
  if (parametre === CODE_MONTEE_DOSSIER) return { type: "montee" };
  return getPack(parametre) ? { type: "pack", code: parametre } : null;
}

export interface Tarif {
  libelle: string;
  prix: Record<Devise, number>;
}

/**
 * Le tarif d'un achat, pris sur la grille et jamais recopié.
 *
 * Le récapitulatif l'affiche, le serveur le recalcule à la création : les
 * deux passent par ici, si bien qu'un montant affiché est le montant
 * enregistré, ou rien ne s'ouvre.
 *
 * Rend `null` pour un code de pack absent de la grille, et pour la montée
 * en gamme : son prix n'est pas sur la grille, il dépend de ce que l'achat
 * Essentiel d'origine a réellement coûté (`prixDeLaMontee`), et seul le
 * serveur connaît cet achat.
 */
export function tarifDe(achat: Achat): Tarif | null {
  switch (achat.type) {
    case "pack": {
      const pack = getPack(achat.code);
      return pack ? { libelle: pack.libelle, prix: pack.prix } : null;
    }
    case "recharge":
      return { libelle: RECHARGE_ANALYSES.libelle, prix: RECHARGE_ANALYSES.prix };
    case "consultation":
      return { libelle: CONSULTATION.libelle, prix: CONSULTATION.prix };
    case "montee":
      return null;
    default: {
      const jamais: never = achat;
      throw new Error(`Achat sans tarif : ${JSON.stringify(jamais)}`);
    }
  }
}

/**
 * Le code écrit dans `Transaction.packCode`.
 *
 * La colonne porte historiquement le code du pack ; les compléments y
 * inscrivent leur catégorie. Ce n'est pas élégant, c'est ce que la base
 * contient depuis l'origine — et ce que la relecture doit savoir défaire,
 * d'où `achatDepuisLeCode` juste en dessous. Les deux vivent côte à côte
 * pour qu'on ne puisse pas en changer une sans voir l'autre.
 */
export function codeEnregistre(achat: Achat): string {
  switch (achat.type) {
    case "pack":
      return achat.code;
    case "recharge":
      return "recharge";
    case "consultation":
      return "consultation";
    case "montee":
      return CODE_MONTEE_DOSSIER;
    default: {
      const jamais: never = achat;
      throw new Error(`Achat sans code : ${JSON.stringify(jamais)}`);
    }
  }
}

/**
 * Les catégories dont le code est le nom, et qui ne sont donc pas des
 * packs. Elles vivent ici parce que `codeEnregistre` juste au-dessus les
 * écrit, et qu'une requête qui cherche « tout ce qui n'est pas un pack »
 * doit lire cette liste plutôt qu'en tenir une seconde.
 */
const SANS_CODE_PROPRE = {
  recharge: { type: "recharge" },
  consultation: { type: "consultation" },
  [CODE_MONTEE_DOSSIER]: { type: "montee" },
} as const satisfies Record<string, Achat>;

export const CODES_HORS_PACK: readonly string[] = Object.keys(SANS_CODE_PROPRE);

/**
 * La relecture de `Transaction.packCode`.
 *
 * ── Une catégorie relue comme si un inconnu l'avait fournie ─────────
 *
 * Cette fonction déléguait à `achatDuParametre`, qui lit **un paramètre
 * d'adresse** : une chaîne qu'un visiteur peut fabriquer, et dont un code
 * de pack absent de la grille ne doit rien ouvrir. Appliquée à un code
 * que `codeEnregistre` a écrit, la même règle rend `null` pour un pack
 * simplement **retiré de l'offre** — et les lecteurs se sont mis à
 * compenser, chacun à sa façon :
 *
 *     achatDepuisLeCode("essentiel_2025") = null
 *       Attente.tsx   : « pack »     (par un `?? { type: "pack" }`)
 *       confirme/page : « pack »     (le même `??`)
 *       Echec.tsx     : « inconnue » (pas de repli — et donc aucun lien
 *                                     de reprise proposé)
 *     tunnelDuPaiement : « pack »    (par `notIn: ["recharge",
 *                                     "consultation"]`, la liste
 *                                     complémentaire écrite à la main)
 *
 * Quatre lecteurs du même code, trois réponses. C'est le défaut que ce
 * module a été écrit pour clore — « le récapitulatif la redevinait au
 * moment d'envoyer, sur le code » — réapparu de l'autre côté de la base.
 *
 * ── Deux questions, et une seule était posée ────────────────────────
 *
 * **De quelle catégorie est cet achat ?** La réponse est toujours
 * connue : c'est `codeEnregistre` qui a écrit ce code, et il n'écrit que
 * trois formes. Un pack retiré reste un pack.
 *
 * **Peut-on le racheter ?** Non, s'il n'est plus à la grille — mais cela
 * se demande à `tarifDe`, qui rend `null` pour un pack sans prix, et non
 * à la catégorie.
 *
 * Les confondre faisait perdre au candidat le bouton qui le ramène au
 * paiement, sur l'écran où il en a le plus besoin.
 */
export function achatDepuisLeCode(code: string): Achat {
  return SANS_CODE_PROPRE[code as keyof typeof SANS_CODE_PROPRE] ?? { type: "pack", code };
}

/**
 * Les achats que le récapitulatif ($-02) a le droit d'ouvrir.
 *
 * ── Pourquoi une consultation n'en est pas ──────────────────────────
 *
 * Depuis l'arbitrage du 21/09/2026, une consultation payée confirme un
 * créneau **tenu** : la notification signée retrouve le rendez-vous par
 * `Appointment.transactionId`, le passe à `RESERVE` et ouvre l'accès du
 * consultant. Une transaction de consultation ouverte hors de T-05 ne
 * cite aucun rendez-vous — la notification ne trouverait rien à
 * confirmer, et le candidat aurait payé une consultation abstraite : pas
 * d'horaire, pas de consultant, rien à tenir.
 *
 * Le récapitulatif ne sait pas tenir un créneau, et ce n'est pas son
 * office. La consultation se paie donc là où l'horaire existe.
 *
 * Le `switch` est exhaustif à dessein : la question « cet achat
 * a-t-il besoin de quelque chose que le récapitulatif ne fournit pas ? »
 * doit se poser pour chaque catégorie ajoutée, plutôt que de se répondre
 * toute seule par un `true` par défaut.
 */
export function ouvrableDepuisLeRecapitulatif(achat: Achat): boolean {
  switch (achat.type) {
    case "pack":
      return true;
    case "recharge":
      return true;
    case "consultation":
      return false;
    /*
      La montée se paie depuis le récapitulatif comme un pack, mais le
      montant n'y vient pas de la grille : la page le demande au serveur,
      qui retrouve l'achat Essentiel et refuse s'il ne convient pas.
    */
    case "montee":
      return true;
    default: {
      const jamais: never = achat;
      throw new Error(`Achat non arbitré : ${JSON.stringify(jamais)}`);
    }
  }
}

/**
 * Ce qu'un dossier figé n'achète plus — R-14, revue du 21/12/2026.
 *
 * Un dossier déposé ou clôturé n'accepte plus de pièce (INV-3, DOC-11
 * §2.1). Un pack, une recharge ou un passage à Dossier achetés dessus
 * créditent des analyses que rien ne peut plus consommer : le tunnel
 * s'ouvrait pourtant, et le candidat payait. Rend la raison à dire, ou
 * `null` quand l'achat reste ouvert.
 *
 * La consultation n'est pas concernée : elle ne crédite aucune analyse, et
 * se paie là où son créneau se tient.
 *
 * Le `switch` est exhaustif à dessein : une catégorie ajoutée doit dire
 * si elle a besoin d'un dossier ouvert.
 */
export function refusDAchatSurDossier(achat: Achat, etat: EtatStocke): string | null {
  switch (achat.type) {
    case "consultation":
      return null;
    case "pack":
    case "recharge":
    case "montee":
      break;
    default: {
      const jamais: never = achat;
      throw new Error(`Achat sans règle sur un dossier figé : ${JSON.stringify(jamais)}`);
    }
  }
  if (!estFige(etat)) return null;
  return etat === "SOUMIS"
    ? "Ce dossier est déposé : il n'accepte plus de pièce, donc plus d'analyse. Des analyses achetées maintenant ne pourraient pas servir. Pour une autre démarche, ouvre un nouveau dossier : c'est sur lui que l'achat se fait."
    : "Ce dossier est clôturé : il n'accepte plus de pièce, donc plus d'analyse. Des analyses achetées maintenant ne pourraient pas servir. Pour une autre démarche, ouvre un nouveau dossier : c'est sur lui que l'achat se fait.";
}

/**
 * L'adresse où revenir après une reconnexion depuis le récapitulatif —
 * revue du 21/12/2026, mineur, S.250.
 *
 * La suite ne portait que le dossier : le candidat reconnecté arrivait sur
 * `/paiement/recapitulatif?dossier=…`, que la page rend introuvable faute
 * d'achat. Elle porte ce que l'adresse d'origine portait, et rien d'autre.
 */
export function suiteDuRecapitulatif(parametres: {
  dossier?: string;
  achat?: string;
  devise?: string;
}): string {
  const base = "/paiement/recapitulatif";
  if (!parametres.dossier) return base;
  const requete = new URLSearchParams({ dossier: parametres.dossier });
  if (parametres.achat) requete.set("achat", parametres.achat);
  if (parametres.devise === "EUR" || parametres.devise === "XOF") {
    requete.set("devise", parametres.devise);
  }
  return `${base}?${requete.toString()}`;
}
