import { db } from "@/lib/db";
import { echec, EchecHttp } from "@/server/http/echecs";
import { journaliser } from "@/server/acces/journal";
import { couvre } from "@/domain/comptes/hierarchie";
import {
  jourUtc,
  motifDeLaPublicationProgrammee,
  programmationDue,
  verifierLaDate,
} from "@/domain/rules/programmation";
import { controlerLaPublication, publierLaRegle, type Publicateur } from "./publication";

/**
 * Publication programmée — S.227, WF-14 §5, C-13.
 *
 * ── Trois gestes ────────────────────────────────────────────────────────
 *
 * 1. **Programmer** (B-02, administrateur). Les contrôles de la publication
 *    sont opposés tout de suite — source, schéma, vocabulaire,
 *    terminabilité, second opérateur — et la date est vérifiée par le
 *    domaine. Rien n'est publié : le brouillon reçoit le jour, l'auteur et
 *    le motif.
 * 2. **Annuler** (B-02, administrateur). La programmation est levée, le
 *    brouillon reste.
 * 3. **Publier le jour dit** (worker, passe horaire). La passe publie par
 *    `publierLaRegle`, au nom de qui a programmé : les mêmes contrôles,
 *    rejoués, la même transaction, le même journal, la même divergence.
 *
 * ── Ce que la programmation fige, et ce qu'elle ne fige pas ─────────────
 *
 * L'administrateur a validé un contenu. Toute écriture dans le brouillon
 * lève donc la programmation (`server/regles/edition.ts`) : la passe ne
 * publiera jamais un texte que personne n'a relu après sa dernière
 * modification. Un relevé « À jour » ne touche pas au contenu ; il peut en
 * revanche faire de l'administrateur le rédacteur — la passe le refuse
 * alors le jour dit, comme le clic l'aurait refusé, et le journal le dit.
 *
 * ── Ce qui se passe quand le jour dit échoue ────────────────────────────
 *
 * Un refus de la publication (un échec métier) lève la programmation et
 * s'inscrit au journal : le rejouer chaque heure n'y changerait rien, et
 * l'alerte C-13 de B-01 réapparaît d'elle-même. Une panne (base, réseau)
 * laisse la programmation en place : la passe suivante la reprend. La
 * publication et la levée tiennent dans la même écriture, donc une passe
 * interrompue ne publie pas à moitié.
 */

