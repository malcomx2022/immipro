import type { VisaRule } from "@prisma/client";
import { db } from "@/lib/db";
import { echec } from "@/server/http/echecs";
import { journaliser } from "@/server/acces/journal";
import { getQueue, JOBS, poster } from "@/lib/queue";
import { visaRulesSchema, peutEtrePubliee } from "@/domain/rules/schema";
import {
  refusDePublierCetEtat,
  refusDeRelectureEchue,
  refusDuReferentiel,
} from "@/domain/backoffice/regle";
import { jourUtc } from "@/domain/rules/programmation";
import { comparerLesVersions, relectureExigee, motifDeRelecture } from "@/domain/rules/comparaison";

/**
 * Publication d'une version de règle — WF-14 étape 5, B-02.
 *
 * ── Pourquoi la décision vit ici ────────────────────────────────────
 *
 * Elle vivait dans sa route, donc derrière `next/headers`, donc hors de
 * portée de toute fumée. C'est la leçon du 22/09 au soir : ce qu'aucun
 * script ne peut appeler, rien n'éprouve. Et c'est le geste le plus
 * conséquent du produit — il rejuge tous les dossiers ouverts sur la
 * procédure.
 *
 * ── La relecture par un second opérateur ────────────────────────────
 *
 * WF-14 §4 : « Relecture par un second opérateur pour toute modification
 * de condition bloquante. » Le contrôle n'existait pas. Le commentaire de
 * la route affirmait que la séparation veilleur / administrateur en
 * tenait lieu — mais un administrateur passe les deux portes, et rien ne
 * comparait qui avait écrit à qui publiait.
 *
 * Exécuté : une version qui fait passer le seuil kennismigrant de 4 357 €
 * à 1 000 €, écrite et publiée par la même personne, franchissait les
 * quatre garde-fous de la publication — source, schéma, vocabulaire,
 * terminabilité — sans qu'aucun ne regarde la seule chose qui compte.
 *
 * `VisaRule.verifiedBy` porte l'email de qui a écrit la version : chaque
 * édition l'y inscrit. Il n'y avait donc rien à ajouter en base, seulement
 * à comparer.
 */

export interface Publicateur {
  id: string;
  email: string;
}

export interface Publication {
  publiee: string;
  archivee: string | null;
  /** Des dossiers de versions antérieures sont à prévenir (WF-11). */
  divergenceAPropager: boolean;
  /**
   * La propagation est partie en file tout de suite. Faux alors qu'il y a
   * une divergence : la mise en file a échoué, et la reprise horaire la
   * fera à partir de `VisaRule.divergenceDueAt` (revue M8).
   */
  divergenceMiseEnFile: boolean;
}

/**
 * Les contrôles de la publication, sans rien écrire — S.227.
 *
 * Extraits de `publierLaRegle` pour que la programmation les oppose **au
 * moment où elle est demandée** : un administrateur qui programme une
 * version refusée doit l'apprendre devant l'écran, pas par le journal le
 * 1er janvier. La passe les rejoue le jour dit, puisqu'elle publie par
 * `publierLaRegle` : entre-temps, un relevé a pu changer le rédacteur.
 */
