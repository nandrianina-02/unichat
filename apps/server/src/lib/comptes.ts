import { INFOS_PAR_DEFAUT, LIMITES } from "@unichat/shared";
import { enregistrerEmpreinte } from "./decouverte";
import type { IdentiteGoogle } from "./google";
import { importerPhotoGoogle } from "./photos";
import type { LigneUtilisateur } from "./profils";

/**
 * Compte rattaché à l'identifiant Google (`sub`), jamais à l'adresse : une
 * adresse peut être supprimée puis réattribuée à quelqu'un d'autre.
 */
export async function trouverOuCreerCompte(
  db: D1Database,
  recuperer: typeof fetch,
  identite: IdentiteGoogle,
  maintenant: number,
): Promise<string> {
  const nouvelId = crypto.randomUUID();
  // ON CONFLICT : deux premières connexions simultanées ne créent pas deux comptes.
  const cree = await db
    .prepare(
      `INSERT INTO utilisateurs (id, google_sub, email, nom, infos, cree_le)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (google_sub) DO NOTHING`,
    )
    .bind(nouvelId, identite.sub, identite.email, identite.nom.slice(0, LIMITES.nom), INFOS_PAR_DEFAUT, maintenant)
    .run();

  if (cree.meta.changes === 1) {
    if (identite.photo) {
      await importerPhotoGoogle(db, recuperer, nouvelId, identite.photo, maintenant).catch((erreur) =>
        console.warn("photo Google non importée", String(erreur)),
      );
    }
    return nouvelId;
  }

  const existant = await db
    .prepare("SELECT id, email FROM utilisateurs WHERE google_sub = ?1")
    .bind(identite.sub)
    .first<Pick<LigneUtilisateur, "id" | "email">>();
  if (!existant) throw new Error("compte introuvable après création");
  if (existant.email !== identite.email) {
    await db.prepare("UPDATE utilisateurs SET email = ?1 WHERE id = ?2").bind(identite.email, existant.id).run();
  }
  return existant.id;
}

/**
 * Compte ouvert par un numéro vérifié : celui qui porte ce numéro, sinon un
 * nouveau, sans Google ni adresse e-mail (nom et nom d'utilisateur se
 * choisissent ensuite, comme après une première connexion Google).
 */
export async function trouverOuCreerCompteTelephone(db: D1Database, numero: string, maintenant: number): Promise<string> {
  const existant = await db.prepare("SELECT utilisateur_id AS id FROM telephones_comptes WHERE numero = ?1").bind(numero).first<{ id: string }>();
  if (existant) return existant.id;
  const id = crypto.randomUUID();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO utilisateurs (id, google_sub, email, nom, infos, telephone, cree_le)
           VALUES (?1, 'telephone:' || ?1, '', '', ?2, ?3, ?4)`,
        )
        .bind(id, INFOS_PAR_DEFAUT, numero, maintenant),
      db.prepare("INSERT INTO telephones_comptes (numero, utilisateur_id, principal, verifie_le) VALUES (?1, ?2, 1, ?3)").bind(numero, id, maintenant),
    ]);
    await enregistrerEmpreinte(db, id, numero);
    return id;
  } catch (erreur) {
    // Deux validations simultanées du même numéro : la clé primaire garde un seul compte.
    if (!String(erreur).includes("UNIQUE")) throw erreur;
    const gagnant = await db.prepare("SELECT utilisateur_id AS id FROM telephones_comptes WHERE numero = ?1").bind(numero).first<{ id: string }>();
    if (!gagnant) throw erreur;
    return gagnant.id;
  }
}

export async function lireUtilisateur(db: D1Database, id: string): Promise<LigneUtilisateur | null> {
  return db.prepare("SELECT * FROM utilisateurs WHERE id = ?1").bind(id).first<LigneUtilisateur>();
}
