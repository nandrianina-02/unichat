import clsx from "clsx";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  CalendarX2,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  Clock,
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
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  SquarePen,
  TextSearch,
  Trash2,
  TriangleAlert,
  User,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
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
  depuisChampDate,
  disponibilite,
  erreurProgrammation,
  memesAdresses,
  sansAccents,
  versChampDate,
  estNouvelleConversation,
  chercherContacts,
  ilYa,
  nouvelleConversation,
  formaterAdresse,
  nomAdresse,
  nomConversation,
  libelleMois,
  initiale,
  messageFinday,
  photoAdresses,
  type ActionFinday,
  type AppelFinday,
  type CapacitesFinday,
  type CibleMessage,
  type ConversationSms,
  type GroupeMois,
  type Noms,
  type Photos,
  type ProgrammeFinday,
  type ResultatRecherche,
  type SimFinday,
  type TypeActionFinday,
} from "../lib/finday";
import { useNotificationsFinday } from "../lib/finday-notifications";
import { useActionsFinday, useDonneesFinday, type EtatFinday } from "../lib/finday-react";

type Pret = Extract<EtatFinday, { statut: "pret" }>;

interface Props {
  finday: EtatFinday;
  /** Conversation ouverte dans la zone principale. */
  selection: string | null;
  /** `cible` : message à montrer (résultat de recherche). */
  onOuvrir: (conversation: ConversationSms, cible?: CibleMessage) => void;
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

function EnteteListe({ onDiscussions, entete, outils }: { onDiscussions?: () => void; entete?: ReactNode; outils?: ReactNode }) {
  return (
    <header className="flex h-[60px] shrink-0 items-center gap-1 pr-3 pl-2 md:pl-5">
      {onDiscussions && (
        <BoutonIcone libelle="Retour aux discussions" onClick={onDiscussions} className="md:hidden">
          <ArrowLeft size={22} />
        </BoutonIcone>
      )}
      <h1 className={clsx("flex-1 text-[22px] font-bold text-texte", onDiscussions ? "pl-1 md:pl-0" : "pl-0")}>Finday</h1>
      {outils}
      {entete ?? <Smartphone size={20} className="mr-2 text-texte-2" aria-hidden="true" />}
    </header>
  );
}

function ListePrete({ finday, selection, onOuvrir, onDiscussions, entete }: Omit<Props, "finday"> & { finday: Pret }) {
  const [onglet, setOnglet] = useState<Onglet>("messages");
  const actions = useActionsFinday(finday.depot, finday.majConfig);
  const [recherche, setRecherche] = useState("");
  const [nouveau, setNouveau] = useState(false);
  const notifications = useNotificationsFinday(finday.depot, selection, (c) => {
    setNouveau(false);
    setOnglet("messages");
    onOuvrir(c);
  });

  return (
    <div className="flex h-full flex-col">
      <EnteteListe
        onDiscussions={onDiscussions}
        entete={entete}
        outils={
          notifications.possibles && (
            <BoutonIcone
              libelle={notifications.actives ? "Notifications du navigateur activées : cliquer pour les couper" : "Recevoir une notification pour chaque SMS et appel manqué"}
              onClick={() => void notifications.basculer()}
              aria-pressed={notifications.actives}
              className={clsx(notifications.actives && "text-primaire-texte")}
            >
              {notifications.actives ? <BellRing size={20} /> : <BellOff size={20} />}
            </BoutonIcone>
          )
        }
      />
      <AvisAction avis={notifications.refus ? { texte: notifications.refus, erreur: true } : null} onFermer={notifications.effacerRefus} />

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
                placeholder={onglet === "messages" ? "Rechercher dans les SMS et les contacts" : "Rechercher un appel"}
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
export function AvisAction({ avis, onFermer, className }: { avis: { texte: string; erreur: boolean; appel?: boolean } | null; onFermer: () => void; className?: string }) {
  return (
    <Apparition>
      {avis && (
        <Anime
          effet="fondu"
          role={avis.erreur ? "alert" : "status"}
          className={clsx("mx-3 mb-2 flex items-start gap-3 rounded-lg px-4 py-2.5 text-[13px] leading-snug", avis.erreur ? "bg-danger-doux text-danger" : "bg-entete text-texte-2", className)}
        >
          {avis.erreur ? (
            <TriangleAlert size={16} className="mt-px shrink-0" aria-hidden="true" />
          ) : avis.appel ? (
            <Phone size={16} className="mt-px shrink-0" aria-hidden="true" />
          ) : (
            <CircleCheck size={16} className="mt-px shrink-0" aria-hidden="true" />
          )}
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
 * Destinataires d'un nouveau SMS : des contacts synchronisés (propositions à la
 * saisie) ou des numéros saisis, dix au plus. Si une conversation avec les mêmes
 * correspondants existe, on l'ouvre plutôt qu'un brouillon qui doublonnerait
 * l'index ; l'envoi, immédiat ou programmé, se fait ensuite depuis le fil.
 */
function NouveauSms({ finday, onAnnuler, onOuvrir }: { finday: Pret; onAnnuler: () => void; onOuvrir: (c: ConversationSms) => void }) {
  const { depot } = finday;
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000, { depot, types: ["contacts"] });
  const conversations = useDonneesFinday(() => depot.conversations(), "conversations", 30_000, { depot, types: ["sms"] });
  const [saisie, setSaisie] = useState("");
  const [choisis, setChoisis] = useState<string[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const photos = useDonneesFinday(() => depot.photos(), "photos", 300_000, { depot, types: ["photos"] });
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const propositions = useMemo(() => chercherContacts(noms, saisie, 8).filter((p) => !choisis.includes(p.adresse)), [noms, saisie, choisis]);
  const champ = useRef<HTMLInputElement>(null);

  function ajouter(adresse: string): string[] | null {
    if (choisis.includes(adresse)) return choisis;
    if (choisis.length >= DESTINATAIRES_MAX) {
      setErreur(`${DESTINATAIRES_MAX} destinataires au plus.`);
      return null;
    }
    const liste = [...choisis, adresse];
    setChoisis(liste);
    setSaisie("");
    setErreur(null);
    champ.current?.focus();
    return liste;
  }

  /** Ajoute le numéro saisi, s'il y en a un ; rend la liste à jour, ou null si la saisie est refusée. */
  function ajouterSaisie(): string[] | null {
    if (!saisie.trim()) return choisis;
    const r = adresseDestinataire(saisie);
    if ("erreur" in r) {
      setErreur(r.erreur);
      return null;
    }
    return ajouter(r.adresse);
  }

  function ecrire() {
    const liste = ajouterSaisie();
    if (!liste) return;
    if (liste.length === 0) {
      setErreur("Saisissez un numéro ou choisissez un contact.");
      return;
    }
    const existante = conversations.donnees?.find((c) => memesAdresses(c.a, liste));
    onOuvrir(existante ?? nouvelleConversation(liste));
  }

  function valider(e: FormEvent) {
    e.preventDefault();
    // Entrée sur un champ vide : les destinataires sont choisis, on passe au message.
    if (!saisie.trim()) ecrire();
    else ajouterSaisie();
  }

  function touche(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !saisie && choisis.length > 0) setChoisis(choisis.slice(0, -1));
  }

  return (
    <div className="animate-rise flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 pb-2 md:px-4">
        <BoutonIcone libelle="Annuler le nouveau SMS" onClick={onAnnuler}>
          <ArrowLeft size={22} />
        </BoutonIcone>
        <h2 className="flex-1 pl-1 text-[17px] text-texte">Nouveau SMS</h2>
        <button
          type="button"
          onClick={ecrire}
          disabled={choisis.length === 0 && !saisie.trim()}
          className="flex items-center gap-2 rounded-full bg-primaire px-4 py-1.5 text-sm font-medium text-sur-primaire transition-colors hover:bg-primaire-fort disabled:opacity-40"
        >
          <SquarePen size={16} aria-hidden="true" /> Écrire
        </button>
      </div>
      <form onSubmit={valider} className="px-3 pb-2">
        <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg bg-champ px-3 py-1.5 focus-within:ring-2 focus-within:ring-primaire/40">
          <span className="text-sm text-texte-2">À</span>
          {choisis.map((a) => (
            <span key={a} className="animate-fade flex max-w-full items-center gap-1 rounded-full bg-panneau py-0.5 pr-1 pl-2.5 text-[13.5px] text-texte ring-1 ring-bordure">
              <span className="truncate">{nomAdresse(a, noms)}</span>
              <button
                type="button"
                onClick={() => setChoisis(choisis.filter((x) => x !== a))}
                aria-label={`Retirer ${nomAdresse(a, noms)}`}
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-texte-2 hover:bg-survol hover:text-texte"
              >
                <X size={14} />
              </button>
            </span>
          ))}
          <input
            ref={champ}
            autoFocus
            value={saisie}
            onChange={(e) => {
              setSaisie(e.target.value);
              setErreur(null);
            }}
            onKeyDown={touche}
            placeholder={choisis.length === 0 ? "Numéro ou nom d'un contact" : "Ajouter un destinataire"}
            aria-label="Destinataire"
            aria-invalid={erreur !== null}
            className="h-8 min-w-[140px] flex-1 bg-transparent text-[15px] text-texte outline-none placeholder:text-texte-2"
          />
        </div>
        {erreur && (
          <p role="alert" className="animate-fade mt-2 text-[13px] text-danger">
            {erreur}
          </p>
        )}
        {!erreur && saisie.trim() === "" && choisis.length > 0 && (
          <p className="animate-fade mt-2 text-[13px] text-texte-2">Ajoutez d'autres destinataires, ou choisissez Écrire.</p>
        )}
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {propositions.map((p, i) => (
          <button
            key={p.adresse}
            type="button"
            onClick={() => ajouter(p.adresse)}
            className={clsx("flex w-full items-center gap-3.5 px-3 py-2.5 text-left transition-colors hover:bg-survol md:px-4", i < 6 && `animate-fade stagger-${i + 1}`)}
          >
            <Pastille groupe={false} taille={40} nom={p.nom} photo={photos.donnees?.get(p.adresse)} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15.5px] text-texte">{p.nom}</span>
              <span className="block truncate text-[13px] text-texte-2">{formaterAdresse(p.adresse)}</span>
            </span>
          </button>
        ))}
        {saisie.trim() && propositions.length === 0 && <p className="animate-fade px-5 py-4 text-sm text-texte-2">Aucun contact correspondant : validez pour ajouter ce numéro.</p>}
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
/** Destinataires d'un même SMS (§4). */
const DESTINATAIRES_MAX = 10;
const TOUS_LES_TYPES = ["sms", "appels", "contacts", "photos", "appareil"] as const;
const AUCUNE_PHOTO: Photos = new Map();
const normaliserTexte = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

type Filtre = "conversations" | "archives" | "indesirables" | "programmes";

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
  onOuvrir: (c: ConversationSms, cible?: CibleMessage) => void;
  agir: Agir;
}) {
  const { depot } = finday;
  const conversations = useDonneesFinday(() => depot.conversations(), "conversations", 30_000, { depot, types: ["sms"] });
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000, { depot, types: ["contacts"] });
  const photos = useDonneesFinday(() => depot.photos(), "photos", 300_000, { depot, types: ["photos"] });
  const capacites = useDonneesFinday(() => depot.capacites(), "capacites", 300_000, { depot, types: ["appareil"] });
  const programmes = useDonneesFinday(() => depot.programmes(), "programmes", 60_000, { depot, types: ["sms"] });
  const [filtre, setFiltre] = useState<Filtre>("conversations");
  const [suppression, setSuppression] = useState<ConversationSms | null>(null);
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const vignettes: Photos = photos.donnees ?? AUCUNE_PHOTO;

  const toutes = conversations.donnees ?? [];
  const archives = toutes.filter((c) => c.ar && !c.sp).length;
  const indesirables = toutes.filter((c) => c.sp).length;
  const nbProgrammes = programmes.donnees?.length ?? 0;
  // Le filtre choisi se vide (dernière conversation désarchivée) : retour à la liste principale.
  const actif: Filtre =
    (filtre === "archives" && archives === 0) || (filtre === "indesirables" && indesirables === 0) || (filtre === "programmes" && nbProgrammes === 0) ? "conversations" : filtre;

  const texte = normaliserTexte(recherche.trim());
  const visibles = useMemo(
    () =>
      toutes
        .filter((c) => (actif === "indesirables" ? c.sp : actif === "archives" ? c.ar && !c.sp : !c.ar && !c.sp))
        .filter(
          (c) =>
            !texte ||
            normaliserTexte(nomConversation(c.a, noms)).includes(texte) ||
            normaliserTexte(c.p).includes(texte) ||
            c.a.some((a) => a.replace(/\s/g, "").includes(texte.replace(/\s/g, ""))),
        ),
    [toutes, actif, noms, texte],
  );

  /** Ouvre la conversation de ces correspondants : celle de l'index si elle existe, sinon un brouillon. */
  function ouvrirAdresses(adresses: string[]) {
    onOuvrir(toutes.find((c) => memesAdresses(c.a, adresses)) ?? nouvelleConversation(adresses));
  }

  if (!conversations.donnees) return conversations.erreur ? <p className="px-7 py-10 text-sm text-danger">{conversations.erreur}</p> : <Chargement />;
  if (conversations.donnees.length === 0 && nbProgrammes === 0) return <AucuneDonnee />;

  const lien = (cible: Filtre, Icone: LucideIcon, libelle: string, nombre: number) => (
    <button
      key={cible}
      type="button"
      onClick={() => setFiltre(cible)}
      className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-[14px] text-texte-2 transition-colors hover:bg-survol hover:text-texte"
    >
      <Icone size={16} aria-hidden="true" /> {libelle} <span className="text-[13px] text-primaire-texte">{nombre}</span>
    </button>
  );

  return (
    <>
      {actif === "conversations" ? (
        (archives > 0 || indesirables > 0 || nbProgrammes > 0) && (
          <div className="flex flex-wrap gap-1 px-3 pb-1">
            {nbProgrammes > 0 && lien("programmes", CalendarClock, "Programmés", nbProgrammes)}
            {archives > 0 && lien("archives", Archive, "Archives", archives)}
            {indesirables > 0 && lien("indesirables", ShieldAlert, "Indésirables", indesirables)}
          </div>
        )
      ) : (
        <div className="animate-fade flex items-center gap-1 px-2 pb-1">
          <BoutonIcone libelle="Retour aux conversations" onClick={() => setFiltre("conversations")}>
            <ArrowLeft size={20} />
          </BoutonIcone>
          <h2 className="text-[15px] text-texte">{actif === "archives" ? "Archives" : actif === "indesirables" ? "Indésirables" : "SMS programmés"}</h2>
        </div>
      )}
      {actif === "programmes" ? (
        <ListeProgrammes programmes={programmes.donnees ?? []} noms={noms} photos={vignettes} capacites={capacites.donnees} agir={agir} onOuvrir={(p) => ouvrirAdresses(p.a)} />
      ) : (
        <>
          {visibles.length === 0 && !texte && <p className="animate-fade px-7 py-10 text-center text-sm text-texte-2">Aucune conversation ici.</p>}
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
          {texte && (
            <>
              <ContactsTrouves recherche={recherche} noms={noms} photos={vignettes} conversations={visibles} onChoisir={(a) => ouvrirAdresses([a])} />
              <RechercheMessages
                key={texte}
                finday={finday}
                recherche={recherche}
                conversations={toutes}
                noms={noms}
                photos={vignettes}
                aucuneConversation={visibles.length === 0}
                onOuvrir={onOuvrir}
              />
            </>
          )}
        </>
      )}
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

/** Contacts dont le nom ou le numéro correspond, sans ceux déjà listés par leur conversation. */
function ContactsTrouves({
  recherche,
  noms,
  photos,
  conversations,
  onChoisir,
}: {
  recherche: string;
  noms: Noms;
  photos: Photos;
  conversations: ConversationSms[];
  onChoisir: (adresse: string) => void;
}) {
  const trouves = useMemo(
    () => chercherContacts(noms, recherche, 12).filter((p) => !conversations.some((c) => c.a.length === 1 && c.a[0] === p.adresse)).slice(0, 6),
    [noms, recherche, conversations],
  );
  if (trouves.length === 0) return null;
  return (
    <section className="animate-fade">
      <h3 className="px-5 pt-3 pb-1 text-[13px] font-medium text-texte-2">Contacts</h3>
      {trouves.map((p) => (
        <button key={p.adresse} type="button" onClick={() => onChoisir(p.adresse)} className="flex w-full items-center gap-3.5 px-3 py-2 text-left transition-colors hover:bg-survol md:px-4">
          <Pastille groupe={false} taille={40} nom={p.nom} photo={photos.get(p.adresse)} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] text-texte">{p.nom}</span>
            <span className="block truncate text-[13px] text-texte-2">{formaterAdresse(p.adresse)}</span>
          </span>
        </button>
      ))}
    </section>
  );
}

/** Extrait d'un message autour de ce qui a été trouvé, le passage trouvé mis en avant. */
function Extrait({ texte, recherche }: { texte: string; recherche: string }) {
  const cherche = sansAccents(recherche.trim());
  const i = sansAccents(texte).indexOf(cherche);
  if (i < 0) return <>{texte}</>;
  const debut = Math.max(0, i - 30);
  return (
    <>
      {debut > 0 && "…"}
      {texte.slice(debut, i)}
      <span className="font-medium text-texte">{texte.slice(i, i + cherche.length)}</span>
      {texte.slice(i + cherche.length, i + cherche.length + 80)}
    </>
  );
}

/**
 * Recherche dans le texte des messages, lancée à la demande : elle lit tous
 * les blocs de messages du compte, ce qui peut prendre du temps la première fois.
 */
function RechercheMessages({
  finday,
  recherche,
  conversations,
  noms,
  photos,
  aucuneConversation,
  onOuvrir,
}: {
  finday: Pret;
  recherche: string;
  conversations: ConversationSms[];
  noms: Noms;
  photos: Photos;
  aucuneConversation: boolean;
  onOuvrir: (c: ConversationSms, cible?: CibleMessage) => void;
}) {
  const [etat, setEtat] = useState<{ statut: "repos" } | { statut: "lecture"; part: number } | { statut: "fini"; resultats: ResultatRecherche[] } | { statut: "erreur"; texte: string }>({
    statut: "repos",
  });
  const arret = useRef<AbortController | null>(null);
  useEffect(() => () => arret.current?.abort(), []);

  async function lancer() {
    arret.current?.abort();
    const controle = new AbortController();
    arret.current = controle;
    setEtat({ statut: "lecture", part: 0 });
    try {
      const resultats = await finday.depot.chercherMessages(recherche, (part) => !controle.signal.aborted && setEtat({ statut: "lecture", part }), controle.signal);
      if (!controle.signal.aborted) setEtat({ statut: "fini", resultats });
    } catch (e) {
      if (!controle.signal.aborted) setEtat({ statut: "erreur", texte: messageFinday(e) });
    }
  }

  if (etat.statut === "repos") {
    return (
      <div className="px-3 pt-2 pb-3">
        {aucuneConversation && <p className="px-2 pb-2 text-sm text-texte-2">Aucune conversation ne correspond à « {recherche.trim()} ».</p>}
        <button
          type="button"
          onClick={() => void lancer()}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[14.5px] text-primaire-texte transition-colors hover:bg-survol"
        >
          <TextSearch size={18} aria-hidden="true" />
          <span className="min-w-0 truncate">Rechercher « {recherche.trim()} » dans les messages</span>
        </button>
      </div>
    );
  }
  if (etat.statut === "lecture") {
    return (
      <div role="status" className="animate-fade px-5 py-4 text-[13px] text-texte-2">
        <p className="flex items-center gap-2">
          <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> Lecture des messages… {Math.round(etat.part * 100)} %
        </p>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-champ">
          <div className="h-full bg-primaire transition-[width] duration-200" style={{ width: `${Math.round(etat.part * 100)}%` }} />
        </div>
      </div>
    );
  }
  if (etat.statut === "erreur") return <p className="animate-fade px-5 py-4 text-sm text-danger">{etat.texte}</p>;

  const resultats = etat.resultats.filter((r) => conversations.some((c) => c.c === r.c));
  return (
    <section className="animate-fade pb-2">
      <h3 className="px-5 pt-3 pb-1 text-[13px] font-medium text-texte-2">
        {resultats.length === 0 ? "Aucun message trouvé" : resultats.length === 1 ? "1 message" : `${resultats.length > 200 ? "Plus de 200" : resultats.length} messages`}
      </h3>
      {resultats.slice(0, 200).map((r) => {
        const c = conversations.find((x) => x.c === r.c)!;
        const nom = nomConversation(c.a, noms);
        return (
          <button
            key={`${r.c}:${r.message.id}`}
            type="button"
            onClick={() => onOuvrir(c, { id: r.message.id, mois: r.mois })}
            className="flex w-full items-start gap-3.5 px-3 py-2.5 text-left transition-colors hover:bg-survol md:px-4"
          >
            <Pastille groupe={c.a.length > 1} taille={40} nom={nom} photo={photoAdresses(c.a, photos)} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[15px] text-texte">{nom}</span>
                <time className="shrink-0 text-xs text-texte-2">{dateListe(r.message.d)}</time>
              </span>
              <span className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug text-texte-2">
                <EtatDernier b={r.message.b} st={r.message.st} />{r.message.b !== "r" && " "}
                <Extrait texte={r.message.t} recherche={recherche} />
              </span>
            </span>
          </button>
        );
      })}
    </section>
  );
}

/** « Le 12 décembre à 14:30 » : moment d'envoi d'un SMS programmé. */
export function momentProgramme(q: number): string {
  const jour = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "long", ...(new Date(q).getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }).format(
    new Date(q),
  );
  return `${jour} à ${heureCourte(q)}`;
}

/** Actions sur un SMS programmé : modifier, envoyer maintenant, annuler, selon ce que sait faire le téléphone. */
export function elementsProgramme(p: ProgrammeFinday, capacites: CapacitesFinday | null | undefined, agir: Agir, demander: (quoi: "modifier" | "annuler") => void): ElementMenu[] {
  // Pas encore publié par le téléphone : il n'a pas d'identifiant à viser.
  if (p.id.startsWith("attente:")) return [];
  const elements = [
    element(capacites, "modifier_programme", { icone: Pencil, libelle: "Modifier", action: () => demander("modifier") }),
    element(capacites, "envoyer_programme", { icone: Send, libelle: "Envoyer maintenant", action: () => void agir({ type: "envoyer_programme", id: p.id }) }),
    element(capacites, "annuler_programme", { icone: CalendarX2, libelle: "Annuler l'envoi", action: () => demander("annuler"), danger: true }),
  ];
  return elements.filter((e): e is ElementMenu => e !== null);
}

function ListeProgrammes({
  programmes,
  noms,
  photos,
  capacites,
  agir,
  onOuvrir,
}: {
  programmes: ProgrammeFinday[];
  noms: Noms;
  photos: Photos;
  capacites: CapacitesFinday | null | undefined;
  agir: Agir;
  onOuvrir: (p: ProgrammeFinday) => void;
}) {
  const [demande, setDemande] = useState<{ quoi: "modifier" | "annuler"; programme: ProgrammeFinday } | null>(null);
  return (
    <>
      {programmes.map((p, i) => (
        <LigneProgramme
          key={p.id}
          programme={p}
          nom={nomConversation(p.a, noms)}
          photo={photoAdresses(p.a, photos)}
          elements={elementsProgramme(p, capacites, agir, (quoi) => setDemande({ quoi, programme: p }))}
          onOuvrir={() => onOuvrir(p)}
          className={clsx(i < 6 && `animate-fade stagger-${i + 1}`)}
        />
      ))}
      <ActionProgramme demande={demande} agir={agir} onFermer={() => setDemande(null)} />
    </>
  );
}

/** Dialogue de modification ou confirmation d'annulation d'un SMS programmé. */
export function ActionProgramme({
  demande,
  agir,
  onFermer,
}: {
  demande: { quoi: "modifier" | "annuler"; programme: ProgrammeFinday } | null;
  agir: Agir;
  onFermer: () => void;
}) {
  return (
    <Apparition>
      {demande?.quoi === "modifier" ? (
        <DialogueProgramme
          titre="Modifier le SMS programmé"
          texte={demande.programme.t}
          moment={demande.programme.q}
          onValider={(t, q) => void agir({ type: "modifier_programme", id: demande.programme.id, t, q })}
          onFermer={onFermer}
        />
      ) : demande?.quoi === "annuler" ? (
        <Dialogue
          titre="Annuler ce SMS programmé ?"
          confirmer="Annuler l'envoi"
          annuler="Garder"
          danger
          onConfirmer={() => {
            onFermer();
            void agir({ type: "annuler_programme", id: demande.programme.id });
          }}
          onFermer={onFermer}
        >
          Le téléphone n'enverra pas ce SMS, prévu {momentProgramme(demande.programme.q).toLowerCase()}.
        </Dialogue>
      ) : null}
    </Apparition>
  );
}

function LigneProgramme({
  programme: p,
  nom,
  photo,
  elements,
  onOuvrir,
  className,
}: {
  programme: ProgrammeFinday;
  nom: string;
  photo: string | undefined;
  elements: ElementMenu[];
  onOuvrir: () => void;
  className?: string;
}) {
  const [menu, setMenu] = useState<"bas" | "haut" | null>(null);
  const cadre = useRef<HTMLDivElement>(null);
  useFermetureExterieure(menu !== null, cadre, () => setMenu(null));
  function ouvrirMenu() {
    if (elements.length === 0) return;
    const r = cadre.current?.getBoundingClientRect();
    setMenu(r && r.bottom > window.innerHeight - 220 ? "haut" : "bas");
  }
  const appui = useAppuiLong(ouvrirMenu, elements.length > 0);
  const enAttente = p.id.startsWith("attente:");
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
      className={clsx("group relative flex w-full cursor-pointer items-center gap-3.5 py-2.5 pr-4 pl-3 text-left transition-colors hover:bg-survol tactile:select-none md:pl-4", menu && "z-20", className)}
    >
      <Pastille groupe={p.a.length > 1} nom={nom} photo={photo} />
      <span className="min-w-0 flex-1 border-b border-bordure py-1.5">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate text-[16px] text-texte">{nom}</span>
          {elements.length > 0 && (
            <button
              type="button"
              aria-label="Options du SMS programmé"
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
        <span className="mt-0.5 block truncate text-sm text-texte-2">{p.t}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-primaire-texte">
          {enAttente ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <CalendarClock size={13} aria-hidden="true" />}
          {enAttente ? "Transmis au téléphone" : momentProgramme(p.q)}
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
 * Texte et moment d'un SMS programmé. La date est contrôlée avant l'envoi de la
 * commande (futur, un an au plus) ; le téléphone refait le contrôle de son côté.
 */
export function DialogueProgramme({
  titre,
  texte: texteInitial,
  moment,
  avecTexte = true,
  confirmer = "Enregistrer",
  onValider,
  onFermer,
}: {
  titre: string;
  texte: string;
  moment: number;
  /** Faux : seul le moment se choisit (le texte vient de la zone de saisie). */
  avecTexte?: boolean;
  confirmer?: string;
  onValider: (texte: string, q: number) => void;
  onFermer: () => void;
}) {
  const [texte, setTexte] = useState(texteInitial);
  const [champ, setChamp] = useState(() => versChampDate(moment));
  const [erreur, setErreur] = useState<string | null>(null);
  const min = versChampDate(Date.now() + 2 * 60_000);
  return (
    <Dialogue
      titre={titre}
      confirmer={confirmer}
      onConfirmer={() => {
        const propre = texte.trim();
        if (avecTexte && !propre) return setErreur("Le message est vide.");
        const q = depuisChampDate(champ);
        const raison = erreurProgrammation(q);
        if (raison) return setErreur(raison);
        onFermer();
        onValider(propre, q);
      }}
      onFermer={onFermer}
    >
      {avecTexte && (
        <textarea
          value={texte}
          onChange={(e) => {
            setTexte(e.target.value);
            setErreur(null);
          }}
          rows={4}
          maxLength={1000}
          aria-label="Texte du SMS"
          className="w-full resize-none rounded-lg bg-champ px-3 py-2 text-[14.5px] text-texte outline-none focus-visible:ring-2 focus-visible:ring-primaire/40"
        />
      )}
      <label className={clsx("flex flex-col gap-1.5 text-[13px] text-texte-2", avecTexte && "mt-3")}>
        Envoi prévu le
        <input
          type="datetime-local"
          value={champ}
          min={min}
          onChange={(e) => {
            setChamp(e.target.value);
            setErreur(null);
          }}
          className="rounded-lg bg-champ px-3 py-2 text-[14.5px] text-texte outline-none focus-visible:ring-2 focus-visible:ring-primaire/40"
        />
      </label>
      <p className="mt-2 text-[12.5px] text-texte-2">Heure de ce navigateur. Le téléphone envoie le SMS à ce moment, même si cette page est fermée.</p>
      {erreur && (
        <p role="alert" className="animate-fade mt-2 text-[13px] text-danger">
          {erreur}
        </p>
      )}
    </Dialogue>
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
          <span className="flex min-w-0 flex-1 items-center gap-1 text-sm text-texte-2">
            <EtatDernier b={c.b} st={c.st} />
            <span className="min-w-0 truncate">{c.p || "Pièce jointe"}</span>
          </span>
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

/**
 * État du dernier message quand il vient de l'utilisateur (§15) : un pictogramme
 * devant l'aperçu plutôt qu'un préfixe « Vous : », que toutes les messageries
 * emploient. Rien pour un message reçu ni pour un ancien Finday (champ absent).
 */
function EtatDernier({ b, st }: { b?: string; st?: string }) {
  let Icone: LucideIcon;
  let libelle: string;
  let erreur = false;
  // Coches entourées : la coche simple et la double coche sont la signature de WhatsApp.
  // Remis : le même cercle, plein, la coche prenant la couleur du fond.
  let plein = false;
  if (b === "a") {
    Icone = Clock;
    libelle = "En cours d'envoi";
  } else if (b === "x") {
    Icone = CircleAlert;
    libelle = "Échec d'envoi";
    erreur = true;
  } else if (b === "e" && st === "x") {
    Icone = CircleAlert;
    libelle = "Échec de remise";
    erreur = true;
  } else if (b === "e" && st === "r") {
    Icone = CircleCheck;
    libelle = "Remis";
    plein = true;
  } else if (b === "e") {
    Icone = CircleCheck;
    libelle = "Envoyé";
  } else {
    return null;
  }
  return (
    <span title={libelle} className="inline-flex shrink-0 align-[-2px]">
      <Icone
        size={15}
        strokeWidth={2}
        aria-label={libelle}
        className={erreur ? "text-danger" : "text-texte-3"}
        {...(plein ? { fill: "currentColor", stroke: "var(--fond)" } : {})}
      />
    </span>
  );
}
