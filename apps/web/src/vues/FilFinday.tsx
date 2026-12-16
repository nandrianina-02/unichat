import clsx from "clsx";
import {
  ArrowLeft,
  CalendarClock,
  CardSim,
  Check,
  ChevronDown,
  CircleCheck,
  Clock,
  Download,
  EllipsisVertical,
  Hourglass,
  ImageOff,
  ListChecks,
  Lock,
  LoaderCircle,
  Paperclip,
  Phone,
  Send,
  SendHorizontal,
  Trash2,
  TriangleAlert,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import type { MotifEchecFinday } from "@unichat/shared";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Apparition, useSortie } from "../composants/Apparition";
import { BoutonIcone } from "../composants/BoutonIcone";
import { enregistrer } from "../composants/Media";
import { Menu, useFermetureExterieure, type ElementMenu } from "../composants/Menu";
import { TexteMessage } from "../composants/TexteMessage";
import { useAppuiLong } from "../lib/appui";
import {
  DELAI_LENT,
  disponibilite,
  estNouvelleConversation,
  estSyncCoupee,
  formaterAdresse,
  memesAdresses,
  messageFinday,
  nomConversation,
  phraseEchec,
  photoAdresses,
  suivreCommande,
  type CibleMessage,
  type ConversationSms,
  type DepotFinday,
  type ImageMms,
  type MessageSms,
  type ProgrammeFinday,
  type Noms,
  type Photos,
  type ResultatCommande,
  type SimFinday,
} from "../lib/finday";
import { useActionsFinday, useDonneesFinday, type EtatFinday } from "../lib/finday-react";
import { heureCourte, jourMessage } from "../lib/format";
import { useRetourSysteme } from "../lib/retour";
import {
  ActionProgramme,
  AvisAction,
  ConfirmerSuppression,
  DialogueProgramme,
  Pastille,
  elementsAppeler,
  elementsConversation,
  elementsProgramme,
  momentProgramme,
} from "../panneaux/Finday";

type Pret = Extract<EtatFinday, { statut: "pret" }>;

/** Longueur maximale d'un message envoyé par le web : le téléphone le découpe en SMS multiples au besoin. */
const LONGUEUR_MAX = 1000;
/** Un fil plus court que cela cherche aussitôt le mois précédent, pour ne pas laisser un écran presque vide. */
const MESSAGES_MINIMUM = 15;
/** Identifiants d'une même commande de suppression (§15). */
const SUPPRESSION_PAR_LOT = 100;
const AUCUN_PROGRAMME: ProgrammeFinday[] = [];

const AUCUN_NOM: Noms = new Map();
const AUCUNE_SIM: SimFinday[] = [];
const AUCUNE_PHOTO: Photos = new Map();

/** Envoi confié au téléphone, tant que le message n'est pas revenu dans la synchronisation. */
interface Envoi {
  id: string;
  texte: string;
  creeLe: number;
  etat: ResultatCommande | "envoi";
  motif?: MotifEchecFinday;
}

const ETATS_ENVOI: Record<Envoi["etat"], string> = {
  envoi: "Envoi par le téléphone",
  attente: "Envoi par le téléphone",
  faite: "Envoyé par le téléphone",
  echec: "Échec",
  expiree: "Téléphone injoignable",
  injoignable: "Téléphone injoignable",
};

interface Props {
  finday: Pret;
  conversation: ConversationSms;
  onFermer: () => void;
  /** Une nouvelle conversation vient d'apparaître dans l'index du téléphone : on passe sur sa version définitive. */
  onBasculer?: (conversation: ConversationSms) => void;
  /** Message à montrer à l'ouverture (résultat de recherche). */
  cible?: CibleMessage;
}