export async function controlerLaPublication(
  regle: VisaRule,
  publicateur: Publicateur,
  maintenant: Date = new Date(),
): Promise<{ veille: VisaRule | null; comparaison: ReturnType<typeof comparerLesVersions> }> {
  // Avant tout : une version en vigueur ou archivée ne se publie pas (S.250).
  const etat = refusDePublierCetEtat(regle.status);
  if (etat !== null) throw echec("etat_incompatible", { corps: etat });

  if (!peutEtrePubliee(regle.sourceTier)) {
    throw echec("etat_incompatible", {
      corps:
        "Cette fiche s'appuie sur une source secondaire. Rattache-la à une source officielle ou institutionnelle avant de publier (RG-14.2).",
    });
  }

  const lu = visaRulesSchema.safeParse(regle.rules);
  if (!lu.success) {
    throw echec("etat_incompatible", {
      corps: "Le contenu de cette version ne passe plus la validation. Reprends l'édition.",
    });
  }

  /*
    Les deux refus de contenu, réunis dans une fonction que la **graine**
    appelle aussi : une règle entre en base par deux chemins, et ils
    appliquaient des contrôles différents. Le vocabulaire manquait du côté
    de la graine, et le référentiel livré portait donc une formulation que
    cette route refuse.

    Le second refus — une règle qu'aucun dépôt ne pourrait terminer — est
    ici parce que c'est le dernier moment où personne n'a encore ouvert de
    dossier dessus.
  */
  const refus = refusDuReferentiel(lu.data);
  if (refus !== null) {
    throw echec("etat_incompatible", { corps: refus });
  }

  /*
    Une relecture échue (R-2, S.233). Sans ce refus, la version passait
    `PUBLISHED` sans que le filtre candidat la serve, le prédécesseur
    était archivé et la divergence envoyée : la destination disparaissait
    par le geste qui devait la remettre en ligne. Le refus vient avant la
    recherche du prédécesseur — rien n'est lu ni écrit pour une version
    qui ne peut pas paraître — et renvoie au relevé, seul geste qui
    avance la relecture (RG-14.4).
  */
  const echue = refusDeRelectureEchue(
    regle.nextReviewAt.toISOString().slice(0, 10),
    jourUtc(maintenant),
  );
  if (echue !== null) {
    throw echec("etat_incompatible", { corps: echue });
  }

  /*
    Le prédécesseur est la version **mise en vigueur et jamais remplacée**,
    et non « celle qui est PUBLISHED ». La distinction n'est pas
    théorique : RG-14.1 repasse en `DRAFT` une fiche dont la relecture est
    dépassée, et la relecture par défaut est de quatre-vingt-dix jours.
    Tout retard du veilleur ouvre donc la fenêtre — précisément au moment
    où il vient de relire et où la version suivante va paraître.

    Cherché par `status`, le prédécesseur disparaissait alors : la
    publication se croyait première, n'archivait rien, et ne mettait
    aucune divergence en file. Le candidat dont le seuil montait de
    1 500 € n'apprenait rien.

    « Jamais remplacée » veut dire « pas archivée » — la définition
    d'`estEnVigueur`, que B-02 applique déjà. Elle se lisait `effectiveTo`
    nul : or `effectiveTo` porte aussi la fin de validité prévue par
    l'autorité, que la graine pose sur les montants de l'année et que T-02
    affiche. Une version à fin prévue n'était donc jamais reconnue, et
    publier les montants de l'année suivante n'archivait rien et ne
    prévenait personne (C-7, revue S.183).
  */
  const veille = await db.visaRule.findFirst({
    where: {
      countryCode: regle.countryCode,
      visaType: regle.visaType,
      id: { not: regle.id },
      publishedAt: { not: null },
      status: { not: "ARCHIVED" },
    },
    orderBy: { publishedAt: "desc" },
  });

  /*
    La comparaison sert deux fois, et c'est pourquoi elle est faite ici :
    elle décide de la relecture maintenant, et le job de divergence la
    refera pour décider de l'impact. La même fonction pure, donc la même
    réponse — un contrôle qui s'appuierait sur une seconde définition de
    « une condition bloquante a bougé » finirait par diverger d'elle.

    Sans version en vigueur, la nouvelle ne modifie rien : elle pose. Une
    première version qui porte des conditions bloquantes décide pourtant
    de qui peut partir, et la comparaison contre un référentiel vide la
    traite comme une apparition — donc comme une modification.
  */
  const comparaison = veille
    ? comparerLesVersions(visaRulesSchema.parse(veille.rules), lu.data)
    : comparerLesVersions({ ...lu.data, conditions: [], pieces_requises: [] }, lu.data);

  if (relectureExigee(comparaison) && regle.verifiedBy === publicateur.email) {
    throw echec("etat_incompatible", { corps: motifDeRelecture(comparaison) });
  }

  return { veille, comparaison };
}

