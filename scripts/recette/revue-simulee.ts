/**
 * Revue simulée du banc — S.226, 03/12/2026.
 *
 * ── Le défaut ───────────────────────────────────────────────────────────
 *
 * La graine du référentiel (`prisma/seed/visa-rules.data.ts`) porte les
 * dates réelles de la dernière vérification et de la prochaine revue
 * (INV-8) : NL au 01/12/2026, CH au 15/11/2026. Le filtre candidat
 * (`filtrePourCandidat`, RG-14.1) retire une fiche dont la revue est
 * dépassée. Depuis le 02/12, tout banc neuf n'affichait donc plus aucune
 * destination néerlandaise ni suisse : dix-huit scénarios de
 * `test:photos` en 404 sur la porte de #367, sans rapport avec la diff.
 * La production a connu le même effet le 03/12, à raison.
 *
 * ── Ce que fait le banc ─────────────────────────────────────────────────
 *
 * Décision du responsable du 03/12 : la graine et ses dates ne changent
 * pas ; seule la base jetable du banc reçoit, après la graine, une revue
 * simulée à quinze jours du jour du test pour les fiches publiées dont
 * la revue est échue. `verifiedAt` et `verifiedBy` restent ceux de la
 * graine : le banc ne prétend pas avoir vérifié quoi que ce soit, il
 * repousse seulement l'échéance qui masquerait l'écran à éprouver.
 *
 * Rien d'autre n'est touché : une fiche en brouillon ou archivée le reste,
 * une revue encore à venir garde sa date, et la fin prévue (`effectiveTo`,
 * C-13) n'est pas prolongée — une version 2027 manquante doit rester
 * visible comme telle.
 */

/**
 * Écart entre le jour du test et la revue simulée, en jours. Il doit
 * tenir sous `HORIZON_VEILLE_JOURS` (30) : la fiche reste alors à la fois
 * montrée au candidat et dans la file B-01, l'état que les parcours de
 * veille éprouvent. À soixante jours, la file la perdait (essai du 03/12).
 */
export const DELAI_DE_REVUE_SIMULEE = 15;

/** Le jour civil UTC, comme `filtrePourCandidat` le calcule. */
export function jourDuBanc(maintenant: Date): Date {
  return new Date(
    Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate()),
  );
}

/** La prochaine revue posée par le banc sur une fiche échue. */
export function revueSimulee(maintenant: Date): Date {
  const jour = jourDuBanc(maintenant);
  return new Date(jour.getTime() + DELAI_DE_REVUE_SIMULEE * 86_400_000);
}

/**
 * La seule écriture du banc : fiches publiées, revue strictement passée.
 * `$1` = revue simulée, `$2` = jour du banc.
 */
export const SQL_REVUE_SIMULEE = `UPDATE "VisaRule"
  SET "nextReviewAt" = $1::date
  WHERE status = 'PUBLISHED' AND "nextReviewAt" < $2::date
  RETURNING "countryCode", "visaType", version`;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Les paramètres de la requête, au format date que PostgreSQL attend. */
export function parametresDeLaRevueSimulee(maintenant: Date): [string, string] {
  return [iso(revueSimulee(maintenant)), iso(jourDuBanc(maintenant))];
}
