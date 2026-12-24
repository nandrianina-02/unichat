import { z } from "zod";
import { LIMITES_MEDIA, formatMedia, schemaMediaEnvoye, type MediaMessage } from "./medias";

/**
 * Protocole temps réel entre les applications et le serveur (WebSocket,
 * messages JSON). Le serveur ne garde un message que jusqu'à sa remise à
 * chaque appareil : l'historique vit sur les appareils.
 */

export const LIMITE_TEXTE = 4096;
export const LIMITE_EXTRAIT = 200;
/** Délai pendant lequel on peut supprimer un message pour tout le monde. */
export const DELAI_SUPPRESSION = 48 * 60 * 60 * 1000;
/** Délai pendant lequel on peut modifier un message envoyé, comme dans WhatsApp. */
export const DELAI_MODIFICATION = 15 * 60 * 1000;
/** Destinataires d'un même transfert : au-delà, c'est de la diffusion. */
export const TRANSFERT_MAX = 5;
/** Transféré au moins autant de fois : « Transféré plusieurs fois ». */
export const TRANSFERTS_NOMBREUX = 5;
/** Messages épinglés en haut d'une discussion. */
export const EPINGLES_MESSAGES_MAX = 3;
const JOUR = 24 * 60 * 60 * 1000;
/** Messages éphémères : les durées proposées par WhatsApp. */
export const DUREES_EPHEMERES = [
  { libelle: "24 heures", duree: JOUR },
  { libelle: "7 jours", duree: 7 * JOUR },
  { libelle: "90 jours", duree: 90 * JOUR },
] as const;
export const SONDAGE = { question: 255, option: 100, optionsMin: 2, optionsMax: 12 } as const;
export const DUREES_EPINGLE = [
  { libelle: "24 heures", duree: JOUR },
  { libelle: "7 jours", duree: 7 * JOUR },
  { libelle: "30 jours", duree: 30 * JOUR },
] as const;

// --- Discussions -----------------------------------------------------------------

/** Discussion à deux : identifiant stable, quel que soit l'ordre des participants. */
export function conversationDirecte(a: string, b: string): string {
  const [x, y] = [a, b].sort();
  return `d:${x}:${y}`;
}

export const conversationGroupe = (groupeId: string) => `g:${groupeId}`;
export const estGroupe = (conversation: string) => conversation.startsWith("g:");
export const idGroupe = (conversation: string) => conversation.slice(2);

