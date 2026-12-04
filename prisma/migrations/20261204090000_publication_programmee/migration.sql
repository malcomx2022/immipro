-- S.227 : publication programmée d'une version de règle (WF-14 §5, C-13).
-- Additive : trois colonnes nulles, aucune ligne existante réécrite.

ALTER TABLE "VisaRule" ADD COLUMN "publicationPrevueLe" DATE;
ALTER TABLE "VisaRule" ADD COLUMN "publicationPrevueParId" TEXT;
ALTER TABLE "VisaRule" ADD COLUMN "publicationPrevueMotif" TEXT;

-- Les trois vont ensemble : une date sans auteur ni motif ne se publie pas.
ALTER TABLE "VisaRule" ADD CONSTRAINT "visa_rule_programmation_complete" CHECK (
    ("publicationPrevueLe" IS NULL AND "publicationPrevueParId" IS NULL AND "publicationPrevueMotif" IS NULL)
    OR ("publicationPrevueLe" IS NOT NULL AND "publicationPrevueParId" IS NOT NULL AND "publicationPrevueMotif" IS NOT NULL)
);
-- Seul un brouillon jamais publié porte une programmation : la publication
-- doit la lever dans la même écriture qui met la version en vigueur.
ALTER TABLE "VisaRule" ADD CONSTRAINT "visa_rule_programmation_brouillon" CHECK (
    "publicationPrevueLe" IS NULL OR ("status" = 'DRAFT' AND "publishedAt" IS NULL)
);

-- La passe horaire cherche les programmations échues.
CREATE INDEX "VisaRule_publicationPrevueLe_idx" ON "VisaRule"("publicationPrevueLe");
