import { describe, expect, it } from "vitest";
import {
  aleatoire,
  cleCommune,
  creerCleSignee,
  creerClesUniques,
  creerIdentite,
  depuisBase64,
  identitePublique,
  ouvrirIdentite,
  paireEchange,
  preparerCode,
  preuveLiaison,
  scellerIdentite,
  verifierPreuve,
  versBase64,
  type IdentitePrivee,
} from "@unichat/chiffrement";
import type { EtatLiaison, InscriptionCles, Moi, NouvelleConnexionQr, EtatConnexionQr } from "@unichat/shared";
import { MINUTE, ORIGINE, cookies, identite as fausseIdentite, preparer } from "./outils";

type Contexte = Awaited<ReturnType<typeof preparer>>;

const json = async <T>(r: Response): Promise<T> => (await r.json()) as T;
/** Valeur aléatoire en base64 URL, comme celles du serveur. */
const hasard = (n: number) => btoa(String.fromCharCode(...aleatoire(n))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const AGENT = "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36";

function inscription(identite: IdentitePrivee): InscriptionCles {
  const pub = identitePublique(identite);
  const signee = creerCleSignee(identite, 1, Date.now());
  return {
    identite: { signature: versBase64(pub.signature), echange: versBase64(pub.echange), preuve: versBase64(pub.preuve) },
    appareil: {
      cleSignee: { id: 1, cle: versBase64(signee.paire.publique), signature: versBase64(signee.signature) },
      clesUniques: creerClesUniques(1, 10).map((u) => ({ id: u.id, cle: versBase64(u.paire.publique) })),
      jeton: versBase64(aleatoire(32)),
    },
  };
}

/** Ana : un téléphone qui a les clés, et un autre appareil connecté qui n'en a pas. */
async function compte(t: Contexte) {
  const fausse = fausseIdentite("ana");
  const telephone = await t.connecter(fausse);
  await telephone.appel("/api/moi", { method: "PATCH", json: { pseudo: `ana_${crypto.randomUUID().slice(0, 8)}` } });
  const identite = creerIdentite();
  expect((await telephone.appel("/api/cles/identite", { method: "POST", json: inscription(identite) })).status).toBe(201);
  const sansCles = await t.connecter(fausse);
  const moi = await json<Moi>(await telephone.appel("/api/moi"));
  return { telephone, sansCles, identite, id: moi.id };
}

/** Le navigateur, sans session : il ne présente que son sondage. */
const ouvrir = (t: Contexte) =>
  t.requete("/api/auth/qr", { method: "POST", headers: { Origin: ORIGINE, "User-Agent": AGENT } });
const sonder = (t: Contexte, canal: string, sondage?: string) =>
  t.requete(`/api/auth/qr/${canal}`, { headers: sondage ? { "X-Sondage": sondage } : {} });
const duNavigateur = (t: Contexte, jeton: string, chemin: string, init: RequestInit & { json?: unknown } = {}) =>
  t.requete(chemin, {
    method: init.method ?? "GET",
    headers: { Cookie: `__Host-uc_session=${jeton}`, Origin: ORIGINE, ...(init.json ? { "Content-Type": "application/json" } : {}) },
    body: init.json ? JSON.stringify(init.json) : undefined,
  });

describe("connexion du navigateur par QR code", () => {
  it("crée une connexion en attente, sans rien révéler à qui ne connaît pas le sondage", async () => {
    const t = await preparer();
    const r = await ouvrir(t);
    expect(r.status).toBe(201);
    const { canal, sondage, expireLe } = await json<NouvelleConnexionQr>(r);
    expect(canal).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(sondage).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expireLe).toBe(t.maintenant() + 2 * MINUTE);

    // Le sondage n'est conservé que par empreinte.
    const ligne = await t.environnement.DB.prepare("SELECT sondage_hash, appareil FROM connexions_qr WHERE canal = ?1").bind(canal).first<{ sondage_hash: string; appareil: string }>();
    expect(ligne!.sondage_hash).not.toBe(sondage);
    expect(ligne!.appareil).toBe("Chrome sur Windows");

    expect(await json<EtatConnexionQr>(await sonder(t, canal, sondage))).toEqual({ etat: "attente" });
    expect((await sonder(t, canal, hasard(32))).status).toBe(404);
    expect((await sonder(t, canal)).status).toBe(404);
    expect((await sonder(t, hasard(16), sondage)).status).toBe(404);
  });

  it("refuse une création qui ne vient pas d'UniChat", async () => {
    const t = await preparer();
    expect((await t.requete("/api/auth/qr", { method: "POST" })).status).toBe(403);
    expect((await t.requete("/api/auth/qr", { method: "POST", headers: { Origin: "https://autre.example" } })).status).toBe(403);
  });

  it("limite les créations à 20 par adresse", async () => {
    const t = await preparer();
    for (let i = 0; i < 20; i++) expect((await ouvrir(t)).status).toBe(201);
    expect((await ouvrir(t)).status).toBe(429);
  });

  it("le sondage n'écrit rien tant que la connexion attend", async () => {
    const t = await preparer();
    const { canal, sondage } = await json<NouvelleConnexionQr>(await ouvrir(t));
    const avant = await t.environnement.DB.prepare("SELECT COUNT(*) AS n FROM limites").first<{ n: number }>();
    for (let i = 0; i < 5; i++) await sonder(t, canal, sondage);
    const apres = await t.environnement.DB.prepare("SELECT COUNT(*) AS n FROM limites").first<{ n: number }>();
    expect(apres!.n).toBe(avant!.n);
  });

  it("approbation par Finday : cookie posé une seule fois, puis liaison standard jusqu'aux clés", async () => {
    const t = await preparer();
    const ana = await compte(t);

    // Navigateur : QR code (code de liaison receveur) et sondage.
    const { canal, sondage } = await json<NouvelleConnexionQr>(await ouvrir(t));
    const { code, paire } = preparerCode(canal, "receveur");
    expect(await json<EtatConnexionQr>(await sonder(t, canal, sondage))).toEqual({ etat: "attente" });

    // Finday : infos, puis approbation.
    const infos = await ana.telephone.appel(`/api/auth/qr/${canal}/infos`);
    expect(infos.status).toBe(200);
    expect(await infos.json()).toMatchObject({ appareil: "Chrome sur Windows" });
    const approuvee = await ana.telephone.appel(`/api/auth/qr/${canal}/approuver`, { method: "POST" });
    expect(approuvee.status).toBe(204);
    expect((await ana.telephone.appel(`/api/auth/qr/${canal}/approuver`, { method: "POST" })).status).toBe(404);
    expect((await ana.telephone.appel(`/api/auth/qr/${canal}/infos`)).status).toBe(404);

    // Navigateur : première lecture, cookie ; ensuite, plus rien.
    const premiere = await sonder(t, canal, sondage);
    expect(await json<EtatConnexionQr>(premiere)).toEqual({ etat: "approuvee" });
    const jeton = cookies(premiere).get("__Host-uc_session");
    expect(jeton).toBeTruthy();
    const seconde = await sonder(t, canal, sondage);
    expect(await json<EtatConnexionQr>(seconde)).toEqual({ etat: "utilisee" });
    expect(cookies(seconde).get("__Host-uc_session")).toBeUndefined();
    const ligne = await t.environnement.DB.prepare("SELECT jeton, retiree_le FROM connexions_qr WHERE canal = ?1").bind(canal).first<{ jeton: string | null; retiree_le: number | null }>();
    expect(ligne!.jeton).toBeNull();
    expect(ligne!.retiree_le).not.toBeNull();

    // La session obtenue est celle du compte de Finday.
    const moi = await json<Moi>(await duNavigateur(t, jeton!, "/api/moi"));
    expect(moi.id).toBe(ana.id);

    // La session du navigateur voit la liaison, comme créateur receveur.
    const vue = await json<EtatLiaison>(await duNavigateur(t, jeton!, `/api/cles/liaisons/${canal}`));
    expect(vue.etat).toBe("attente");
    expect(vue.role).toBe("receveur");

    // Finday répond en donneur avec l'identité scellée.
    const sienne = paireEchange();
    const reponse = await ana.telephone.appel(`/api/cles/liaisons/${canal}/reponse`, {
      method: "POST",
      json: {
        cle: versBase64(sienne.publique),
        preuve: versBase64(preuveLiaison(code, sienne.publique)),
        cles: versBase64(scellerIdentite(cleCommune(code, sienne, code.cle), canal, ana.identite)),
      },
    });
    expect(reponse.status).toBe(200);

    const recu = await json<EtatLiaison>(await duNavigateur(t, jeton!, `/api/cles/liaisons/${canal}`));
    expect(recu.etat).toBe("cles");
    expect(verifierPreuve(code, depuisBase64(recu.reponse!.cle), depuisBase64(recu.reponse!.preuve))).toBe(true);
    const ouverte = ouvrirIdentite(cleCommune(code, paire, depuisBase64(recu.reponse!.cle)), canal, depuisBase64(recu.cles!));
    expect(versBase64(ouverte.signature.publique)).toBe(versBase64(ana.identite.signature.publique));

    const inscrit = await duNavigateur(t, jeton!, "/api/cles/appareil", { method: "POST", json: { canal, appareil: inscription(ouverte).appareil } });
    expect(inscrit.status).toBe(201);

    // Un événement de sécurité décrit la connexion.
    const evenement = await t.environnement.DB.prepare("SELECT appareil FROM evenements_securite WHERE utilisateur_id = ?1 AND type = 'connexion_qr'").bind(ana.id).first<{ appareil: string }>();
    expect(evenement?.appareil).toBe("Chrome sur Windows");
  });

  it("une connexion expirée ne peut plus être lue, ni approuvée", async () => {
    const t = await preparer();
    const ana = await compte(t);
    const { canal, sondage } = await json<NouvelleConnexionQr>(await ouvrir(t));
    t.avancer(3 * MINUTE);
    expect(await json<EtatConnexionQr>(await sonder(t, canal, sondage))).toEqual({ etat: "expiree" });
    expect((await ana.telephone.appel(`/api/auth/qr/${canal}/infos`)).status).toBe(410);
    expect((await ana.telephone.appel(`/api/auth/qr/${canal}/approuver`, { method: "POST" })).status).toBe(410);
  });

  it("un appareil sans les clés du compte ne peut pas approuver", async () => {
    const t = await preparer();
    const ana = await compte(t);
    const { canal, sondage } = await json<NouvelleConnexionQr>(await ouvrir(t));
    const r = await ana.sansCles.appel(`/api/auth/qr/${canal}/approuver`, { method: "POST" });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { erreur: string }).erreur).toBe("appareil_non_relie");
    expect(await json<EtatConnexionQr>(await sonder(t, canal, sondage))).toEqual({ etat: "attente" });
    expect((await t.environnement.DB.prepare("SELECT 1 AS ok FROM liaisons WHERE canal = ?1").bind(canal).first())).toBeNull();
  });

  it("un compte suspendu ne peut pas approuver", async () => {
    const t = await preparer();
    const ana = await compte(t);
    const { canal } = await json<NouvelleConnexionQr>(await ouvrir(t));
    await t.environnement.DB.prepare("UPDATE utilisateurs SET suspendu_le = ?1 WHERE id = ?2").bind(t.maintenant(), ana.id).run();
    const r = await ana.telephone.appel(`/api/auth/qr/${canal}/approuver`, { method: "POST" });
    // La suspension ferme aussi les sessions : l'un ou l'autre refus convient, jamais un succès.
    expect([401, 403]).toContain(r.status);
  });

  it("l'approbation exige une session", async () => {
    const t = await preparer();
    const { canal } = await json<NouvelleConnexionQr>(await ouvrir(t));
    expect((await t.requete(`/api/auth/qr/${canal}/infos`)).status).toBe(401);
    expect((await t.requete(`/api/auth/qr/${canal}/approuver`, { method: "POST", headers: { Origin: ORIGINE } })).status).toBe(401);
  });
});
