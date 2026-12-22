import { db } from "@/lib/db";

/**
 * Journal d'audit — RG-15.1, RG-15.3.
 *
 * « Tout accès administrateur à une pièce d'identité est journalisé avec
 * motif obligatoire. » Le motif est obligatoire dans la signature, et la
 * base refuse une ligne dont le motif est vide : il n'y a donc pas de
 * chemin où l'on journalise sans dire pourquoi.
 *
 * Ce qui se journalise et ce qui ne se journalise pas est une décision, pas
 * un réflexe. Journaliser chaque lecture d'écran remplirait la table de
 * bruit et rendrait introuvable l'accès qui compte. Sont journalisés : les
 * accès aux pièces d'un candidat par un opérateur, les décisions qui
 * changent l'état d'un compte ou d'un paiement, et les publications de
 * règle.
 */

export type ActionAuditee =
  | "piece.consultation"
  | "piece.purge"
  /**
   * La purge, depuis la console du serveur, d'un objet du périmètre validé
   * de l'inventaire du stockage — S.152. L'auteur est `console:<nom>`.
   */
  | "piece.purge.inventaire"
  /**
   * Une erreur de lecture signalée par le candidat — S.157. Elle ouvre la
   * revue manuelle de la lecture (B-05) : c'est un changement du sort de
   * la pièce, pas une consultation. L'auteur est le candidat ; les
   * détails disent quelles valeurs il désigne, jamais leur bonne valeur.
   */
  | "piece.signalement"
  | "dossier.consultation"
  | "compte.suspension"
  /**
   * Un rôle donné ou retiré — depuis la console du serveur (S.115), ou
   * depuis B-03 par un super-administrateur (S.210). Les détails disent
   * l'ancien et le nouveau rôle, et les sessions fermées.
   */
  | "compte.role"
  /** Un compte interne créé depuis B-03 par un super-administrateur (S.210). */
  | "compte.creation.interne"
  /**
   * Double authentification — S.214. Activation, désactivation et
   * renouvellement des codes de secours par le titulaire ; blocage après
   * une série de codes faux ; connexion avec un code de secours ;
   * réinitialisation par un super-administrateur (motif obligatoire).
   * Jamais un code ni un secret dans les détails.
   */
  | "compte.second_facteur.activation"
  | "compte.second_facteur.desactivation"
  | "compte.second_facteur.codes"
  | "compte.second_facteur.blocage"
  | "compte.second_facteur.secours"
  | "compte.second_facteur.reinitialisation"
  /**
   * Un geste du sommet refusé à un compte qui ne l'est pas (S.210) : la
   * route, le rôle de l'appelant. Écrit par le composeur, sous débit.
   */
  | "acces.refuse"
  | "compte.retablissement"
  | "compte.suppression"
  /**
   * Le code de vérification renvoyé par un administrateur — S.121. Le
   * code lui-même n'est jamais journalisé : il ouvre le compte.
   */
  | "compte.verification"
  /**
   * La relance, par un administrateur, d'une suppression restée à
   * mi-chemin — S.121. Distincte de `compte.suppression`, que la
   * suppression écrit elle-même à son achèvement sous l'acteur système :
   * celle-ci dit qui a relancé et pourquoi, l'autre dit que c'est fini.
   */
  | "compte.relance"
  | "compte.export"
  | "partage.retrait"
  | "paiement.remboursement"
  /** Remboursement FedaPay fait au tableau de bord, déclaré en B-04 (S.91). */
  | "paiement.remboursement.manuel"
  /** Revue manuelle d'un remboursement tranchée en B-04 (M4, D-11). */
  | "paiement.remboursement.tranche"
  | "paiement.reconciliation"
  /**
   * Un second constat sur une transaction dont l'écart était refermé —
   * décision D-9. Le constat précédent et sa résolution partent ici.
   */
  | "paiement.ecart.rouvert"
  /** Une facture ou un avoir émis à la confirmation du fournisseur (M.C). */
  | "facture.emission"
  /**
   * Une pièce réelle dont le code de certification est obtenu à la
   * reprise, après un premier échec — S.158.
   */
  | "facture.certification"
  | "regle.publication"
  /**
   * La remise en ligne d'une fiche que l'échéance avait dépubliée — B-01.
   *
   * Distincte de `regle.publication` : elle ne crée aucune version et ne
   * propage aucune divergence. Elle rend à l'affichage candidat une règle
   * qui en était sortie, et c'est à ce titre qu'elle se trace. La route
   * de relecture argumentait l'absence de ligne par RG-14.4 — « la preuve
   * de diligence est `verifiedAt`, `verifiedBy` » — ce qui est juste pour
   * la relecture et muet sur la remise en ligne : ces deux champs disent
   * qui a relu, pas qu'une règle est redevenue visible.
   */
  | "regle.republication"
  /**
   * Le relevé « à jour » d'un brouillon jamais publié — R-9, S.243.
   *
   * Sur un tel brouillon, `verifiedBy` est le rédacteur que WF-14 § 4
   * compare au publicateur : le relevé ne l'écrit plus. Qui a relu la
   * source n'a alors plus de colonne pour le dire, et se trace ici.
   */
  | "regle.releve-brouillon"
  /**
   * La programmation d'une publication, son annulation, et le refus que
   * la passe oppose le jour dit — S.227. La publication elle-même, quand
   * elle a lieu, reste `regle.publication`.
   */
  | "regle.publication.programmee"
  | "regle.publication.programmation_annulee"
  | "regle.publication.programmation_refusee"
  | "contenu.publication"
  /**
   * La naissance d'un guide ou d'un article — B-08.
   *
   * L'écran de la liste porte `MENTION_AUDIT`, « chaque action est
   * horodatée au journal d'audit avec ton identifiant », et la seule
   * action qu'il déclenche n'y était pas. Créer un consultant se
   * journalise (`consultant.creation`) ; créer la page qu'un public lira
   * ne se journalisait pas.
   */
  | "contenu.creation"
  | "revue.decision"
  // Les deux exports du back-office. Emporter un journal entier ou un
  // grand livre laisse une trace comme n'importe quel autre accès à
  // l'intégralité de quelque chose — c'est elle qui dira, après coup,
  // qui a emporté quoi.
  | "journal.export"
  | "paiements.export"
  /** L'export du détail des appels IA d'une période — B-07, S.122. */
  | "couts-ia.export"
  /**
   * Une passe de rapprochement lancée depuis B-04 — S.122. Les passes du
   * worker s'écrivent `paiement.reconciliation` sous l'acteur système ;
   * celle-ci porte le nom de l'administrateur qui l'a déclenchée.
   */
  | "paiement.rapprochement.manuel"
  // B-09 — l'habilitation d'un consultant et son retrait. RG-12.1 exige la
  // vérification ; ce sont ces lignes qui disent qui l'a faite, quand, et
  // sur quoi elle portait. Un retrait date l'accréditation sans l'effacer,
  // et le journal garde la suite des gestes que la table, elle, écrase.
  | "consultant.creation"
  | "consultant.habiliter"
  | "consultant.retirer"
  | "consultant.suspendre"
  | "consultant.retablir"
  /**
   * La correction de la date réelle d'un dépôt — S.89. Elle commande la
   * conservation et les relances : l'ancienne et la nouvelle valeur, et
   * les échéances recalculées, partent au journal avec le motif.
   */
  | "dossier.depot.correction"
  /** Une demande de correction du candidat non retenue — S.90. */
  | "dossier.depot.correction.refus"
  | "dossier.completude.relecture"
  /**
   * Les textes juridiques — S.101. La modification des variables (avec
   * l'ancienne et la nouvelle valeur), la validation d'un texte (avec son
   * relecteur nommé), et chaque republication qu'une modification entraîne.
   */
  | "juridique.variables"
  | "juridique.validation"
  | "juridique.publication";

