import { causeDeLIncident } from "./incident";
import { db } from "@/lib/db";
import { recalculerCompletude } from "@/server/acces/dossiers";
import { corpsEchue, TITRE_ECHUE } from "@/domain/dossiers/peremption";
import { COMPTE_JOIGNABLE } from "@/server/acces/suppression";

/**
 * Péremption des pièces — RG-07.4, WF-09 étape 2.
 *
 * « Une pièce passant en `EXPIREE` fait régresser le score et repasse le
 * dossier de `PRET` à `ACTIF`. » La seconde moitié existait depuis
 * longtemps, dans `recalculerCompletude`. La première n'existait pas :
 * `DocumentStatus.EXPIREE` n'était écrit nulle part, seulement lu. Un
 * passeport pouvait expirer sans que rien ne bouge, et le tableau de bord
 * continuait d'annoncer que rien ne bloquait le dépôt.
 *
 * Le partage avec la lecture est celui de `depublierLesFichesEchues`, et
 * pour les mêmes raisons : la vue candidat déclasse déjà la pièce à
 * l'affichage, requête par requête, parce qu'un écran ne doit pas attendre
 * trois heures du matin pour dire vrai. Ce job rend l'état **stocké**
 * conforme à ce qui s'affiche — le barème, le statut du dossier, la date
 * de mise en état — et prévient le candidat. Les deux sont nécessaires :
 * sans le filtre, un job en retard laisse une pièce périmée passer pour
 * conforme ; sans le job, la base garde un dossier « prêt » qui ne l'est
 * plus, et personne n'est prévenu.
 *
 * Le remède passe à `REMPLACER` : « Ajouter » sur une ligne où un fichier
 * existe déjà fait croire qu'il manque, et fait chercher ce qu'on a déjà
 * envoyé. Même raison qu'à l'analyse.
 *
 * ── RG-10.4, la troisième passe de nuit ─────────────────────────────
 *
 * `server/acces/suppression.ts` énonce la règle et nomme ses coupables :
 * « Les deux passes de nuit ne regardaient que `deletedAt` […] on invite
 * à revenir quelqu'un qui vient de demander à partir. » Il y en avait
 * trois. Celle-ci écrivait sans filtre — constaté en exécution, compte
 * dont la suppression était demandée depuis deux jours :
 *
 *     SONDE RG-10.4 : sa pièce = EXPIREE
 *     SONDE RG-10.4 : notifications reçues = 1
 *       [ECHEANCE] Passeport : la validité est dépassée
 *
 * Le corps finit par « Téléverse une version à jour pour la remplacer » :
 * une consigne d'agir, adressée à quelqu'un qui a demandé à partir.
 *
 * Le filtre porte sur le dossier entier et non sur la seule notification.
 * Déclasser la pièce d'un compte qui s'en va n'apprend rien à personne :
 * ses pièces sont sur le chemin de la purge, et rien n'efface
 * `deletionRequestedAt` — le compte ne revient pas. C'est le même choix
 * que les deux autres passes, qui excluent le dossier de la requête.
 */
export interface BilanPeremption {
  /** Pièces déclassées. */
  pieces: number;
  /** Dossiers dont la complétude a été refaite. */
  dossiers: number;
  /** Dossiers qui ont quitté l'état « prêt à déposer ». */
  redescendus: number;
  /** Pièces ou dossiers dont l'écriture a échoué, nommés — S.251. */
  incidents: string[];
}