/** Fil d'une conversation SMS du téléphone, avec l'envoi d'un SMS par le téléphone lui-même. */
export function FilFinday({ finday, conversation: c, onFermer, onBasculer, cible }: Props) {
  const { depot, config, majConfig } = finday;
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000, { depot, types: ["contacts"] });
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
  const photos = useDonneesFinday(() => depot.photos(), "photos", 300_000, { depot, types: ["photos"] });
  // Les SIM changent rarement (carte retirée, SIM par défaut modifiée) : l'avis du serveur suffit, la relecture n'est qu'un secours.
  const simsLues = useDonneesFinday(() => depot.sims(), "sims", 300_000, { depot, types: ["appareil"] });
  const capacites = useDonneesFinday(() => depot.capacites(), "capacites", 300_000, { depot, types: ["appareil"] });
  const actions = useActionsFinday(depot, majConfig);
  const [suppression, setSuppression] = useState<"conversation" | "selection" | MessageSms | null>(null);
  /** Mode sélection : identifiants des messages cochés ; null hors de ce mode. */
  const [choix, setChoix] = useState<ReadonlySet<string> | null>(null);
  const [demandeProgramme, setDemandeProgramme] = useState<{ quoi: "modifier" | "annuler"; programme: ProgrammeFinday } | null>(null);
  const [surligne, setSurligne] = useState<string | null>(null);
  const cibleVue = useRef<string | null>(null);
  const [menu, setMenu] = useState<"options" | "appeler" | null>(null);
  const zoneMenu = useRef<HTMLDivElement>(null);
  useFermetureExterieure(menu !== null, zoneMenu, () => setMenu(null));
  const sims = simsLues.donnees ?? AUCUNE_SIM;
  const [simChoisie, setSimChoisie] = useState<number | null>(null);
  // Tant que rien n'est choisi, la SIM par défaut du téléphone ; une SIM retirée entre-temps n'est plus proposée.
  const sim = sims.find((s) => s.e === simChoisie)?.e ?? sims.find((s) => s.p)?.e ?? sims[0]?.e;
  const [mois, setMois] = useState(1);
  const [envois, setEnvois] = useState<Envoi[]>([]);
  const zone = useRef<HTMLDivElement>(null);
  const suivis = useRef(new AbortController());
  const hauteurAvant = useRef<number | null>(null);
  const premiereFois = useRef(true);
  const proche = useRef(true);

  const fil = useDonneesFinday(
    async () => {
      const tous = await depot.moisConversation(c.c);
      const lots = await Promise.all(tous.slice(0, mois).map((g) => depot.messagesDuMois(g)));
      // Mois du plus récent au plus ancien, messages de chaque mois du plus ancien au plus récent.
      return { messages: lots.reverse().flat(), total: tous.length, listeMois: tous.map((g) => g.mois) };
    },
    `${c.c}|${mois}`,
    20_000,
    { depot, types: ["sms"] },
  );
  const { donnees, recharger } = fil;
  const programmesLus = useDonneesFinday(() => depot.programmes(), "programmes", 60_000, { depot, types: ["sms"] });
  const programmes = useMemo(
    () => (programmesLus.donnees ?? AUCUN_PROGRAMME).filter((p) => p.c === c.c || memesAdresses(p.a, c.a)),
    [programmesLus.donnees, c.c, c.a],
  );

  // Un brouillon n'a pas d'identifiant : il n'existe dans l'index qu'une fois le SMS envoyé et resynchronisé.
  const brouillon = estNouvelleConversation(c);
  const index = useDonneesFinday(() => (brouillon ? depot.conversations() : Promise.resolve([])), `bascule|${c.c}`, brouillon ? 6000 : 0, brouillon ? { depot, types: ["sms"] } : undefined);
  useEffect(() => {
    if (!brouillon || !onBasculer) return;
    const cle = [...c.a].sort().join(",");
    const trouvee = index.donnees?.find((x) => [...x.a].sort().join(",") === cle);
    if (trouvee) onBasculer(trouvee);
  }, [brouillon, index.donnees, c.a, onBasculer]);

  useEffect(() => {
    const suivi = suivis.current;
    return () => suivi.abort();
  }, []);

  useEffect(() => {
    if (donnees && donnees.messages.length < MESSAGES_MINIMUM && mois < donnees.total) setMois((n) => n + 1);
  }, [donnees, mois]);

  // Résultat de recherche : charger jusqu'au mois du message, puis l'amener au centre et le mettre en avant un instant.
  useEffect(() => {
    if (!cible || !donnees || cibleVue.current === cible.id) return;
    const rang = donnees.listeMois.indexOf(cible.mois);
    if (rang >= 0 && rang + 1 > mois) {
      setMois(rang + 1);
      return;
    }
    const el = zone.current?.querySelector<HTMLElement>(`[data-message="${CSS.escape(cible.id)}"]`);
    if (!el) return;
    cibleVue.current = cible.id;
    el.scrollIntoView({ block: "center" });
    proche.current = false;
    setSurligne(cible.id);
    const minuterie = setTimeout(() => setSurligne(null), 2500);
    return () => clearTimeout(minuterie);
  }, [cible, donnees, mois]);

  // En remontant dans l'historique, la page ne doit pas sauter : on garde la même ligne sous les yeux.
  useLayoutEffect(() => {
    const el = zone.current;
    if (!el || !donnees) return;
    if (hauteurAvant.current !== null) {
      el.scrollTop += el.scrollHeight - hauteurAvant.current;
      hauteurAvant.current = null;
    } else if (premiereFois.current || proche.current) {
      el.scrollTop = el.scrollHeight;
    }
    premiereFois.current = false;
  }, [donnees, envois.length, programmes.length]);

  const messages = donnees?.messages ?? [];
  // Un envoi accompli disparaît dès que le message synchronisé prend sa place.
  const affiches = useMemo(
    () => envois.filter((e) => !(e.etat === "faite" && messages.some((m) => m.b !== "r" && m.t === e.texte && m.d >= e.creeLe - 120_000))),
    [envois, messages],
  );

  const lignes = useMemo(() => {
    const sortie: ({ jour: string } | { message: MessageSms; premier: boolean })[] = [];
    let jour = "";
    let precedent: MessageSms | null = null;
    for (const m of messages) {
      const cle = new Date(m.d).toDateString();
      if (cle !== jour) {
        jour = cle;
        sortie.push({ jour: jourMessage(m.d) });
        precedent = null;
      }
      sortie.push({ message: m, premier: !precedent || (precedent.b === "r") !== (m.b === "r") });
      precedent = m;
    }
    return sortie;
  }, [messages]);

  const nom = nomConversation(c.a, noms);
  const numeros = c.a.map(formaterAdresse).join(", ");
  const coupee = config !== null && !config.syncWeb;
  // Conversation à plusieurs : un numéro par entrée ; seule, la SIM se choisit dans le menu quand il y en a plusieurs.
  const appeler: ElementMenu[] = c.a.flatMap((a) => elementsAppeler(a, sims, capacites.donnees, actions.agir, c.a.length > 1));
  const appelDirect = appeler.length === 1 && appeler[0] !== "separateur" ? appeler[0]! : null;
  const options = elementsConversation(c, capacites.donnees, actions.agir, () => setSuppression("conversation"));

  async function envoyer(texte: string): Promise<string | null> {
    try {
      // La SIM n'est transmise que lorsque le téléphone en a plusieurs : avec une seule, le choix n'a pas de sens.
      const { id, creeLe } = await depot.envoyer(c.a, texte, sims.length > 1 ? sim : undefined);
      proche.current = true;
      setEnvois((liste) => [...liste, { id, texte, creeLe, etat: "envoi" }]);
      const majEtat = (etat: ResultatCommande, motif?: MotifEchecFinday) => setEnvois((liste) => liste.map((e) => (e.id === id ? { ...e, etat, motif } : e)));
      void suivreCommande(depot, id, suivis.current.signal).then(({ etat, motif }) => {
        if (etat === "attente") return;
        majEtat(etat, motif);
        // Sans connexion temps réel, aucun avis n'annoncera la resynchronisation : on relit après la passe du téléphone.
        if (!depot.connecte && (etat === "faite" || etat === "echec")) setTimeout(recharger, 2500);
        if (!depot.connecte && etat === "faite") setTimeout(index.recharger, 2500);
      });
      majEtat("attente");
      return null;
    } catch (e) {
      if (estSyncCoupee(e)) {
        majConfig();
        return "Synchronisation suspendue par l'administration : l'envoi n'est pas possible pour le moment.";
      }
      return messageFinday(e);
    }
  }

  /** Programme le texte saisi : le téléphone l'enverra au moment choisi, avec la SIM choisie s'il en a plusieurs. */
  async function programmer(texte: string, q: number): Promise<boolean> {
    proche.current = true;
    return actions.agir({ type: "programmer", a: c.a, t: texte, q, ...(sims.length > 1 && sim ? { sim } : {}) }, c);
  }

  const suppressionMessages = brouillon ? "absente" : disponibilite(capacites.donnees, "supprimer_messages");
  const programmation = disponibilite(capacites.donnees, "programmer");

  function basculerChoix(id: string) {
    setChoix((avant) => {
      const suite = new Set(avant ?? []);
      if (suite.has(id)) suite.delete(id);
      else suite.add(id);
      return suite;
    });
  }

  /** Une commande par lot de cent : le contrat borne la taille d'une suppression (§15). */
  function supprimerChoix() {
    const ids = [...(choix ?? [])];
    for (let i = 0; i < ids.length; i += SUPPRESSION_PAR_LOT) void actions.agir({ type: "supprimer_messages", c: c.c, ids: ids.slice(i, i + SUPPRESSION_PAR_LOT) }, c);
    setChoix(null);
  }

  return (
    <section className="relative flex h-full min-w-0 flex-1 flex-col bg-discussion">
      {choix ? (
        <header className="animate-fade flex h-[60px] shrink-0 items-center gap-2 bg-entete pr-3 pl-2 md:pl-4">
          <BoutonIcone libelle="Quitter la sélection" onClick={() => setChoix(null)}>
            <X size={22} />
          </BoutonIcone>
          <span className="min-w-0 flex-1 pl-1 text-[16px] text-texte">
            {choix.size === 0 ? "Choisissez des messages" : choix.size === 1 ? "1 message sélectionné" : `${choix.size} messages sélectionnés`}
          </span>
          <BoutonIcone
            libelle={suppressionMessages !== "possible" && suppressionMessages !== "absente" ? suppressionMessages.raison : "Supprimer du téléphone"}
            onClick={() => setSuppression("selection")}
            disabled={choix.size === 0 || suppressionMessages !== "possible"}
          >
            <Trash2 size={20} />
          </BoutonIcone>
        </header>
      ) : (
      <header className="flex h-[60px] shrink-0 items-center gap-2 bg-entete pr-3 pl-2 md:pl-4">
        <BoutonIcone libelle="Retour" onClick={onFermer} className="md:hidden">
          <ArrowLeft size={22} />
        </BoutonIcone>
        <Pastille groupe={c.a.length > 1} taille={40} nom={nom} photo={photoAdresses(c.a, photos.donnees ?? AUCUNE_PHOTO)} />
        <span className="min-w-0 flex-1 pl-1">
          <span className="block truncate text-[16px] text-texte">{nom}</span>
          <span className="block truncate text-[13px] text-texte-2">{nom === numeros ? "SMS du téléphone" : numeros}</span>
        </span>
        <div ref={zoneMenu} className="relative flex items-center gap-1">
          {appeler.length > 0 && (
            <BoutonIcone
              libelle={appelDirect ? "Appeler depuis le téléphone" : "Appeler"}
              onClick={() => (appelDirect ? appelDirect.action() : setMenu(menu === "appeler" ? null : "appeler"))}
              disabled={appelDirect?.desactive !== undefined}
            >
              <Phone size={20} />
            </BoutonIcone>
          )}
          {options.length > 0 && (
            <BoutonIcone libelle="Options de la conversation" onClick={() => setMenu(menu === "options" ? null : "options")}>
              <EllipsisVertical size={20} />
            </BoutonIcone>
          )}
          <Apparition>
            {menu && (
              <Menu className="right-0 top-11 max-h-[calc(100vh-80px)] overflow-y-auto" elements={menu === "appeler" ? appeler : options} onChoix={() => setMenu(null)} />
            )}
          </Apparition>
        </div>
      </header>
      )}
      <AvisAction avis={actions.avis} onFermer={actions.effacerAvis} className="mt-2" />

      <div
        ref={zone}
        onScroll={(e) => {
          const el = e.currentTarget;
          proche.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="papier-peint min-h-0 flex-1 overflow-y-auto pb-3"
      >
        <div className="flex justify-center px-6 pt-4 pb-2">
          <p className="flex max-w-md items-start gap-2 rounded-lg bg-panneau/90 px-3 py-2 text-center text-[12.5px] leading-relaxed text-texte-2 shadow-sm">
            <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>Ces SMS sont chiffrés de bout en bout entre votre téléphone et ce navigateur. Les messages envoyés d'ici partent par la SIM du téléphone.</span>
          </p>
        </div>

        {fil.erreur && !donnees ? (
          <p role="alert" className="px-6 py-6 text-center text-sm text-danger">
            {fil.erreur}
          </p>
        ) : !donnees ? (
          <p className="flex justify-center py-10 text-texte-2">
            <LoaderCircle size={20} className="animate-spin" />
          </p>
        ) : (
          <>
            {mois < donnees.total && (
              <div className="flex justify-center py-2">
                <button
                  type="button"
                  onClick={() => {
                    hauteurAvant.current = zone.current?.scrollHeight ?? null;
                    setMois((n) => n + 1);
                  }}
                  className="rounded-full bg-panneau/90 px-4 py-1.5 text-[13px] text-texte-2 shadow-sm transition-colors hover:text-texte"
                >
                  Afficher les messages plus anciens
                </button>
              </div>
            )}
            {messages.length === 0 && affiches.length === 0 && <p className="px-6 py-8 text-center text-sm text-texte-2">Aucun message synchronisé dans cette conversation.</p>}
            {lignes.map((l, i) =>
              "jour" in l ? (
                <div key={`j${i}`} className="flex justify-center py-2">
                  <span className="rounded-lg bg-panneau/90 px-3 py-1 text-[12.5px] text-texte-2 shadow-sm">{l.jour}</span>
                </div>
              ) : (
                <Bulle
                  key={l.message.id}
                  depot={depot}
                  message={l.message}
                  premier={l.premier}
                  multiSim={sims.length > 1}
                  suppression={suppressionMessages}
                  onSupprimer={() => setSuppression(l.message)}
                  onSelectionner={() => setChoix(new Set([l.message.id]))}
                  coche={choix ? choix.has(l.message.id) : null}
                  onCocher={() => basculerChoix(l.message.id)}
                  surligne={surligne === l.message.id}
                />
              ),
            )}
          </>
        )}
        {affiches.map((e) => (
          <BulleEnvoi key={e.id} envoi={e} />
        ))}
        {programmes.map((p) => (
          <BulleProgramme
            key={p.id}
            programme={p}
            elements={elementsProgramme(p, capacites.donnees, actions.agir, (quoi) => setDemandeProgramme({ quoi, programme: p }))}
          />
        ))}
      </div>

      <Saisie
        coupee={coupee}
        onEnvoyer={envoyer}
        onProgrammer={programmation === "possible" ? programmer : undefined}
        sims={sims}
        sim={sim}
        onSim={setSimChoisie}
      />
      <ActionProgramme demande={demandeProgramme} agir={actions.agir} onFermer={() => setDemandeProgramme(null)} />
      <Apparition>
        {suppression === "conversation" ? (
          <ConfirmerSuppression
            titre="Supprimer la conversation ?"
            onConfirmer={() => {
              void actions.agir({ type: "supprimer", c: c.c }, c);
              onFermer();
            }}
            onFermer={() => setSuppression(null)}
          >
            Tous les messages avec {nom} seront supprimés du téléphone. Cette action est définitive.
          </ConfirmerSuppression>
        ) : suppression === "selection" ? (
          <ConfirmerSuppression titre={`Supprimer ${choix && choix.size > 1 ? `ces ${choix.size} messages` : "ce message"} ?`} onConfirmer={supprimerChoix} onFermer={() => setSuppression(null)}>
            {choix && choix.size > 1 ? "Les messages sélectionnés seront supprimés" : "Le message sera supprimé"} du téléphone. Cette action est définitive.
          </ConfirmerSuppression>
        ) : suppression ? (
          <ConfirmerSuppression
            titre="Supprimer ce message ?"
            onConfirmer={() => void actions.agir({ type: "supprimer_messages", c: c.c, ids: [suppression.id] }, c)}
            onFermer={() => setSuppression(null)}
          >
            Le message sera supprimé du téléphone. Cette action est définitive.
          </ConfirmerSuppression>
        ) : null}
      </Apparition>
    </section>
  );
}

/**
 * État d'un SMS envoyé d'après le téléphone : en cours, envoyé au réseau,
 * remis (accusé de l'opérateur), ou en échec. Le « Remis » n'apparaît que si
 * l'opérateur a rapporté l'accusé : sans lui on s'en tient à « Envoyé ».
 */
function etatMessage(m: MessageSms): { libelle: string; icone: LucideIcon; alerte: boolean } | null {
  if (m.b === "r") return null;
  if (m.b === "x") return { libelle: "Échec d'envoi", icone: TriangleAlert, alerte: true };
  if (m.b === "a") return { libelle: "En cours d'envoi", icone: Clock, alerte: false };
  if (m.st === "x") return { libelle: "Échec de remise", icone: TriangleAlert, alerte: true };
  if (m.st === "r") return { libelle: "Remis", icone: CircleCheck, alerte: false };
  return { libelle: "Envoyé", icone: Send, alerte: false };
}

function Bulle({
  depot,
  message: m,
  premier,
  multiSim,
  suppression,
  onSupprimer,
  onSelectionner,
  coche,
  onCocher,
  surligne,
}: {
  depot: DepotFinday;
  message: MessageSms;
  premier: boolean;
  multiSim: boolean;
  suppression: ReturnType<typeof disponibilite>;
  onSupprimer: () => void;
  onSelectionner: () => void;
  /** Mode sélection : coché ou non ; null hors de ce mode. */
  coche: boolean | null;
  onCocher: () => void;
  /** Message trouvé par la recherche, mis en avant un instant. */
  surligne: boolean;
}) {
  const mien = m.b !== "r";
  const etat = etatMessage(m);
  const [menu, setMenu] = useState(false);
  const cadre = useRef<HTMLDivElement>(null);
  useFermetureExterieure(menu, cadre, () => setMenu(false));
  const selection = coche !== null;
  const elements: ElementMenu[] =
    suppression === "absente"
      ? []
      : [
          { icone: ListChecks, libelle: "Sélectionner", action: onSelectionner },
          "separateur",
          { icone: Trash2, libelle: "Supprimer du téléphone", action: onSupprimer, danger: true, ...(suppression === "possible" ? {} : { desactive: suppression.raison }) },
        ];
  const appui = useAppuiLong(() => setMenu(true), elements.length > 0 && !selection);
  const images = m.m && m.pj ? Math.min(m.pj, 10) : 0;
  // Ancien Finday (pas de `pj`) : tout le contenu multimédia est resté sur le téléphone.
  const resteSurTelephone = m.m && (m.pj === undefined || (m.pa ?? 0) > 0);
  return (
    <div
      data-message={m.id}
      onClick={selection ? onCocher : undefined}
      className={clsx(
        "flex items-center gap-3 px-3 md:px-[7%]",
        mien ? "justify-end" : "justify-start",
        premier ? "mt-2" : "mt-0.5",
        selection && "cursor-pointer",
        coche && "bg-selection/60",
      )}
    >
      {selection && (
        <span
          role="checkbox"
          aria-checked={coche}
          aria-label="Sélectionner ce message"
          tabIndex={0}
          onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), onCocher())}
          className={clsx(
            "animate-fade mr-auto flex size-5 shrink-0 items-center justify-center rounded-[4px] border-2 transition-colors",
            coche ? "border-primaire bg-primaire" : "border-texte-3",
          )}
        >
          {coche && <Check size={14} strokeWidth={3} className="text-sur-primaire" />}
        </span>
      )}
      <div
        ref={cadre}
        {...(selection ? {} : appui.gestionnaires)}
        className={clsx(
          "group relative max-w-[85%] rounded-lg px-2.5 pt-1.5 pb-1.5 text-[14.5px] leading-[19px] text-texte shadow-sm transition-shadow tactile:select-none md:max-w-[70%]",
          mien ? "bg-bulle-envoyee" : "bg-bulle-recue",
          premier && (mien ? "rounded-tr-none" : "rounded-tl-none"),
          menu && "z-20",
          surligne && "ring-2 ring-primaire",
        )}
      >
        {elements.length > 0 && !selection && (
          <button
            type="button"
            aria-label="Options du message"
            title="Options"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((o) => !o)}
            className={clsx(
              "absolute top-1 right-1 z-10 flex size-6 items-center justify-center rounded-full text-texte-2 transition-opacity tactile:hidden",
              mien ? "bg-bulle-envoyee" : "bg-bulle-recue",
              menu ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
            )}
          >
            <ChevronDown size={16} />
          </button>
        )}
        <Apparition>
          {menu && <Menu className={clsx("top-7", mien ? "right-0" : "left-0")} elements={elements} onChoix={() => setMenu(false)} />}
        </Apparition>
        {images > 0 && <ImagesMms depot={depot} message={m} nombre={images} />}
        {resteSurTelephone && (
          <span className="mb-1 flex items-center gap-1.5 text-[13px] text-texte-2 italic">
            <Paperclip size={14} className="shrink-0" aria-hidden="true" /> {images > 0 ? "Autre pièce jointe, voir sur le téléphone" : "Pièce jointe, voir sur le téléphone"}
          </span>
        )}
        {m.t && (
          <p className="break-words whitespace-pre-wrap">
            <TexteMessage texte={m.t} />
          </p>
        )}
        <span className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] text-texte-2">
          {multiSim && m.sim && <span>SIM {m.sim}</span>}
          {etat && (
            <span className={clsx("flex items-center gap-1", etat.alerte && "text-danger")}>
              <etat.icone size={12} aria-hidden="true" /> {etat.libelle}
            </span>
          )}
          {heureCourte(m.d)}
        </span>
      </div>
    </div>
  );
}

