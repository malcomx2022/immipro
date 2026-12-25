import { causeDeLIncident } from "./incident";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { decalerDeMois } from "@/domain/format/mois";
import { miseEnEtat } from "@/domain/dossiers/etat";
import { etatApresPurge } from "@/domain/dossiers/conservation";
import { listerLaZone, supprimerDansLaZone, supprimerPartout } from "@/lib/storage";
import { prefixeDuDossier } from "@/domain/exploitation/purge-stockage";
import { journaliser } from "@/server/acces/journal";
import { CONSERVATION_MOIS } from "@/domain/notifications/alerte";
import { CONSERVATION_ANNEES } from "@/domain/backoffice/audit";
import { ecartOuvert } from "@/domain/backoffice/ecart";
import {
  CONSERVATION_MOTIF_JOURS,
  motifEffacable,
  type EtatDuLitige,
} from "@/domain/paiement/conservation";

/**
 * Purge des pièces — INV-5, RG-10.1.
 *
 * « La purge est automatique et indépendante de toute action du candidat. »
 * Elle est donc ici, dans un job, et nulle part ailleurs : aucune route ne
 * supprime de contenu, y compris à la clôture — la clôture se contente
 * d'annoncer la date.
 *
 * Ce qui part et ce qui reste n'est pas la même chose. Le contenu part :
 * l'objet dans le stockage, le texte d'une pièce rédigée. Les métadonnées
 * restent — type, verdict, horodatage — parce qu'elles prouvent que la
 * vérification a eu lieu, sans porter la moindre donnée personnelle.
 *
 * Le contenu ne tient pas dans le seul fichier, et la première version de
 * cette purge l'oubliait : l'analyse garde les champs lus dans la pièce
 * (`fields` : un nom, un numéro de passeport, une date de naissance), son
 * message les cite (« ton passeport expire le 12 avril 2027 »), la relecture
 * critique garde les deux valeurs qui divergeaient, et l'entretien garde les
 * réponses écrites par le candidat. Supprimer le fichier en laissant tout
 * cela n'est pas une purge. `effacerLesDerives` les emporte avec lui.
 *
 * L'échec de suppression d'un objet ne fait pas échouer le lot : s'arrêter
 * au premier laisserait tous les suivants en place. Mais il n'efface pas
 * la version pour autant — voir plus bas.
 *
 * ── Ce qu'un échec de suppression produisait (22/09/2026) ───────────
 *
 * Le `catch` portait « objet déjà absent : c'est l'état visé ». Deux
 * choses fausses dans cette phrase.
 *
 * D'abord, un objet absent **ne lève pas** : `DELETE` sur une clé
 * inconnue rend 204 chez S3 comme chez MinIO. Le cas que ce `catch`
 * prétendait couvrir n'y passait jamais.
 *
 * Ensuite, ce qui y passait était l'inverse : une panne réelle — un 500,
 * une coupure, un refus d'authentification. Elle était comptée
 * « manquant », la version marquée purgée, et **`objectKey` effacée**.
 * Le fichier restait donc dans le stockage, la base affirmait qu'il
 * était parti, et plus aucune clé ne permettait de le retrouver. INV-5
 * violé, sans le moindre signal.
 *
 * Pire : `acheverLaSuppression` (RG-10.4) prévoyait le cas — « une pièce
 * n'a pas pu partir, on n'anonymise pas, anonymiser ici rendrait le
 * fichier orphelin et introuvable ». Le chemin était **mort**, puisque
 * le dossier se déclarait purgé quoi qu'il arrive. Le compte était
 * anonymisé par-dessus le fichier survivant.
 *
 * Une version dont l'objet résiste n'est donc plus purgée : sa clé
 * reste, le document garde son état, le dossier reste échu, et la passe
 * du lendemain réessaie. C'est ce que `purgeDueAt` permet, et la purge
 * est idempotente par construction.
 */
