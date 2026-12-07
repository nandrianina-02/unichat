import clsx from "clsx";
import {
  ArrowLeft,
  Ban,
  Link2,
  Lock,
  LoaderCircle,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Search,
  Smartphone,
  TriangleAlert,
  User,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Anime, Apparition } from "../composants/Apparition";
import { BoutonIcone } from "../composants/BoutonIcone";
import { RelierCetAppareil } from "../composants/Liaison";
import { dateListe, dureeCourte, heureCourte, jourMessage } from "../lib/format";
import {
  nomAdresse,
  nomConversation,
  libelleMois,
  type AppelFinday,
  type ConversationSms,
  type GroupeMois,
  type Noms,
} from "../lib/finday";
import { useDonneesFinday, type EtatFinday } from "../lib/finday-react";

type Pret = Extract<EtatFinday, { statut: "pret" }>;

interface Props {
  finday: EtatFinday;
  /** Conversation ouverte dans la zone principale. */
  selection: string | null;
  onOuvrir: (conversation: ConversationSms) => void;
  /** Retour aux discussions UniChat (seule sortie sur téléphone, où la barre d'icônes est masquée). */
  onDiscussions: () => void;
}

type Onglet = "messages" | "appels";

/** Colonne de gauche de l'espace Finday : conversations SMS et journal d'appels du téléphone. */
export function ListeFinday({ finday, selection, onOuvrir, onDiscussions }: Props) {
  const [onglet, setOnglet] = useState<Onglet>("messages");
  const [recherche, setRecherche] = useState("");

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[60px] shrink-0 items-center gap-1 pr-3 pl-2 md:pl-5">
        <BoutonIcone libelle="Retour aux discussions" onClick={onDiscussions} className="md:hidden">
          <ArrowLeft size={22} />
        </BoutonIcone>
        <h1 className="flex-1 pl-1 text-[22px] font-bold text-texte md:pl-0">Finday</h1>
        <Smartphone size={20} className="mr-2 text-texte-2" aria-hidden="true" />
      </header>

      {finday.statut === "pret" ? (
        <>
          <div className="px-3 pb-2">
            <label className="flex h-10 items-center gap-3 rounded-lg bg-champ px-3 focus-within:ring-2 focus-within:ring-primaire/40">
              <Search size={18} className="shrink-0 text-texte-2" />
              <input
                value={recherche}
                onChange={(e) => setRecherche(e.target.value)}
                placeholder={onglet === "messages" ? "Rechercher une conversation" : "Rechercher un appel"}
                className="min-w-0 flex-1 bg-transparent text-[15px] text-texte outline-none placeholder:text-texte-2"
              />
              {recherche && (
                <button type="button" onClick={() => setRecherche("")} aria-label="Effacer la recherche" className="text-texte-2 hover:text-texte">
                  <X size={18} />
                </button>
              )}
            </label>
          </div>
          <div className="flex gap-2 px-3 pb-2" role="tablist" aria-label="Contenu de Finday">
            {(
              [
                ["messages", "Messages"],
                ["appels", "Appels"],
              ] as const
            ).map(([valeur, libelle]) => (
              <button
                key={valeur}
                role="tab"
                type="button"
                aria-selected={onglet === valeur}
                onClick={() => setOnglet(valeur)}
                className={clsx(
                  "shrink-0 rounded-full px-3 py-1 text-[14px] transition-colors",
                  onglet === valeur ? "bg-primaire-doux text-primaire-texte" : "bg-champ text-texte-2 hover:bg-survol",
                )}
              >
                {libelle}
              </button>
            ))}
          </div>
          <Apparition>
            {finday.config && !finday.config.syncWeb && (
              <Anime effet="fondu" role="status" className="mx-3 mb-2 flex items-start gap-3 rounded-lg bg-entete px-4 py-3 text-sm">
                <TriangleAlert size={18} className="mt-0.5 shrink-0 text-texte-2" />
                <span className="text-texte-2">Synchronisation suspendue par l'administration. Les données affichées peuvent ne pas être à jour.</span>
              </Anime>
            )}
          </Apparition>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {onglet === "messages" ? (
              <Conversations finday={finday} recherche={recherche} selection={selection} onOuvrir={onOuvrir} />
            ) : (
              <Appels finday={finday} recherche={recherche} />
            )}
          </div>
          <p className="flex shrink-0 items-start gap-2 border-t border-bordure px-5 py-3 text-[12.5px] leading-snug text-texte-2">
            <Lock size={14} className="mt-px shrink-0" aria-hidden="true" />
            Chiffrés de bout en bout : seuls votre téléphone et les navigateurs reliés à votre compte peuvent lire ces données.
          </p>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <EtatSansDonnees statut={finday.statut} />
        </div>
      )}
    </div>
  );
}