/**
 * Images d'un MMS (§16) : lues seulement quand la bulle entre à l'écran, pour
 * ne pas télécharger celles d'un long historique qu'on ne regarde pas.
 */
function ImagesMms({ depot, message, nombre }: { depot: DepotFinday; message: MessageSms; nombre: number }) {
  const cadre = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [images, setImages] = useState<(ImageMms | null | "erreur")[]>([]);
  const [ouverte, setOuverte] = useState<{ image: ImageMms; rang: number } | null>(null);

  useEffect(() => {
    const el = cadre.current;
    if (!el || visible) return;
    const observateur = new IntersectionObserver(
      (entrees) => {
        if (entrees.some((e) => e.isIntersecting)) setVisible(true);
      },
      { rootMargin: "200px" },
    );
    observateur.observe(el);
    return () => observateur.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let actif = true;
    void Promise.all(Array.from({ length: nombre }, (_, r) => depot.image(message.id, r).catch(() => "erreur" as const))).then((liste) => actif && setImages(liste));
    return () => {
      actif = false;
    };
  }, [visible, depot, message.id, nombre]);

  return (
    <div ref={cadre} className={clsx("mb-1 grid gap-1", nombre > 1 ? "grid-cols-2" : "grid-cols-1")}>
      {Array.from({ length: nombre }, (_, r) => {
        const image = images[r];
        if (image && image !== "erreur") {
          return (
            <button
              key={r}
              type="button"
              onClick={() => setOuverte({ image, rang: r })}
              aria-label="Afficher l'image en grand"
              className="animate-fade block overflow-hidden rounded-md focus-visible:ring-2 focus-visible:ring-primaire"
            >
              <img
                src={image.url}
                alt=""
                width={image.largeur}
                height={image.hauteur}
                className={clsx("block w-full object-cover", nombre > 1 ? "aspect-square" : "max-h-[320px] max-w-[280px]")}
              />
            </button>
          );
        }
        const absente = image === null || image === "erreur";
        return (
          <span
            key={r}
            className={clsx("flex items-center justify-center rounded-md bg-champ text-texte-2", nombre > 1 ? "aspect-square" : "h-[150px] w-[200px]")}
            aria-label={absente ? "Image indisponible" : "Chargement de l'image"}
          >
            {absente ? <ImageOff size={20} aria-hidden="true" /> : <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />}
          </span>
        );
      })}
      <Apparition>{ouverte && <VisionneuseMms image={ouverte.image} nom={`mms-${message.id}-${ouverte.rang + 1}.jpg`} date={message.d} onFermer={() => setOuverte(null)} />}</Apparition>
    </div>
  );
}

