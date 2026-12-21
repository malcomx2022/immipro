"use client";

import Link from "next/link";
import { useState } from "react";
import { BlocEchec } from "@/components/ui/BlocEchec";
import { Button } from "@/components/ui/Button";
import { appeler } from "@/lib/api";
import type { EchecCandidat } from "@/server/http/echecs";
import type { Alerte, FiltreAlerte } from "@/domain/notifications/alerte";
import {
  FILTRES,
  LIBELLE_FILTRE,
  MENTION_PORTEE,
  compterNonLues,
  filtrer,
  libelleContexte,
  mentionDeLaCoupe,
  titreAlerte,
  toutMarquerLu,
} from "@/domain/notifications/alerte";
import type { VersionRegle } from "@/domain/notifications/divergence";
import type { EvolutionDesPieces } from "@/domain/rules/comparaison";
import type { BlocageDeMigration } from "@/domain/notifications/divergence";
import { cn } from "@/lib/utils";
import { DivergenceReglementaire } from "./DivergenceReglementaire";

/**
 * T-01 — Alertes. WF-11.
 *
 * Une alerte dit ce qui a changé, ce que ça implique pour ce dossier-ci, et
 * d'où l'information vient (INV-8). Celle qui appelle un arbitrage ouvre
 * T-02 depuis la liste : la décision se prend là où la nouvelle est lue.
 */
export interface AlertesProps {
  alertes: readonly Alerte[];
  /**
   * Non lues du **compte**, comptées en base.
   *
   * Et non de la liste servie : elle est coupée à cinquante, et l'ordre de
   * la coupe plaçait les non lues en dernier — le bandeau annonçait donc
   * « Aucune alerte non lue » à quelqu'un qui en avait trois. Le compte
   * local reste celui qui suit les clics, le serveur donne le point de
   * départ.
   */
  nonLues: number;
  /** Total en base, pour dire ce que la page ne montre pas. */
  total: number;
  /** Horodatage de rendu, passé par le serveur pour que « Il y a 2 heures » soit stable. */
  maintenant: string;
  /**
   * Divergence à arbitrer. Absente quand il n'y en a aucune — un écran
   * d'arbitrage permanent cesse d'être lu, et le jour où il porte un
   * changement critique, personne ne l'ouvre.
   */
  divergence?: {
    /** De quoi écrire l'arbitrage : sans eux, l'écran ne peut que se fermer. */
    dossierId: string;
    migrationId: string;
    pays: string;
    ancienne: VersionRegle;
    nouvelle: VersionRegle;
    /** Ce que la checklist gagne et perd — nommé, jamais par son code. */
    pieces?: EvolutionDesPieces;
    /** RG-14.1 — ce qui empêche de migrer, quand quelque chose l'empêche. */
    blocage?: BlocageDeMigration;
    depot?: string;
    detecteeLe: string;
    verifieeLe: string;
    source: string;
  };
}

