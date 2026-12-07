/**
 * Les noms des secrets des fournisseurs de paiement, en un seul endroit.
 *
 * ── Ce qui divergeait ────────────────────────────────────────────────
 *
 * `.env.example` portait `FEDAPAY_SECRET_KEY` et `STRIPE_SECRET_KEY` ; le
 * code demandait `FEDAPAY_API_KEY` et `STRIPE_API_KEY`. Personne ne lisait
 * les premières, personne ne renseignait les secondes : un exploitant qui
 * remplissait consciencieusement le fichier d'exemple obtenait une
 * installation que le registre des dépendances déclarait non configurée,
 * sans que rien ne dise laquelle des deux graphies était la bonne.
 *
 * ── La nomenclature ──────────────────────────────────────────────────
 *
 * `<FOURNISSEUR>_<USAGE>`, et l'usage distingue le **sens** de l'appel,
 * parce que c'est ce qui change tout en exploitation :
 *
 * | Suffixe | Sens | Ce que c'est |
 * |---|---|---|
 * | `_API_KEY` | sortant | la clé serveur avec laquelle **nous** appelons le fournisseur : création, consultation, remboursement |
 * | `_WEBHOOK_SECRET` | entrant | le secret avec lequel **il** signe ce qu'il nous envoie, et dont la vérification fait foi (RG-05.1) |
 * | `_ENVIRONMENT` | ni l'un ni l'autre | l'espace visé, `sandbox` ou `live` — ce n'est pas un secret |
 *
 * `_SECRET_KEY` disait « secret » sans dire dans quel sens, alors que
 * `_WEBHOOK_SECRET` en est un aussi. Une clé sortante et un secret entrant
 * ne se révoquent pas au même endroit et ne fuient pas de la même façon :
 * les confondre sur un incident coûte des minutes qu'on n'a pas.
 *
 * Une clé `_API_KEY` ne doit jamais atteindre le navigateur. Le seul code
 * qui la lira est un adaptateur serveur ; aucun composant client ne la
 * référence, et l'absence de préfixe `NEXT_PUBLIC_` le garantit.
 *
 * ── Aucune valeur de secret n'est jamais journalisée ─────────────────
 *
 * Ce module nomme des variables, il n'en lit la valeur que pour la
 * recopier. Les avertissements qu'il émet portent des **noms**, jamais des
 * valeurs, ni même une empreinte ou une longueur : un journal de serveur
 * se recopie dans un ticket, et un ticket se partage.
 */

import { fournisseursDeclares, type FournisseurDePaiement } from "@/domain/payments/rail";

/** Ce dont chaque fournisseur a besoin, par usage. */
export const CLES = {
  FEDAPAY: {
    apiKey: "FEDAPAY_API_KEY",
    webhook: "FEDAPAY_WEBHOOK_SECRET",
    environnement: "FEDAPAY_ENVIRONMENT",
  },
  STRIPE: {
    apiKey: "STRIPE_API_KEY",
    webhook: "STRIPE_WEBHOOK_SECRET",
  },
} as const;

/**
 * Les fournisseurs ouverts, déclarés par l'exploitant — 03/10/2026.
 * Voir `fournisseursDeclares` : absente, la déclaration vaut les deux.
 */
export const CLE_FOURNISSEURS = "PAIEMENT_FOURNISSEURS";

/** Les clés d'un fournisseur, par usage. */
export const clesDe = (fournisseur: FournisseurDePaiement) => CLES[fournisseur];

/** Les clés sortantes, celles sans lesquelles aucune demande ne part. */
export const CLES_SORTANTES: readonly string[] = [CLES.FEDAPAY.apiKey, CLES.STRIPE.apiKey];

/** Les secrets entrants, ceux qui font foi sur une notification. */
export const SECRETS_ENTRANTS: readonly string[] = [CLES.FEDAPAY.webhook, CLES.STRIPE.webhook];