export interface EcritureAudit {
  acteurId: string;
  action: ActionAuditee;
  /** Ce sur quoi porte l'accès : `application:<id>`, `document:<id>`… */
  cible: string;
  /** Pourquoi. Jamais vide — c'est ce qui rend le journal relisible. */
  motif: string;
  details?: Record<string, unknown>;
}

export async function journaliser(
  ecriture: EcritureAudit,
  /**
   * La transaction de l'écriture qu'on journalise, quand les deux doivent
   * tenir ou tomber ensemble — un changement de rôle sans sa trace est ce
   * que S.115 supprime. Par défaut, la base.
   */
  client: Pick<typeof db, "auditLog"> = db,
): Promise<void> {
  const motif = ecriture.motif.trim();
  if (motif.length === 0) {
    throw new Error("RG-15.1 : un accès journalisé porte un motif non vide");
  }
  await client.auditLog.create({
    data: {
      actorId: ecriture.acteurId,
      action: ecriture.action,
      target: ecriture.cible,
      reason: motif,
      metadata: (ecriture.details ?? null) as never,
    },
  });
}

/**
 * Accès à une pièce par un opérateur : la lecture et l'écriture du journal
 * ne se séparent pas. Le motif est un paramètre de la fonction qui ouvre la
 * pièce, et non un appel voisin qu'on peut omettre.
 */
export async function ouvrirSousJournal<T>(
  ecriture: EcritureAudit,
  lecture: () => Promise<T>,
): Promise<T> {
  await journaliser(ecriture);
  return lecture();
}
