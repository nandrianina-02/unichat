import clsx from "clsx";
import { ArrowLeft, CircleCheck, Clock, Hourglass, Lock, LoaderCircle, Paperclip, SendHorizontal, TriangleAlert, WifiOff } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BoutonIcone } from "../composants/BoutonIcone";
import { TexteMessage } from "../composants/TexteMessage";
import {
  DELAI_LENT,
  estNouvelleConversation,
  estSyncCoupee,
  formaterAdresse,
  messageFinday,
  nomConversation,
  suivreCommande,
  type ConversationSms,
  type MessageSms,
  type Noms,
  type ResultatCommande,
} from "../lib/finday";
import { useDonneesFinday, type EtatFinday } from "../lib/finday-react";
import { heureCourte, jourMessage } from "../lib/format";
import { Pastille } from "../panneaux/Finday";

type Pret = Extract<EtatFinday, { statut: "pret" }>;

/** Longueur maximale d'un message envoyé par le web : le téléphone le découpe en SMS multiples au besoin. */
const LONGUEUR_MAX = 1000;
/** Un fil plus court que cela cherche aussitôt le mois précédent, pour ne pas laisser un écran presque vide. */
const MESSAGES_MINIMUM = 15;

const AUCUN_NOM: Noms = new Map();

/** Envoi confié au téléphone, tant que le message n'est pas revenu dans la synchronisation. */
interface Envoi {
  id: string;
  texte: string;
  creeLe: number;
  etat: ResultatCommande | "envoi";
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
}

/** Fil d'une conversation SMS du téléphone, avec l'envoi d'un SMS par le téléphone lui-même. */
export function FilFinday({ finday, conversation: c, onFermer, onBasculer }: Props) {
  const { depot, config, majConfig } = finday;
  const contacts = useDonneesFinday(() => depot.contacts(), "contacts", 120_000);
  const noms: Noms = contacts.donnees ?? AUCUN_NOM;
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
      return { messages: lots.reverse().flat(), total: tous.length };
    },
    `${c.c}|${mois}`,
    20_000,
  );
  const { donnees, recharger } = fil;

  // Un brouillon n'a pas d'identifiant : il n'existe dans l'index qu'une fois le SMS envoyé et resynchronisé.
  const brouillon = estNouvelleConversation(c);
  const index = useDonneesFinday(() => (brouillon ? depot.conversations() : Promise.resolve([])), `bascule|${c.c}`, brouillon ? 6000 : 0);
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
  }, [donnees, envois.length]);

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

  async function envoyer(texte: string): Promise<string | null> {
    try {
      const { id, creeLe } = await depot.envoyer(c.a, texte);
      proche.current = true;
      setEnvois((liste) => [...liste, { id, texte, creeLe, etat: "envoi" }]);
      const majEtat = (etat: ResultatCommande) => setEnvois((liste) => liste.map((e) => (e.id === id ? { ...e, etat } : e)));
      void suivreCommande(id, majEtat, suivis.current.signal).then((etat) => {
        // Le téléphone resynchronise la conversation après l'envoi : on relit sans attendre le rafraîchissement périodique.
        if (etat === "faite" || etat === "echec") setTimeout(recharger, 2500);
        if (etat === "faite") setTimeout(index.recharger, 2500);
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

  return (
    <section className="relative flex h-full min-w-0 flex-1 flex-col bg-discussion">
      <header className="flex h-[60px] shrink-0 items-center gap-2 bg-entete pr-3 pl-2 md:pl-4">
        <BoutonIcone libelle="Retour" onClick={onFermer} className="md:hidden">
          <ArrowLeft size={22} />
        </BoutonIcone>
        <Pastille groupe={c.a.length > 1} taille={40} />
        <span className="min-w-0 flex-1 pl-1">
          <span className="block truncate text-[16px] text-texte">{nom}</span>
          <span className="block truncate text-[13px] text-texte-2">{nom === numeros ? "SMS du téléphone" : numeros}</span>
        </span>
      </header>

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
                <Bulle key={l.message.id} message={l.message} premier={l.premier} />
              ),
            )}
          </>
        )}
        {affiches.map((e) => (
          <BulleEnvoi key={e.id} envoi={e} />
        ))}
      </div>

      <Saisie coupee={coupee} onEnvoyer={envoyer} />
    </section>
  );
}

function Bulle({ message: m, premier }: { message: MessageSms; premier: boolean }) {
  const mien = m.b !== "r";
  const echec = m.b === "x";
  return (
    <div className={clsx("flex px-3 md:px-[7%]", mien ? "justify-end" : "justify-start", premier ? "mt-2" : "mt-0.5")}>
      <div
        className={clsx(
          "relative max-w-[85%] rounded-lg px-2.5 pt-1.5 pb-1.5 text-[14.5px] leading-[19px] text-texte shadow-sm md:max-w-[70%]",
          mien ? "bg-bulle-envoyee" : "bg-bulle-recue",
          premier && (mien ? "rounded-tr-none" : "rounded-tl-none"),
        )}
      >
        {m.m && (
          <span className="mb-1 flex items-center gap-1.5 text-[13px] text-texte-2 italic">
            <Paperclip size={14} className="shrink-0" aria-hidden="true" /> Pièce jointe, voir sur le téléphone
          </span>
        )}
        {m.t && (
          <p className="break-words whitespace-pre-wrap">
            <TexteMessage texte={m.t} />
          </p>
        )}
        <span className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] text-texte-2">
          {m.b === "a" && (
            <>
              <Clock size={12} aria-hidden="true" /> En cours d'envoi
            </>
          )}
          {echec && (
            <span className="flex items-center gap-1 text-danger">
              <TriangleAlert size={12} aria-hidden="true" /> Échec d'envoi
            </span>
          )}
          {heureCourte(m.d)}
        </span>
      </div>
    </div>
  );
}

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
          {ETATS_ENVOI[e.etat]}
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

function Saisie({ coupee, onEnvoyer }: { coupee: boolean; onEnvoyer: (texte: string) => Promise<string | null> }) {
  const [texte, setTexte] = useState("");
  const [enCours, setEnCours] = useState(false);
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
    </footer>
  );
}
