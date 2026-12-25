import { LienBouton } from "@/components/ui/LienBouton";

/**
 * Un achat que ce dossier n'accepte plus — R-14, WF-05.
 *
 * Un dossier déposé ou clôturé n'accepte plus de pièce : le tunnel
 * s'ouvrait pourtant, et le candidat payait des analyses que rien ne
 * pouvait consommer. La raison vient du domaine (`refusDAchatSurDossier`),
 * la même que celle que l'ouverture du paiement oppose.
 */
export function AchatFerme({ dossierId, message }: { dossierId: string; message: string }) {
  return (
    <div className="mx-auto flex w-full max-w-decision flex-col gap-5 px-4 py-6 md:px-8 md:py-10">
      <h1
        id="contenu"
        tabIndex={-1}
        className="text-pretty text-24 font-semibold text-ink-900 outline-none md:text-32"
      >
        Ce dossier n&apos;accepte plus cet achat
      </h1>
      <p className="text-pretty text-16 text-ink-700">{message}</p>
      <p className="text-pretty text-14 text-ink-500">Rien n&apos;a été débité.</p>
      <div className="flex flex-col gap-3 md:flex-row">
        <LienBouton href={`/dossiers/${dossierId}`} pleineLargeur className="md:w-auto">
          Revenir à mon dossier
        </LienBouton>
        <LienBouton
          href="/dossiers/nouveau"
          variante="secondaire"
          pleineLargeur
          className="md:w-auto"
        >
          Ouvrir un nouveau dossier
        </LienBouton>
      </div>
    </div>
  );
}