/**
 * Les anciens noms, retirés — S.231, 06/12/2026.
 *
 * Ils ont été lus et repliés sur `*_API_KEY` du 03/10 au 06/12/2026, avec
 * un avertissement daté. Le retrait était annoncé pour le 31/12 ; il a été
 * avancé quand l'exploitant a relevé sur le VPS que `.env.app` ne portait
 * plus que les nouveaux noms et qu'aucun processus n'avait averti depuis
 * soixante-douze heures.
 *
 * Ils ne sont plus **lus** : un rail renseigné sous l'ancien nom est non
 * configuré, comme si rien n'était renseigné. Ils restent **nommés** ici
 * pour une seule raison : un fichier d'environnement restauré d'une vieille
 * sauvegarde doit dire quoi renommer, au lieu de laisser l'exploitant
 * chercher pourquoi le paiement est fermé.
 */
export const NOMS_RETIRES: Readonly<Record<string, string>> = {
  FEDAPAY_SECRET_KEY: CLES.FEDAPAY.apiKey,
  STRIPE_SECRET_KEY: CLES.STRIPE.apiKey,
};

/**
 * Les fournisseurs ouverts sur cet environnement.
 *
 * Un nom inconnu (`fedapy`) est signalé — par son nom, ce n'est pas un
 * secret — et ignoré. Si plus aucun nom n'est reconnu, la déclaration
 * vaut les deux rails : l'état de service dira alors ce qui manque, au
 * lieu qu'une faute de frappe ferme tout le paiement.
 */
export function fournisseursActifs(
  environnement: Readonly<Record<string, string | undefined>> = process.env,
): readonly FournisseurDePaiement[] {
  const { fournisseurs, inconnus } = fournisseursDeclares(environnement[CLE_FOURNISSEURS]);
  for (const nom of inconnus) {
    if (deja.has(`fournisseur:${nom}`)) continue;
    deja.add(`fournisseur:${nom}`);
    console.warn(
      `[config] ${CLE_FOURNISSEURS} : fournisseur inconnu « ${nom} », ignoré. ` +
        `Valeurs reconnues : FEDAPAY, STRIPE.`,
    );
  }
  return fournisseurs;
}

/**
 * Le fournisseur encaisse-t-il pour de vrai ? — 03/10/2026.
 *
 * FedaPay : `FEDAPAY_ENVIRONMENT=live` (le bac à sable est l'espace par
 * défaut). Stripe : une clé `sk_live_` ou `rk_live_`. Sert à refuser
 * l'encaissement réel tant que les conditions de vente ne sont pas
 * publiées, sans fermer les essais.
 */
export function espaceReel(
  fournisseur: FournisseurDePaiement,
  environnement: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const lu = environnementNormalise(environnement);
  if (fournisseur === "FEDAPAY") {
    return (lu[CLES.FEDAPAY.environnement] ?? "").trim().toLowerCase() === "live";
  }
  return /^(sk|rk)_live_/u.test((lu[CLES.STRIPE.apiKey] ?? "").trim());
}

/** Une fois par nom et par processus : un avertissement répété ne se lit plus. */
const deja = new Set<string>();

/** Pour les tests, qui ont besoin de revoir l'avertissement. */
export const oublierLesAvertissements = (): void => deja.clear();

const renseignee = (valeur: string | undefined): boolean => (valeur ?? "").trim().length > 0;

/**
 * L'environnement tel que le paiement le lit — S.231.
 *
 * Plus aucun repli : la nomenclature `*_API_KEY` est la seule lue, et tout
 * ce qui est en aval — le registre des dépendances, les adaptateurs, l'état
 * de service — passe par ici, donc ne peut pas en diverger.
 *
 * Un ancien nom encore renseigné n'est pas lu ; il est **signalé**, une
 * fois par processus, par son nom et celui qui le remplace. Jamais par sa
 * valeur.
 */
export function environnementNormalise(
  source: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string | undefined> {
  for (const [retire, nouveau] of Object.entries(NOMS_RETIRES)) {
    if (!renseignee(source[retire]) || deja.has(retire)) continue;
    deja.add(retire);
    console.warn(
      `[config] ${retire} n'est plus lue depuis le 06/12/2026 : renommer en ${nouveau}` +
        (renseignee(source[nouveau]) ? " (déjà renseignée : supprimer l'ancien nom)." : ", sinon ce rail reste non configuré."),
    );
  }
  return { ...source };
}
