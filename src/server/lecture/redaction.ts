import { db } from "@/lib/db";
import { echec } from "@/server/http/echecs";
import type { PieceRedigeable } from "@/domain/redaction/entretien";
import type { Version, Paragraphe } from "@/domain/redaction/versions";
import { estFige } from "@/domain/dossiers/etat";
import type { Remarque, GenreRemarque, Ecart } from "@/domain/redaction/relecture";
import {
  AUCUN_RECOUPEMENT,
  destinationNommee,
  nomDeLaDestination,
  recoupements,
  type FaitsDuDossier,
  type Recoupements,
} from "@/domain/redaction/coherence";
import { PIECES_REDIGEABLES, pieceRedigeable, typeDeRedaction } from "@/lib/contenu/redaction";

/**
 * Lecture de la rédaction assistée — R-01 à R-04, WF-08.
 *
 * Deux origines, et le partage n'est pas arbitraire. Les **questions de
 * l'entretien** sont éditoriales : elles ne se vérifient sur le site
 * d'aucune autorité, elles relèvent du métier de la plateforme, et elles
 * restent donc dans le contenu. **Ce que ce dossier-ci a à rédiger** vient
 * de sa checklist : ce sont les pièces dont le remède est « rédiger », et
 * elles dépendent de la règle figée à l'ouverture (INV-3).
 *
 * Le prototype écrivait « Exigée par Hanze University » en dur, pour tous
 * les dossiers. L'exigence suit maintenant la pièce : obligatoire ou
 * complémentaire, telle que le référentiel la classe.
 */

export interface PieceARediger extends PieceRedigeable {
  /** Identifiant du `Document` correspondant dans ce dossier. */
  documentId: string;
  /**
   * Pays de destination, depuis la règle **figée** du dossier (INV-3).
   * WF-08 étape 1 : les attendus d'une pièce rédigée diffèrent fortement
   * d'un pays à l'autre, et ce sont ceux de la procédure sur laquelle le
   * dossier a été ouvert, pas ceux de la règle publiée aujourd'hui.
   *
   * `null` quand le dossier n'a pas de règle figée. La mise en forme le
   * refuse alors : écrire une pièce sans savoir pour quel pays produirait
   * le modèle générique que WF-08 étape 3 écarte explicitement.
   */
  pays: string | null;
  /** Nombre de réponses déjà enregistrées : l'entretien se reprend. */
  reponsesEnregistrees: number;
  /** Version la plus récente, s'il y en a une. */
  dernierRang: number | null;
  /** Dossier déposé, clôturé ou archivé : la pièce se lit et s'exporte, elle ne s'écrit plus. */
  fige: boolean;
}

/**
 * Le type de route (`redaction/[type]`) est rapproché du code de la pièce en
 * base. Le référentiel nomme `lettre_motivation`, la route `lettre-motivation` :
 * un tiret contre un souligné, et rien d'autre.
 */