export interface Bilan {
  dossiers: number;
  versions: number;
  objetsSupprimes: number;
  /**
   * Les objets que le stockage a refusé de supprimer. Anciennement
   * `objetsManquants`, ce qui décrivait un cas qui ne passe pas par là :
   * une clé absente est un succès, pas une erreur.
   */
  objetsEnEchec: number;
  /** Dossiers laissés échus parce qu'au moins un objet a résisté. */
  dossiersIncomplets: number;
  /**
   * Les objets sans version supprimés sous le préfixe d'un dossier purgé :
   * dépôts jamais confirmés, doubles de promotion — S.152 (E4, étape 3).
   */
  objetsSousLePrefixe: number;
  /**
   * Les objets du préfixe qu'une version vivante d'**un autre** dossier
   * désigne encore (clés d'avant M1). Gardés, et le dossier reste échu :
   * un doute bloque la purge jusqu'à décision.
   */
  objetsReserves: number;
  /**
   * Les dossiers dont l'écriture en base a échoué — S.251. Nommés, avec la
   * cause : le dossier reste échu, la passe suivante le reprend, et les
   * autres dossiers de la passe ont été traités.
   */
  incidents: string[];
}

/**
 * Le préfixe d'un dossier, vidé dans les deux zones — S.152, E4 étape 3.
 *
 * La purge part des versions : un objet qu'aucune version ne désigne — un
 * dépôt présigné jamais confirmé, le double d'une promotion interrompue —
 * survivait au dossier, sans plus rien en base pour le retrouver. Passé
 * les versions, le préfixe `dossiers/<dossier>/` est donc listé et vidé.
 *
 * Une exception, et elle vient de M1 : avant S.126, la confirmation
 * acceptait la clé d'un autre dossier. Une version vivante ailleurs peut
 * donc désigner un objet d'ici. Il n'est pas supprimé — un doute bloque
 * la purge jusqu'à décision (diagnostic S.149, constat M1) — et il est
 * compté, pour que le dossier reste échu et que le journal le dise.
 */
async function viderLePrefixe(
  applicationId: string,
): Promise<{ supprimes: number; reserves: number }> {
  const prefixe = prefixeDuDossier(applicationId);
  const reservees = new Set(
    (
      await db.documentVersion.findMany({
        where: {
          objectKey: { startsWith: prefixe },
          purgedAt: null,
          document: { applicationId: { not: applicationId } },
        },
        select: { objectKey: true },
      })
    ).map((v) => v.objectKey!),
  );
  let supprimes = 0;
  let reserves = 0;
  for (const zone of ["CONFIANCE", "QUARANTAINE"] as const) {
    for await (const objet of listerLaZone(zone, prefixe)) {
      if (reservees.has(objet.cle)) {
        reserves += 1;
        continue;
      }
      await supprimerDansLaZone(zone, objet.cle);
      supprimes += 1;
    }
  }
  return { supprimes, reserves };
}

/**
 * Ce que l'analyse dit de la pièce une fois la pièce partie.
 *
 * `title` et `body` ne peuvent pas être nuls — l'écran afficherait un vide
 * sans explication, et DOC-12 §16 demande de dire pourquoi rien n'est
 * montré. Ils portent donc une phrase fixe, qui ne cite plus rien.
 */
export const ANALYSE_PURGEE_TITRE = "Analyse supprimée avec la pièce";
export const ANALYSE_PURGEE_CORPS =
  "Le détail de cette analyse a été supprimé en même temps que la pièce. Le verdict et sa date sont conservés.";

/**
 * Les copies du contenu, disséminées hors du fichier.
 *
 * Elles sont faciles à oublier parce qu'aucune ne s'appelle « pièce » :
 * l'analyse porte les champs lus et les cite dans son message, la relecture
 * critique porte les deux valeurs qui divergeaient, l'entretien porte les
 * réponses du candidat. Chacune est une donnée personnelle, et INV-5 ne
 * distingue pas l'original de la copie.
 *
 * Ce qui reste : le verdict, le genre de remarque, les horodatages, les
 * compteurs de jetons. Ce sont eux qui prouvent que la vérification a eu
 * lieu, et ils ne nomment personne.
 */
