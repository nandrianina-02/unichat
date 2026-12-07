import { z } from "zod";
import { normaliserTelephone } from "./telephone";

// Mêmes longueurs que WhatsApp : 25 caractères pour le nom, 139 pour les infos.
export const LIMITES = {
  nom: 25,
  infos: 139,
  pseudoMin: 3,
  pseudoMax: 30,
  // Photos préparées dans le navigateur (640 px et 128 px) : ces plafonds
  // laissent de la marge tout en protégeant le quota D1.
  photoGrande: 300 * 1024,
  photoPetite: 48 * 1024,
  contacts: 2000,
} as const;

export const INFOS_PAR_DEFAUT = "Salut ! J'utilise UniChat.";

const PSEUDOS_RESERVES = new Set([
  "admin",
  "administrateur",
  "aide",
  "api",
  "contact",
  "equipe",
  "help",
  "info",
  "moderation",
  "null",
  "officiel",
  "root",
  "securite",
  "support",
  "systeme",
  "system",
  "unichat",
  "undefined",
  "www",
]);

export const schemaPseudo = z
  .string()
  .trim()
  .toLowerCase()
  .min(LIMITES.pseudoMin, `Au moins ${LIMITES.pseudoMin} caractères.`)
  .max(LIMITES.pseudoMax, `${LIMITES.pseudoMax} caractères au maximum.`)
  .regex(/^[a-z][a-z0-9._]*$/, "Lettres, chiffres, point ou tiret bas, en commençant par une lettre.")
  .refine((p) => !p.includes(".."), "Pas deux points à la suite.")
  .refine((p) => !p.endsWith("."), "Le nom d'utilisateur ne peut pas finir par un point.")
  .refine((p) => !PSEUDOS_RESERVES.has(p), "Ce nom d'utilisateur est réservé.")
  // Préfixe réservé : un compte « @finday_support » se ferait passer pour l'agent officiel de Finday.
  .refine((p) => !p.startsWith("finday"), "Ce nom d'utilisateur est réservé.");

/** Noms affichés réservés aux expéditeurs officiels (comparés sans casse ni espaces). */
const NOMS_RESERVES = new Set(["finday", "unichat", "findayofficiel", "unichatofficiel"]);

export const schemaNom = z
  .string()
  .trim()
  .min(1, "Indiquez votre nom.")
  .max(LIMITES.nom, `${LIMITES.nom} caractères au maximum.`)
  .refine((n) => !NOMS_RESERVES.has(n.toLowerCase().replace(/[\s._-]/g, "")), "Ce nom est réservé.");

export const schemaInfos = z.string().trim().max(LIMITES.infos, `${LIMITES.infos} caractères au maximum.`);

export const VISIBILITES = ["tous", "contacts", "personne"] as const;
export const schemaVisibilite = z.enum(VISIBILITES);
export type Visibilite = z.infer<typeof schemaVisibilite>;

/** « En ligne » : visible de tous, ou seulement de ceux qui voient ma dernière connexion. */
export const VISIBILITES_EN_LIGNE = ["tous", "comme_vu"] as const;
export type VisibiliteEnLigne = (typeof VISIBILITES_EN_LIGNE)[number];
/** Qui peut m'ajouter à un groupe. */
export const AJOUTS_GROUPES = ["tous", "contacts"] as const;
export type AjoutGroupes = (typeof AJOUTS_GROUPES)[number];

export const schemaMajProfil = z
  .object({
    nom: schemaNom.optional(),
    infos: schemaInfos.optional(),
    pseudo: schemaPseudo.optional(),
    visibilitePhoto: schemaVisibilite.optional(),
    visibiliteInfos: schemaVisibilite.optional(),
    trouvableParEmail: z.boolean().optional(),
    trouvableParTelephone: z.boolean().optional(),
    visibiliteVu: schemaVisibilite.optional(),
    enLigne: z.enum(VISIBILITES_EN_LIGNE).optional(),
    confirmationsLecture: z.boolean().optional(),
    ajoutGroupes: z.enum(AJOUTS_GROUPES).optional(),
  })
  .strict();
export type MajProfil = z.infer<typeof schemaMajProfil>;

/** Suppression du compte : on confirme en recopiant son nom d'utilisateur. */
export const schemaSuppressionCompte = z.object({ confirmation: z.string().trim().toLowerCase() }).strict();

export const schemaAjoutContact =z.object({ id: z.string().uuid("Identifiant invalide.") }).strict();

/** Recherche exacte : une adresse e-mail, un numéro de téléphone ou un nom d'utilisateur, jamais un fragment. */
export function lireRecherche(
  brute: string,
): { type: "email"; valeur: string } | { type: "telephone"; valeur: string } | { type: "pseudo"; valeur: string } | null {
  const texte = brute.trim().toLowerCase();
  if (!texte || texte.length > 254) return null;
  // Un nom d'utilisateur ne commence pas par un chiffre ni par « + » : pas d'ambiguïté.
  if (/^[+\d]/.test(texte)) {
    const numero = normaliserTelephone(texte);
    return numero ? { type: "telephone", valeur: numero } : null;
  }
  if (texte.includes("@") && !texte.startsWith("@")) {
    return z.string().email().safeParse(texte).success ? { type: "email", valeur: texte } : null;
  }
  const pseudo = schemaPseudo.safeParse(texte.replace(/^@/, ""));
  return pseudo.success ? { type: "pseudo", valeur: pseudo.data } : null;
}