export function Alertes({ alertes, nonLues: nonLuesServeur, total, maintenant, divergence }: AlertesProps) {
  const [liste, setListe] = useState<readonly Alerte[]>(alertes);
  const [filtre, setFiltre] = useState<FiltreAlerte>("TOUTES");
  /*
    La divergence que la feuille arbitre, figée à son ouverture (C-14).

    Arbitrer lance `router.refresh()` pour que la liste perde l'alerte
    tranchée, et la page ne passe plus alors de divergence — ou passe la
    suivante. La feuille rendue sur la prop disparaissait avec sa
    confirmation, avant que le candidat l'ait lue ; c'est lui qui ferme.
  */
  const [arbitrage, setArbitrage] = useState<AlertesProps["divergence"] | null>(null);
  const feuille = arbitrage ?? divergence;
  const [envoi, setEnvoi] = useState(false);
  const [echec, setEchec] = useState<EchecCandidat | null>(null);

  /*
    Le bouton marquait la liste **en mémoire** et n'appelait rien : les
    pastilles disparaissaient jusqu'au rechargement, puis revenaient
    toutes. `PUT /api/notifications/[id]`, seule écriture de `readAt` du
    produit, n'était invoqué par aucun écran.

    L'état local ne bouge qu'après la réponse : montrer une liste lue que
    le serveur n'a pas enregistrée redirait le même mensonge, une seconde
    plus tôt.
  */
  async function marquerTout() {
    setEnvoi(true);
    setEchec(null);
    const resultat = await appeler("/api/notifications", { methode: "PUT" });
    setEnvoi(false);
    if (resultat.ok) setListe(toutMarquerLu(liste));
    else setEchec(resultat.echec);
  }

  const date = new Date(maintenant);
  const visibles = filtrer(liste, filtre);
  /*
    Le serveur donne le compte du compte ; les clics de cette page le font
    baisser. `lues` est ce que cette page a marqué lu depuis le rendu, et
    non un recomptage de la liste — recompter sur une liste coupée est
    précisément ce qui faisait dire « aucune » à trois non lues.
  */
  const lues = compterNonLues(alertes) - compterNonLues(liste);
  const nonLues = Math.max(0, nonLuesServeur - lues);
  const coupe = mentionDeLaCoupe(alertes.length, total);

  return (
    <div className="mx-auto flex w-full max-w-colonne flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1
          id="contenu"
          tabIndex={-1}
          className="text-24 font-semibold text-ink-900 outline-none md:text-32"
        >
          Alertes
        </h1>
        <Button
          variante="lien"
          disabled={nonLues === 0}
          chargement={envoi}
          raisonDesactivation="Toutes tes alertes sont déjà lues."
          onClick={() => void marquerTout()}
        >
          Tout marquer lu
        </Button>
      </div>

      {echec ? <BlocEchec echec={echec} /> : null}

      <p aria-live="polite" className="text-14 text-ink-700">
        {nonLues === 0
          ? "Aucune alerte non lue."
          : `${nonLues} ${nonLues > 1 ? "alertes non lues" : "alerte non lue"}.`}
      </p>

      {/* Des filtres, pas des onglets (revue M12) : aucun panneau ne leur
          répond, et un `tablist` sans flèches ni `aria-controls` promettait
          un clavier qu'il n'avait pas. `aria-pressed`, comme les filtres du
          back-office. */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer les alertes">
        {FILTRES.map((cle) => (
          <button
            key={cle}
            type="button"
            aria-pressed={filtre === cle}
            onClick={() => setFiltre(cle)}
            className={cn(
              "flex min-h-touch items-center rounded-sm border px-3.5 text-14",
              filtre === cle
                ? "border-ink-900 bg-ink-900 text-white"
                : "border-ink-300 bg-white text-ink-900",
            )}
          >
            {LIBELLE_FILTRE[cle]}
          </button>
        ))}
      </div>

      {visibles.length === 0 ? (
        <p className="rounded-lg bg-ink-100 p-4 text-pretty text-14 text-ink-700">
          Aucune alerte dans cette catégorie. Les alertes réglementaires
          arrivent quand une exigence change sur l&apos;un de tes dossiers ouverts.
        </p>
      ) : (
        <ul className="flex flex-col">
          {visibles.map((alerte) => (
            <li
              key={alerte.id}
              className="flex flex-col gap-1.5 border-t border-ink-300 py-4"
            >
              <div className="flex items-start gap-2.5">
                {/* Le point ne porte jamais l'information seul : le libellé
                    « non lue » est écrit pour le lecteur d'écran. */}
                {alerte.lue ? null : (
                  <>
                    <span
                      aria-hidden="true"
                      className="mt-2 h-2 w-2 flex-none rounded-full bg-accent-500"
                    />
                    <span className="sr-only">Non lue.</span>
                  </>
                )}
                <span className="text-pretty text-16 font-medium text-ink-900">
                  {titreAlerte(alerte, maintenant.slice(0, 10))}
                </span>
              </div>
              <p className="text-pretty text-14 text-ink-700">{alerte.corps}</p>
              <p className="text-13 text-ink-500">{libelleContexte(alerte, date)}</p>
              {alerte.arbitrage && divergence ? (
                <Button
                  variante="secondaire"
                  className="mt-1 self-start"
                  onClick={() => setArbitrage(divergence)}
                >
                  Choisir la version à appliquer
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {/* Une liste coupée qui ne dit pas qu'elle est coupée se lit comme une
          liste complète. La phrase nomme aussi l'ordre de la coupe : savoir
          ce qui manque vaut mieux que savoir qu'il manque quelque chose. */}
      {coupe ? <p className="text-pretty text-13 text-ink-500">{coupe}</p> : null}

      <div className="flex flex-col gap-2 border-t border-ink-300 pt-4">
        <Link
          href="/compte/rappels"
          className="flex min-h-touch items-center text-14 text-accent-700 underline"
        >
          Régler mes alertes par email
        </Link>
        <p className="text-pretty text-13 text-ink-500">{MENTION_PORTEE}</p>
      </div>

      {/* La clé repart d'un état vierge quand une autre divergence prend la
          place : la confirmation d'un arbitrage ne vaut que pour lui. */}
      {feuille ? (
        <DivergenceReglementaire
          key={feuille.migrationId}
          ouverte={arbitrage !== null}
          onFermer={() => setArbitrage(null)}
          {...feuille}
        />
      ) : null}
    </div>
  );
}