/** Image d'un MMS en grand, sur fond sombre comme la visionneuse des discussions. */
function VisionneuseMms({ image, nom, date, onFermer }: { image: ImageMms; nom: string; date: number; onFermer: () => void }) {
  const fermer = useRef<HTMLButtonElement>(null);
  const sortie = useSortie();
  useRetourSysteme(!sortie, onFermer);
  useEffect(() => {
    if (sortie) return;
    fermer.current?.focus();
    const echap = (e: KeyboardEvent) => e.key === "Escape" && onFermer();
    window.addEventListener("keydown", echap);
    return () => window.removeEventListener("keydown", echap);
  }, [onFermer, sortie]);
  const bouton = "inline-flex size-10 shrink-0 items-center justify-center rounded-full text-sur-visionneuse/80 transition-colors hover:bg-sur-visionneuse/10 hover:text-sur-visionneuse";
  // Rendue à la racine : le fil est animé (transformation), une couche fixe y resterait enfermée.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Image du MMS"
      className={clsx(sortie ? "animate-fade-out pointer-events-none" : "animate-fade", "fixed inset-0 z-50 flex flex-col bg-visionneuse text-sur-visionneuse")}
    >
      <header className="flex h-[60px] shrink-0 items-center gap-2 px-3 md:px-5">
        <p className="min-w-0 flex-1 truncate text-[14px] text-sur-visionneuse/80">
          {jourMessage(date)} à {heureCourte(date)}
        </p>
        <button type="button" onClick={() => enregistrer(image.url, nom)} aria-label="Télécharger" title="Télécharger" className={bouton}>
          <Download size={21} />
        </button>
        <button ref={fermer} type="button" onClick={onFermer} aria-label="Fermer" title="Fermer" className={bouton}>
          <X size={23} />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-4" onClick={onFermer}>
        <img src={image.url} alt="" onClick={(e) => e.stopPropagation()} className="animate-rise max-h-full max-w-full object-contain" />
      </div>
    </div>,
    document.body,
  );
}

