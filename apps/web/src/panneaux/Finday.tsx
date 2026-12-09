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
  RefreshCw,
  Search,
  SendHorizontal,
  Smartphone,
  SquarePen,
  TriangleAlert,
  User,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Anime, Apparition } from "../composants/Apparition";
import { BoutonIcone } from "../composants/BoutonIcone";
import { RelierCetAppareil } from "../composants/Liaison";
import { dateListe, dureeCourte, heureCourte, jourMessage } from "../lib/format";
import {
  SYNC_ANCIENNE,
  adresseDestinataire,
  chercherContacts,
  ilYa,
  nouvelleConversation,
  formaterAdresse,
  nomAdresse,
  nomConversation,
  libelleMois,
  initiale,
  photoAdresses,
  type AppelFinday,
  type ConversationSms,
  type GroupeMois,
  type Noms,
  type Photos,
} from "../lib/finday";
import { useDonneesFinday, type EtatFinday } from "../lib/finday-react";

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
  const [onglet, setOnglet] = useState<Onglet>("messages");
  const [recherche, setRecherche] = useState("");
  const [nouveau, setNouveau] = useState(false);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[60px] shrink-0 items-center gap-1 pr-3 pl-2 md:pl-5">
        {onDiscussions && (
          <BoutonIcone libelle="Retour aux discussions" onClick={onDiscussions} className="md:hidden">
            <ArrowLeft size={22} />
          </BoutonIcone>
        )}
        <h1 className={clsx("flex-1 text-[22px] font-bold text-texte", onDiscussions ? "pl-1 md:pl-0" : "pl-0")}>Finday</h1>
        {entete ?? <Smartphone size={20} className="mr-2 text-texte-2" aria-hidden="true" />}
      </header>

      {finday.statut === "pret" && nouveau ? (
        <NouveauSms
          finday={finday}
          onAnnuler={() => setNouveau(false)}
          onOuvrir={(c) => {
            setNouveau(false);
            setOnglet("messages");
            onOuvrir(c);
          }}
        />
      ) : finday.statut === "pret" ? (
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

/**
 * Date de la dernière synchronisation du téléphone, d'après les blocs déjà
 * disponibles. Le serveur ne sait pas si le téléphone est allumé : un blocage
 * se voit seulement à l'ancienneté de ce qu'il a déposé.
 */
function EtatTelephone({ finday }: { finday: Pret }) {
  const { depot } = finday;
  const sync = useDonneesFinday(() => depot.derniereSynchronisation(), "derniere-sync", 60_000);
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
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000);
  const conversations = useDonneesFinday(() => depot.conversations(), "conversations");
  const [saisie, setSaisie] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const photos = useDonneesFinday(() => depot.photos(), "photos", 300_000);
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
const AUCUNE_PHOTO: Photos = new Map();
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
  const photos = useDonneesFinday(() => depot.photos(), "photos", 300_000);
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const vignettes: Photos = photos.donnees ?? AUCUNE_PHOTO;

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
            <Pastille groupe={c.a.length > 1} nom={nom} photo={photoAdresses(c.a, vignettes)} />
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