export function effacerLesDerives(versionIds: string[], documentIds: string[]) {
  return [
    db.documentAnalysis.updateMany({
      where: { versionId: { in: versionIds } },
      data: {
        fields: Prisma.DbNull,
        engineLog: null,
        title: ANALYSE_PURGEE_TITRE,
        body: ANALYSE_PURGEE_CORPS,
      },
    }),
    db.critiqueFinding.updateMany({
      where: { versionId: { in: versionIds } },
      data: {
        gaps: Prisma.DbNull,
        title: ANALYSE_PURGEE_TITRE,
        body: ANALYSE_PURGEE_CORPS,
      },
    }),
    // Les réponses d'entretien sont écrites par le candidat lui-même : elles
    // n'ont aucune valeur de preuve une fois la pièce partie, et rien ne
    // justifie d'en garder la coquille.
    db.interviewAnswer.deleteMany({ where: { documentId: { in: documentIds } } }),
  ];
}

/**
 * `userId` restreint le lot à un compte. Le job quotidien ne le passe pas —
 * il purge tout ce qui est échu — mais une suppression de compte (RG-10.4)
 * doit pouvoir rendre son propre bilan : « voilà ce qui a été supprimé pour
 * toi », et non le décompte de la nuit.
 */
export async function purgerLesPiecesEchues(
  maintenant = new Date(),
  userId?: string,
  /**
   * L'auteur au journal : la tâche planifiée, ou l'opérateur qui lance la
   * même purge à la main après une restauration (`console:<nom>`, S.152).
   */
  acteurId = "systeme:purge",
): Promise<Bilan> {
  const dossiers = await db.application.findMany({
    where: {
      purgeDueAt: { lte: maintenant },
      purgedAt: null,
      ...(userId ? { userId } : {}),
    },
    include: { documents: { include: { versions: { where: { purgedAt: null } } } } },
  });

  const bilan: Bilan = {
    dossiers: 0,
    versions: 0,
    objetsSupprimes: 0,
    objetsEnEchec: 0,
    dossiersIncomplets: 0,
    objetsSousLePrefixe: 0,
    objetsReserves: 0,
    incidents: [],
  };

  for (const dossier of dossiers) {
    /*
      Un dossier qui échoue ne fait pas tomber les autres — revue du
      21/12/2026, mineur, S.251. L'écriture d'un seul dossier refusée par
      la base arrêtait la passe : tous les dossiers échus qui le suivaient
      gardaient leurs pièces au-delà de la durée annoncée (INV-5), et les
      durées de conservation et les suppressions de compte, qui viennent
      après dans la même tâche, n'étaient pas jouées non plus.

      Le dossier en échec reste échu : rien n'est marqué purgé. Ses objets
      déjà partis du stockage ne posent pas de difficulté à la reprise —
      supprimer une clé absente réussit.
    */
    try {
      const versions = dossier.documents.flatMap((d) => d.versions);

      /*
      Les versions dont l'objet a résisté. Elles ne seront pas purgées :
      effacer leur clé rendrait le fichier introuvable tout en le
      laissant dans le stockage, ce qui est la pire des deux issues.
    */
      const resistent = new Set<string>();

      for (const version of versions) {
        if (!version.objectKey) continue;
        try {
          // Une clé absente ne lève pas — `DELETE` rend 204. Ce qui passe
          // par le `catch` est une panne, et rien d'autre. Les deux zones :
          // une pièce jamais sortie de quarantaine y a encore ses octets.
          await supprimerPartout(version.objectKey);
          bilan.objetsSupprimes += 1;
        } catch {
          resistent.add(version.id);
          bilan.objetsEnEchec += 1;
        }
      }

      /*
      Les versions parties, le préfixe — seulement si rien n'a résisté :
      une version gardée a encore son objet sous ce préfixe, et le vider
      la rendrait introuvable. Un refus ici laisse le dossier échu, comme
      un objet de version : la passe suivante reprend le préfixe.
    */
      let prefixe: { supprimes: number; reserves: number } | null = null;
      if (resistent.size === 0) {
        try {
          prefixe = await viderLePrefixe(dossier.id);
          bilan.objetsSousLePrefixe += prefixe.supprimes;
          bilan.objetsReserves += prefixe.reserves;
        } catch {
          bilan.objetsEnEchec += 1;
        }
      }
      const reserve = (prefixe?.reserves ?? 0) > 0;

      const purgeables = versions.filter((v) => !resistent.has(v.id));
      /*
      Un document n'est « purgé » que si plus rien de lui ne reste à
      purger. Ses réponses d'entretien partent avec lui : les effacer
      pendant qu'une de ses versions survit ferait une purge à moitié
      faite, qu'aucun compteur ne distinguerait d'une purge entière.
    */
      const documentsEntiers = dossier.documents.filter((d) =>
        d.versions.every((v) => !resistent.has(v.id)),
      );
      const complet = resistent.size === 0 && prefixe !== null && !reserve;

      await db.$transaction([
        db.documentVersion.updateMany({
          where: { id: { in: purgeables.map((v) => v.id) } },
          // Le contenu s'en va, la trace reste : `objectKey` et `body` à nul,
          // `purgedAt` daté. Une contrainte de la base refuse une version
          // marquée purgée qui garderait sa clé.
          data: { objectKey: null, body: null, changeNote: null, purgedAt: maintenant },
        }),
        ...effacerLesDerives(
          purgeables.map((v) => v.id),
          documentsEntiers.map((d) => d.id),
        ),
        db.document.updateMany({
          where: { id: { in: documentsEntiers.map((d) => d.id) } },
          data: { status: "PURGEE" },
        }),
        /*
        Le dossier ne se déclare purgé que si tout est parti. Sinon il
        reste échu : il ressortira à la passe suivante, et
        `acheverLaSuppression` verra qu'une pièce n'a pas pu partir — ce
        qu'elle prévoyait déjà, sur un chemin que rien n'atteignait.
      */
        ...(complet
          ? [
              db.application.update({
                where: { id: dossier.id },
                // Un brouillon qui n'a jamais figé de version de règle ne peut pas
                // passer en ARCHIVE : INV-3 l'interdit en base, et la contrainte a
                // raison — un dossier au-delà du brouillon sans version figée est
                // une checklist qui n'est adossée à rien. Il reste donc brouillon,
                // purgé. Le chemin n'existait pas tant que seule la clôture
                // déclenchait la purge ; la suppression de compte, elle, purge
                // aussi les brouillons (RG-10.4).
                data: {
                  purgedAt: maintenant,
                  /*
                  `miseEnEtat` et non `status` seul : RG-10.4 purge sur
                  demande **sans attendre l'échéance**, donc sur des
                  dossiers dans n'importe quel état — un dossier prêt
                  compris. Écrire `ARCHIVE` sans retirer `readyAt` faisait
                  refuser la transaction par la base, après que les objets
                  eurent déjà quitté le stockage : les fichiers partis, la
                  base les croyant présents, `purgedAt` jamais posée, et la
                  passe du lendemain rejouant le même échec sans fin.
                */
                  /*
                  Arbitrage S.78 : la purge efface des octets, pas un
                  dossier. Un dossier soumis ou suspendu garde son état —
                  il attend toujours un tiers, ou la plateforme. Seuls une
                  clôture, un abandon, et la suppression de compte
                  archivent.
                */
                  ...(dossier.visaRuleId
                    ? miseEnEtat(
                        etatApresPurge(dossier.status, userId !== undefined),
                        dossier,
                        maintenant,
                      )
                    : {}),
                },
              }),
            ]
          : []),
      ]);

      await journaliser({
        acteurId,
        action: "piece.purge",
        cible: `application:${dossier.id}`,
        motif: complet
          ? "Purge automatique à l'échéance de rétention (INV-5)"
          : reserve
            ? "Purge partielle : un objet du dossier est désigné par la version d'un autre dossier (M1), décision requise (INV-5)"
            : "Purge partielle : le stockage a refusé au moins un objet (INV-5)",
        details: {
          versions: purgeables.length,
          enEchec: resistent.size,
          sousLePrefixe: prefixe?.supprimes ?? 0,
          reserves: prefixe?.reserves ?? 0,
        },
      }).catch(() => undefined);

      if (complet) bilan.dossiers += 1;
      else bilan.dossiersIncomplets += 1;
      bilan.versions += purgeables.length;
    } catch (erreur) {
      bilan.incidents.push(`${dossier.id} : ${causeDeLIncident(erreur)}`);
    }
  }

  return bilan;
}