/** SMS programmé de la conversation, affiché sous les messages jusqu'à son envoi. */
function BulleProgramme({ programme: p, elements }: { programme: ProgrammeFinday; elements: ElementMenu[] }) {
  const [menu, setMenu] = useState(false);
  const cadre = useRef<HTMLDivElement>(null);
  useFermetureExterieure(menu, cadre, () => setMenu(false));
  const enAttente = p.id.startsWith("attente:");
  return (
    <div className="animate-rise mt-2 flex justify-end px-3 md:px-[7%]">
      <div
        ref={cadre}
        className={clsx(
          "group relative max-w-[85%] rounded-lg border border-dashed border-primaire/50 bg-bulle-envoyee/70 px-2.5 pt-1.5 pb-1.5 text-[14.5px] leading-[19px] text-texte md:max-w-[70%]",
          menu && "z-20",
        )}
      >
        {elements.length > 0 && (
          <button
            type="button"
            aria-label="Options du SMS programmé"
            title="Options"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((o) => !o)}
            className={clsx(
              "absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-bulle-envoyee text-texte-2 transition-opacity",
              menu ? "opacity-100" : "opacity-60 group-hover:opacity-100 focus-visible:opacity-100",
            )}
          >
            <ChevronDown size={16} />
          </button>
        )}
        <Apparition>{menu && <Menu className="top-7 right-0" elements={elements} onChoix={() => setMenu(false)} />}</Apparition>
        <p className="break-words whitespace-pre-wrap pr-5">{p.t}</p>
        <span className="mt-0.5 flex items-center justify-end gap-1.5 text-[11.5px] text-primaire-texte">
          {enAttente ? <LoaderCircle size={12} className="animate-spin" aria-hidden="true" /> : <CalendarClock size={12} aria-hidden="true" />}
          {enAttente ? "Programmation transmise au téléphone" : `Programmé · ${momentProgramme(p.q)}`}
        </span>
      </div>
    </div>
  );
}

