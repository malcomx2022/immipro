/**
 * Ce qu'une passe retient d'un échec sur un dossier — S.251.
 *
 * La dernière ligne non vide du message : Prisma écrit l'invocation
 * d'abord, la cause à la fin, et c'est la cause que lit l'exploitant. Le
 * même découpage que les passes de conservation, d'inactivité et de
 * divergence, qui le portent chacune en privé.
 */
export const causeDeLIncident = (erreur: unknown): string => {
  const texte = erreur instanceof Error ? erreur.message : String(erreur);
  return (
    texte
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .at(-1) ?? "cause inconnue"
  );
};

/**
 * Le message de l'échec de tâche : la file rejoue, et le journal du
 * worker porte le bilan avant lui. `null` quand la passe a tout traité.
 */
export const echecDeLaPasse = (
  libelle: string,
  bilan: { incidents: readonly string[] },
): string | null =>
  bilan.incidents.length === 0 ? null : `${libelle} : ${bilan.incidents.join(" | ")}`;