export async function piecesARediger(
  applicationId: string,
  userId: string,
): Promise<PieceARediger[]> {
  const documents = await db.document.findMany({
    where: { applicationId, application: { userId }, remedy: "REDIGER" },
    include: {
      _count: { select: { interview: true } },
      versions: { orderBy: { rank: "desc" }, take: 1, select: { rank: true } },
      application: { select: { status: true, visaRule: { select: { countryCode: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });

  return documents.flatMap((d) => {
    const type = typeDeRedaction(d.code);
    const modele = type ? pieceRedigeable(type) : undefined;
    // Une pièce à rédiger sans jeu de questions ne s'ouvre pas à moitié :
    // l'entretien guidé est ce qui la distingue d'un champ de texte libre.
    if (!modele) return [];
    return [
      {
        ...modele,
        libelle: d.label,
        exigence: d.required ? "Exigée par la destination" : "Recommandée",
        documentId: d.id,
        pays: d.application.visaRule
          ? nomDeLaDestination(d.application.visaRule.countryCode)
          : null,
        reponsesEnregistrees: d._count.interview,
        dernierRang: d.versions[0]?.rank ?? null,
        fige: estFige(d.application.status),
      },
    ];
  });
}

export async function pieceARediger(
  applicationId: string,
  type: string,
  userId: string,
): Promise<PieceARediger> {
  const trouvee = (await piecesARediger(applicationId, userId)).find((p) => p.type === type);
  if (!trouvee) throw echec("introuvable");
  return trouvee;
}

/**
 * La pièce, pour une écriture — S.232.
 *
 * Réponse d'entretien, version et relecture passaient par `pieceARediger`,
 * qui ne lit que la propriété : un dossier déposé ou clôturé gardait une
 * lettre modifiable, la mise en forme et la relecture y débitaient encore
 * le quota, et sur un dossier déjà purgé le texte écrit n'était plus jamais
 * repris par la purge, qui ne relit pas un dossier portant `purgedAt`
 * (INV-5). Le refus est celui du dépôt d'une pièce (`exigerModifiable`) :
 * la lecture et l'export restent ouverts.
 */
export async function pieceAEcrire(
  applicationId: string,
  type: string,
  userId: string,
): Promise<PieceARediger> {
  const piece = await pieceARediger(applicationId, type, userId);
  if (piece.fige) throw echec("dossier_fige");
  return piece;
}

/** Réponses déjà données, pour que l'entretien reprenne où il s'est arrêté. */
export async function reponsesDeLEntretien(documentId: string): Promise<Record<number, string>> {
  const lignes = await db.interviewAnswer.findMany({
    where: { documentId },
    orderBy: { rank: "asc" },
  });
  return Object.fromEntries(lignes.map((l) => [l.rank, l.answer]));
}

export async function versionsDeLaPiece(documentId: string): Promise<Version[]> {
  const versions = await db.documentVersion.findMany({
    where: { documentId, body: { not: null } },
    orderBy: { rank: "desc" },
  });
  return versions.map((v) => ({
    rang: v.rank,
    enregistreeLe: v.uploadedAt.toISOString(),
    paragraphes: enParagraphes(v.body ?? ""),
    motif: v.changeNote ?? "Enregistrement",
  }));
}

/**
 * Le texte est stocké entier et redécoupé à la lecture. Stocker les
 * paragraphes séparément obligerait à les recoller pour l'export PDF, et
 * une version se relit comme un texte, pas comme un tableau de morceaux.
 *
 * L'intertitre d'un paragraphe est sa première ligne quand elle est courte
 * et sans ponctuation finale — c'est la forme que produit la génération.
 */
export function enParagraphes(texte: string): Paragraphe[] {
  return texte
    .split(/\n{2,}/u)
    .map((bloc) => bloc.trim())
    .filter((bloc) => bloc.length > 0)
    .map((bloc) => {
      const [premiere, ...reste] = bloc.split("\n");
      const estIntertitre =
        premiere !== undefined && premiere.length <= 40 && !/[.!?]$/u.test(premiere.trim());
      return estIntertitre && reste.length > 0
        ? { section: premiere.trim(), texte: reste.join("\n").trim() }
        : { section: "", texte: bloc };
    });
}

/**
 * Ce que R-04 affiche — la décision, et non sa mise en forme.
 *
 * ── Pourquoi elle vit ici, et pas dans la page ──────────────────────
 *
 * Elle y vivait, et la fumée du lot la **recopiait** pour l'éprouver.
 * Une mutation l'a montré : remettre dans la page la condition fautive
 * — décider sur la présence de la clé plutôt que sur la version —
 * laissait la fumée entièrement verte. Elle vérifiait un chemin que
 * personne n'emprunte, ce qui est la façon la plus tranquille de tenir
 * un garde-fou qui ne garde rien. C'est la règle déjà appliquée aux
 * sondes de service : **ce qu'une fumée éprouve doit être ce que la
 * production exécute**.
 *
 * ── La décision elle-même ───────────────────────────────────────────
 *
 * `critiquedAt` n'est posée que par une analyse qui a abouti. Une liste
 * de remarques vide **sous une date** est donc un résultat — « relu,
 * rien à reprendre » — et une absence de date reste une absence.
 *
 * La ligne lisait `redactionConfiguree()`, c'est-à-dire la présence
 * d'`ANTHROPIC_API_KEY`. Aucune analyse n'ayant jamais tourné, la base
 * rendait `[]` et l'écran l'affichait comme un avis favorable sur une
 * lettre que personne n'avait lue. Le branchement de la lecture des
 * pièces a rendu ce chemin ordinaire : toute installation qui veut lire
 * les pièces pose cette clé.
 */
export interface VueDeLaRelecture {
  /** `null` quand aucune analyse n'a tourné — jamais `[]`. */
  remarques: readonly Remarque[] | null;
  /** Recoupements déterministes (RG-08.3), toujours calculés. */
  recoupements: Recoupements;
  texteExistant: boolean;
  /** Le service peut être appelé — jamais « il l'a été ». */
  analysePossible: boolean;
  analyseEnCours: boolean;
  /** La couverture du dossier ouvre l'analyse critique (arbitrage S.80). */
  redactionAssistee: boolean;
  /** Date de la version relue, ISO `AAAA-MM-JJ`. */
  relectureLe: string;
}

export async function vueDeLaRelecture(
  documentId: string,
  faits: FaitsDuDossier,
  /** Passée plutôt que lue : la fumée éprouve les deux réponses. */
  analysePossible: boolean,
  /** Passée pour la même raison : lue par `redactionAssisteeDuDossier`. */
  redactionAssistee: boolean,
): Promise<VueDeLaRelecture> {
  const derniere = await db.documentVersion.findFirst({
    where: { documentId },
    orderBy: { rank: "desc" },
    select: { id: true, uploadedAt: true, body: true, critiquedAt: true },
  });

  const analyseEnCours = Boolean(
    derniere &&
    !derniere.critiquedAt &&
    (await db.relectureReservation.findFirst({
      where: { versionId: derniere.id, state: "EN_COURS", expiresAt: { gt: new Date() } },
      select: { id: true },
    })),
  );
  const remarques = derniere?.critiquedAt ? await remarquesDeLaVersion(derniere.id) : null;

  /*
    Les recoupements ne dépendent ni du service ni du quota : la règle
    d'architecture 2 veut que ce qui est vérifiable sans IA le soit sans
    IA. Ils tournent donc même quand la rédaction n'est pas branchée.
  */
  return {
    remarques,
    recoupements: derniere?.body ? recoupements(derniere.body, faits) : AUCUN_RECOUPEMENT,
    texteExistant: derniere !== null,
    analysePossible,
    analyseEnCours,
    redactionAssistee,
    relectureLe: (derniere?.uploadedAt ?? new Date()).toISOString().slice(0, 10),
  };
}

export async function remarquesDeLaVersion(versionId: string): Promise<Remarque[]> {
  const findings = await db.critiqueFinding.findMany({
    where: { versionId, resolvedAt: null },
    orderBy: { createdAt: "asc" },
  });

  return findings.map((f) => ({
    id: f.id,
    genre: f.kind as GenreRemarque,
    titre: f.title,
    corps: f.body,
    ...(ecartsDe(f.gaps) ? { ecarts: ecartsDe(f.gaps)! } : {}),
    action: f.kind === "INCOHERENCE" ? "Corriger le passage" : "Reprendre ce paragraphe",
    ...(f.kind === "INCOHERENCE" ? { actionSecondaire: "Voir la pièce citée" } : {}),
  }));
}

/**
 * RG-08.3 : une incohérence nomme les deux valeurs qui divergent **et** la
 * pièce qui les porte. Sans la source, le candidat ne sait pas laquelle des
 * deux corriger.
 */
function ecartsDe(gaps: unknown): readonly [Ecart, Ecart] | null {
  if (!Array.isArray(gaps) || gaps.length !== 2) return null;
  const lus = gaps.map((g) =>
    typeof g === "object" && g !== null && "source" in g && "valeur" in g
      ? { source: String((g as Ecart).source), valeur: String((g as Ecart).valeur) }
      : null,
  );
  return lus[0] && lus[1] ? [lus[0], lus[1]] : null;
}

export { PIECES_REDIGEABLES };

/**
 * Ce que le dossier sait de lui-même, pour les recoupements de RG-08.3.
 *
 * Tout vient de la règle **figée** (INV-3), et rien de la règle publiée
 * aujourd'hui : un dossier ouvert sur un minimum B1 se recoupe sur B1,
 * même si la procédure en demande B2 depuis. Recouper sur la règle
 * courante ferait apparaître un écart que le candidat n'a pas créé.
 *
 * Un code de destination hors du lexique rend `destination: null`, et le
 * recoupement s'abstient au lieu de deviner — l'écran le dit alors.
 */
export async function faitsDuDossier(
  applicationId: string,
  userId: string,
): Promise<FaitsDuDossier> {
  const dossier = await db.application.findFirst({
    where: { id: applicationId, userId },
    select: { visaRule: { select: { countryCode: true, rules: true } } },
  });
  const regle = dossier?.visaRule ?? null;
  return {
    destination: regle ? (destinationNommee(regle.countryCode) ?? null) : null,
    niveauLangueMin: regle ? niveauMinimum(regle.rules) : null,
  };
}

/**
 * `rules` est un `jsonb` : il est lu défensivement, et une valeur d'un
 * autre type vaut absence. Le schéma le garantit à l'écriture, il ne le
 * garantit pas sur une ligne écrite avant lui.
 */
function niveauMinimum(rules: unknown): string | null {
  if (typeof rules !== "object" || rules === null) return null;
  const valeur = (rules as Record<string, unknown>).niveau_langue_min;
  return typeof valeur === "string" && valeur.trim().length > 0 ? valeur : null;
}
