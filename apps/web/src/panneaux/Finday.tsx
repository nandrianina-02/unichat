import clsx from "clsx";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  ChevronDown,
  CircleMinus,
  Link2,
  Lock,
  LoaderCircle,
  Mail,
  MailOpen,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  SendHorizontal,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  SquarePen,
  Trash2,
  TriangleAlert,
  User,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Anime, Apparition } from "../composants/Apparition";
import { BoutonIcone } from "../composants/BoutonIcone";
import { Dialogue } from "../composants/Dialogue";
import { RelierCetAppareil } from "../composants/Liaison";
import { Menu, useFermetureExterieure, type ElementMenu } from "../composants/Menu";
import { useAppuiLong } from "../lib/appui";
import { dateListe, dureeCourte, heureCourte, jourMessage } from "../lib/format";
import {
  SYNC_ANCIENNE,
  adresseDestinataire,
  disponibilite,
  estNouvelleConversation,
  chercherContacts,
  ilYa,
  nouvelleConversation,
  formaterAdresse,
  nomAdresse,
  nomConversation,
  libelleMois,
  initiale,
  photoAdresses,
  type ActionFinday,
  type AppelFinday,
  type CapacitesFinday,
  type ConversationSms,
  type GroupeMois,
  type Noms,
  type Photos,
  type SimFinday,
  type TypeActionFinday,
} from "../lib/finday";
import { useActionsFinday, useDonneesFinday, type EtatFinday } from "../lib/finday-react";

type Pret = Extract<EtatFinday, { statut: "pret" }>;

interface Props {
  finday: EtatFinday;
  /** Conversation ouverte dans la zone principale. */
  selection: string | null;
  onOuvrir: (conversation: ConversationSms) => void;
  /** Retour aux discussions UniChat (seule sortie sur téléphone, où la barre d'icônes est masquée). Absent sur la page « Finday web ». */
  onDiscussions?: () => void;
  /** Remplace le pictogramme de l'en-tête (page « Finday web » : logo et déconnexion). */
  entete?: ReactNode;
}

type Onglet = "messages" | "appels";

/** Colonne de gauche de l'espace Finday : conversations SMS et journal d'appels du téléphone. */
export function ListeFinday({ finday, selection, onOuvrir, onDiscussions, entete }: Props) {
  if (finday.statut !== "pret") return <CadreListe onDiscussions={onDiscussions} entete={entete}><EtatSansDonnees statut={finday.statut} /></CadreListe>;
  return <ListePrete finday={finday} selection={selection} onOuvrir={onOuvrir} onDiscussions={onDiscussions} entete={entete} />;
}

