import { db } from "@/lib/db";
import { ETATS_ANNULABLES } from "@/domain/consultants/annulation";
import { jeton } from "@/server/securite/secret";
import { fermerToutesLesSessions } from "@/server/securite/session";
import { journaliser } from "@/server/acces/journal";
import { PORTE_UNE_VERSION_VIVANTE, purgerSurDemande } from "@/server/jobs/purge";
import { adresseAnonymisee } from "@/domain/comptes/suppression";
import {
  issueDeLAnnulation,
  MOTIF_REMBOURSEMENT_SUPPRESSION,
} from "@/domain/consultants/annulation";
import { initierLeRemboursement, ouvrirUnRemboursement } from "@/server/acces/paiements";

/**
 * Suppression de compte — RG-10.4.
 *
 * « Une demande de suppression de compte purge immédiatement les pièces et
 * anonymise les métadonnées, sans attendre l'échéance. »
 *
 * Deux temps, et ce n'est pas un détour. La demande ferme l'accès tout de
 * suite — sessions, codes à usage unique — parce que c'est gratuit et
 * immédiat. L'anonymisation vient après la purge des pièces, qui dépend d'un
 * stockage objet : anonymiser d'abord laisserait, en cas de panne de MinIO,
 * des fichiers sans propriétaire identifiable, que plus personne ne saurait
 * ni retrouver ni rattacher. L'ordre est celui de la réversibilité : ce qui
 * se rejoue en premier, ce qui ne se rejoue pas en dernier.
 *
 * Entre les deux, le compte est « suppression demandée » — l'état que B-03
 * affiche déjà et que `acheverLesSuppressionsEnAttente` reprend.
 */

/**
 * Les comptes auxquels la plateforme n'écrit plus — RG-10.4.
 *
 * ── Ce que les passes de nuit faisaient ─────────────────────────────
 *
 * Entre la demande et l'anonymisation, le compte est « suppression
 * demandée » : c'est l'état qu'ouvre une panne du stockage objet, et il
 * peut durer jusqu'à la reprise du lendemain. Pendant ce temps,
 * `deletedAt` est nul.
 *
 * Les deux passes de nuit ne regardaient que lui. Un candidat qui avait
 * demandé l'oubli deux jours plus tôt recevait donc :
 *
 *     [ECHEANCE]   NL — une échéance est dépassée
 *     [INACTIVITE] Ton dossier Pays-Bas est en attente
 *                  « … il sera clos le 12 mai 2027. Déposer une pièce
 *                    suffit à le garder ouvert. »
 *
 * On invite à revenir quelqu'un qui vient de demander à partir.
 *
 * Le filtre porte donc sur la **demande** et non sur son achèvement. Il
 * couvre les deux états : rien n'efface `deletionRequestedAt`, un compte
 * anonymisé le porte encore.
 */
export const COMPTE_A_NE_PAS_RELANCER = { deletionRequestedAt: { not: null } } as const;

/** Sa négation, telle qu'une requête de job l'écrit. */
export const COMPTE_JOIGNABLE = { deletionRequestedAt: null } as const;

export interface BilanSuppression {
  /** Dossiers purgés à cette occasion. */
  dossiers: number;
  versions: number;
  /** Vrai quand le compte est anonymisé ; faux s'il reste à reprendre. */
  anonymise: boolean;
}

/**
 * Demande de suppression.
 *
 * Idempotente : rejouée sur un compte déjà anonymisé, elle ne réécrit rien
 * et rend le même bilan. Un candidat qui appuie deux fois, ou une reprise
 * après coupure réseau, ne doivent pas produire deux lignes d'audit
 * contradictoires.
 */
export async function demanderLaSuppression(
  userId: string,
  maintenant = new Date(),
): Promise<BilanSuppression> {
  const compte = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, deletedAt: true, deletionRequestedAt: true },
  });
  if (!compte || compte.deletedAt) {
    return { dossiers: 0, versions: 0, anonymise: true };
  }

  if (!compte.deletionRequestedAt) {
    await db.user.update({
      where: { id: userId },
      data: { deletionRequestedAt: maintenant },
    });
  }

  // L'accès se ferme avant la purge, et sans attendre son issue : une
  // session encore ouverte pendant la suppression laisserait quelqu'un
  // téléverser une pièce dans un dossier en train d'être vidé.
  await fermerToutesLesSessions(userId);
  await db.authSecret.deleteMany({ where: { userId } });
  // S.214 : le second facteur et ses codes partent avec l'accès. Un défi de
  // connexion en cours ne s'achève plus.
  await db.$transaction(async (tx) => {
    await tx.defiDeConnexion.deleteMany({ where: { userId } });
    await tx.codeDeSecours.deleteMany({ where: { userId } });
    await tx.secondFacteur.deleteMany({ where: { userId } });
  });

  return acheverLaSuppression(userId, maintenant);
}

