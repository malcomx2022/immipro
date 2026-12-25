import { z } from "zod";
import { route } from "@/server/http/route";
import { journalDeLaVue } from "@/server/lecture/backoffice";
import { CATEGORIES, type CategorieAudit } from "@/domain/backoffice/audit";

const PERIODE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Date attendue au format AAAA-MM-JJ");
const CATEGORIE = z.enum(CATEGORIES as unknown as [CategorieAudit, ...CategorieAudit[]]);

/**
 * Journal d'audit — B-06, RG-15.1.
 *
 * Il se lit, il ne s'écrit pas depuis ici, et il ne s'efface pas : un
 * journal qu'un administrateur peut modifier ne prouve rien. Le motif est
 * rendu tel quel, entier — c'est lui qu'on relit six mois plus tard.
 *
 * R-12 (S.246) : la période et les catégories se lisent en base, comme
 * celles de l'export. La route rendait les deux cents lignes les plus
 * récentes du journal, et l'écran filtrait dedans : une catégorie absente
 * de ces lignes passait pour une période sans écriture. `total` dit ce que
 * le périmètre compte, la page n'en porte que les plus récentes.
 */
export const GET = route({
  nom: "admin.journal",
  acces: "admin",
  limite: "lecture",
  requete: z.object({
    du: PERIODE,
    au: PERIODE,
    categorie: z.union([CATEGORIE, z.array(CATEGORIE)]).optional(),
  }),
  async traiter({ requete }) {
    const categories =
      requete.categorie === undefined
        ? []
        : Array.isArray(requete.categorie)
          ? requete.categorie
          : [requete.categorie];
    return journalDeLaVue({ du: requete.du, au: requete.au }, categories);
  },
});
