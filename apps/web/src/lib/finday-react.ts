import type { ConfigFinday, TypeSyncFinday } from "@unichat/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useCompte } from "./compte";
import {
  DepotFinday,
  estSyncCoupee,
  messageFinday,
  phraseEchec,
  suivreCommande,
  type ActionFinday,
  type ConversationSms,
  type ResultatCommande,
} from "./finday";
import { useMessagerie } from "./messagerie-react";

export type EtatFinday =
  | { statut: "chargement" }
  /** Ce navigateur n'a pas l'identité du compte : il doit être relié depuis Finday. */
  | { statut: "a-relier" }
  | { statut: "indisponible" }
  | { statut: "pret"; depot: DepotFinday; config: ConfigFinday | null; majConfig: () => void };

/**
 * Prépare l'accès à Finday : identité du compte détenue par ce navigateur,
 * puis configuration à distance. N'agit que lorsque l'espace est ouvert, pour
 * ne rien demander au serveur aux utilisateurs qui n'ont pas Finday.
 */
export function useFinday(actif: boolean): EtatFinday {
  const { messagerie, etat } = useMessagerie();
  const [depot, setDepot] = useState<DepotFinday | null>(null);
  const [sansIdentite, setSansIdentite] = useState(false);
  const [config, setConfig] = useState<ConfigFinday | null>(null);
  const chiffrement = etat.chiffrement;

  useEffect(() => {
    if (!actif || chiffrement !== "pret") return;
    let courant = true;
    void messagerie.identite().then((identite) => {
      if (!courant) return;
      setSansIdentite(!identite);
      if (identite) setDepot(new DepotFinday(identite));
    });
    return () => {
      courant = false;
    };
  }, [actif, chiffrement, messagerie]);

  // Avis temps réel (docs/FINDAY.md §15) tant que l'espace est ouvert.
  useEffect(() => {
    if (!actif || !depot) return;
    depot.demarrer();
    return () => depot.arreter();
  }, [actif, depot]);

  const majConfig = useCallback(() => {
    api.finday.config().then(setConfig, () => {});
  }, []);
  useEffect(() => {
    if (actif) majConfig();
  }, [actif, majConfig]);

  if (chiffrement === "a-relier" || sansIdentite) return { statut: "a-relier" };
  if (chiffrement === "indisponible") return { statut: "indisponible" };
  if (!depot) return { statut: "chargement" };
  return { statut: "pret", depot, config, majConfig };
}

/** Avec la connexion temps réel ouverte, la relecture n'est plus qu'un filet de sécurité. */
const SECOURS_CONNECTE = 120_000;

/**
 * Charge des données de Finday et les tient à jour. Le serveur signale chaque
 * bloc déposé par le téléphone (docs/FINDAY.md §15) : un avis concernant l'un
 * des `types` relit aussitôt ; une relecture périodique reste en secours,
 * espacée à 2 min tant que la connexion temps réel est ouverte. Les blocs
 * inchangés ne sont pas retéléchargés (voir DepotFinday).
 */