export interface Programmation {
  programmee: string;
  le: string;
  version: number;
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

export async function programmerLaPublication(
  regleId: string,
  publicateur: Publicateur,
  motif: string,
  le: string,
  maintenant: Date = new Date(),
): Promise<Programmation> {
  const regle = await db.visaRule.findUnique({ where: { id: regleId } });
  if (!regle) throw echec("introuvable");

  if (regle.status !== "DRAFT" || regle.publishedAt !== null) {
    throw echec("etat_incompatible", {
      corps:
        "Seul un brouillon qui n'a jamais été publié se programme. Ouvre la version suivante depuis la fiche, puis programme-la.",
    });
  }

  const date = verifierLaDate(le, jourUtc(maintenant), iso(regle.nextReviewAt));
  if (!date.ok) throw echec("champs_invalides", { champs: { le: date.message } });

  await controlerLaPublication(regle, publicateur, maintenant);

  /*
    Écriture conditionnée à l'état lu : un autre administrateur a pu
    publier ce brouillon entre la lecture et ici. Une programmation
    existante est remplacée — c'est le geste de qui change la date.
  */
  const ecrit = await db.visaRule.updateMany({
    where: { id: regle.id, status: "DRAFT", publishedAt: null },
    data: {
      publicationPrevueLe: new Date(`${date.le}T00:00:00Z`),
      publicationPrevueParId: publicateur.id,
      publicationPrevueMotif: motif,
    },
  });
  if (ecrit.count === 0) {
    throw echec("etat_incompatible", {
      corps: "Ce brouillon vient d'être publié ou remplacé. Recharge la fiche.",
    });
  }

  await journaliser({
    acteurId: publicateur.id,
    action: "regle.publication.programmee",
    cible: `visaRule:${regle.id}`,
    motif,
    details: {
      pays: regle.countryCode,
      type: regle.visaType,
      version: regle.version,
      le: date.le,
      redigeePar: regle.verifiedBy,
    },
  });

  return { programmee: regle.id, le: date.le, version: regle.version };
}

export async function annulerLaProgrammation(
  regleId: string,
  acteur: Publicateur,
): Promise<{ annulee: string }> {
  const regle = await db.visaRule.findUnique({ where: { id: regleId } });
  if (!regle) throw echec("introuvable");
  if (regle.publicationPrevueLe === null) {
    throw echec("etat_incompatible", {
      corps: "Aucune publication n'est programmée sur cette version. Recharge la fiche.",
    });
  }
  const ecrit = await db.visaRule.updateMany({
    where: { id: regle.id, publicationPrevueLe: regle.publicationPrevueLe },
    data: { publicationPrevueLe: null, publicationPrevueParId: null, publicationPrevueMotif: null },
  });
  if (ecrit.count === 0) {
    throw echec("etat_incompatible", {
      corps: "Cette programmation vient d'être publiée ou modifiée. Recharge la fiche.",
    });
  }
  await journaliser({
    acteurId: acteur.id,
    action: "regle.publication.programmation_annulee",
    cible: `visaRule:${regle.id}`,
    motif: `Programmation du ${iso(regle.publicationPrevueLe)} annulée`,
    details: { pays: regle.countryCode, type: regle.visaType, version: regle.version },
  });
  return { annulee: regle.id };
}

export interface BilanDesProgrammations {
  dues: number;
  publiees: string[];
  refusees: string[];
  /** Pannes : la programmation reste, la passe suivante la reprend. */
  incidents: string[];
}

/** La passe horaire du worker. */
export async function publierLesProgrammations(
  maintenant: Date = new Date(),
): Promise<BilanDesProgrammations> {
  const jour = jourUtc(maintenant);
  const dues = await db.visaRule.findMany({
    where: {
      status: "DRAFT",
      publishedAt: null,
      publicationPrevueLe: { lte: new Date(`${jour}T00:00:00Z`) },
    },
    orderBy: { publicationPrevueLe: "asc" },
  });

  const bilan: BilanDesProgrammations = {
    dues: dues.length,
    publiees: [],
    refusees: [],
    incidents: [],
  };

  for (const regle of dues) {
    const le = iso(regle.publicationPrevueLe!);
    if (!programmationDue(le, jour)) continue;
    const parId = regle.publicationPrevueParId!;
    const motif = regle.publicationPrevueMotif!;
    try {
      const auteur = await db.user.findUnique({
        where: { id: parId },
        select: { id: true, email: true, role: true, suspendedAt: true },
      });
      if (!auteur || auteur.suspendedAt !== null || !couvre(auteur.role, "ADMIN")) {
        throw echec("etat_incompatible", {
          corps:
            "Le compte qui a programmé cette publication n'est plus un administrateur actif. Un administrateur doit la reprogrammer ou la publier.",
        });
      }
      await publierLaRegle(
        regle.id,
        { id: auteur.id, email: auteur.email },
        motifDeLaPublicationProgrammee(le, motif),
        maintenant,
      );
      bilan.publiees.push(regle.id);
    } catch (erreur) {
      if (!(erreur instanceof EchecHttp)) {
        bilan.incidents.push(
          `${regle.id} : ${erreur instanceof Error ? erreur.message : String(erreur)}`,
        );
        continue;
      }
      /*
        Un refus métier : la lever, et le dire. Conditionnée à la date lue,
        pour ne pas effacer une programmation qu'un administrateur vient de
        poser à nouveau.
      */
      const raison = erreur.echec.corps;
      /*
        La levée et sa ligne tiennent ensemble, et leur échec ne sort pas
        de la boucle — S.250. Un journal qui lâchait ici interrompait la
        passe : les programmations suivantes n'étaient pas publiées ce
        jour-là, et celle-ci restait levée sans que rien ne dise pourquoi.
        En cas d'échec, rien n'est levé : la passe suivante la retrouve.
      */
      try {
        await db.$transaction(async (tx) => {
          await tx.visaRule.updateMany({
            where: { id: regle.id, publicationPrevueLe: regle.publicationPrevueLe },
            data: {
              publicationPrevueLe: null,
              publicationPrevueParId: null,
              publicationPrevueMotif: null,
            },
          });
          await journaliser(
            {
              acteurId: parId,
              action: "regle.publication.programmation_refusee",
              cible: `visaRule:${regle.id}`,
              motif: `Publication programmée au ${le} non faite : ${raison}`,
              details: {
                pays: regle.countryCode,
                type: regle.visaType,
                version: regle.version,
                motifProgramme: motif,
              },
            },
            tx,
          );
        });
        bilan.refusees.push(regle.id);
      } catch (panne) {
        bilan.incidents.push(
          `${regle.id} : refus non consigné (${panne instanceof Error ? panne.message : String(panne)})`,
        );
      }
    }
  }

  return bilan;
}
