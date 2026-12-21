"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { documentsALire, reserveDeLAcceptation, type Publiees } from "@/domain/comptes/acceptation";
import { BlocEchec } from "@/components/ui/BlocEchec";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { LienNouvelOnglet } from "@/components/ui/LienNouvelOnglet";
import {
  CHAMP_TELEPHONE,
  normaliserTelephone,
  TELEPHONE_INTERNATIONAL,
} from "@/domain/comptes/profil";
import { motDePasseRecevable } from "@/domain/comptes/mot-de-passe";
import { avecSuite, versLaVerification } from "@/domain/comptes/suite";
import {
  annonceDeReprise,
  reponsesAEnvoyer,
  repriseDuSimulateur,
} from "@/domain/simulateur/reprise";
import { useReponsesDeSession } from "@/lib/simulation-session";
import { appeler } from "@/lib/api";
import type { EchecCandidat } from "@/server/http/echecs";
import { JaugeMotDePasse } from "../JaugeMotDePasse";

const NOMMES = ["conditions", "donnees"] as const;

/**
 * A-01 — Inscription.
 *
 * Le bouton reste désactivé tant que les conditions ne sont pas acceptées ou
 * que le mot de passe est trop court, et dit laquelle des deux raisons
 * s'applique : un bouton gris sans explication est un défaut.
 *
 * La réponse du serveur est la même que l'adresse soit libre ou déjà prise,
 * et l'écran mène donc à la vérification dans les deux cas. C'est l'email
 * reçu qui distingue les deux : un formulaire d'inscription ne doit pas
 * servir à vérifier si quelqu'un a un compte ici.
 *
 * Un formulaire (revue du 07/10/2026, M11) : Entrée crée le compte quand
 * tout est rempli, et le gestionnaire de mots de passe propose d'enregistrer
 * la paire `email` / `password`.
 *
 * ── La suite et le simulateur (R-7, revue du 21/12/2026) ─────────────
 *
 * L'écran menait à `/verification` nu : la suite posée par « Ouvrir un
 * dossier » ou par les tarifs s'arrêtait ici. Elle est maintenant portée à
 * la vérification, et à la connexion pour qui a déjà un compte.
 *
 * Il disait aussi « Tes réponses du simulateur sont conservées et
 * rattachées à ce compte » sans rien envoyer. Les réponses que le profil
 * sait garder partent avec la création (WF-02 étape 3), et la phrase ne
 * nomme que celles-là ; sans réponse à reprendre, elle ne s'affiche pas.
 */
