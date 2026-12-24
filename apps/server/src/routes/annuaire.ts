import { Hono } from "hono";
import {
  LIMITES,
  PLAFOND_REVELES_JOUR,
  PLAFOND_REVELES_JOUR_SANS_NUMERO,
  lireRecherche,
  schemaAjoutContact,
  schemaDecouverte,
  type ReponseDecouverte,
  type Visibilite,
} from "@unichat/shared";
import { decouvrir } from "../lib/decouverte";
import { refus } from "../lib/erreurs";
import { versOctets } from "../lib/images";
import { consommer, restant } from "../lib/limites";
import { carte, contactsDe, rechercher, visible } from "../lib/profils";
import type { AppEnv } from "../types";
import { exigerSession } from "./garde";
import { MINUTE, corpsJson, ip, limiter } from "./outils";

const JOUR = 24 * 60 * MINUTE;

export const recherche = new Hono<AppEnv>();
recherche.use("*", exigerSession);

recherche.get("/", async (c) => {
  const lecteur = c.get("session").utilisateur_id;
  // Deux limites : par compte et par adresse, pour qu'on ne puisse pas
  // tester des milliers d'adresses e-mail en multipliant les comptes.
  await limiter(c, `recherche:${lecteur}`, 30, 10 * MINUTE);
  await limiter(c, `recherche-ip:${ip(c)}`, 100, 10 * MINUTE);
  const critere = lireRecherche(c.req.query("q") ?? "");
  if (!critere) return c.json({ resultats: [] });
  return c.json({ resultats: await rechercher(c.env.DB, critere, lecteur) });
});

export const personnes = new Hono<AppEnv>();
personnes.use("*", exigerSession);

personnes.get("/:id", async (c) => {
  const resultat = await carte(c.env.DB, c.req.param("id"), c.get("session").utilisateur_id);
  if (!resultat) throw refus.introuvable("Cette personne n'existe pas ou plus.", "personne_introuvable");
  return c.json(resultat);
});

personnes.get("/:id/photo", async (c) => {
  const lecteur = c.get("session").utilisateur_id;
  const cible = c.req.param("id");
  // Colonne choisie dans une liste fermée, jamais copiée depuis la requête.
  const colonne = c.req.query("taille") === "grande" ? "grande" : "petite";
  const ligne = await c.env.DB.prepare(
    `SELECT p.version, p.type, p.${colonne} AS image, u.visibilite_photo,
       EXISTS (SELECT 1 FROM contacts k WHERE k.proprietaire_id = u.id AND k.contact_id = ?1) AS relation
     FROM photos p JOIN utilisateurs u ON u.id = p.utilisateur_id
     WHERE p.utilisateur_id = ?2
       AND NOT EXISTS (SELECT 1 FROM blocages b WHERE b.bloqueur_id = u.id AND b.bloque_id = ?1)`,
  )
    .bind(lecteur, cible)
    .first<{ version: string; type: string; image: number[] | ArrayBuffer; visibilite_photo: Visibilite; relation: number }>();
  // Même réponse qu'une photo absente : on ne révèle pas qu'elle existe.
  if (!ligne || !visible(ligne.visibilite_photo, lecteur === cible, ligne.relation === 1)) {
    throw refus.introuvable("Photo introuvable.", "photo_introuvable");
  }
  const etiquette = `"${ligne.version}-${colonne}"`;
  const enTetes = {
    "Content-Type": ligne.type,
    ETag: etiquette,
    // Adresse versionnée : à une adresse donnée, la photo ne change jamais.
    "Cache-Control": c.req.query("v") === ligne.version ? "private, max-age=31536000, immutable" : "private, no-cache",
  };
  if (c.req.header("If-None-Match") === etiquette) return c.body(null, 304, enTetes);
  return c.body(versOctets(ligne.image), 200, enTetes);
});

export const contacts = new Hono<AppEnv>();
contacts.use("*", exigerSession);

contacts.get("/", async (c) => {
  return c.json({ contacts: await contactsDe(c.env.DB, c.get("session").utilisateur_id) });
});

