import clsx from "clsx";
import { CircleAlert, LoaderCircle, LogOut, MessagesSquare, ShieldCheck, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Apparition, useEncoreVisible } from "../composants/Apparition";
import { BoutonIcone } from "../composants/BoutonIcone";
import { ConnexionFinday } from "../composants/ConnexionFinday";
import { Dialogue } from "../composants/Dialogue";
import { RepriseFinday } from "../composants/Liaison";
import { useCompte } from "../lib/compte";
import type { CibleMessage, ConversationSms } from "../lib/finday";
import { useFinday } from "../lib/finday-react";
import { FournisseurMessagerie } from "../lib/messagerie-react";
import { useRetourSysteme } from "../lib/retour";
import { ListeFinday } from "../panneaux/Finday";
import { FilFinday } from "../vues/FilFinday";
import { ChargementFinday, LogoFinday } from "./LogoFinday";

const ADRESSE = "/finday";

const MESSAGES: Record<string, string> = {
  session_compromise: "Votre session a été fermée par sécurité : une ancienne clé de connexion a été réutilisée depuis un autre endroit. Reliez de nouveau ce navigateur depuis Finday.",
  session_fermee: "Ce navigateur a été déconnecté depuis le téléphone, ou sa session a expiré. Reliez-le de nouveau depuis Finday.",
  reseau: "Le serveur ne répond pas. Vérifiez votre connexion, puis rechargez la page.",
  compte_suspendu: "Ce compte est suspendu.",
  compte_supprime: "Ce compte a été supprimé.",
};

/**
 * Page « Finday web » (/finday) : l'espace Finday seul, sans les discussions
 * ni les réglages d'UniChat. Déconnecté, la seule entrée est le QR code lu
 * dans Finday. Aucun nom d'utilisateur n'est exigé : l'écran de bienvenue
 * d'UniChat n'a pas lieu d'être ici, l'espace ne lit que les blocs chiffrés
 * du téléphone et n'a besoin que des clés du compte.
 */
export function PageFinday() {
  const { etat } = useCompte();
  if (etat.etat === "chargement") return <ChargementFinday />;
  if (etat.etat === "deconnecte") return <Connexion motif={etat.motif} />;
  return (
    // « autonome » : pas de connexion temps réel ni de notifications d'UniChat.
    <FournisseurMessagerie autonome chargement={<ChargementFinday />}>
      <Espace />
    </FournisseurMessagerie>
  );
}

function Connexion({ motif }: { motif: string | null }) {
  const message = motif ? (MESSAGES[motif] ?? null) : null;
  return (
    <main className="flex min-h-full flex-col bg-fond">
      <header className="border-b border-bordure bg-panneau">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-6 py-4">
          <LogoFinday className="size-8" />
          <span className="text-lg font-semibold tracking-tight text-texte">Finday web</span>
        </div>
      </header>
      <div className="mx-auto w-full max-w-5xl flex-1 px-6 py-10 md:py-16">
        {message && (
          <div role="alert" className="animate-rise mb-8 flex items-start gap-3 rounded-lg bg-danger-doux px-4 py-3 text-sm text-texte">
            <CircleAlert size={18} className="mt-0.5 shrink-0 text-danger" />
            <p>{message}</p>
          </div>
        )}
        <section className="animate-rise grid gap-10 md:grid-cols-[1fr_auto] md:gap-16">
          <div className="max-w-md">
            <h1 className="text-[30px] leading-tight font-light text-texte md:text-[36px]">Vos SMS et vos appels, sur l'écran de l'ordinateur</h1>
            <p className="mt-5 text-[16px] leading-relaxed text-texte-2">
              Lisez les messages de votre téléphone, parcourez son journal d'appels et écrivez un SMS : c'est le téléphone qui l'envoie, avec sa SIM.
            </p>
            <p className="mt-6 flex items-start gap-3 text-sm leading-relaxed text-texte-2">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-primaire" aria-hidden="true" />
              Les données sont chiffrées avec les clés de votre compte : seuls votre téléphone et les navigateurs que vous reliez peuvent les lire.
            </p>
          </div>
          <div className="animate-rise stagger-1 md:w-72 md:border-l md:border-bordure md:pl-12">
            <ConnexionFinday
              adresseRetour={ADRESSE}
              consigne={
                <>
                  Dans Finday : <span className="text-texte">Paramètres &gt; Messagerie Internet &gt; Relier un navigateur</span>, puis visez ce code.
                </>
              }
            />
          </div>
        </section>
      </div>
    </main>
  );
}

