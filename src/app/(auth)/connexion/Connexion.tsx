"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { appeler } from "@/lib/api";
import { avecSuite, destinationApresConnexion } from "@/domain/comptes/suite";
import { useSuiteDeLAdresse } from "@/lib/suite-adresse";
import { TITRE_CONNEXION_A_RECOMMENCER } from "@/domain/comptes/deux-facteurs";
import { SecondFacteurDeConnexion } from "./SecondFacteurDeConnexion";

/**
 * A-02 — Connexion.
 *
 * « Rester connecté » n'est pas coché par défaut, et l'écran dit pourquoi
 * on peut vouloir le laisser ainsi : beaucoup de candidats se connectent
 * depuis un cybercafé.
 *
 * L'échec est annoncé en `role="alert"` et porte le décompte d'essais
 * restants — un blocage sans préavis paraît arbitraire. Le message ne dit
 * jamais lequel des deux champs est en cause : marquer le seul champ email
 * dirait qu'il existe un compte à cette adresse.
 *
 * Après connexion, l'écran renvoie là où la personne allait. Quelqu'un qui
 * ouvre un lien vers son dossier après expiration de sa session doit y
 * revenir, pas atterrir sur un tableau de bord et chercher.
 *
 * L'écran est un formulaire (revue du 07/10/2026, M11) : Entrée dans un
 * champ connecte, comme partout ailleurs sur le web, et le gestionnaire de
 * mots de passe reconnaît la paire `email` / `password`. `noValidate` : les
 * messages sont ceux de l'écran, en français, pas les bulles du navigateur.
 *
 * Double authentification (S.214) : quand le compte l'a activée, le mot de
 * passe juste ne connecte pas encore. L'écran passe au second temps — le
 * code à six chiffres ou un code de secours — sans recharger la page ; un
 * défi échu ramène ici, adresse gardée.
 */
