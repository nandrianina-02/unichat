import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import { MESSAGE_TELEPHONE } from "@unichat/shared";

/** Valeurs citées par le message (délai, essais restants, plafond, nom) : une traduction les reprend. */
export type DonneesRefus = Record<string, string | number>;

/**
 * Refus d'une requête, avec un code stable (lu par les applications) et un
 * message rédigé pour la personne.
 *
 * Deux codes : `code`, général (requete_invalide, interdit…), part dans le
 * champ `erreur` que lisent le web et les versions déjà installées de Finday ;
 * `precis` part dans le champ `code` et nomme le refus exact. Le message
 * n'existe qu'en français : une application dans une autre langue traduit
 * par `precis`, et garde le message quand elle ne connaît pas le code.
 */
export class Refus extends Error {
  readonly precis: string;

  constructor(
    public readonly statut: ContentfulStatusCode,
    public readonly code: string,
    message: string,
    precis?: string,
    public readonly donnees?: DonneesRefus,
  ) {
    super(message);
    this.precis = precis ?? code;
  }
}

export const refus = {
  requete: (message: string, precis?: string, donnees?: DonneesRefus) => new Refus(400, "requete_invalide", message, precis, donnees),
  nonConnecte: () => new Refus(401, "non_connecte", "Connectez-vous pour continuer."),
  interdit: (message = "Action non autorisée.", precis?: string) => new Refus(403, "interdit", message, precis),
  introuvable: (message = "Introuvable.", precis?: string) => new Refus(404, "introuvable", message, precis),
  conflit: (message: string, precis?: string) => new Refus(409, "conflit", message, precis),
  tropDeDemandes: (secondes: number) => {
    const attente = Math.max(1, secondes);
    return new Refus(429, "trop_de_demandes", `Trop de demandes. Réessayez dans ${attente} s.`, undefined, { secondes: attente });
  },
};

/**
 * Corps JSON d'un refus. `erreur` et `message` gardent leur sens d'origine ;
 * `code` et les données s'y ajoutent sans rien remplacer (les données passent
 * en premier : elles ne peuvent pas écraser les trois champs fixes).
 */
export function corpsRefus(r: Refus): Record<string, string | number> {
  return { ...r.donnees, erreur: r.code, code: r.precis, message: r.message };
}

/**
 * Messages de validation des schémas partagés que l'application native peut
 * provoquer, et leur code. Un message absent de la table (texte modifié,
 * schéma ajouté) donne requete_invalide : l'application montre alors le
 * message tel quel, ce qui reste juste. Un test vérifie que chaque entrée
 * sort bien des schémas.
 */
export const CODES_VALIDATION: Record<string, string> = {
  [MESSAGE_TELEPHONE]: "numero_invalide",
  "Le code reçu par SMS compte 6 chiffres.": "code_sms_format",
  "Demande invalide.": "demande_invalide",
  "Indiquez votre nom.": "nom_requis",
  "Ce nom est réservé.": "nom_reserve",
  "Lettres, chiffres, point ou tiret bas, en commençant par une lettre.": "pseudo_caracteres",
  "Pas deux points à la suite.": "pseudo_deux_points",
  "Le nom d'utilisateur ne peut pas finir par un point.": "pseudo_point_final",
  "Ce nom d'utilisateur est réservé.": "pseudo_reserve",
  "Donnez un nom au groupe.": "nom_groupe_requis",
  "Choisissez au moins une personne.": "membres_requis",
};

type ProblemeValidation = z.ZodError["issues"][number];

/** Le refus d'une entrée que zod a rejetée : son message, et un code précis quand il est connu. */
export function refusValidation(probleme: ProblemeValidation | undefined, messageParDefaut = "Requête invalide."): Refus {
  if (!probleme) return refus.requete(messageParDefaut);
  const message = probleme.message;
  const connu = CODES_VALIDATION[message];
  if (connu) return refus.requete(message, connu);
  // Longueurs de texte : le plafond ou le plancher vient du problème lui-même.
  if (probleme.code === "too_big" && probleme.origin === "string") {
    return refus.requete(message, "texte_trop_long", { maximum: Number(probleme.maximum) });
  }
  if (probleme.code === "too_small" && probleme.origin === "string") {
    return refus.requete(message, "texte_trop_court", { minimum: Number(probleme.minimum) });
  }
  return refus.requete(message);
}