/** Ce que voit la personne quand Finday n'est pas encore utilisable depuis ce navigateur. */
export function EtatSansDonnees({ statut }: { statut: "chargement" | "a-relier" | "indisponible" }) {
  const [liaison, setLiaison] = useState(false);
  if (statut === "chargement") {
    return (
      <p className="animate-fade flex items-center gap-3 px-7 py-10 text-sm text-texte-2">
        <LoaderCircle size={18} className="animate-spin" /> Préparation des clés…
      </p>
    );
  }
  if (statut === "indisponible") {
    return (
      <div className="animate-rise px-7 py-10 text-sm leading-relaxed text-texte-2">
        <p className="text-[16px] text-texte">Clés non vérifiées</p>
        <p className="mt-2">Le serveur n'a pas répondu. Nouvel essai au retour du réseau.</p>
      </div>
    );
  }
  return (
    <div className="animate-rise px-7 py-10">
      <Link2 size={26} className="text-primaire" />
      <p className="mt-4 text-[17px] text-texte">Reliez ce navigateur depuis Finday</p>
      <p className="mt-2 text-sm leading-relaxed text-texte-2">
        Les données de Finday sont chiffrées avec les clés de votre compte, que ce navigateur n'a pas encore. Affichez le code de liaison ici, puis lisez-le dans Finday
        (Paramètres, Messagerie Internet, Relier un navigateur).
      </p>
      <button
        type="button"
        onClick={() => setLiaison(true)}
        className="mt-5 rounded-full bg-primaire px-5 py-2 text-sm font-medium text-sur-primaire transition-colors hover:bg-primaire-fort"
      >
        Afficher le code de liaison
      </button>
      <RelierCetAppareil ouvert={liaison} onFermer={() => setLiaison(false)} />
    </div>
  );
}

/** Message d'attente quand le téléphone n'a encore rien envoyé (ou que la synchronisation est coupée à la source). */
export function AucuneDonnee({ className }: { className?: string }) {
  return (
    <div className={clsx("animate-rise px-7 py-10 text-sm leading-relaxed text-texte-2", className)}>
      <Smartphone size={26} className="text-primaire" />
      <p className="mt-4 text-[17px] text-texte">Aucune donnée pour l'instant</p>
      <p className="mt-2">Activez Finday sur le web dans Finday : Paramètres &gt; Messagerie Internet.</p>
    </div>
  );
}

const AUCUN_NOM: Noms = new Map();
const normaliserTexte = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function Conversations({
  finday,
  recherche,
  selection,
  onOuvrir,
}: {
  finday: Pret;
  recherche: string;
  selection: string | null;
  onOuvrir: (c: ConversationSms) => void;
}) {
  const { depot } = finday;
  const conversations = useDonneesFinday(() => depot.conversations(), "conversations");
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000);
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;

  const texte = normaliserTexte(recherche.trim());
  const visibles = useMemo(
    () =>
      (conversations.donnees ?? []).filter(
        (c) => !texte || normaliserTexte(nomConversation(c.a, noms)).includes(texte) || c.a.some((a) => a.replace(/\s/g, "").includes(texte.replace(/\s/g, ""))),
      ),
    [conversations.donnees, noms, texte],
  );

  if (!conversations.donnees) return conversations.erreur ? <p className="px-7 py-10 text-sm text-danger">{conversations.erreur}</p> : <Chargement />;
  if (conversations.donnees.length === 0) return <AucuneDonnee />;
  if (visibles.length === 0) return <p className="animate-fade px-7 py-10 text-center text-sm text-texte-2">Aucun résultat pour « {recherche.trim()} ».</p>;

  return (
    <>
      {visibles.map((c, i) => {
        const nom = nomConversation(c.a, noms);
        return (
          <button
            key={c.c}
            type="button"
            onClick={() => onOuvrir(c)}
            className={clsx(
              "flex w-full items-center gap-3.5 py-2.5 pr-4 pl-3 text-left transition-colors hover:bg-survol md:pl-4",
              selection === c.c && "bg-selection",
              i < 6 && `animate-fade stagger-${i + 1}`,
            )}
          >
            <Pastille groupe={c.a.length > 1} />
            <span className="min-w-0 flex-1 border-b border-bordure py-1.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className={clsx("truncate text-[16px] text-texte", c.n > 0 && "font-medium")}>{nom}</span>
                <time className={clsx("shrink-0 text-xs", c.n > 0 ? "font-medium text-primaire-texte" : "text-texte-2")}>{dateListe(c.d)}</time>
              </span>
              <span className="mt-0.5 flex items-center justify-between gap-3">
                <span className="truncate text-sm text-texte-2">{c.p || "Pièce jointe"}</span>
                {c.n > 0 && (
                  <span className="min-w-5 shrink-0 rounded-full bg-primaire px-1.5 text-center text-xs leading-5 font-medium text-sur-primaire" aria-label={`${c.n} non lus`}>
                    {c.n}
                  </span>
                )}
              </span>
            </span>
          </button>
        );
      })}
    </>
  );
}