/**
 * RG-10.4 : une demande de suppression de compte purge immédiatement, sans
 * attendre l'échéance. Le délai de trente jours est une garantie offerte au
 * candidat, pas une rétention qu'on lui oppose.
 */
export async function purgerSurDemande(userId: string, maintenant = new Date()): Promise<Bilan> {
  /*
    Tout dossier qui porte encore quelque chose, qu'il se dise purgé ou
    non — revue du 21/12/2026, mineur, S.252.

    La purge efface des octets, pas un dossier : un dossier suspendu purgé
    à douze mois reste `SUSPENDU`, daté purgé, et la pause n'empêche pas
    d'y redéposer. La demande ne visait que `purgedAt: null` : ce dossier
    était ignoré, plus rien ne « restait à purger », et le compte était
    anonymisé par-dessus la pièce redéposée — un fichier sans propriétaire
    dans le stockage, ce que RG-10.4 et INV-5 interdisent.

    Un dossier daté purgé qui porte une version vivante ne l'est plus : sa
    date s'efface, comme le fait la passe des suspensions quand elle
    annonce la purge suivante, et la purge le reprend. S'il résiste, il
    reste non purgé, et le compte n'est pas anonymisé.
  */
  await db.application.updateMany({
    where: { userId, OR: [{ purgedAt: null }, PORTE_UNE_VERSION_VIVANTE] },
    data: { purgeDueAt: maintenant, purgedAt: null },
  });
  return purgerLesPiecesEchues(maintenant, userId);
}

