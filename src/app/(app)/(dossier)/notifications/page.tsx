import type { Metadata } from "next";
import { Alertes } from "./Alertes";
import { db } from "@/lib/db";
import { alertesDuCandidat, divergenceAArbitrer } from "@/server/lecture/alertes";
import { exigerCandidat } from "@/server/securite/page";
import { delaiInstructionJours } from "@/server/vue/dossier";
import { dateDeDepot } from "@/domain/dossiers/faisabilite";

/**
 * T-01 — Alertes, et T-02 en surface d'arbitrage. WF-11.
 *
 * Rendu à la demande : les alertes se datent en relatif — « Il y a 2 heures »
 * figé au build vieillirait d'un jour par jour.
 *
 * La divergence affichée est la plus ancienne non arbitrée : s'il y en a
 * plusieurs, c'est celle qui attend depuis le plus longtemps qui passe
 * devant. Aucune n'est affichée quand il n'y en a pas — un écran
 * d'arbitrage permanent ne se lit plus.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Alertes",
  description:
    "Ce qui a changé sur tes dossiers, ce que cela implique, et d'où vient l'information.",
};

export default async function PageNotifications() {
  const acteur = await exigerCandidat("/notifications");

  const [page, migration] = await Promise.all([
    alertesDuCandidat(acteur.id),
    db.ruleMigration.findFirst({
      where: { decision: null, application: { userId: acteur.id } },
      /*
        La divergence qui vise la **version la plus récente**, et non la
        plus ancienne à avoir été posée.

        Un dossier peut en porter plusieurs : depuis que la propagation
        rattrape les dossiers restés deux versions en arrière, celui qui
        n'a pas arbitré v2 reçoit aussi v3. Montrer la plus ancienne lui
        présentait d'abord une comparaison morte — v2 est archivée, la
        migration en est refusée — qu'il devait écarter avant de voir
        celle qui compte.
      */
      orderBy: { toRule: { version: "desc" } },
      include: {
        application: {
          select: { targetDate: true, visaRule: { select: { rules: true } } },
        },
      },
    }),
  ]);

  const depart = migration?.application.targetDate?.toISOString().slice(0, 10);
  const delai = delaiInstructionJours(migration?.application.visaRule?.rules);

  const divergence = migration
    ? await divergenceAArbitrer(migration.id, acteur.id).then((vue) => ({
        dossierId: migration.applicationId,
        migrationId: migration.id,
        pays: vue.destination,
        ancienne: vue.ancienne,
        nouvelle: vue.nouvelle,
        pieces: vue.pieces,
        blocage: vue.blocage,
        /*
          Le dépôt, et non la date cible : c'est le jour du dépôt qui
          décide de la version applicable. L'écran annonçait la nouvelle
          version — et le montant supplémentaire à réunir — sur un dossier
          qui déposera avant son entrée en vigueur.
        */
        ...(depart ? { depot: dateDeDepot(depart, delai) } : {}),
        detecteeLe: migration.createdAt.toISOString().slice(0, 10),
        // INV-8, R-13 : la source officielle de la version proposée et sa
        // date de vérification, pas le nom de la plateforme ni le jour où
        // la ligne a été écrite.
        ...vue.mention,
      }))
    : undefined;

  return (
    <Alertes
      alertes={page.alertes}
      nonLues={page.nonLues}
      total={page.total}
      maintenant={new Date().toISOString()}
      divergence={divergence}
    />
  );
}