export function Inscription({
  publiees,
  suite = null,
}: {
  publiees: Publiees;
  suite?: string | null;
}) {
  /*
    Les textes publiés sont lus par la page, en base (S.101) : la réserve
    disparaît le jour où un texte est validé dans le back-office, sans
    redéploiement, et la case mène alors au texte qu'elle fait accepter.
  */
  const reserve = reserveDeLAcceptation(NOMMES, publiees);
  const aLire = documentsALire(NOMMES, publiees);
  const router = useRouter();
  const [envoi, setEnvoi] = useState(false);
  const [echec, setEchec] = useState<EchecCandidat | null>(null);
  const [nom, setNom] = useState("");
  const [email, setEmail] = useState("");
  const [telephone, setTelephone] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  const [conditions, setConditions] = useState(false);
  const idJauge = useId();
  // `null` au rendu serveur et pendant l'hydratation : rien n'est annoncé
  // avant d'avoir été lu.
  const reponses = useReponsesDeSession();
  const annonce = annonceDeReprise(repriseDuSimulateur(reponses));

  const longueurOk = motDePasseRecevable(motDePasse);
  const telephoneNormalise = normaliserTelephone(telephone);
  const telephoneOk = telephoneNormalise === "" || TELEPHONE_INTERNATIONAL.test(telephoneNormalise);
  const complet = Boolean(nom && email && longueurOk && conditions && telephoneOk);

  async function creer() {
    if (!complet || envoi) return;
    setEnvoi(true);
    setEchec(null);
    const [prenom, ...reste] = nom.trim().split(/\s+/u);
    const simulation = reponsesAEnvoyer(reponses);
    const resultat = await appeler<{ etape: string }>("/api/comptes", {
      corps: {
        email: email.trim(),
        motDePasse,
        ...(telephoneNormalise ? { telephone: telephoneNormalise } : {}),
        ...(prenom ? { prenom } : {}),
        ...(reste.length > 0 ? { nom: reste.join(" ") } : {}),
        ...(Object.keys(simulation).length > 0 ? { simulation } : {}),
      },
    });
    if (resultat.ok) {
      router.push(versLaVerification(suite));
      return;
    }
    setEnvoi(false);
    setEchec(resultat.echec);
  }

  const raison = !conditions
    ? "Accepte les conditions d'utilisation pour créer le compte."
    : !longueurOk
      ? "Le mot de passe doit faire au moins dix caractères."
      : !telephoneOk
        ? CHAMP_TELEPHONE.aide
        : "Renseigne ton nom et ton adresse email.";

  return (
    <form
      noValidate
      aria-labelledby="contenu"
      onSubmit={(e) => {
        e.preventDefault();
        void creer();
      }}
      className="mx-auto flex w-full max-w-gabarit flex-col gap-8 px-4 pb-8 md:flex-row md:gap-16 md:px-12 md:py-6"
    >
      <div className="flex flex-col gap-5 md:w-formulaire md:flex-none">
        <div className="flex flex-col gap-2">
          <h1
            id="contenu"
            tabIndex={-1}
            className="text-pretty text-24 font-semibold text-ink-900 outline-none md:text-32"
          >
            Crée ton compte
          </h1>
          {annonce ? <p className="text-pretty text-16 text-ink-700">{annonce}</p> : null}
        </div>

        <div className="flex flex-col gap-4">
          <Input
            libelle="Prénom et nom"
            name="name"
            autoComplete="name"
            placeholder="Aline Dossou"
            value={nom}
            onChange={(e) => setNom(e.target.value)}
          />
          <Input
            libelle="Adresse email"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="aline.dossou@email.com"
            aide="C'est là qu'arrivent les alertes de changement de règles."
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            libelle="Numéro Mobile Money"
            type="tel"
            name="tel"
            autoComplete="tel"
            placeholder="+229 01 97 00 00 42"
            aide={`${CHAMP_TELEPHONE.aide} Facultatif ici, tu peux le renseigner plus tard.`}
            erreur={telephoneOk ? undefined : CHAMP_TELEPHONE.aide}
            value={telephone}
            onChange={(e) => setTelephone(e.target.value)}
          />

          <div className="flex flex-col gap-1.5">
            <Input
              libelle="Mot de passe"
              type="password"
              name="password"
              autoComplete="new-password"
              placeholder="Au moins 10 caractères"
              aria-describedby={idJauge}
              value={motDePasse}
              onChange={(e) => setMotDePasse(e.target.value)}
            />
            <JaugeMotDePasse motDePasse={motDePasse} id={idJauge} />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          {/* La case nomme deux pages que le registre déclare absentes, et
              vers lesquelles rien ne mène : le pied de page a retiré ses
              liens pour cette raison, l'acceptation ne l'avait pas suivi.
              La phrase se déduit du registre et disparaîtra avec lui — et
              elle se lit avant la case, comme sur l'écran de paiement. */}
          {reserve ? <p className="text-pretty text-13 text-ink-500">{reserve}</p> : null}
          {aLire.length > 0 ? (
            <p className="text-pretty text-13 text-ink-500">
              À lire avant de cocher :{" "}
              {aLire.map((d, i) => (
                <span key={d.adresse}>
                  {i > 0 ? " et " : ""}
                  <LienNouvelOnglet href={d.adresse} className="text-accent-600 underline">
                    {d.nom}
                  </LienNouvelOnglet>
                </span>
              ))}
              .
            </p>
          ) : null}
          <Checkbox
            libelle="J'accepte les conditions d'utilisation et la politique de confidentialité."
            checked={conditions}
            onChangement={setConditions}
          />
        </div>

        {echec ? <BlocEchec echec={echec} /> : null}

        {/* RG-02.1 : le consentement aux pièces d'identité est séparé, et
            l'écran dit où il sera demandé plutôt que de le glisser ici. */}
        <p className="text-pretty rounded-md bg-ink-100 p-3.5 text-13 text-ink-500">
          Le consentement au traitement de tes pièces d&apos;identité est demandé séparément, au
          moment du premier téléversement.
        </p>
      </div>

      <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t border-ink-300 bg-white px-4 py-3 md:static md:mx-0 md:w-72 md:flex-none md:border-0 md:p-0">
        <Button
          type="submit"
          pleineLargeur
          className="min-h-action"
          disabled={!complet}
          chargement={envoi}
          raisonDesactivation={complet ? undefined : raison}
        >
          Créer mon compte
        </Button>
        <p className="text-center text-14 text-ink-700">
          Déjà inscrit&nbsp;?{" "}
          <Link href={avecSuite("/connexion", suite)} className="text-accent-600 underline">
            Se connecter
          </Link>
        </p>
      </div>
    </form>
  );
}