/**
 * Un dossier dont une version n'est pas purgée — fichier ou texte. C'est
 * ce que la purge doit emporter, quoi que dise la date du dossier.
 */
export const PORTE_UNE_VERSION_VIVANTE = {
  documents: { some: { versions: { some: { purgedAt: null } } } },
} as const;

/**
 * Les autres durées de conservation, celles qui étaient écrites et que rien
 * n'appliquait.
 *
 * Trois durées sont déclarées dans le domaine et affichées à quelqu'un :
 * trente jours pour les pièces d'un dossier clos (INV-5), six mois pour les
 * alertes (T-01), cinq ans pour le journal d'audit (B-06). Seule la
 * première était tenue. Les deux autres étaient des phrases — « elles sont
 * conservées six mois » se lit comme un engagement, et une base qui garde
 * tout ne le tient pas.
 *
 * Les durées viennent des constantes qui composent ces phrases, jamais
 * d'un nombre recopié : une conservation qu'on raccourcit doit changer au
 * même endroit que le texte qui l'annonce, sinon les deux divergent sans
 * que rien ne le signale. Un test refuse désormais qu'une durée déclarée
 * n'ait pas d'exécutant.
 */
export interface BilanConservation {
  alertes: number;
  ecrituresDAudit: number;
  sessions: number;
  /** Motifs d'échec de paiement effacés à l'échéance — O.B. */
  motifsDEchec: number;
}

/** Le point de coupure d'une durée exprimée en mois. */
export function echeanceEnMois(mois: number, maintenant: Date): Date {
  /*
    Le même décalage que la péremption, sans débordement : `setUTCMonth`
    reculait un 31 mars d'un mois sur le 3 mars, et la coupure tombait
    deux jours trop tôt — une pièce purgée avant la durée annoncée au
    candidat (RG-10.2).
  */
  return decalerDeMois(maintenant, -mois);
}