function CadreListe({ onDiscussions, entete, children }: { onDiscussions?: () => void; entete?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <EnteteListe onDiscussions={onDiscussions} entete={entete} />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

function EnteteListe({ onDiscussions, entete }: { onDiscussions?: () => void; entete?: ReactNode }) {
  return (
    <header className="flex h-[60px] shrink-0 items-center gap-1 pr-3 pl-2 md:pl-5">
      {onDiscussions && (
        <BoutonIcone libelle="Retour aux discussions" onClick={onDiscussions} className="md:hidden">
          <ArrowLeft size={22} />
        </BoutonIcone>
      )}
      <h1 className={clsx("flex-1 text-[22px] font-bold text-texte", onDiscussions ? "pl-1 md:pl-0" : "pl-0")}>Finday</h1>
      {entete ?? <Smartphone size={20} className="mr-2 text-texte-2" aria-hidden="true" />}
    </header>
  );
}

function ListePrete({ finday, selection, onOuvrir, onDiscussions, entete }: Omit<Props, "finday"> & { finday: Pret }) {
  const [onglet, setOnglet] = useState<Onglet>("messages");
  const actions = useActionsFinday(finday.depot, finday.majConfig);
  const [recherche, setRecherche] = useState("");
  const [nouveau, setNouveau] = useState(false);

  return (
    <div className="flex h-full flex-col">
      <EnteteListe onDiscussions={onDiscussions} entete={entete} />

      {nouveau ? (
        <NouveauSms
          finday={finday}
          onAnnuler={() => setNouveau(false)}
          onOuvrir={(c) => {
            setNouveau(false);
            setOnglet("messages");
            onOuvrir(c);
          }}
        />
      ) : (
        <>
          <EtatTelephone finday={finday} />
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
          {onglet === "messages" && (
            <button
              type="button"
              onClick={() => setNouveau(true)}
              className="mx-3 mb-2 flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[15px] text-primaire-texte transition-colors hover:bg-survol"
            >
              <SquarePen size={18} aria-hidden="true" /> Nouveau SMS
            </button>
          )}
          <Apparition>
            {finday.config && !finday.config.syncWeb && (
              <Anime effet="fondu" role="status" className="mx-3 mb-2 flex items-start gap-3 rounded-lg bg-entete px-4 py-3 text-sm">
                <TriangleAlert size={18} className="mt-0.5 shrink-0 text-texte-2" />
                <span className="text-texte-2">Synchronisation suspendue par l'administration. Les données affichées peuvent ne pas être à jour.</span>
              </Anime>
            )}
          </Apparition>
          <AvisAction avis={actions.avis} onFermer={actions.effacerAvis} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {onglet === "messages" ? (
              <Conversations finday={finday} recherche={recherche} selection={selection} onOuvrir={onOuvrir} agir={actions.agir} />
            ) : (
              <Appels finday={finday} recherche={recherche} agir={actions.agir} />
            )}
          </div>
          <p className="flex shrink-0 items-start gap-2 border-t border-bordure px-5 py-3 text-[12.5px] leading-snug text-texte-2">
            <Lock size={14} className="mt-px shrink-0" aria-hidden="true" />
            Chiffrés de bout en bout : seuls votre téléphone et les navigateurs reliés à votre compte peuvent lire ces données.
          </p>
        </>
      )}
    </div>
  );
}

type Agir = (action: ActionFinday, conversation?: ConversationSms) => Promise<boolean>;

/** Issue d'une action à distance : échec expliqué, ou confirmation quand elle n'a pas d'effet visible ici (appel lancé). */
export function AvisAction({ avis, onFermer, className }: { avis: { texte: string; erreur: boolean } | null; onFermer: () => void; className?: string }) {
  return (
    <Apparition>
      {avis && (
        <Anime
          effet="fondu"
          role={avis.erreur ? "alert" : "status"}
          className={clsx("mx-3 mb-2 flex items-start gap-3 rounded-lg px-4 py-2.5 text-[13px] leading-snug", avis.erreur ? "bg-danger-doux text-danger" : "bg-entete text-texte-2", className)}
        >
          {avis.erreur ? <TriangleAlert size={16} className="mt-px shrink-0" aria-hidden="true" /> : <Phone size={16} className="mt-px shrink-0" aria-hidden="true" />}
          <span className="min-w-0 flex-1">{avis.texte}</span>
          <button type="button" onClick={onFermer} aria-label="Fermer l'avis" className="shrink-0 opacity-70 hover:opacity-100">
            <X size={16} />
          </button>
        </Anime>
      )}
    </Apparition>
  );
}

/** Élément de menu d'une action selon les capacités du téléphone : masqué s'il ne la connaît pas, grisé si un rôle manque. */
function element(capacites: CapacitesFinday | null | undefined, type: TypeActionFinday, e: Exclude<ElementMenu, "separateur">): ElementMenu | null {
  const d = disponibilite(capacites, type);
  if (d === "absente") return null;
  return d === "possible" ? e : { ...e, desactive: d.raison };
}

/**
 * Actions sur une conversation du téléphone, partagées par la liste et le fil :
 * rangement d'abord, puis indésirable, blocage et suppression, comme sur le téléphone.
 */
export function elementsConversation(c: ConversationSms, capacites: CapacitesFinday | null | undefined, agir: Agir, demanderSuppression: () => void): ElementMenu[] {
  if (estNouvelleConversation(c)) return [];
  const nonLue = c.n > 0;
  const rangement = [
    element(capacites, "lu", { icone: nonLue ? MailOpen : Mail, libelle: nonLue ? "Marquer comme lu" : "Marquer comme non lu", action: () => void agir({ type: "lu", c: c.c, val: nonLue }, c) }),
    element(capacites, "epingler", { icone: c.ep ? PinOff : Pin, libelle: c.ep ? "Désépingler" : "Épingler", action: () => void agir({ type: "epingler", c: c.c, val: !c.ep }, c) }),
    element(capacites, "archiver", { icone: c.ar ? ArchiveRestore : Archive, libelle: c.ar ? "Désarchiver" : "Archiver", action: () => void agir({ type: "archiver", c: c.c, val: !c.ar }, c) }),
    element(capacites, "sourdine", { icone: c.mu ? Bell : BellOff, libelle: c.mu ? "Rétablir le son" : "Mettre en sourdine", action: () => void agir({ type: "sourdine", c: c.c, val: !c.mu }, c) }),
  ].filter((e): e is ElementMenu => e !== null);
  const moderation = [
    element(capacites, "indesirable", {
      icone: c.sp ? ShieldCheck : ShieldAlert,
      libelle: c.sp ? "Pas indésirable" : "Marquer comme indésirable",
      action: () => void agir({ type: "indesirable", c: c.c, val: !c.sp }, c),
    }),
    element(capacites, "bloquer", {
      icone: c.bl ? CircleMinus : Ban,
      libelle: c.bl ? "Débloquer" : c.a.length > 1 ? "Bloquer les correspondants" : "Bloquer",
      action: () => void agir({ type: "bloquer", c: c.c, val: !c.bl }, c),
      danger: !c.bl,
    }),
    element(capacites, "supprimer", { icone: Trash2, libelle: "Supprimer la conversation", action: demanderSuppression, danger: true }),
  ].filter((e): e is ElementMenu => e !== null);
  return [...rangement, ...(rangement.length > 0 && moderation.length > 0 ? ["separateur" as const] : []), ...moderation];
}

/** Confirmation d'une suppression faite sur le téléphone : elle ne se rattrape pas. */
export function ConfirmerSuppression({
  titre,
  children,
  onConfirmer,
  onFermer,
}: {
  titre: string;
  children: ReactNode;
  onConfirmer: () => void;
  onFermer: () => void;
}) {
  return (
    <Dialogue
      titre={titre}
      confirmer="Supprimer"
      danger
      onConfirmer={() => {
        onFermer();
        onConfirmer();
      }}
      onFermer={onFermer}
    >
      {children}
    </Dialogue>
  );
}

/**
 * Date de la dernière synchronisation du téléphone, d'après les blocs déjà
 * disponibles. Le serveur ne sait pas si le téléphone est allumé : un blocage
 * se voit seulement à l'ancienneté de ce qu'il a déposé.
 */
function EtatTelephone({ finday }: { finday: Pret }) {
  const { depot } = finday;
  const sync = useDonneesFinday(() => depot.derniereSynchronisation(), "derniere-sync", 60_000, { depot, types: TOUS_LES_TYPES });
  if (sync.donnees === null) return null;
  const ecart = Date.now() - sync.donnees;
  if (ecart > SYNC_ANCIENNE) {
    return (
      <p role="status" className="animate-fade mx-3 mb-2 flex items-start gap-3 rounded-lg bg-danger-doux px-4 py-3 text-[13px] leading-snug text-danger">
        <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        Le téléphone ne s'est pas synchronisé depuis {ilYa(ecart).replace("il y a ", "")} : vérifiez qu'il est allumé et connecté.
      </p>
    );
  }
  return (
    <p className="animate-fade flex items-center gap-2 px-5 pb-2 text-[12.5px] text-texte-2">
      <RefreshCw size={13} className="shrink-0" aria-hidden="true" /> Dernière synchronisation : {ilYa(ecart)}
    </p>
  );
}

/**
 * Saisie du destinataire d'un nouveau SMS : un numéro, ou un nom parmi les
 * contacts synchronisés. Si la conversation existe déjà, on ouvre celle-là
 * plutôt qu'un brouillon qui doublonnerait l'index.
 */
function NouveauSms({ finday, onAnnuler, onOuvrir }: { finday: Pret; onAnnuler: () => void; onOuvrir: (c: ConversationSms) => void }) {
  const { depot } = finday;
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000, { depot, types: ["contacts"] });
  const conversations = useDonneesFinday(() => depot.conversations(), "conversations", 30_000, { depot, types: ["sms"] });
  const [saisie, setSaisie] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const photos = useDonneesFinday(() => depot.photos(), "photos", 300_000, { depot, types: ["photos"] });
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const propositions = useMemo(() => chercherContacts(noms, saisie), [noms, saisie]);

  function choisir(adresse: string) {
    const existante = conversations.donnees?.find((c) => c.a.length === 1 && c.a[0] === adresse);
    onOuvrir(existante ?? nouvelleConversation(adresse));
  }

  function valider(e?: FormEvent) {
    e?.preventDefault();
    const r = adresseDestinataire(saisie);
    if ("erreur" in r) setErreur(r.erreur);
    else choisir(r.adresse);
  }

  return (
    <div className="animate-rise flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 pb-2 md:px-4">
        <BoutonIcone libelle="Annuler le nouveau SMS" onClick={onAnnuler}>
          <ArrowLeft size={22} />
        </BoutonIcone>
        <h2 className="pl-1 text-[17px] text-texte">Nouveau SMS</h2>
      </div>
      <form onSubmit={valider} className="px-3 pb-2">
        <label className="flex h-11 items-center gap-3 rounded-lg bg-champ px-3 focus-within:ring-2 focus-within:ring-primaire/40">
          <span className="text-sm text-texte-2">À</span>
          <input
            autoFocus
            value={saisie}
            onChange={(e) => {
              setSaisie(e.target.value);
              setErreur(null);
            }}
            inputMode="tel"
            placeholder="Numéro ou nom d'un contact"
            aria-label="Destinataire"
            aria-invalid={erreur !== null}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-texte outline-none placeholder:text-texte-2"
          />
          <button type="submit" aria-label="Écrire à ce numéro" title="Écrire à ce numéro" className="text-primaire-texte hover:text-texte">
            <SendHorizontal size={20} />
          </button>
        </label>
        {erreur && (
          <p role="alert" className="animate-fade mt-2 text-[13px] text-danger">
            {erreur}
          </p>
        )}
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {propositions.map((p, i) => (
          <button
            key={p.adresse}
            type="button"
            onClick={() => choisir(p.adresse)}
            className={clsx("flex w-full items-center gap-3.5 px-3 py-2.5 text-left transition-colors hover:bg-survol md:px-4", `animate-fade stagger-${i + 1}`)}
          >
            <Pastille groupe={false} taille={40} nom={p.nom} photo={photos.donnees?.get(p.adresse)} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15.5px] text-texte">{p.nom}</span>
              <span className="block truncate text-[13px] text-texte-2">{formaterAdresse(p.adresse)}</span>
            </span>
          </button>
        ))}
        {saisie.trim() && propositions.length === 0 && <p className="animate-fade px-5 py-4 text-sm text-texte-2">Aucun contact correspondant : validez pour écrire à ce numéro.</p>}
      </div>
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
const TOUS_LES_TYPES = ["sms", "appels", "contacts", "photos", "appareil"] as const;
const AUCUNE_PHOTO: Photos = new Map();
const normaliserTexte = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

type Filtre = "conversations" | "archives" | "indesirables";

function Conversations({
  finday,
  recherche,
  selection,
  onOuvrir,
  agir,
}: {
  finday: Pret;
  recherche: string;
  selection: string | null;
  onOuvrir: (c: ConversationSms) => void;
  agir: Agir;
}) {
  const { depot } = finday;
  const conversations = useDonneesFinday(() => depot.conversations(), "conversations", 30_000, { depot, types: ["sms"] });
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000, { depot, types: ["contacts"] });
  const photos = useDonneesFinday(() => depot.photos(), "photos", 300_000, { depot, types: ["photos"] });
  const capacites = useDonneesFinday(() => depot.capacites(), "capacites", 300_000, { depot, types: ["appareil"] });
  const [filtre, setFiltre] = useState<Filtre>("conversations");
  const [suppression, setSuppression] = useState<ConversationSms | null>(null);
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const vignettes: Photos = photos.donnees ?? AUCUNE_PHOTO;

  const toutes = conversations.donnees ?? [];
  const archives = toutes.filter((c) => c.ar && !c.sp).length;
  const indesirables = toutes.filter((c) => c.sp).length;
  // Le filtre choisi se vide (dernière conversation désarchivée) : retour à la liste principale.
  const actif: Filtre = (filtre === "archives" && archives === 0) || (filtre === "indesirables" && indesirables === 0) ? "conversations" : filtre;

  const texte = normaliserTexte(recherche.trim());
  const visibles = useMemo(
    () =>
      toutes
        .filter((c) => (actif === "indesirables" ? c.sp : actif === "archives" ? c.ar && !c.sp : !c.ar && !c.sp))
        .filter(
          (c) => !texte || normaliserTexte(nomConversation(c.a, noms)).includes(texte) || c.a.some((a) => a.replace(/\s/g, "").includes(texte.replace(/\s/g, ""))),
        ),
    [toutes, actif, noms, texte],
  );

  if (!conversations.donnees) return conversations.erreur ? <p className="px-7 py-10 text-sm text-danger">{conversations.erreur}</p> : <Chargement />;
  if (conversations.donnees.length === 0) return <AucuneDonnee />;

  return (
    <>
      {actif === "conversations" ? (
        (archives > 0 || indesirables > 0) && (
          <div className="flex gap-1 px-3 pb-1">
            {archives > 0 && (
              <button type="button" onClick={() => setFiltre("archives")} className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-[14px] text-texte-2 transition-colors hover:bg-survol hover:text-texte">
                <Archive size={16} aria-hidden="true" /> Archives <span className="text-[13px] text-primaire-texte">{archives}</span>
              </button>
            )}
            {indesirables > 0 && (
              <button type="button" onClick={() => setFiltre("indesirables")} className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-[14px] text-texte-2 transition-colors hover:bg-survol hover:text-texte">
                <ShieldAlert size={16} aria-hidden="true" /> Indésirables <span className="text-[13px] text-primaire-texte">{indesirables}</span>
              </button>
            )}
          </div>
        )
      ) : (
        <div className="animate-fade flex items-center gap-1 px-2 pb-1">
          <BoutonIcone libelle="Retour aux conversations" onClick={() => setFiltre("conversations")}>
            <ArrowLeft size={20} />
          </BoutonIcone>
          <h2 className="text-[15px] text-texte">{actif === "archives" ? "Archives" : "Indésirables"}</h2>
        </div>
      )}
      {visibles.length === 0 && (
        <p className="animate-fade px-7 py-10 text-center text-sm text-texte-2">{texte ? `Aucun résultat pour « ${recherche.trim()} ».` : "Aucune conversation ici."}</p>
      )}
      {visibles.map((c, i) => (
        <LigneConversation
          key={c.c}
          conversation={c}
          nom={nomConversation(c.a, noms)}
          photo={photoAdresses(c.a, vignettes)}
          selection={selection === c.c}
          elements={elementsConversation(c, capacites.donnees, agir, () => setSuppression(c))}
          onOuvrir={() => {
            onOuvrir(c);
            // Comme sur le téléphone : ouvrir la conversation la marque lue.
            if (c.n > 0 && disponibilite(capacites.donnees, "lu") === "possible") void agir({ type: "lu", c: c.c, val: true }, c);
          }}
          className={clsx(i < 6 && `animate-fade stagger-${i + 1}`)}
        />
      ))}
      <Apparition>
        {suppression && (
          <ConfirmerSuppression
            titre="Supprimer la conversation ?"
            onConfirmer={() => void agir({ type: "supprimer", c: suppression.c }, suppression)}
            onFermer={() => setSuppression(null)}
          >
            Tous les messages avec {nomConversation(suppression.a, noms)} seront supprimés du téléphone. Cette action est définitive.
          </ConfirmerSuppression>
        )}
      </Apparition>
    </>
  );
}

/** Ligne d'une conversation : menu au survol (bouton) ou à l'appui long, comme les discussions UniChat. */
function LigneConversation({
  conversation: c,
  nom,
  photo,
  selection,
  elements,
  onOuvrir,
  className,
}: {
  conversation: ConversationSms;
  nom: string;
  photo: string | undefined;
  selection: boolean;
  elements: ElementMenu[];
  onOuvrir: () => void;
  className?: string;
}) {
  const [menu, setMenu] = useState<"bas" | "haut" | null>(null);
  const cadre = useRef<HTMLDivElement>(null);
  useFermetureExterieure(menu !== null, cadre, () => setMenu(null));
  const avecMenu = elements.length > 0;

  function ouvrirMenu() {
    if (!avecMenu) return;
    const r = cadre.current?.getBoundingClientRect();
    setMenu(r && r.bottom > window.innerHeight - 380 ? "haut" : "bas");
  }
  const appui = useAppuiLong(ouvrirMenu, avecMenu);

  return (
    <div
      ref={cadre}
      role="button"
      tabIndex={0}
      {...appui.gestionnaires}
      onClick={() => {
        if (appui.declenche.current) {
          appui.declenche.current = false;
          return;
        }
        onOuvrir();
      }}
      onKeyDown={(e) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOuvrir())}
      className={clsx(
        "group relative flex w-full cursor-pointer items-center gap-3.5 py-2.5 pr-4 pl-3 text-left transition-colors hover:bg-survol tactile:select-none md:pl-4",
        menu && "z-20",
        selection && "bg-selection hover:bg-selection",
        className,
      )}
    >
      <Pastille groupe={c.a.length > 1} nom={nom} photo={photo} />
      <span className="min-w-0 flex-1 border-b border-bordure py-1.5">
        <span className="flex items-baseline justify-between gap-3">
          <span className={clsx("truncate text-[16px] text-texte", c.n > 0 && "font-medium")}>{nom}</span>
          <time className={clsx("shrink-0 text-xs", c.n > 0 && !c.mu ? "font-medium text-primaire-texte" : "text-texte-2")}>{dateListe(c.d)}</time>
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span className="min-w-0 flex-1 truncate text-sm text-texte-2">{c.p || "Pièce jointe"}</span>
          {c.bl && <Ban size={15} className="shrink-0 text-texte-3" aria-label="Bloqué" />}
          {c.mu && <BellOff size={15} className="shrink-0 text-texte-3" aria-label="En sourdine" />}
          {c.ep !== undefined && <Pin size={15} className="shrink-0 text-texte-3" aria-label="Épinglée" />}
          {c.n > 0 && (
            <span
              className={clsx("min-w-5 shrink-0 rounded-full px-1.5 text-center text-xs leading-5 font-medium text-sur-primaire", c.mu ? "bg-texte-3" : "bg-primaire")}
              aria-label={`${c.n} non lus`}
            >
              {c.n}
            </span>
          )}
          {avecMenu && (
            <button
              type="button"
              aria-label="Options de la conversation"
              title="Options"
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              onClick={(e) => {
                e.stopPropagation();
                if (menu) setMenu(null);
                else ouvrirMenu();
              }}
              className={clsx(
                "-mr-1 flex size-6 shrink-0 items-center justify-center rounded-full text-texte-2 transition-opacity tactile:hidden",
                menu ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
              )}
            >
              <ChevronDown size={18} />
            </button>
          )}
        </span>
      </span>
      <Apparition>
        {menu && (
          <div onClick={(e) => e.stopPropagation()}>
            <Menu className={clsx("right-3", menu === "haut" ? "bottom-full mb-1" : "top-full -mt-2")} elements={elements} onChoix={() => setMenu(null)} />
          </div>
        )}
      </Apparition>
    </div>
  );
}