export function Connexion() {
  const router = useRouter();
  // R-7 : « S'inscrire » garde la suite — qui n'a pas de compte venait
  // souvent d'une page protégée, et y revient une fois inscrit.
  const suiteDeLAdresse = useSuiteDeLAdresse();
  const [email, setEmail] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  const [rester, setRester] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  // Le refus vient du serveur ; l'écran sait seulement l'afficher.
  const [echec, setEchec] = useState<string | null>(null);
  const [secondTemps, setSecondTemps] = useState(false);
  const [aRecommencer, setARecommencer] = useState<string | null>(null);

  const complet = Boolean(email && motDePasse);

  async function connecter() {
    if (!complet || envoi) return;
    setEnvoi(true);
    setEchec(null);
    const resultat = await appeler<
      { compte: { emailVerifie: boolean; role?: string } } | { secondFacteur: { requis: true } }
    >("/api/comptes/session", { corps: { email: email.trim(), motDePasse, resterConnecte: rester } });
    if (resultat.ok) {
      if ("secondFacteur" in resultat.donnees) {
        setEnvoi(false);
        setARecommencer(null);
        // Le mot de passe a servi : il ne reste pas dans la mémoire de l'écran.
        setMotDePasse("");
        setSecondTemps(true);
        return;
      }
      allerALaSuite(resultat.donnees.compte);
      return;
    }
    setEnvoi(false);
    // Le décompte d'essais est déjà dans la phrase du serveur : « il te reste
    // 3 essais… ». Le réextraire pour le recomposer ici ferait deux endroits
    // où le même nombre peut diverger.
    setEchec(resultat.echec.corps);
  }

  function allerALaSuite(compte: { emailVerifie: boolean; role?: string }) {
    // La suite est lue au moment de l'envoi, pas au rendu : `useSearchParams`
    // rendrait tout l'écran dynamique, alors que c'est le premier que voit
    // quelqu'un qui revient — celui qu'il faut servir le plus vite.
    const suite = new URLSearchParams(window.location.search).get("suite");
    router.push(destinationApresConnexion(suite, compte.emailVerifie, compte.role));
  }

  if (secondTemps) {
    return (
      <SecondFacteurDeConnexion
        onConnecte={allerALaSuite}
        onRecommencer={(message) => {
          setSecondTemps(false);
          setARecommencer(message);
        }}
      />
    );
  }

  return (
    <form
      noValidate
      aria-labelledby="contenu"
      onSubmit={(e) => {
        e.preventDefault();
        void connecter();
      }}
      className="mx-auto flex w-full max-w-connexion flex-col gap-5 px-4 pb-8 md:py-6"
    >
      <div className="flex flex-col gap-2">
        <h1
          id="contenu"
          tabIndex={-1}
          className="text-24 font-semibold text-ink-900 outline-none md:text-32"
        >
          Bon retour
        </h1>
        <p className="text-pretty text-16 text-ink-700">
          Ton dossier t&apos;attend là où tu l&apos;as laissé.
        </p>
      </div>

      {aRecommencer ? (
        <div role="alert" className="flex flex-col gap-1 rounded-md bg-ink-100 p-3.5">
          <span className="text-14 font-semibold text-ink-900">{TITRE_CONNEXION_A_RECOMMENCER}</span>
          <span className="text-pretty text-14 text-ink-700">{aRecommencer}</span>
        </div>
      ) : null}

      {echec ? (
        <div role="alert" className="flex items-start gap-3 rounded-md bg-ink-100 p-3.5">
          <span
            aria-hidden="true"
            className="mt-2 h-2 w-2 flex-none rounded-full bg-danger"
          />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-14 font-semibold text-ink-900">
              Email ou mot de passe incorrect
            </span>
            {/* Le décompte d'essais est écrit par le serveur : il connaît le
                compteur, l'écran non. Un blocage sans préavis paraît
                arbitraire, et un préavis inventé serait faux. */}
            <span className="text-pretty text-14 text-ink-700">{echec}</span>
          </span>
        </div>
      ) : null}

      <div className="flex flex-col gap-4">
        {/* L'erreur porte sur le couple, jamais sur un champ : marquer le seul
            champ email dirait qu'il existe un compte à cette adresse. */}
        <Input
          libelle="Adresse email"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="aline.dossou@email.com"
          invalide={Boolean(echec)}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          libelle="Mot de passe"
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Ton mot de passe"
          invalide={Boolean(echec)}
          value={motDePasse}
          onChange={(e) => setMotDePasse(e.target.value)}
        />

        <div className="flex items-center justify-between gap-3">
          <Checkbox
            libelle="Rester connecté"
            checked={rester}
            onChangement={setRester}
          />
          <Link
            href="/mot-de-passe"
            className="flex min-h-touch items-center text-14 text-accent-600"
          >
            Mot de passe oublié
          </Link>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 rounded-md bg-ink-100 p-4">
        <p className="text-14 font-semibold text-ink-900">
          Connexion sur un appareil partagé
        </p>
        <p className="text-pretty text-14 text-ink-700">
          Laisse «&nbsp;Rester connecté&nbsp;» décoché si tu utilises un téléphone
          ou un cybercafé qui n&apos;est pas le tien.
        </p>
      </div>

      <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t border-ink-300 bg-white px-4 py-3 md:static md:mx-0 md:border-0 md:p-0">
        <Button
          type="submit"
          pleineLargeur
          className="min-h-action"
          disabled={!complet}
          chargement={envoi}
          raisonDesactivation={
            complet ? undefined : "Renseigne ton adresse email et ton mot de passe."
          }
        >
          Se connecter
        </Button>
        <p className="text-center text-14 text-ink-700">
          Pas encore de compte&nbsp;?{" "}
          <Link href={avecSuite("/inscription", suiteDeLAdresse)} className="text-accent-600 underline">
            S&apos;inscrire
          </Link>
        </p>
      </div>
    </form>
  );
}