export function useDonneesFinday<T>(
  charger: () => Promise<T>,
  cle: string,
  delai = 30_000,
  suivre?: { depot: DepotFinday; types: readonly TypeSyncFinday[] },
) {
  const { sessionPerdue } = useCompte();
  const [donnees, setDonnees] = useState<T | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const chargerRef = useRef(charger);
  chargerRef.current = charger;
  const depot = suivre?.depot;
  const types = suivre?.types.join(",") ?? "";

  useEffect(() => {
    let actif = true;
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    let enCours = false;
    let encore = false;
    const attente = () => (depot?.connecte ? Math.max(delai, SECOURS_CONNECTE) : delai);
    const lancer = () => {
      if (enCours) {
        // Un avis arrivé pendant une lecture : une seconde lecture suit, pas deux en parallèle.
        encore = true;
        return;
      }
      enCours = true;
      clearTimeout(minuterie);
      chargerRef.current().then(
        (d) => {
          if (!actif) return;
          setErreur(null);
          setDonnees(d);
        },
        (e) => actif && !sessionPerdue(e) && setErreur(messageFinday(e)),
      ).finally(() => {
        enCours = false;
        if (!actif) return;
        if (encore) {
          encore = false;
          lancer();
          return;
        }
        if (delai > 0) minuterie = setTimeout(suite, attente());
      });
    };
    // Page cachée : on attend son retour au premier plan plutôt que d'interroger pour rien.
    const suite = () => {
      if (document.hidden) minuterie = setTimeout(suite, attente());
      else lancer();
    };
    const suivis = new Set(types ? types.split(",") : []);
    const desabonner = depot?.ecouter((changement) => {
      // « local » : effet d'une action affiché ou retiré, qui ne touche que les conversations, les messages et les appels.
      const local = changement.has("local") && (suivis.has("sms") || suivis.has("appels"));
      if (local || [...changement].some((t) => suivis.has(t))) lancer();
    });
    // Connexion perdue : la relecture de secours reprend aussitôt son rythme court, sans attendre la fin
    // des 2 min prévues quand la connexion était ouverte. À la reconnexion, tout est relu (DepotFinday).
    const desabonnerConnexion = depot?.ecouterConnexion((connecte) => {
      if (connecte || enCours || delai <= 0) return;
      clearTimeout(minuterie);
      minuterie = setTimeout(suite, attente());
    });
    lancer();
    return () => {
      actif = false;
      clearTimeout(minuterie);
      desabonner?.();
      desabonnerConnexion?.();
    };
  }, [cle, version, delai, sessionPerdue, depot, types]);

  const recharger = useCallback(() => setVersion((v) => v + 1), []);
  return { donnees, erreur, recharger };
}

/** Avis montré après une action : `appel` choisit le pictogramme d'un appel lancé. */
export interface AvisFinday {
  texte: string;
  erreur: boolean;
  appel?: boolean;
}

/** Phrase affichée après une action, selon son issue ; null : rien à dire. */
function phraseIssue(action: ActionFinday, etat: ResultatCommande, motif: Parameters<typeof phraseEchec>[1]): AvisFinday | null {
  if (etat === "faite") {
    if (action.type === "appeler") return { texte: "Appel lancé sur le téléphone.", erreur: false, appel: true };
    if (action.type === "programmer") return { texte: "SMS programmé sur le téléphone.", erreur: false };
    if (action.type === "envoyer_programme") return { texte: "Le téléphone envoie le SMS programmé.", erreur: false };
    return null;
  }
  if (etat === "echec") return { texte: phraseEchec(action.type, motif), erreur: true };
  if (etat === "expiree" || etat === "injoignable") return { texte: "Le téléphone n'a pas répondu : l'action n'a pas été faite.", erreur: true };
  return null;
}

/**
 * Actions à distance (docs/FINDAY.md §15) : l'effet est affiché aussitôt par le
 * dépôt, la commande part chiffrée, puis l'issue rapportée par le téléphone
 * confirme l'effet ou l'annule avec une phrase qui dit pourquoi.
 */
export function useActionsFinday(depot: DepotFinday, majConfig?: () => void) {
  const [avis, setAvis] = useState<AvisFinday | null>(null);
  const suivis = useRef(new AbortController());
  useEffect(() => {
    const suivi = suivis.current;
    return () => suivi.abort();
  }, []);

  const agir = useCallback(
    async (action: ActionFinday, conversation?: ConversationSms): Promise<boolean> => {
      setAvis(null);
      let id: string;
      try {
        ({ id } = await depot.agir(action, conversation));
      } catch (e) {
        if (estSyncCoupee(e)) majConfig?.();
        setAvis({ texte: estSyncCoupee(e) ? "Synchronisation suspendue par l'administration : action impossible pour le moment." : messageFinday(e), erreur: true });
        return false;
      }
      void suivreCommande(depot, id, suivis.current.signal).then(({ etat, motif }) => {
        if (etat === "attente") return;
        depot.conclure(id, etat);
        setAvis(phraseIssue(action, etat, motif));
      });
      return true;
    },
    [depot, majConfig],
  );

  const effacerAvis = useCallback(() => setAvis(null), []);
  return { agir, avis, effacerAvis };
}