export async function publierLaRegle(
  regleId: string,
  publicateur: Publicateur,
  motif: string,
  /**
   * L'instant du contrôle de relecture. Les dates écrites restent celles
   * de l'horloge réelle : une passe rejouée à une heure donnée ne doit pas
   * antidater une mise en vigueur.
   */
  maintenant: Date = new Date(),
): Promise<Publication> {
  const regle = await db.visaRule.findUnique({ where: { id: regleId } });
  if (!regle) throw echec("introuvable");

  const { veille, comparaison } = await controlerLaPublication(regle, publicateur, maintenant);

  const aujourdhui = new Date();
  /*
    La trace tient avec la publication — R-15, S.249. Elle venait après
    la transaction : une base qui lâchait entre les deux laissait une
    version en vigueur, sa précédente archivée, et rien au journal de ce
    que RG-14.4 y cherche — qui a rédigé, qui a publié, quelles
    bloquantes ont bougé. La route répondait 5xx sur une publication
    faite, et un nouvel essai ne pouvait plus l'écrire.
  */
  await db.$transaction(async (tx) => {
    if (veille) {
      await tx.visaRule.update({
        where: { id: veille.id },
        // La fin prévue par l'autorité, quand elle existe, reste la
        // sienne : c'est elle que T-02 annonce au dossier qui conserve
        // cette version. Sans fin prévue, elle s'arrête aujourd'hui.
        data: { status: "ARCHIVED" as const, effectiveTo: veille.effectiveTo ?? aujourdhui },
      });
    }
    await tx.visaRule.update({
      where: { id: regle.id },
      data: {
        status: "PUBLISHED" as const,
        effectiveFrom: aujourdhui,
        // Une programmation se lève dans l'écriture qui publie : la base
        // refuse une version publiée qui en porterait une (S.227).
        publicationPrevueLe: null,
        publicationPrevueParId: null,
        publicationPrevueMotif: null,
        // Posée une fois. Une fiche republiée après une échéance de
        // relecture garde la date où elle est entrée en vigueur : c'est
        // elle qui ordonne la succession, pas la dernière remise en ligne.
        publishedAt: regle.publishedAt ?? aujourdhui,
        /*
          La dette de propagation s'écrit **avec** la publication (revue du
          07/10/2026, M8). Postée après coup et seulement là, elle se
          perdait avec la mise en file : la publication était faite, la
          route répondait 5xx, et un nouvel essai ne trouvait plus de
          prédécesseur. La passe la remet à nul quand elle est complète ;
          d'ici là, la reprise horaire la retrouve.
        */
        ...(veille ? { divergenceDueAt: aujourdhui } : {}),
      },
    });
    await journaliser(
      {
        acteurId: publicateur.id,
        action: "regle.publication",
        cible: `visaRule:${regle.id}`,
        motif,
        details: {
          pays: regle.countryCode,
          type: regle.visaType,
          version: regle.version,
          // La preuve de diligence de RG-14.4 se lit dans le journal : qui a
          // écrit, qui a publié, et ce qui a bougé parmi les bloquantes.
          redigeePar: regle.verifiedBy,
          bloquantesTouchees: comparaison.bloquantesTouchees,
        },
      },
      tx,
    );
  });

  // WF-11 : la divergence est calculée par un job, pas ici. Une
  // publication ne doit pas attendre le parcours de tous les dossiers
  // rattachés, ni échouer parce que l'un d'eux pose problème.
  //
  // Ni échouer parce que la file ne répond pas : la publication est faite,
  // et la dette est en base. La réponse dit seulement que la propagation
  // part à la reprise plutôt que tout de suite, et B-02 l'écrit.
  let divergenceMiseEnFile = false;
  if (veille) {
    try {
      const file = await getQueue();
      await poster(file, JOBS.DIVERGENCE_REGLEMENTAIRE, { nouvelleId: regle.id });
      divergenceMiseEnFile = true;
    } catch (erreur) {
      console.error("[publication] divergence non mise en file, reprise horaire", {
        regle: regle.id,
        cause: erreur instanceof Error ? erreur.message : String(erreur),
      });
    }
  }

  return {
    publiee: regle.id,
    archivee: veille?.id ?? null,
    divergenceAPropager: veille !== null,
    divergenceMiseEnFile,
  };
}
