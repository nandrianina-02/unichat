import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  schemaCodeTelephone,
  schemaConnexionTelephone,
  schemaCreationGroupe,
  schemaDemandeConnexionTelephone,
  schemaMajProfil,
} from "@unichat/shared";
import { CODES_VALIDATION, refusValidation } from "../src/lib/erreurs";
import { identite, preparer } from "./outils";

/** Le refus que produirait corpsJson pour cette entrée. */
function refusDe(schema: z.ZodType, entree: unknown) {
  const r = schema.safeParse(entree);
  expect(r.success).toBe(false);
  return refusValidation(r.error?.issues[0]);
}

describe("codes de validation", () => {
  const cas: [string, z.ZodType, unknown][] = [
    ["numero_invalide", schemaDemandeConnexionTelephone, { numero: "0221234567" }],
    ["code_sms_format", schemaCodeTelephone, { code: "12" }],
    ["demande_invalide", schemaConnexionTelephone, { demande: "pas-un-uuid", code: "123456" }],
    ["nom_requis", schemaMajProfil, { nom: "  " }],
    ["nom_reserve", schemaMajProfil, { nom: "Finday" }],
    ["pseudo_caracteres", schemaMajProfil, { pseudo: "1commence" }],
    ["pseudo_deux_points", schemaMajProfil, { pseudo: "ana..rakoto" }],
    ["pseudo_point_final", schemaMajProfil, { pseudo: "ana." }],
    ["pseudo_reserve", schemaMajProfil, { pseudo: "admin" }],
    ["nom_groupe_requis", schemaCreationGroupe, { nom: " ", membres: [crypto.randomUUID()] }],
    ["membres_requis", schemaCreationGroupe, { nom: "Famille", membres: [] }],
  ];

  it.each(cas)("%s", (code, schema, entree) => {
    const r = refusDe(schema, entree);
    expect(r.precis).toBe(code);
    expect(r.code).toBe("requete_invalide");
  });

  it("chaque message de la table sort bien d'un schéma", () => {
    expect(new Set(cas.map(([code]) => code))).toEqual(new Set(Object.values(CODES_VALIDATION)));
  });

  it("les longueurs portent leur borne", () => {
    const long = refusDe(schemaMajProfil, { nom: "a".repeat(26) });
    expect(long.precis).toBe("texte_trop_long");
    expect(long.donnees).toEqual({ maximum: 25 });
    const court = refusDe(schemaMajProfil, { pseudo: "ab" });
    expect(court.precis).toBe("texte_trop_court");
    expect(court.donnees).toEqual({ minimum: 3 });
  });

  it("un message inconnu garde le code général", () => {
    const r = refusDe(schemaMajProfil, { inconnu: true });
    expect(r.precis).toBe("requete_invalide");
  });
});

describe("corps des refus", () => {
  it("ajoute le code précis sans retirer erreur ni message", async () => {
    const t = await preparer();
    const ana = await t.connecter(identite("codes"));
    const r = await ana.appel("/api/moi", { method: "PATCH", json: { pseudo: "admin" } });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ erreur: "requete_invalide", code: "pseudo_reserve", message: "Ce nom d'utilisateur est réservé." });
  });

  it("donne les valeurs que cite le message", async () => {
    const t = await preparer();
    const ana = await t.connecter(identite("delai"));
    for (let i = 0; i < 30; i++) await ana.appel(`/api/recherche?q=@personne${i}`);
    const r = await ana.appel("/api/recherche?q=@personne31");
    expect(r.status).toBe(429);
    const corps = (await r.json()) as { erreur: string; code: string; secondes: number; message: string };
    expect(corps.erreur).toBe("trop_de_demandes");
    expect(corps.code).toBe("trop_de_demandes");
    expect(corps.secondes).toBeGreaterThan(0);
    expect(corps.message).toBe(`Trop de demandes. Réessayez dans ${corps.secondes} s.`);
  });

  it("une adresse inconnue et une session absente ont aussi leur code", async () => {
    const t = await preparer();
    const inconnue = await t.requete("/api/rien");
    expect(await inconnue.json()).toMatchObject({ erreur: "introuvable", code: "adresse_inconnue" });
    const sansSession = await t.requete("/api/moi");
    expect(sansSession.status).toBe(401);
    expect(await sansSession.json()).toMatchObject({ erreur: "non_connecte", code: "non_connecte" });
  });
});
