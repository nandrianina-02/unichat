import type { CodeLiaison, Paire } from "@unichat/chiffrement";
import { api } from "./api";
import type { DepartAffichage } from "./liaison";

/**
 * Connexion du navigateur par Finday (QR code, FINDAY.md §9). Le QR code est
 * un code de liaison ordinaire, de rôle receveur : une fois la connexion
 * approuvée, la liaison standard prend le relais, mais seulement après le
 * rechargement du compte. La paire éphémère, le secret et le canal doivent
 * donc survivre à ce changement d'écran : on les garde dans sessionStorage
 * (propre à l'onglet, effacé à sa fermeture). Le sondage, qui ne sert qu'à
 * prendre la session, reste en mémoire.
 */

const CLE = "unichat-connexion-finday";
/** Durée d'une liaison : au-delà, le serveur ne répond plus. */
const VALIDITE = 5 * 60 * 1000;

interface Garde {
  canal: string;
  /** Clé éphémère : secrète et publique, en base64. */
  secrete: string;
  publique: string;
  secret: string;
  /** Création du code, puis approbation : la liaison vaut cinq minutes depuis la dernière. */
  le: number;
}

const bibliotheque = () => import("@unichat/chiffrement");

function ecrire(garde: Garde): void {
  try {
    sessionStorage.setItem(CLE, JSON.stringify(garde));
  } catch {
    // Stockage refusé : la connexion aboutira, sans reprise automatique de la liaison.
  }
}

export function oublierConnexionFinday(): void {
  try {
    sessionStorage.removeItem(CLE);
  } catch {
    // Rien à effacer.
  }
}

/** Un code affiché à l'écran de connexion : le texte du QR code et de quoi savoir si Finday l'a approuvé. */
export interface CodeConnexion {
  texte: string;
  expireLe: number;
  canal: string;
  sondage: string;
}

export async function ouvrirConnexionFinday(): Promise<CodeConnexion> {
  const c = await bibliotheque();
  const { canal, sondage, expireLe } = await api.ouvrirConnexionQr();
  const { code, paire } = c.preparerCode(canal, "receveur");
  ecrire({
    canal,
    secrete: c.versBase64(paire.secrete),
    publique: c.versBase64(paire.publique),
    secret: c.versBase64(code.secret),
    le: Date.now(),
  });
  return { texte: c.encoderCode(code), expireLe, canal, sondage };
}

/** Finday a approuvé : la liaison compte ses cinq minutes à partir de maintenant. */
export function noterApprobation(): void {
  try {
    const brut = JSON.parse(sessionStorage.getItem(CLE) ?? "null") as Garde | null;
    if (brut) ecrire({ ...brut, le: Date.now() });
  } catch {
    // Illisible : la reprise n'aura simplement pas lieu.
  }
}

/** La connexion Finday à poursuivre, si l'onglet en garde une récente ; sinon la trace est effacée. */
export async function connexionFindayEnCours(): Promise<DepartAffichage | null> {
  let garde: Garde | null = null;
  try {
    garde = JSON.parse(sessionStorage.getItem(CLE) ?? "null") as Garde | null;
  } catch {
    garde = null;
  }
  if (!garde || typeof garde.le !== "number" || Date.now() - garde.le > VALIDITE) {
    oublierConnexionFinday();
    return null;
  }
  const c = await bibliotheque();
  try {
    const paire: Paire = { secrete: c.depuisBase64(garde.secrete), publique: c.depuisBase64(garde.publique) };
    const code: CodeLiaison = { canal: garde.canal, cle: paire.publique, secret: c.depuisBase64(garde.secret), role: "receveur" };
    return { canal: garde.canal, code, paire };
  } catch {
    oublierConnexionFinday();
    return null;
  }
}