/** Pastille ronde des correspondants : même gabarit que l'avatar des discussions, sans photo (Finday n'en synchronise pas). */
export function Pastille({ groupe, taille = 48 }: { groupe: boolean; taille?: number }) {
  const Icone = groupe ? UsersRound : User;
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-avatar" style={{ width: taille, height: taille }} aria-hidden="true">
      <Icone className="text-avatar-icone" style={{ width: taille * 0.55, height: taille * 0.55 }} />
    </span>
  );
}

function Chargement() {
  return (
    <p className="animate-fade flex items-center gap-3 px-7 py-10 text-sm text-texte-2">
      <LoaderCircle size={18} className="animate-spin" /> Chargement…
    </p>
  );
}

// --- Appels ---------------------------------------------------------------------------

const TYPES_APPEL: Record<AppelFinday["k"], { icone: LucideIcon; libelle: string; alerte?: boolean }> = {
  r: { icone: PhoneIncoming, libelle: "Appel reçu" },
  e: { icone: PhoneOutgoing, libelle: "Appel émis" },
  m: { icone: PhoneMissed, libelle: "Appel manqué", alerte: true },
  x: { icone: PhoneOff, libelle: "Appel refusé" },
  b: { icone: Ban, libelle: "Appel bloqué" },
};

function Appels({ finday, recherche }: { finday: Pret; recherche: string }) {
  const { depot } = finday;
  const mois = useDonneesFinday(() => depot.moisAppels(), "appels-mois");
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000);
  const [nombre, setNombre] = useState(1);

  if (mois.erreur && !mois.donnees) return <p className="px-7 py-10 text-sm text-danger">{mois.erreur}</p>;
  if (!mois.donnees) return <Chargement />;
  if (mois.donnees.length === 0) return <AucuneDonnee />;
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const charges = mois.donnees.slice(0, nombre);

  return (
    <>
      {charges.map((m) => (
        <MoisAppels key={m.mois} groupe={m} noms={noms} recherche={recherche} depot={depot} />
      ))}
      {nombre < mois.donnees.length && (
        <div className="px-5 py-4">
          <button
            type="button"
            onClick={() => setNombre((n) => n + 1)}
            className="rounded-full bg-entete px-5 py-2 text-sm text-texte-2 transition-colors hover:text-texte"
          >
            Afficher le mois précédent
          </button>
        </div>
      )}
    </>
  );
}

function MoisAppels({ groupe, noms, recherche, depot }: { groupe: GroupeMois; noms: Noms; recherche: string; depot: Pret["depot"] }) {
  const cle = groupe.blocs.map((b) => `${b.bloc}:${b.majLe}`).join("|");
  const { donnees, erreur } = useDonneesFinday(() => depot.appelsDuMois(groupe), cle, 0);
  const texte = normaliserTexte(recherche.trim());
  const appels = (donnees ?? []).filter((a) => !texte || normaliserTexte(nomAdresse(a.n, noms)).includes(texte) || a.n.replace(/\s/g, "").includes(texte.replace(/\s/g, "")));
  if (donnees && texte && appels.length === 0) return null;

  return (
    <section>
      <h2 className="sticky top-0 z-10 bg-panneau px-5 pt-3 pb-1.5 text-[13px] font-medium text-texte-2">{libelleMois(groupe.mois)}</h2>
      {erreur && <p className="px-5 py-3 text-sm text-danger">{erreur}</p>}
      {!donnees && !erreur && <Chargement />}
      {appels.map((a, i) => {
        const { icone: Icone, libelle, alerte } = TYPES_APPEL[a.k] ?? TYPES_APPEL.r;
        const jour = jourMessage(a.d);
        return (
          <div key={a.id} className={clsx("flex items-center gap-3.5 py-2.5 pr-4 pl-5", i < 6 && `animate-fade stagger-${i + 1}`)}>
            <span className={clsx("flex size-10 shrink-0 items-center justify-center rounded-full bg-champ", alerte ? "text-danger" : "text-texte-2")}>
              <Icone size={19} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className={clsx("block truncate text-[15.5px]", alerte ? "text-danger" : "text-texte")}>{nomAdresse(a.n, noms)}</span>
              <span className="block truncate text-[13px] text-texte-2">
                {libelle}
                {a.du > 0 && ` · ${dureeCourte(a.du)}`}
              </span>
            </span>
            <time className="shrink-0 text-right text-xs text-texte-2">
              {jour}
              <br />
              {heureCourte(a.d)}
            </time>
          </div>
        );
      })}
    </section>
  );
}