const libelleSim = (s: SimFinday) => `SIM ${s.e} · ${s.n}${s.t ? ` (${formaterAdresse(s.t)})` : ""}`;

/** Vrai quand la commande attend le téléphone depuis plus de 30 s (avant le délai d'injoignabilité). */
function useTelephoneLent(envoi: Envoi): boolean {
  const [lent, setLent] = useState(() => Date.now() - envoi.creeLe >= DELAI_LENT);
  const enAttente = envoi.etat === "envoi" || envoi.etat === "attente";
  useEffect(() => {
    if (!enAttente || lent) return;
    const minuterie = setTimeout(() => setLent(true), Math.max(0, DELAI_LENT - (Date.now() - envoi.creeLe)));
    return () => clearTimeout(minuterie);
  }, [enAttente, lent, envoi.creeLe]);
  return enAttente && lent;
}

function BulleEnvoi({ envoi: e }: { envoi: Envoi }) {
  const lent = useTelephoneLent(e);
  const echec = e.etat === "echec" || e.etat === "injoignable" || e.etat === "expiree";
  const Icone = e.etat === "faite" ? CircleCheck : echec ? (e.etat === "echec" ? TriangleAlert : WifiOff) : LoaderCircle;
  return (
    <div className="animate-rise mt-2 flex justify-end px-3 md:px-[7%]">
      <div className="max-w-[85%] rounded-lg rounded-tr-none bg-bulle-envoyee px-2.5 pt-1.5 pb-1.5 text-[14.5px] leading-[19px] text-texte shadow-sm md:max-w-[70%]">
        <p className="break-words whitespace-pre-wrap">{e.texte}</p>
        <span role="status" className={clsx("mt-0.5 flex items-center justify-end gap-1.5 text-[11.5px]", echec ? "text-danger" : "text-texte-2")}>
          <Icone size={12} className={clsx(Icone === LoaderCircle && "animate-spin")} aria-hidden="true" />
          {e.etat === "echec" && e.motif ? phraseEchec("sms", e.motif) : ETATS_ENVOI[e.etat]}
        </span>
        {lent && (
          <span role="status" className="animate-fade mt-0.5 flex items-center justify-end gap-1.5 text-[11.5px] text-texte-2">
            <Hourglass size={12} aria-hidden="true" />
            Le téléphone ne répond pas encore…
          </span>
        )}
      </div>
    </div>
  );
}