/**
 * Pastille ronde des correspondants, au gabarit de l'avatar des discussions :
 * la vignette du contact si le téléphone en a synchronisé une, sinon l'initiale
 * de son nom, sinon un pictogramme (numéro seul, groupe).
 */
export function Pastille({ groupe, taille = 48, photo, nom }: { groupe: boolean; taille?: number; photo?: string; nom?: string }) {
  const [cassee, setCassee] = useState(false);
  const Icone = groupe ? UsersRound : User;
  const lettre = !groupe && nom ? initiale(nom) : null;
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-avatar" style={{ width: taille, height: taille }} aria-hidden="true">
      {photo && !cassee ? (
        <img src={photo} alt="" width={taille} height={taille} onError={() => setCassee(true)} className="size-full object-cover" />
      ) : lettre ? (
        <span className="font-medium text-avatar-icone" style={{ fontSize: taille * 0.42 }}>
          {lettre}
        </span>
      ) : (
        <Icone className="text-avatar-icone" style={{ width: taille * 0.55, height: taille * 0.55 }} />
      )}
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

function Appels({ finday, recherche, agir }: { finday: Pret; recherche: string; agir: Agir }) {
  const { depot } = finday;
  const mois = useDonneesFinday(() => depot.moisAppels(), "appels-mois", 30_000, { depot, types: ["appels"] });
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000, { depot, types: ["contacts"] });
  const capacites = useDonneesFinday(() => depot.capacites(), "capacites", 300_000, { depot, types: ["appareil"] });
  const sims = useDonneesFinday(() => depot.sims(), "sims", 300_000, { depot, types: ["appareil"] });
  const [nombre, setNombre] = useState(1);
  const [suppression, setSuppression] = useState<AppelFinday | null>(null);

  if (mois.erreur && !mois.donnees) return <p className="px-7 py-10 text-sm text-danger">{mois.erreur}</p>;
  if (!mois.donnees) return <Chargement />;
  if (mois.donnees.length === 0) return <AucuneDonnee />;
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const charges = mois.donnees.slice(0, nombre);
  const outils: OutilsAppel = {
    capacites: capacites.donnees,
    sims: sims.donnees ?? [],
    agir,
    demanderSuppression: setSuppression,
  };

  return (
    <>
      {charges.map((m) => (
        <MoisAppels key={m.mois} groupe={m} noms={noms} recherche={recherche} depot={depot} outils={outils} />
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
      <Apparition>
        {suppression && (
          <ConfirmerSuppression
            titre="Supprimer cet appel ?"
            onConfirmer={() => void agir({ type: "supprimer_appels", ids: [suppression.id] })}
            onFermer={() => setSuppression(null)}
          >
            L'appel avec {nomAdresse(suppression.n, noms)} du {jourMessage(suppression.d).toLowerCase()} à {heureCourte(suppression.d)} sera retiré du journal du téléphone.
          </ConfirmerSuppression>
        )}
      </Apparition>
    </>
  );
}

interface OutilsAppel {
  capacites: CapacitesFinday | null | undefined;
  sims: SimFinday[];
  agir: Agir;
  demanderSuppression: (a: AppelFinday) => void;
}

/**
 * Choix offerts pour appeler un numéro depuis le téléphone : une entrée par SIM
 * quand il en a plusieurs. `nommer` : le numéro figure dans le libellé (conversation à plusieurs).
 */
export function elementsAppeler(numero: string, sims: SimFinday[], capacites: CapacitesFinday | null | undefined, agir: Agir, nommer = false): ElementMenu[] {
  if (!/^\+?\d{3,15}$/.test(numero.replace(/[\s().-]/g, ""))) return [];
  const qui = nommer ? ` le ${formaterAdresse(numero)}` : "";
  if (sims.length > 1) {
    return sims
      .map((s) => element(capacites, "appeler", { icone: Phone, libelle: `Appeler${qui} avec la SIM ${s.e} · ${s.n}`, action: () => void agir({ type: "appeler", n: numero, sim: s.e }) }))
      .filter((e): e is ElementMenu => e !== null);
  }
  const e = element(capacites, "appeler", { icone: Phone, libelle: nommer ? `Appeler${qui}` : "Appeler depuis le téléphone", action: () => void agir({ type: "appeler", n: numero }) });
  return e ? [e] : [];
}

function MoisAppels({ groupe, noms, recherche, depot, outils }: { groupe: GroupeMois; noms: Noms; recherche: string; depot: Pret["depot"]; outils: OutilsAppel }) {
  const cle = groupe.blocs.map((b) => `${b.bloc}:${b.majLe}`).join("|");
  // Clé liée aux dates des blocs : un bloc redéposé change la clé ; « appels » suit aussi les effets locaux (suppression).
  const { donnees, erreur } = useDonneesFinday(() => depot.appelsDuMois(groupe), cle, 0, { depot, types: ["appels"] });
  const texte = normaliserTexte(recherche.trim());
  const appels = (donnees ?? []).filter((a) => !texte || normaliserTexte(nomAdresse(a.n, noms)).includes(texte) || a.n.replace(/\s/g, "").includes(texte.replace(/\s/g, "")));
  if (donnees && texte && appels.length === 0) return null;

  return (
    <section>
      <h2 className="sticky top-0 z-10 bg-panneau px-5 pt-3 pb-1.5 text-[13px] font-medium text-texte-2">{libelleMois(groupe.mois)}</h2>
      {erreur && <p className="px-5 py-3 text-sm text-danger">{erreur}</p>}
      {!donnees && !erreur && <Chargement />}
      {appels.map((a, i) => (
        <LigneAppel key={a.id} appel={a} nom={nomAdresse(a.n, noms)} outils={outils} className={clsx(i < 6 && `animate-fade stagger-${i + 1}`)} />
      ))}
    </section>
  );
}

function LigneAppel({ appel: a, nom, outils, className }: { appel: AppelFinday; nom: string; outils: OutilsAppel; className?: string }) {
  const { icone: Icone, libelle, alerte } = TYPES_APPEL[a.k] ?? TYPES_APPEL.r;
  const [menu, setMenu] = useState<"bas" | "haut" | null>(null);
  const cadre = useRef<HTMLDivElement>(null);
  useFermetureExterieure(menu !== null, cadre, () => setMenu(null));
  const appeler = elementsAppeler(a.n, outils.sims, outils.capacites, outils.agir);
  const supprimer = element(outils.capacites, "supprimer_appels", { icone: Trash2, libelle: "Supprimer du journal", action: () => outils.demanderSuppression(a), danger: true });
  const elements: ElementMenu[] = [...appeler, ...(appeler.length > 0 && supprimer ? ["separateur" as const] : []), ...(supprimer ? [supprimer] : [])];
  // Rappel direct d'un clic quand il n'y a qu'une façon d'appeler.
  const rappelDirect = appeler.length === 1 && appeler[0] !== "separateur" && !appeler[0]!.desactive ? appeler[0] : null;

  function ouvrirMenu() {
    if (elements.length === 0) return;
    const r = cadre.current?.getBoundingClientRect();
    setMenu(r && r.bottom > window.innerHeight - 260 ? "haut" : "bas");
  }
  const appui = useAppuiLong(ouvrirMenu, elements.length > 0);

  return (
    <div ref={cadre} {...appui.gestionnaires} className={clsx("group relative flex items-center gap-3.5 py-2.5 pr-4 pl-5 tactile:select-none", menu && "z-20", className)}>
      <span className={clsx("flex size-10 shrink-0 items-center justify-center rounded-full bg-champ", alerte ? "text-danger" : "text-texte-2")}>
        <Icone size={19} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={clsx("block truncate text-[15.5px]", alerte ? "text-danger" : "text-texte")}>{nom}</span>
        <span className="block truncate text-[13px] text-texte-2">
          {libelle}
          {a.du > 0 && ` · ${dureeCourte(a.du)}`}
        </span>
      </span>
      {rappelDirect && (
        <BoutonIcone libelle="Rappeler depuis le téléphone" onClick={rappelDirect.action} className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 tactile:hidden">
          <Phone size={18} />
        </BoutonIcone>
      )}
      {elements.length > 0 && (
        <button
          type="button"
          aria-label="Options de l'appel"
          title="Options"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={() => (menu ? setMenu(null) : ouvrirMenu())}
          className={clsx(
            "flex size-6 shrink-0 items-center justify-center rounded-full text-texte-2 transition-opacity tactile:hidden",
            menu ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
          )}
        >
          <ChevronDown size={18} />
        </button>
      )}
      <time className="shrink-0 text-right text-xs text-texte-2">
        {jourMessage(a.d)}
        <br />
        {heureCourte(a.d)}
      </time>
      <Apparition>
        {menu && <Menu className={clsx("right-4", menu === "haut" ? "bottom-full mb-1" : "top-full -mt-2")} elements={elements} onChoix={() => setMenu(null)} />}
      </Apparition>
    </div>
  );
}