/** L'espace connecté : la colonne des conversations et des appels, le fil à côté (par-dessus sur téléphone). */
function Espace() {
  const { deconnecter } = useCompte();
  const finday = useFinday(true);
  const [selection, setSelection] = useState<ConversationSms | null>(null);
  const [cible, setCible] = useState<CibleMessage | undefined>(undefined);
  const ouvrir = (conversation: ConversationSms, versMessage?: CibleMessage) => {
    setSelection(conversation);
    setCible(versMessage);
  };
  const [deconnexion, setDeconnexion] = useState(false);
  const pleinEcran = useEncoreVisible(selection !== null);

  // Retour (Android, navigateur) : referme la conversation au lieu de quitter la page.
  useRetourSysteme(selection !== null, () => setSelection(null));

  return (
    <div className="animate-fade flex h-full overflow-hidden bg-fond">
      {finday.statut === "pret" ? (
        <>
          <aside className="relative flex w-full shrink-0 flex-col overflow-hidden border-bordure bg-panneau md:w-[380px] md:border-r lg:w-[30%] lg:min-w-[340px] lg:max-w-[460px]">
            <ListeFinday
              finday={finday}
              selection={selection?.c ?? null}
              onOuvrir={ouvrir}
              entete={
                <>
                  <LogoFinday className="mr-1 size-7" />
                  <BoutonIcone libelle="Se déconnecter" onClick={() => setDeconnexion(true)}>
                    <LogOut size={20} />
                  </BoutonIcone>
                </>
              }
            />
          </aside>
          <main
            className={clsx(
              "min-w-0",
              !pleinEcran
                ? "relative hidden flex-1 md:flex"
                : // Un seul positionnement par taille d'écran : « relative » et « fixed » s'annulent selon l'ordre des règles CSS.
                  "fixed inset-0 z-40 flex md:relative md:inset-auto md:z-auto md:flex-1",
              selection === null && "pointer-events-none md:pointer-events-auto",
            )}
          >
            {selection === null && <Vide />}
            <Apparition>
              {selection && (
                <VueFil key={selection.c}>
                  <FilFinday finday={finday} conversation={selection} cible={cible} onFermer={() => setSelection(null)} onBasculer={setSelection} />
                </VueFil>
              )}
            </Apparition>
          </main>
        </>
      ) : (
        <EtatSansDonnees statut={finday.statut} onDeconnexion={() => setDeconnexion(true)} />
      )}

      <Apparition>
        {deconnexion && (
          <Dialogue titre="Se déconnecter ?" confirmer="Se déconnecter" danger onConfirmer={() => void deconnecter()} onFermer={() => setDeconnexion(false)}>
            Ce navigateur sera déconnecté de votre compte Finday. Pour y lire de nouveau vos SMS, il faudra le relier depuis le téléphone.
          </Dialogue>
        )}
      </Apparition>
      {/* Connexion par QR code : la liaison des clés reprend ici, sur cette page. */}
      <RepriseFinday />
    </div>
  );
}

/** Le fil, qui arrive de la droite sur téléphone et en fondu sur ordinateur (briques de styles.css). */
function VueFil({ children }: { children: ReactNode }) {
  return <div className="discussion-entree relative flex min-w-0 flex-1">{children}</div>;
}

function Vide() {
  return (
    <div className="animate-fade hidden min-w-0 flex-1 flex-col items-start justify-center border-l border-bordure bg-discussion px-16 md:flex">
      <MessagesSquare size={28} className="text-primaire" aria-hidden="true" />
      <p className="mt-4 text-[22px] font-light text-texte">Choisissez une conversation</p>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-texte-2">Ses messages s'affichent ici. Un SMS écrit depuis cette page est envoyé par votre téléphone.</p>
    </div>
  );
}

/** Ce que voit la personne tant que les clés du compte ne sont pas disponibles dans ce navigateur. */
function EtatSansDonnees({ statut, onDeconnexion }: { statut: "chargement" | "a-relier" | "indisponible"; onDeconnexion: () => void }) {
  if (statut === "chargement") {
    return (
      <p className="animate-fade flex items-center gap-3 px-8 py-12 text-sm text-texte-2">
        <LoaderCircle size={18} className="animate-spin" /> Préparation des clés…
      </p>
    );
  }
  return (
    <section className="animate-rise mx-auto flex w-full max-w-xl flex-col items-start px-6 py-16">
      <TriangleAlert size={26} className="text-primaire" aria-hidden="true" />
      {statut === "indisponible" ? (
        <>
          <h1 className="mt-4 text-[22px] font-light text-texte">Clés non vérifiées</h1>
          <p className="mt-2 text-sm leading-relaxed text-texte-2">Le serveur n'a pas répondu. Nouvel essai au retour du réseau.</p>
        </>
      ) : (
        <>
          <h1 className="mt-4 text-[22px] font-light text-texte">Ce navigateur n'a pas encore les clés de votre compte</h1>
          <p className="mt-2 text-sm leading-relaxed text-texte-2">
            Si la liaison avec Finday est en cours, suivez-la à l'écran. Sinon, déconnectez ce navigateur puis reliez-le de nouveau avec le code affiché sur cette page.
          </p>
          <button
            type="button"
            onClick={onDeconnexion}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-primaire px-5 py-2 text-sm font-medium text-sur-primaire transition-colors hover:bg-primaire-fort"
          >
            <LogOut size={16} aria-hidden="true" /> Se déconnecter
          </button>
        </>
      )}
    </section>
  );
}