/**
 * Purge des pièces puis anonymisation du compte.
 *
 * Séparée de la demande pour être rejouable : c'est elle que le job reprend
 * quand le stockage était indisponible.
 */
export async function acheverLaSuppression(
  userId: string,
  maintenant = new Date(),
): Promise<BilanSuppression> {
  const bilan = await purgerSurDemande(userId, maintenant);

  // Non purgé, ou daté purgé mais portant encore une version : dans les
  // deux cas un contenu reste, et le compte garde son propriétaire (S.252).
  const restant = await db.application.count({
    where: { userId, OR: [{ purgedAt: null }, PORTE_UNE_VERSION_VIVANTE] },
  });
  if (restant > 0) {
    // Une pièce n'a pas pu partir. On n'anonymise pas : le compte reste
    // « suppression demandée », visible en B-03, et la reprise réessaiera.
    // Anonymiser ici rendrait le fichier orphelin et introuvable.
    return { dossiers: bilan.dossiers, versions: bilan.versions, anonymise: false };
  }

  // Lus avant, parce que la transaction va les annuler : après, la
  // condition `status IN (RESERVE, REPORTE)` ne trouverait plus rien, et le
  // traitement financier ne porterait sur aucun rendez-vous.
  const aAnnuler = await db.appointment.findMany({
    where: {
      application: { userId },
      startsAt: { gt: maintenant },
      status: { in: [...ETATS_ANNULABLES] },
    },
    select: { id: true, startsAt: true, freeUntil: true, transactionId: true },
  });

  /*
    Les créneaux seulement **tenus** ne sont pas annulés : rien n'a été
    payé, il n'y a donc ni engagement ni remboursement. Ils sont
    libérés — les garder gelés priverait d'autres candidats d'horaires
    que plus personne ne viendra prendre.
  */
  await db.appointment.deleteMany({
    where: { application: { userId }, status: "TENU" },
  });

  await db.$transaction([
    db.user.update({
      where: { id: userId },
      data: {
        email: adresseAnonymisee(jeton(12)),
        passwordHash: null,
        firstName: null,
        lastName: null,
        // S.210 : le nom affiché et la date de naissance partent aussi.
        displayName: null,
        birthDate: null,
        phone: null,
        // L'identité de facturation part avec le compte. Les factures déjà
        // émises la gardent : elles en ont une copie figée, conservée dix
        // ans au titre de l'obligation comptable (M.C).
        billingName: null,
        billingAddress: null,
        // Le pays de résidence reste une donnée personnelle : sur une base
        // de quelques milliers de comptes, il suffit souvent à restreindre
        // à une poignée de personnes. Ce que la comptabilité demande, la
        // devise de la transaction le porte déjà.
        countryCode: null,
        emailVerified: null,
        failedLogins: 0,
        lockedUntil: null,
        deletedAt: maintenant,
      },
    }),
    // Le profil n'est fait que de données déclarées : diplôme, domaine,
    // langues, budget. Rien à anonymiser, tout à supprimer.
    db.profile.deleteMany({ where: { userId } }),
    // Les alertes nomment le dossier et s'adressent à quelqu'un. Plus
    // personne ne peut les lire ; les garder n'a aucun usage.
    db.notification.deleteMany({ where: { userId } }),
    // Le motif de refus est recopié d'une lettre de consulat : il cite un
    // nom et un numéro de demande. Ce que RG-10.3 veut en retenir — ce qui
    // a bloqué — n'est pas dans le texte brut mais dans la correction de
    // checklist qu'il a déjà produite.
    db.application.updateMany({
      where: { userId },
      data: { issueReason: null },
    }),
    // Le motif de refus d'un paiement part pour la même raison, et c'est le
    // garde-fou que la base ne pouvait pas porter : une contrainte CHECK
    // n'interroge pas une autre table. L'obligation comptable tient au
    // montant, à la date et à la référence — pas au fait qu'une carte a été
    // refusée pour solde un jour de septembre, qui décrit une personne.
    db.transaction.updateMany({
      where: { userId, failureCause: { not: null } },
      // La date part avec le motif : `transaction_motif_porte_sa_date`
      // refuse l'un sans l'autre, et une date d'échec orpheline ne
      // prouverait rien que `status` ne dise déjà (O.B).
      data: { failureCause: null, failureCauseAt: null },
    }),
    // RG-12.2 : un partage de dossier ne survit pas au compte qui l'a
    // accordé. Révoqué, pas supprimé — la ligne prouve qu'il a existé le
    // jour d'une consultation.
    db.consultantAccess.updateMany({
      where: { application: { userId }, revokedAt: null },
      data: { revokedAt: maintenant },
    }),
    // K.C — le créneau se libère indépendamment du traitement financier.
    // Un consultant qui attend quelqu'un qui ne viendra pas perd son heure ;
    // rien ne justifie de retarder cette libération pour une question
    // d'argent qui se règle ailleurs, et plus tard.
    db.appointment.updateMany({
      where: {
        application: { userId },
        startsAt: { gt: maintenant },
        status: { in: [...ETATS_ANNULABLES] },
      },
      data: { status: "ANNULE" },
    }),
  ]);

  // Et le traitement financier, qui suit la limite déjà acceptée — jamais
  // la suppression. Après la transaction de base : ouvrir une obligation de
  // remboursement ne doit pas pouvoir faire échouer une anonymisation, qui
  // est la promesse faite au candidat.
  for (const rendezVous of aAnnuler) {
    if (issueDeLAnnulation(rendezVous.freeUntil.toISOString(), maintenant) !== "REMBOURSABLE") {
      continue;
    }
    if (!rendezVous.transactionId) continue;
    // La décision et sa trace dans la même écriture, avant l'envoi (R-15).
    const trace = {
      acteurId: "systeme:suppression",
      action: "paiement.remboursement" as const,
      cible: `transaction:${rendezVous.transactionId}`,
      motif: MOTIF_REMBOURSEMENT_SUPPRESSION,
    };
    const reperes = { rendezVous: rendezVous.id, creneau: rendezVous.startsAt.toISOString() };
    const ouverture = await ouvrirUnRemboursement(
      rendezVous.transactionId,
      MOTIF_REMBOURSEMENT_SUPPRESSION,
      maintenant,
      { ...trace, details: { ...reperes, etape: "decision" } },
    );
    if (!ouverture.ouvert) continue;

    /**
     * L'obligation ouverte, la demande part — arbitrage du 21/09/2026.
     *
     * C'est le cas déterministe : la limite d'annulation n'était pas
     * dépassée, la somme est due sans qu'aucun humain ait à en décider.
     * La demande part chez le fournisseur ; elle ne verse rien, et la
     * dette reste visible en B-04 jusqu'à sa notification signée. Sur
     * le rail qui n'est pas branché, rien ne part du tout, et c'est dit
     * dans le journal plutôt que présenté comme un remboursement fait.
     *
     * Comme l'ouverture, l'envoi est hors de la transaction
     * d'anonymisation : un fournisseur injoignable ne doit pas faire
     * échouer une suppression, qui est la promesse faite au candidat.
     */
    /*
      Le rembourseur n'est pas passé : l'initiation le résout elle-même
      d'après le fournisseur de la transaction. Le nommer ici
      supposerait un rail, et une consultation payée en euros ne se
      rembourse pas chez celui des francs CFA.
    */
    const envoi = await initierLeRemboursement(ouverture.reference, undefined, maintenant).catch(
      () => null,
    );

    // L'issue de l'envoi, sur une seconde ligne : la décision est déjà
    // tracée avec l'obligation. Un journal indisponible ici ne fait pas
    // échouer la suppression promise au candidat, mais il se dit.
    await journaliser({
      ...trace,
      details: { ...reperes, etape: "envoi", envoi: envoi?.issue ?? "indisponible" },
    }).catch((e: unknown) =>
      console.error("[remboursement] issue de l'envoi non journalisée", trace.cible, e),
    );
  }

  await journaliser({
    acteurId: "systeme:suppression",
    action: "compte.suppression",
    cible: `user:${userId}`,
    motif: "Suppression demandée par le candidat, anonymisation (RG-10.4)",
    details: { dossiers: bilan.dossiers, versions: bilan.versions },
  }).catch(() => undefined);

  return { dossiers: bilan.dossiers, versions: bilan.versions, anonymise: true };
}

/**
 * Reprise des suppressions restées à mi-chemin, appelée par le job de purge.
 *
 * Elle n'a rien à faire les jours ordinaires. Elle existe pour le jour où le
 * stockage objet était indisponible au moment de la demande : sans elle, le
 * compte resterait « suppression demandée » indéfiniment, et la promesse
 * faite au candidat ne serait tenue par personne.
 */
export async function acheverLesSuppressionsEnAttente(
  maintenant = new Date(),
): Promise<{ reprises: number; achevees: number }> {
  const enAttente = await db.user.findMany({
    where: { deletionRequestedAt: { not: null }, deletedAt: null },
    select: { id: true },
  });

  let achevees = 0;
  for (const compte of enAttente) {
    const bilan = await acheverLaSuppression(compte.id, maintenant);
    if (bilan.anonymise) achevees += 1;
  }
  return { reprises: enAttente.length, achevees };
}