contacts.post("/", async (c) => {
  const { id } = await corpsJson(c, schemaAjoutContact);
  const proprietaire = c.get("session").utilisateur_id;
  if (id === proprietaire) throw refus.requete("Vous ne pouvez pas vous ajouter vous-même.", "ajout_soi_meme");
  const personne = await carte(c.env.DB, id, proprietaire);
  if (!personne) throw refus.introuvable("Cette personne n'existe pas ou plus.", "personne_introuvable");
  const total = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM contacts WHERE proprietaire_id = ?1")
    .bind(proprietaire)
    .first<{ n: number }>();
  if ((total?.n ?? 0) >= LIMITES.contacts) throw refus.requete(`${LIMITES.contacts} contacts au maximum.`, "contacts_max", { maximum: LIMITES.contacts });
  await c.env.DB.prepare("INSERT OR IGNORE INTO contacts (proprietaire_id, contact_id, ajoute_le) VALUES (?1, ?2, ?3)")
    .bind(proprietaire, id, c.get("deps").maintenant())
    .run();
  return c.json(await carte(c.env.DB, id, proprietaire), 201);
});

contacts.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM contacts WHERE proprietaire_id = ?1 AND contact_id = ?2")
    .bind(c.get("session").utilisateur_id, c.req.param("id"))
    .run();
  return c.body(null, 204);
});

/**
 * Découverte des contacts par Finday : fragments d'empreinte des numéros du
 * répertoire, jamais les numéros. Limitée pour qu'on ne puisse pas balayer
 * l'annuaire en essayant tous les fragments.
 */
export const decouverte = new Hono<AppEnv>();
decouverte.use("*", exigerSession);

decouverte.post("/", async (c) => {
  const lecteur = c.get("session").utilisateur_id;
  await limiter(c, `decouverte:${lecteur}`, 10, 60 * MINUTE);
  // Plafond du jour : sans lui, quelques comptes patients parcourent tous les préfixes
  // et retrouvent, empreinte par empreinte, les numéros de tous les comptes trouvables.
  await limiter(c, `decouverte-jour:${lecteur}`, 60, 24 * 60 * MINUTE);
  const verifie = await c.env.DB.prepare("SELECT telephone FROM utilisateurs WHERE id = ?1").bind(lecteur).first<{ telephone: string | null }>();
  // Un compte sans numéro (Google, téléphone sans carte SIM) retrouve aussi ses contacts,
  // mais sous un plafond plus bas : un compte Google se crée vite, et multiplier les
  // comptes est le moyen d'énumérer les numéros. Avec numéro, il faut une SIM par compte.
  if (!verifie?.telephone) await limiter(c, `decouverte-jour-sans-numero:${lecteur}`, 12, 24 * 60 * MINUTE);
  await limiter(c, `decouverte-ip:${ip(c)}`, 30, 60 * MINUTE);
  const { prefixes } = await corpsJson(c, schemaDecouverte);

  // Plafond de comptes RÉVÉLÉS par jour : les limites ci-dessus bornent les demandes, pas ce
  // qu'elles ramènent ; or un balayage patient de l'annuaire se mesure en comptes obtenus.
  // Au-delà, on ne renvoie plus de nouveau compte (réponse vide plutôt qu'une liste « déjà
  // vue » : il faudrait mémoriser qui a vu quoi, soit une écriture D1 par compte révélé).
  // Un compte déjà révélé le même jour compte de nouveau s'il est redemandé : c'est voulu,
  // le plafond reste une borne simple et sûre. Lecture du compteur sans écriture, puis une
  // seule écriture pour l'ensemble des comptes rendus.
  const plafond = verifie?.telephone ? PLAFOND_REVELES_JOUR : PLAFOND_REVELES_JOUR_SANS_NUMERO;
  const cle = `decouverte-reveles:${lecteur}`;
  const maintenant = c.get("deps").maintenant();
  const reste = await restant(c.env.DB, cle, plafond, JOUR, maintenant);
  const tous = reste > 0 ? await decouvrir(c.env.DB, [...new Set(prefixes)], lecteur) : [];
  const trouves = tous.slice(0, reste);
  await consommer(c.env.DB, cle, trouves.length, JOUR, maintenant);
  const coupe = reste === 0 || tous.length > reste;
  return c.json<ReponseDecouverte>(coupe ? { trouves, plafondAtteint: true } : { trouves });
});
