import { useCallback, useEffect, useRef, useState } from "react";
import { nomAdresse, nomConversation, normaliser, type ConversationSms, type DepotFinday } from "./finday";

/*
 * Notifications du navigateur pour Finday (docs/FINDAY.md §16) : nouveau SMS et
 * appel manqué, tant que la page est ouverte. Tout se décide ici, d'après les
 * blocs déjà déchiffrés par ce navigateur : le serveur n'apprend rien de plus,
 * et l'aperçu montré ne le traverse jamais en clair.
 */

const CLE = "finday.notifications";
/** Une passe du téléphone peut apporter plusieurs conversations : au-delà, on se tait plutôt que d'inonder l'écran. */
const NOTIFICATIONS_MAX = 5;
const ICONE = "/icones/finday-192.png";

export const notificationsPossibles = () => typeof window !== "undefined" && "Notification" in window;

function choixEnregistre(): boolean {
  try {
    return localStorage.getItem(CLE) === "1";
  } catch {
    return false;
  }
}

function enregistrerChoix(actif: boolean): void {
  try {
    if (actif) localStorage.setItem(CLE, "1");
    else localStorage.removeItem(CLE);
  } catch {
    // Stockage refusé (navigation privée) : le choix vaut pour cette visite seulement.
  }
}

/**
 * Affiche une notification. Avec un service worker (application installée,
 * Chrome pour Android qui refuse l'autre voie), c'est lui qui la montre et
 * renvoie le clic à la page par un message `ouvrir-finday`.
 */
async function montrer(titre: string, corps: string, etiquette: string, conversation: string | null, surClic: () => void): Promise<void> {
  const enregistrement = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined;
  if (enregistrement) {
    await enregistrement.showNotification(titre, { body: corps, tag: etiquette, icon: ICONE, data: { finday: conversation ?? "" } });
    return;
  }
  const n = new Notification(titre, { body: corps, tag: etiquette, icon: ICONE });
  n.onclick = () => {
    window.focus();
    surClic();
    n.close();
  };
}

/**
 * Interrupteur des notifications et surveillance des blocs. `selection` : la
 * conversation ouverte, qui ne notifie pas tant qu'elle est visible ; `onOuvrir` :
 * ce que fait un clic sur la notification.
 */
export function useNotificationsFinday(depot: DepotFinday, selection: string | null, onOuvrir: (c: ConversationSms) => void) {
  const [actives, setActives] = useState(() => notificationsPossibles() && choixEnregistre() && Notification.permission === "granted");
  const [refus, setRefus] = useState<string | null>(null);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const ouvrirRef = useRef(onOuvrir);
  ouvrirRef.current = onOuvrir;

  const basculer = useCallback(async () => {
    if (!notificationsPossibles()) return;
    if (actives) {
      enregistrerChoix(false);
      setActives(false);
      return;
    }
    let permission = Notification.permission;
    if (permission === "default") permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setRefus("Le navigateur bloque les notifications de ce site. Autorisez-les dans ses réglages, puis réessayez.");
      return;
    }
    enregistrerChoix(true);
    setRefus(null);
    setActives(true);
  }, [actives]);

  // Clic sur une notification montrée par le service worker.
  useEffect(() => {
    if (!actives || !("serviceWorker" in navigator)) return;
    const surMessage = (e: MessageEvent<{ type?: string; c?: string }>) => {
      if (e.data?.type !== "ouvrir-finday" || !e.data.c) return;
      const c = e.data.c;
      void depot.conversations().then((liste) => {
        const trouvee = liste.find((x) => x.c === c);
        if (trouvee) ouvrirRef.current(trouvee);
      });
    };
    navigator.serviceWorker.addEventListener("message", surMessage);
    return () => navigator.serviceWorker.removeEventListener("message", surMessage);
  }, [actives, depot]);

  useEffect(() => {
    if (!actives) return;
    let vivant = true;
    // Relevés précédents ; null tant que le premier n'est pas fait : il sert de point de départ, sans notification.
    let releve: Map<string, { d: number; n: number }> | null = null;
    let appelsConnus: Set<string> | null = null;
    let fileSms = Promise.resolve();
    let fileAppels = Promise.resolve();
    const visible = (c: string) => c === selectionRef.current && document.visibilityState === "visible" && document.hasFocus();

    const relireSms = async () => {
      const [liste, noms] = await Promise.all([depot.conversations(), depot.contacts()]);
      if (!vivant) return;
      const precedent = releve;
      releve = new Map(liste.map((c) => [c.c, { d: c.d, n: c.n }]));
      if (!precedent) return;
      let montrees = 0;
      for (const c of liste) {
        const avant = precedent.get(c.c);
        // Nouveau message reçu : la date avance et les non-lus augmentent (une conversation inconnue compte si elle a des non-lus).
        const nouveau = avant ? c.d > avant.d && c.n > avant.n : c.n > 0;
        if (!nouveau || c.mu || c.sp || visible(c.c) || montrees >= NOTIFICATIONS_MAX) continue;
        montrees += 1;
        await montrer(nomConversation(c.a, noms), c.p || "Pièce jointe", `finday:${c.c}`, c.c, () => ouvrirRef.current(c)).catch(() => {});
      }
    };

    const relireAppels = async () => {
      const mois = await depot.moisAppels();
      const appels = mois[0] ? await depot.appelsDuMois(mois[0]) : [];
      if (!vivant) return;
      const precedent = appelsConnus;
      appelsConnus = new Set([...(precedent ?? []), ...appels.map((a) => a.id)]);
      if (!precedent) return;
      const manques = appels.filter((a) => a.k === "m" && !precedent.has(a.id)).slice(0, NOTIFICATIONS_MAX);
      if (manques.length === 0) return;
      const [noms, conversations] = await Promise.all([depot.contacts(), depot.conversations()]);
      for (const a of manques) {
        const c = conversations.find((x) => x.a.length === 1 && normaliser(x.a[0]!) === normaliser(a.n)) ?? null;
        await montrer("Appel manqué", nomAdresse(a.n, noms), `finday-appel:${a.id}`, c?.c ?? null, () => c && ouvrirRef.current(c)).catch(() => {});
      }
    };

    // Une lecture à la fois par genre : deux avis rapprochés ne doivent pas notifier deux fois le même message.
    const sms = () => (fileSms = fileSms.then(relireSms).catch(() => {}));
    const appels = () => (fileAppels = fileAppels.then(relireAppels).catch(() => {}));
    sms();
    appels();
    const desabonner = depot.ecouter((changement) => {
      if (changement.has("sms")) sms();
      if (changement.has("appels")) appels();
    });
    return () => {
      vivant = false;
      desabonner();
    };
  }, [actives, depot]);

  return { possibles: notificationsPossibles(), actives, refus, basculer, effacerRefus: () => setRefus(null) };
}