/**
 * Et celui d'une durée exprimée en jours.
 *
 * Contrairement aux mois, les jours n'ont pas de longueur variable : en
 * UTC, quatre-vingt-dix jours en arrière se calculent aussi bien par
 * soustraction. Le calendrier est employé quand même, pour que les trois
 * échéances se lisent de la même façon et qu'aucune ne soit l'exception
 * qu'on relit deux fois.
 */
export function echeanceEnJours(jours: number, maintenant: Date): Date {
  const limite = new Date(maintenant);
  limite.setUTCDate(limite.getUTCDate() - jours);
  return limite;
}

/** Un jour : ce que la purge du journal attend au-delà des cinq ans que la base exige. */
export const MARGE_DU_JOURNAL_MS = 24 * 60 * 60 * 1000;

export function echeanceEnAnnees(annees: number, maintenant: Date): Date {
  const limite = new Date(maintenant);
  limite.setUTCFullYear(limite.getUTCFullYear() - annees);
  return limite;
}

export async function purgerCeQuiEstEchu(maintenant = new Date()): Promise<BilanConservation> {
  const alertes = await db.notification.deleteMany({
    where: { createdAt: { lt: echeanceEnMois(CONSERVATION_MOIS, maintenant) } },
  });

  /**
   * Le journal se purge par échéance, jamais depuis l'interface — et sa
   * propre mention le dit ainsi : « aucune entrée ne peut être supprimée ni
   * modifiée depuis l'interface ». Une tâche planifiée n'est pas
   * l'interface ; c'est même la seule façon de tenir les deux moitiés de la
   * phrase, l'immuabilité et la durée.
   *
   * La base refuse elle-même toute suppression avant cinq ans
   * (`journal_immuable`, revue F11). La purge garde donc un jour de
   * marge : une horloge applicative en avance, ou un 29 février que
   * JavaScript et Postgres ne reculent pas de la même façon, ferait
   * échouer toute la passe sur la ligne de la frontière.
   */
  const audit = await db.auditLog.deleteMany({
    where: {
      createdAt: {
        lt: new Date(
          echeanceEnAnnees(CONSERVATION_ANNEES, maintenant).getTime() - MARGE_DU_JOURNAL_MS,
        ),
      },
    },
  });

  /**
   * Une session échue ne sert plus à rien : `lireSession` la refuse déjà.
   * Sa ligne garde pourtant le contexte de connexion, que le schéma dit
   * conservé « pour qu'un candidat reconnaisse une session qui n'est pas la
   * sienne » — une raison qui s'éteint avec la session. Aucune durée n'est
   * annoncée ici : c'est l'échéance de la session elle-même qui fait foi.
   */
  const sessions = await db.session.deleteMany({
    where: { expiresAt: { lt: maintenant } },
  });
  // S.214 : un défi de connexion échu ou servi ne rouvre rien ; il part
  // avec les sessions échues, et ne s'additionne pas au bilan.
  await db.defiDeConnexion.deleteMany({
    where: { OR: [{ expireLe: { lt: maintenant } }, { consommeLe: { not: null } }] },
  });

  return {
    alertes: alertes.count,
    ecrituresDAudit: audit.count,
    sessions: sessions.count,
    motifsDEchec: await effacerLesMotifsEchus(maintenant),
  };
}

/**
 * Le motif d'un échec de paiement, quatre-vingt-dix jours après — O.B.
 *
 * Seul le motif part. Le montant, la date, le statut et la référence
 * restent : ce sont eux la preuve comptable, et la colonne séparée est
 * précisément ce qui permet de n'effacer que l'un.
 *
 * **Deux étapes plutôt qu'un `updateMany` conditionnel.** La règle n'est
 * pas une simple date — un dossier ouvert la suspend, une clôture ouvre un
 * sursis — et l'écrire en SQL l'aurait mise hors de portée des tests, dans
 * un `where` que rien n'exerce sans base. La requête ne fait donc que
 * réduire grossièrement : rien de plus récent que quatre-vingt-dix jours
 * ne peut être échu, quelle que soit la suite. Le domaine tranche le
 * reste, et c'est lui qu'on teste.
 */