export async function declasserLesPiecesEchues(maintenant = new Date()): Promise<BilanPeremption> {
  const jour = new Date(
    Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate()),
  );

  /*
    Les dossiers figés sont exclus : une pièce d'un dossier clôturé ou
    archivé n'a plus de complétude à faire régresser, et déclasser sa
    pièce ne ferait que réécrire une archive. `recalculerCompletude`
    s'abstient déjà sur ces états ; la requête s'abstient aussi, pour ne
    pas envoyer d'alerte sur un dossier que le candidat a fermé.
  */
  const echues = await db.document.findMany({
    where: {
      status: "CONFORME",
      expiresAt: { lt: jour },
      application: {
        status: { in: ["BROUILLON", "ACTIF", "PRET"] },
        // RG-10.4 — voir l'en-tête. La demande, et non son achèvement :
        // entre les deux, `deletedAt` est nul et le compte existe encore.
        user: COMPTE_JOIGNABLE,
      },
    },
    select: {
      id: true,
      label: true,
      expiresAt: true,
      applicationId: true,
      application: { select: { userId: true, status: true } },
    },
  });

  if (echues.length === 0) return { pieces: 0, dossiers: 0, redescendus: 0, incidents: [] };

  const etaitPret = new Map(echues.map((d) => [d.applicationId, d.application.status === "PRET"]));

  /*
    Une pièce à la fois, et chacune d'un seul geste — revue du 21/12/2026,
    mineur, S.251.

    Le déclassement et son alerte étaient deux écritures, dans une boucle
    sans garde. L'alerte refusée par la base, la pièce restait `EXPIREE`
    sans que le candidat en soit prévenu, et la passe suivante ne la
    retrouvait plus : elle ne lit que les pièces `CONFORME`. Et l'échec
    arrêtait la passe — les pièces suivantes restaient « conformes », et
    aucun dossier n'était recalculé, pas même ceux déjà déclassés.

    Les deux écritures tiennent dans une transaction : sans alerte, pas de
    déclassement, et la passe suivante reprend la pièce. L'écriture porte
    l'état lu (`CONFORME`) : une pièce remplacée pendant la passe n'est
    pas déclassée par-dessus son remplacement.
  */
  const incidents: string[] = [];
  const declassees: typeof echues = [];
  for (const document of echues) {
    try {
      const ecrite = await db.$transaction(async (tx) => {
        const { count } = await tx.document.updateMany({
          where: { id: document.id, status: "CONFORME", expiresAt: document.expiresAt },
          data: { status: "EXPIREE", remedy: "REMPLACER" },
        });
        if (count !== 1) return false;
        await tx.notification.create({
          data: {
            userId: document.application.userId,
            applicationId: document.applicationId,
            kind: "ECHEANCE",
            title: TITRE_ECHUE(document.label),
            body: corpsEchue(
              document.label,
              document.expiresAt!.toISOString().slice(0, 10),
              etaitPret.get(document.applicationId) ?? false,
            ),
            dueAt: document.expiresAt,
          },
        });
        return true;
      });
      if (ecrite) declassees.push(document);
    } catch (erreur) {
      incidents.push(`pièce ${document.id} : ${causeDeLIncident(erreur)}`);
    }
  }

  /*
    Seuls les dossiers dont une pièce vient d'être déclassée. Un recalcul
    qui échoue est nommé et n'empêche pas les suivants ; la pièce, elle,
    est déjà `EXPIREE`, et l'écran comme le dépôt lisent la péremption du
    jour sans attendre ce recalcul (C-16, S.188).
  */
  const dossiers = [...new Set(declassees.map((d) => d.applicationId))];
  for (const id of dossiers) {
    try {
      await recalculerCompletude(id);
    } catch (erreur) {
      incidents.push(`dossier ${id} : ${causeDeLIncident(erreur)}`);
    }
  }

  /*
    Redescendus : ceux qui étaient « prêts » avant la passe et ne le sont
    plus après. Compter simplement les dossiers `ACTIF` à la fin y
    rangerait ceux qui ne l'ont jamais quitté, et le bilan annoncerait une
    régression qui n'a pas eu lieu.
  */
  const etaient = dossiers.filter((id) => etaitPret.get(id));
  const encorePrets = etaient.length
    ? await db.application.count({ where: { id: { in: etaient }, status: "PRET" } })
    : 0;

  return {
    pieces: declassees.length,
    dossiers: dossiers.length,
    redescendus: etaient.length - encorePrets,
    incidents,
  };
}
