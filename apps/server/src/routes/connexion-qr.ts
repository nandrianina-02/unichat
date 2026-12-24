import { Hono, type Context } from "hono";
import { CONNEXION_QR, LIAISON, schemaCanalQr, schemaSondageQr, type EtatConnexionQr, type InfosConnexionQr, type NouvelleConnexionQr } from "@unichat/shared";
import { nomAppareil } from "../lib/appareil";
import { aleatoire, empreinte } from "../lib/crypto";
import { Refus, refus } from "../lib/erreurs";
import { journaliser } from "../lib/evenements";
import { creerSession, revoquer } from "../lib/sessions";
import type { AppEnv } from "../types";
import { exigerAppareilInscrit } from "./cles";
import { exigerSession } from "./garde";
import { MINUTE, ip, lieu, limiter, poserCookieSession } from "./outils";

/**
 * Connexion du navigateur par un téléphone déjà connecté (FINDAY.md §9).
 * Monté sous /api/auth/qr.
 */
export const connexionQr = new Hono<AppEnv>();

interface LigneConnexionQr {
  canal: string;
  sondage_hash: string;
  appareil: string;
  ville: string | null;
  pays: string | null;
  cree_le: number;
  expire_le: number;
  utilisateur_id: string | null;
  jeton: string | null;
  approuvee_le: number | null;
  retiree_le: number | null;
}

const INCONNUE = "Cette connexion n'existe plus. Affichez un nouveau code.";