export function autreParticipant(conversation: string, moi: string): string {
  const [, x, y] = conversation.split(":");
  return x === moi ? y! : x!;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const motifConversation = new RegExp(`^(d:${UUID}:${UUID}|g:${UUID})$`, "i");

// --- Réactions -----------------------------------------------------------------------

/**
 * Réactions d'UniChat : des pictogrammes, pas des emoji. Le code voyage, chaque
 * application l'affiche avec son propre dessin.
 */
export const REACTIONS = ["pouce", "coeur", "rire", "bravo", "triste", "merci"] as const;
export type Reaction = (typeof REACTIONS)[number];

// --- Contenus ------------------------------------------------------------------------

/** Citation du message auquel on répond : copiée, pour rester lisible même si l'original manque. */
export interface Citation {
  id: string;
  de: string;
  extrait: string;
}

export interface Message {
  id: string;
  conversation: string;
  de: string;
  /** Destinataire : une personne, ou le groupe. */
  a: string;
  /** Texte, ou légende d'un fichier (peut alors être vide). */
  texte: string;
  media?: MediaMessage;
  /** Heure du serveur à l'acceptation du message. */
  le: number;
  reponseA?: Citation;
  /** Nombre de fois que ce contenu a été transféré avant d'arriver ici. */
  transfere?: number;
  /** Aperçu du premier lien, préparé par l'expéditeur. */
  lien?: ApercuLien;
  /** Membres mentionnés (@) dans un groupe. */
  mentions?: string[];
  /** Message éphémère : il s'efface de chaque appareil après cette durée (ms). */
  ephemere?: number;
  position?: Position;
  /** Fiche d'une personne inscrite ; nom et pseudo relus par le serveur. */
  contact?: { id: string; nom: string; pseudo: string | null };
  sondage?: Sondage;
}

export interface Position {
  lat: number;
  lon: number;
  /** Précision annoncée par l'appareil, en mètres. */
  precision?: number;
}

export interface Sondage {
  question: string;
  options: string[];
  /** Plusieurs réponses possibles. */
  multiple: boolean;
}

/** Aperçu d'un lien : du texte seulement, aucune image venue d'ailleurs. */
export interface ApercuLien {
  url: string;
  titre?: string;
  description?: string;
  site: string;
}

export const schemaApercuLien = z
  .object({
    url: z.string().url().max(2048).refine((u) => /^https?:\/\//i.test(u), "Adresse invalide."),
    titre: z.string().max(200).optional(),
    description: z.string().max(300).optional(),
    site: z.string().max(100),
  })
  .strict();

/** Mentions par message : autant que de membres dans un groupe. */
export const MENTIONS_MAX = 40;

/** « fermeture » : groupe fermé par la modération d'UniChat. */
export type ActionGroupe = "creation" | "ajout" | "retrait" | "depart" | "renommage" | "description" | "photo" | "lien" | "fermeture";

export interface EvenementGroupe {
  id: string;
  conversation: string;
  action: ActionGroupe;
  par: string;
  cibles: string[];
  nom?: string;
  le: number;
}

export type EtatRemise = "remis" | "lu";

/** Sourdine sans fin : une date que l'on n'atteindra pas. */
export const MUET_TOUJOURS = 8.64e15;

/**
 * Réglages d'une discussion qui ne regardent que moi (sourdine, favori,
 * archive, effacement). Ils passent par ma propre boîte pour que tous mes
 * appareils les appliquent ; les autres participants n'en savent rien.
 */
export const schemaPreference = z
  .object({
    /** Fin de la sourdine (ms), null pour rétablir le son. */
    muetJusqua: z.number().int().nonnegative().max(MUET_TOUJOURS).nullable().optional(),
    favori: z.boolean().optional(),
    archive: z.boolean().optional(),
    /** Épinglée en haut de la liste (trois au plus, comme WhatsApp). */
    epingle: z.boolean().optional(),
    /** « Marquer comme non lu » : un point dans la liste jusqu'à la prochaine ouverture. */
    nonLu: z.boolean().optional(),
    /** Messages effacés jusqu'à cette date incluse. */
    effaceAvant: z.number().int().nonnegative().optional(),
    /** Discussion retirée de la liste ; elle revient au prochain message. */
    supprimee: z.boolean().optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, "Réglage vide.");
export type Preference = z.infer<typeof schemaPreference>;

/**
 * Message ou action chiffrés de bout en bout (étape 3). Le serveur ne voit
 * que l'enveloppe : qui, à qui, quand. Le contenu est scellé sous une clé
 * aléatoire, et cette clé part vers chaque appareil par sa session Double
 * Ratchet. Chaque boîte ne reçoit que les clés de ses propres appareils.
 */
export interface EnveloppeChiffree {
  id: string;
  conversation: string;
  de: string;
  /** Appareil de l'expéditeur : celui dont la session déchiffre la clé. */
  deAppareil: number;
  /** Destinataire : une personne, ou le groupe. */
  a: string;
  /**
   * Membres mentionnés dans un groupe : en clair, pour qu'une mention fasse
   * sonner une discussion en sourdine. Le texte, lui, reste chiffré.
   */
  mentions?: string[];
  genre: "message" | "action";
  /** Indice en clair : cette action est l'offre d'un appel entrant (docs/FINDAY.md §12, lot 2). */
  urgence?: "appel";
  /**
   * Indice en clair : cette action mérite de réveiller Finday, application
   * fermée (une réaction à un message). Le serveur ne sait rien de plus :
   * Finday se synchronise et décide seul s'il y a de quoi notifier.
   */
  reveil?: true;
  /** Contenu scellé (AES-256-GCM), en base64. */
  corps: string;
  /** Numéro d'appareil → clé du contenu, chiffrée pour lui (message Signal, base64). */
  cles: Record<string, string>;
  le: number;
}

/** Élément du journal d'un utilisateur, numéroté : chaque appareil accuse réception jusqu'à un numéro. */
export type Entree =
  | { seq: number; type: "message"; message: Message }
  | { seq: number; type: "chiffre"; enveloppe: EnveloppeChiffree }
  | { seq: number; type: "accuse"; conversation: string; ids: string[]; etat: EtatRemise; par: string; le: number }
  /** Messages lus sur un autre de mes appareils : les compteurs se mettent à jour partout. */
  | { seq: number; type: "lu"; conversation: string; ids: string[]; le: number }
  | { seq: number; type: "reaction"; conversation: string; message: string; par: string; code: Reaction | null; le: number }
  | { seq: number; type: "suppression"; conversation: string; message: string; par: string; le: number }
  /** Message modifié par son auteur (dans les 15 minutes, vérifié par chaque application). */
  | { seq: number; type: "modification"; conversation: string; message: string; par: string; texte: string; le: number }
  /** Message épinglé (ou désépinglé avec null) pour tous les participants. */
  | { seq: number; type: "epingle"; conversation: string; message: string; par: string; jusqua: number | null; le: number }
  /** Message marqué important sur l'un de mes appareils : il l'est sur tous. */
  | { seq: number; type: "important"; conversation: string; message: string; important: boolean; le: number }
  /** Messages éphémères activés (durée) ou désactivés (null) pour la discussion. */
  | { seq: number; type: "ephemere"; conversation: string; par: string; duree: number | null; le: number }
  /** Photo ou vidéo à vue unique ouverte par son destinataire. */
  | { seq: number; type: "ouvert"; conversation: string; message: string; par: string; le: number }
  /** Vote à un sondage (choix vide : vote retiré). */
  | { seq: number; type: "vote"; conversation: string; message: string; par: string; choix: number[]; le: number }
  | { seq: number; type: "groupe"; evenement: EvenementGroupe }
  /** Blocage ou déblocage fait sur l'un de mes appareils : les autres se mettent à jour. */
  | { seq: number; type: "blocage"; conversation: string; personne: string; bloque: boolean; le: number }
  | { seq: number; type: "preference"; conversation: string; preference: Preference; le: number };

// --- Messages des applications -----------------------------------------------------

const uuid = z.string().uuid();
const conversation = z.string().regex(motifConversation, "Discussion invalide.");
const texteMessage = z.string().max(LIMITE_TEXTE, `${LIMITE_TEXTE} caractères au maximum.`);
const citation = z.object({ id: uuid, de: uuid, extrait: z.string().max(LIMITE_EXTRAIT) });
const transfere = z.number().int().min(1).max(10_000);
const dureeEphemere = z
  .number()
  .int()
  .refine((d) => DUREES_EPHEMERES.some((e) => e.duree === d), "Durée invalide.");
const position = z
  .object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    precision: z.number().min(0).max(100_000).optional(),
  })
  .strict();
const sondage = z
  .object({
    question: z.string().trim().min(1, "Posez une question.").max(SONDAGE.question),
    options: z
      .array(z.string().trim().min(1, "Option vide.").max(SONDAGE.option))
      .min(SONDAGE.optionsMin, `${SONDAGE.optionsMin} options au moins.`)
      .max(SONDAGE.optionsMax, `${SONDAGE.optionsMax} options au plus.`),
    multiple: z.boolean(),
  })
  .strict();
const choixVote = z.array(z.number().int().min(0).max(SONDAGE.optionsMax - 1)).max(SONDAGE.optionsMax);
const base64 = (maximum: number) => z.string().regex(/^[A-Za-z0-9_-]+$/, "Données invalides.").max(maximum);
/** Appareils d'un même compte qu'une enveloppe peut viser. */
export const APPAREILS_PAR_COMPTE = 25;
/** Comptes qu'une enveloppe peut viser : les membres d'un groupe (40 au plus, moi compris). */
export const COMPTES_PAR_ENVELOPPE = 40;

/**
 * Fin des messages en clair (étape 3, lot 8). Tout contenu (message,
 * réaction, modification, suppression, épingle, vote, éphémères, vue
 * unique ouverte) voyage chiffré ; le serveur refuse les trames en clair.
 * Une entrée de contenu en clair datée d'après cet instant ne vient donc
 * d'aucun appareil : l'application l'écarte. Celles d'avant (journal pas
 * encore relevé) restent lisibles.
 */
// Postérieure au déploiement du lot 8 : jusque-là, le serveur acceptait
// encore le clair, et ces messages-là sont légitimes.
export const FIN_DU_CLAIR = Date.UTC(2026, 10, 3, 0, 0);

/** Appels sonnants par compte et par heure : l'indice `urgence` réveille un téléphone, il ne doit pas servir à harceler. */
export const APPELS_PAR_HEURE = 30;

/** Réveils discrets (indice `reveil`) par compte et par heure ; au-delà, l'action part sans réveiller. */
export const REVEILS_PAR_HEURE = 120;

/** Trames en clair retirées : un appareil resté sur une ancienne version est invité à recharger. */
export const TRAMES_RETIREES: readonly string[] = ["envoyer", "reagir", "supprimer", "modifier", "epingler", "ephemere", "voter", "ouvert"];

export const schemaClient = z.discriminatedUnion("t", [
  /** Ouverture : l'appareil indique le dernier numéro reçu (null : appareil neuf). */
  z.object({ t: z.literal("bonjour"), depuis: z.number().int().nonnegative().nullable() }),
  z.object({ t: z.literal("recu"), jusqua: z.number().int().nonnegative() }),
  /** Messages lus, groupés par auteur : c'est lui qui verra « lu ». */
  z.object({ t: z.literal("lu"), conversation, auteur: uuid, ids: z.array(uuid).min(1).max(500) }),
  z.object({ t: z.literal("ecrit"), conversation }),
  z.object({ t: z.literal("presence"), de: uuid }),
  /** Réglage et marque « important » : ils ne concernent que moi et mes appareils. */
  z.object({ t: z.literal("preference"), conversation, preference: schemaPreference }),
  z.object({ t: z.literal("important"), conversation, message: uuid, important: z.boolean() }),
  /** Message ou action, toujours chiffrés : la clé du contenu pour chaque appareil, par compte. */
  z
    .object({
      t: z.literal("chiffre"),
      id: uuid,
      a: uuid.optional(),
      groupe: uuid.optional(),
      /** Action de groupe réservée à un membre : vue unique ouverte, que seul l'auteur apprend. */
      pour: uuid.optional(),
      mentions: z.array(uuid).max(MENTIONS_MAX).optional(),
      genre: z.enum(["message", "action"]),
      /**
       * Indice en clair pour réveiller les appareils Finday du destinataire par
       * une sonnerie d'appel, application fermée (docs/FINDAY.md §12, lot 2).
       * Le contenu reste chiffré ; seules les actions peuvent le porter.
       */
      urgence: z.literal("appel").optional(),
      /** Réveil discret de Finday (réaction) : seulement sur une action, sans urgence. */
      reveil: z.literal(true).optional(),
      corps: base64(120_000),
      cles: z.record(uuid, z.record(z.string().regex(/^[1-9][0-9]{0,8}$/), base64(4000))),
    })
    .refine((m) => Boolean(m.a) !== Boolean(m.groupe), "Destinataire manquant.")
    .refine((m) => !m.urgence || m.genre === "action", "L'indice d'urgence n'est accepté que sur une action.")
    .refine((m) => !m.reveil || (m.genre === "action" && !m.urgence), "L'indice de réveil n'est accepté que sur une action ordinaire.")
    .refine((m) => !m.pour || (m.groupe && m.genre === "action"), "Destinataire invalide.")
    .refine((m) => !m.mentions || (m.groupe && m.genre === "message"), "Mentions hors d'un groupe.")
    .refine((m) => Object.keys(m.cles).length <= COMPTES_PAR_ENVELOPPE, "Trop de destinataires.")
    .refine((m) => Object.values(m.cles).every((c) => Object.keys(c).length <= APPAREILS_PAR_COMPTE), "Trop d'appareils."),
]);
export type MessageClient = z.infer<typeof schemaClient>;

// --- Contenu chiffré ------------------------------------------------------------------

/** Fichier joint : ses caractéristiques voyagent dans le contenu chiffré ; le type doit correspondre au format. */
export const schemaMediaChiffre = z
  .object({
    ...schemaMediaEnvoye.shape,
    type: z.enum(["image", "video", "audio", "document"]),
    mime: z.string().max(100),
    nom: z.string().trim().min(1).max(180),
    taille: z.number().int().positive(),
    cle: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Clé de fichier invalide.").optional(),
  })
  .strict()
  .refine((m) => formatMedia(m.mime)?.type === m.type && m.taille <= LIMITES_MEDIA[m.type], "Fichier invalide.");

export const schemaContenuMessage = z
  .object({
    v: z.literal(1),
    texte: texteMessage,
    media: schemaMediaChiffre.optional(),
    reponseA: citation.strict().optional(),
    transfere: transfere.optional(),
    lien: schemaApercuLien.optional(),
    ephemere: dureeEphemere.optional(),
    position: position.optional(),
    contact: z.object({ id: uuid, nom: z.string().max(100), pseudo: z.string().max(40).nullable() }).strict().optional(),
    sondage: sondage.optional(),
    mentions: z.array(uuid).max(MENTIONS_MAX).optional(),
  })
  .strict()
  .refine((m) => m.texte.trim().length > 0 || m.media || m.position || m.contact || m.sondage, "Message vide.");
export type ContenuMessage = z.infer<typeof schemaContenuMessage>;

export const schemaContenuAction = z.discriminatedUnion("action", [
  z.object({ v: z.literal(1), action: z.literal("reaction"), message: uuid, code: z.enum(REACTIONS).nullable() }).strict(),
  z.object({ v: z.literal(1), action: z.literal("suppression"), message: uuid }).strict(),
  z.object({ v: z.literal(1), action: z.literal("modification"), message: uuid, texte: texteMessage.min(1) }).strict(),
  z.object({ v: z.literal(1), action: z.literal("epingle"), message: uuid, jusqua: z.number().int().positive().nullable() }).strict(),
  z.object({ v: z.literal(1), action: z.literal("vote"), message: uuid, choix: choixVote }).strict(),
  z.object({ v: z.literal(1), action: z.literal("ephemere"), duree: dureeEphemere.nullable() }).strict(),
  z.object({ v: z.literal(1), action: z.literal("ouvert"), message: uuid }).strict(),
]);
export type ContenuAction = z.infer<typeof schemaContenuAction>;

/** Données associées du contenu scellé : il ne peut pas être déplacé vers un autre message, une autre discussion, un autre auteur. */
export const associeContenu = (id: string, conversation: string, de: string) => `UniChat-contenu-v1|${id}|${conversation}|${de}`;

// --- Messages du serveur ------------------------------------------------------------

export type MessageServeur =
  | { t: "lot"; entrees: Entree[]; fin: boolean }
  | { t: "entree"; entree: Entree }
  /** `destinataires` : nombre de personnes qui doivent recevoir le message (groupe). */
  | { t: "accepte"; id: string; le: number; destinataires: number }
  /**
   * `code: "appareils"` : l'enveloppe ne vise pas les appareils inscrits ;
   * `appareils` donne la bonne liste (sans l'appareil qui envoie).
   */
  | { t: "refuse"; id?: string; message: string; code?: "appareils" | "non_relie" | "version"; appareils?: Record<string, number[]> }
  | { t: "ecrit"; de: string; conversation: string }
  | { t: "presence"; de: string; enLigne: boolean; vuLe: number | null }
  /**
   * Avis éphémères de Finday (docs/FINDAY.md §15) : un bloc déposé
   * (`majLe`) ou retiré (`null`) ; `type` et `bloc` à `null` : tout effacé.
   */
  | { t: "finday_bloc"; type: string | null; bloc: string | null; majLe: number | null }
  | { t: "finday_commande"; id: string; etat: "faite" | "echec"; motif?: string }
  /**
   * Une commande du web attend le téléphone (docs/FINDAY.md §15). Envoyé aux
   * connexions pleines, pas aux pages Finday seul : Finday ouverte lit alors
   * ses commandes sans attendre Firebase. Les autres clients l'ignorent.
   */
  | { t: "finday_attente" };

/** Code de fermeture : la session de l'appareil n'est plus valable. */
export const FERMETURE_SESSION = 4001;
