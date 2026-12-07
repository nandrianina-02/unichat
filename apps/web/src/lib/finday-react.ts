import type { ConfigFinday } from "@unichat/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useCompte } from "./compte";
import { DepotFinday, messageFinday } from "./finday";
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

/**
 * Charge des données de Finday et les rafraîchit tant que la page est visible :
 * le téléphone synchronise de son côté, il n'y a pas de notification vers le
 * web. Les blocs inchangés ne sont pas retéléchargés (voir DepotFinday).
 */
export function useDonneesFinday<T>(charger: () => Promise<T>, cle: string, delai = 30_000) {
  const { sessionPerdue } = useCompte();
  const [donnees, setDonnees] = useState<T | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const chargerRef = useRef(charger);
  chargerRef.current = charger;

  useEffect(() => {
    let actif = true;
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    const lancer = () => {
      chargerRef.current().then(
        (d) => {
          if (!actif) return;
          setErreur(null);
          setDonnees(d);
        },
        (e) => actif && !sessionPerdue(e) && setErreur(messageFinday(e)),
      ).finally(() => {
        if (actif && delai > 0) minuterie = setTimeout(suite, delai);
      });
    };
    // Page cachée : on attend son retour au premier plan plutôt que d'interroger pour rien.
    const suite = () => {
      if (document.hidden) minuterie = setTimeout(suite, delai);
      else lancer();
    };
    lancer();
    return () => {
      actif = false;
      clearTimeout(minuterie);
    };
  }, [cle, version, delai, sessionPerdue]);

  const recharger = useCallback(() => setVersion((v) => v + 1), []);
  return { donnees, erreur, recharger };
}