/** Navigateur : il ouvre une connexion en attente, dont le sondage ne figure jamais dans le QR code. */
connexionQr.post("/", async (c) => {
  // Le cookie de session sera posé par un sondage plus tard : la demande doit
  // venir d'UniChat lui-même, pas d'une page tierce (même garde que le code SMS).
  if (c.req.header("Origin") !== new URL(c.req.url).origin) throw refus.interdit("Origine refusée.", "origine_refusee");
  await limiter(c, `connexion-qr:${ip(c)}`, 20, 10 * MINUTE);
  const maintenant = c.get("deps").maintenant();
  const canal = aleatoire(16);
  const sondage = aleatoire(32);
  const { ville, pays } = lieu(c);
  const expireLe = maintenant + CONNEXION_QR.duree;
  await c.env.DB.prepare(
    `INSERT INTO connexions_qr (canal, sondage_hash, appareil, ville, pays, cree_le, expire_le)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  )
    .bind(canal, await empreinte(sondage), nomAppareil(c.req.header("User-Agent")), ville, pays, maintenant, expireLe)
    .run();
  return c.json<NouvelleConnexionQr>({ canal, sondage, expireLe }, 201);
});

/**
 * Sondage du navigateur. Tant que la connexion attend, la route ne fait que
 * lire (offre gratuite D1) ; la limite par adresse ne compte donc que les
 * échecs, qui sont la seule façon de deviner un sondage.
 */
connexionQr.get("/:canal", async (c) => {
  const canal = schemaCanalQr.safeParse(c.req.param("canal"));
  const sondage = schemaSondageQr.safeParse(c.req.header("X-Sondage"));
  const ligne = canal.success
    ? await c.env.DB.prepare("SELECT * FROM connexions_qr WHERE canal = ?1").bind(canal.data).first<LigneConnexionQr>()
    : null;
  if (!ligne || !sondage.success || (await empreinte(sondage.data)) !== ligne.sondage_hash) {
    await limiter(c, `connexion-qr-sondage:${ip(c)}`, 120, MINUTE);
    throw new Refus(404, "connexion_qr_inconnue", INCONNUE);
  }

  const maintenant = c.get("deps").maintenant();
  if (ligne.approuvee_le === null) {
    return c.json<EtatConnexionQr>({ etat: maintenant > ligne.expire_le ? "expiree" : "attente" });
  }
  if (ligne.retiree_le !== null) return c.json<EtatConnexionQr>({ etat: "utilisee" });
  // Jeton jamais repris : au-delà de la durée d'une liaison, personne ne l'attend plus.
  if (maintenant > ligne.approuvee_le + LIAISON.duree || !ligne.jeton) return c.json<EtatConnexionQr>({ etat: "expiree" });

  // Conditionnel : deux sondages simultanés ne reçoivent pas tous deux le jeton.
  const { meta } = await c.env.DB.prepare("UPDATE connexions_qr SET jeton = NULL, retiree_le = ?1 WHERE canal = ?2 AND jeton IS NOT NULL")
    .bind(maintenant, ligne.canal)
    .run();
  if (meta.changes === 0) return c.json<EtatConnexionQr>({ etat: "utilisee" });
  poserCookieSession(c, ligne.jeton);
  return c.json<EtatConnexionQr>({ etat: "approuvee" });
});

/**
 * Ligne encore en attente de réponse : inconnue ou déjà approuvée (404 :
 * Finday retombe alors sur la liaison standard, qui existe déjà) ou expirée (410).
 */
async function connexionEnAttente(c: Context<AppEnv>, canal: string): Promise<LigneConnexionQr> {
  const analyse = schemaCanalQr.safeParse(canal);
  const ligne = analyse.success
    ? await c.env.DB.prepare("SELECT * FROM connexions_qr WHERE canal = ?1").bind(analyse.data).first<LigneConnexionQr>()
    : null;
  if (!ligne || ligne.approuvee_le !== null) throw new Refus(404, "connexion_qr_inconnue", INCONNUE);
  if (c.get("deps").maintenant() > ligne.expire_le) throw new Refus(410, "connexion_qr_expiree", "Ce code a expiré. Affichez-en un nouveau sur le navigateur.");
  return ligne;
}

/** Finday : ce que le téléphone montre avant de demander confirmation. */
connexionQr.get("/:canal/infos", exigerSession, async (c) => {
  const l = await connexionEnAttente(c, c.req.param("canal"));
  return c.json<InfosConnexionQr>({ appareil: l.appareil, ville: l.ville, pays: l.pays, expireLe: l.expire_le });
});

/**
 * Finday approuve : la session web naît ici, et la liaison avec elle. Seul un
 * appareil inscrit peut approuver, puisqu'il donnera ensuite les clés.
 */
connexionQr.post("/:canal/approuver", exigerSession, async (c) => {
  const session = c.get("session");
  const maintenant = c.get("deps").maintenant();
  const l = await connexionEnAttente(c, c.req.param("canal"));
  const suspension = await c.env.DB.prepare("SELECT suspendu_le FROM utilisateurs WHERE id = ?1").bind(session.utilisateur_id).first<{ suspendu_le: number | null }>();
  if (suspension?.suspendu_le) throw new Refus(403, "compte_suspendu", "Ce compte est suspendu.");
  await exigerAppareilInscrit(c);

  const { id, jeton } = await creerSession(
    c.env.DB,
    { utilisateurId: session.utilisateur_id, plateforme: "web", appareil: l.appareil, ville: l.ville, pays: l.pays },
    maintenant,
  );
  const conflit = new Refus(409, "connexion_qr_deja_approuvee", "Cette connexion a déjà été approuvée.");
  try {
    const [maj] = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE connexions_qr SET utilisateur_id = ?1, jeton = ?2, approuvee_le = ?3
         WHERE canal = ?4 AND approuvee_le IS NULL`,
      ).bind(session.utilisateur_id, jeton, maintenant, l.canal),
      // Le navigateur est le créateur côté receveur : la suite est la liaison standard.
      c.env.DB.prepare(
        "INSERT INTO liaisons (canal, utilisateur_id, createur_session, createur_role, cree_le, expire_le) VALUES (?1, ?2, ?3, 'receveur', ?4, ?5)",
      ).bind(l.canal, session.utilisateur_id, id, maintenant, maintenant + LIAISON.duree),
      journaliser(c.env.DB, {
        utilisateurId: session.utilisateur_id,
        type: "connexion_qr",
        sessionId: id,
        appareil: l.appareil,
        ville: l.ville,
        pays: l.pays,
        maintenant,
      }),
    ]);
    if (maj?.meta.changes !== 1) throw conflit;
  } catch (erreur) {
    // Approbation concurrente : la session créée ci-dessus n'est remise à personne.
    await revoquer(c.env.DB, { id, utilisateur_id: session.utilisateur_id, appareil: l.appareil, ville: l.ville, pays: l.pays }, "expiration", maintenant);
    throw erreur instanceof Refus ? erreur : conflit;
  }
  return c.body(null, 204);
});