function Saisie({
  coupee,
  onEnvoyer,
  onProgrammer,
  sims,
  sim,
  onSim,
}: {
  coupee: boolean;
  onEnvoyer: (texte: string) => Promise<string | null>;
  /** Absent : le téléphone ne sait pas programmer (ancien Finday). */
  onProgrammer?: (texte: string, q: number) => Promise<boolean>;
  sims: SimFinday[];
  sim: number | undefined;
  onSim: (emplacement: number) => void;
}) {
  const [texte, setTexte] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [programmation, setProgrammation] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const champ = useRef<HTMLTextAreaElement>(null);

  // Le champ grandit avec le texte, jusqu'à sa hauteur maximale.
  useLayoutEffect(() => {
    const el = champ.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [texte]);

  async function envoyer() {
    const propre = texte.trim();
    if (!propre || enCours || coupee) return;
    setEnCours(true);
    setErreur(null);
    const echec = await onEnvoyer(propre);
    setEnCours(false);
    if (echec) setErreur(echec);
    else setTexte("");
  }

  async function programmer(q: number) {
    const propre = texte.trim();
    if (!propre || !onProgrammer) return;
    setEnCours(true);
    setErreur(null);
    const ok = await onProgrammer(propre, q);
    setEnCours(false);
    if (ok) setTexte("");
  }

  if (coupee) {
    return (
      <footer className="animate-fade shrink-0 bg-entete px-4 py-3 text-center text-sm text-texte-2">
        Synchronisation suspendue par l'administration : l'envoi depuis le web est indisponible.
      </footer>
    );
  }
  return (
    <footer className="shrink-0 bg-entete">
      {erreur && (
        <p role="alert" className="animate-fade px-4 pt-2.5 text-[13px] text-danger">
          {erreur}
        </p>
      )}
      {sims.length > 1 && (
        <label className="animate-fade flex items-center gap-2 px-4 pt-2.5 text-[13px] text-texte-2">
          <CardSim size={16} aria-hidden="true" />
          Envoyer avec
          <select
            value={sim}
            onChange={(e) => onSim(Number(e.target.value))}
            aria-label="SIM qui envoie le SMS"
            className="max-w-[60%] truncate rounded-md bg-champ px-2 py-1 text-[13px] text-texte outline-none focus-visible:ring-2 focus-visible:ring-primaire/40"
          >
            {sims.map((s) => (
              <option key={s.e} value={s.e}>
                {libelleSim(s)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex items-end gap-2 px-3 py-2.5 md:px-4">
        <div className="flex min-h-[42px] flex-1 items-center rounded-lg bg-panneau px-3.5 py-[10px]">
          <textarea
            ref={champ}
            rows={1}
            value={texte}
            maxLength={LONGUEUR_MAX}
            onChange={(e) => setTexte(e.target.value)}
            onKeyDown={(e) => {
              // Entrée envoie, Maj+Entrée va à la ligne ; pas pendant une composition (accents).
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void envoyer();
              }
            }}
            placeholder="Écrire un SMS"
            aria-label="SMS à envoyer par le téléphone"
            className="max-h-[132px] w-full resize-none bg-transparent text-[15px] leading-[20px] text-texte outline-none placeholder:text-texte-2"
          />
        </div>
        {onProgrammer && (
          <BoutonIcone libelle="Programmer l'envoi" onClick={() => setProgrammation(true)} disabled={!texte.trim() || enCours} className="size-[42px]">
            <CalendarClock size={20} />
          </BoutonIcone>
        )}
        <button
          type="button"
          onClick={() => void envoyer()}
          disabled={!texte.trim() || enCours}
          aria-label="Envoyer par le téléphone"
          title="Envoyer par le téléphone"
          className="flex size-[42px] shrink-0 items-center justify-center rounded-full bg-primaire text-sur-primaire transition-colors hover:bg-primaire-fort disabled:opacity-40"
        >
          {enCours ? <LoaderCircle size={20} className="animate-spin" /> : <SendHorizontal size={20} />}
        </button>
      </div>
      <Apparition>
        {programmation && (
          <DialogueProgramme
            titre="Programmer l'envoi"
            texte={texte}
            // Par défaut, dans une heure, à la minute ronde.
            moment={Math.ceil((Date.now() + 60 * 60_000) / 300_000) * 300_000}
            avecTexte={false}
            confirmer="Programmer"
            onValider={(_, q) => void programmer(q)}
            onFermer={() => setProgrammation(false)}
          />
        )}
      </Apparition>
    </footer>
  );
}