async function effacerLesMotifsEchus(maintenant: Date): Promise<number> {
  const candidats = await db.transaction.findMany({
    /**
     * Le plancher, et rien d'autre : l'échéance vaut au moins échec + 90 j,
     * donc rien en deçà n'est effaçable. Ce qui reste est peu nombreux.
     *
     * `lte`, et la borne compte. Avec `lt`, un motif échu du jour même
     * était écarté avant même d'être soumis à la règle : le domaine le
     * disait effaçable — la borne est incluse — et la requête ne le
     * présentait pas. Il partait le lendemain. Vu en exécutant la purge
     * contre PostgreSQL, invisible aux tests du domaine, qui ont raison
     * chacun de leur côté. Une réduction grossière n'a le droit d'écarter
     * que ce que la règle écarterait aussi.
     */
    where: { failureCauseAt: { lte: echeanceEnJours(CONSERVATION_MOTIF_JOURS, maintenant) } },
    select: {
      id: true,
      failureCauseAt: true,
      discrepancy: true,
      discrepancyResolvedAt: true,
    },
  });

  const echus = candidats
    .filter((t) => t.failureCauseAt && motifEffacable(t.failureCauseAt, litigeDe(t), maintenant))
    .map((t) => t.id);
  if (echus.length === 0) return 0;

  const efface = await db.transaction.updateMany({
    where: { id: { in: echus } },
    // Les deux ensemble : la base refuse une date d'échec orpheline, et
    // une transaction sans motif ne se représente plus à la purge.
    data: { failureCause: null, failureCauseAt: null },
  });

  await journaliser({
    acteurId: "systeme:purge",
    action: "paiement.reconciliation",
    cible: "transaction:*",
    motif: `Effacement des motifs d'échec à l'échéance de ${CONSERVATION_MOTIF_JOURS} jours (O.B)`,
    details: { motifs: efface.count },
  }).catch(() => undefined);

  return efface.count;
}

/**
 * Ce que la plateforme sait d'un dossier ouvert sur un paiement.
 *
 * **Un seul état le dit, et ce n'est pas celui qu'on croit.** La première
 * version en lisait deux — l'écart de réconciliation non résolu, et le
 * remboursement décidé que personne n'a versé (K.C). Le second est
 * impossible : `transaction_remboursement_du_suppose_un_encaissement`
 * exige `CONFIRMEE` ou `REMBOURSEE`, quand
 * `transaction_motif_seulement_sur_un_echec` exige `ECHOUEE` ou
 * `EXPIREE`. Les deux ensembles sont disjoints — une transaction qui porte
 * un motif ne peut pas porter d'obligation de remboursement. La branche
 * était morte, et une règle qui ne peut pas s'appliquer est pire qu'une
 * règle absente : elle se relit comme une protection.
 *
 * Reste l'écart, qui lui coexiste bel et bien avec un motif : la
 * réconciliation ouvre l'écart à vingt-quatre heures puis prononce
 * l'expiration, et son propre commentaire le dit — « l'expiration ne ferme
 * pas le dossier de la réclamation : l'écart reste ouvert ».
 *
 * **Et sa clôture est maintenant datée.** O.B écrivait « le jour où B-04
 * saura fermer un écart, il devra le dater, et cette fonction rendra la
 * date sans que la règle change ». C'est ce jour : B-04 referme un écart
 * avec une issue, une note, un acteur et une date, et c'est cette date
 * qui ouvre le sursis de trente jours. La règle n'a pas changé — seule la
 * ligne qui rendait `null` faute d'événement.
 */
function litigeDe(t: {
  discrepancy: string | null;
  discrepancyResolvedAt: Date | null;
}): EtatDuLitige {
  return { ouvert: ecartOuvert(t), closLe: t.discrepancyResolvedAt };
}
