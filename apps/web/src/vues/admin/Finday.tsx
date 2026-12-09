import {
  PERIODES_FINDAY,
  schemaNouvelleAnnonceFinday,
  type AnnonceFindayAdmin,
  type AppareilFindayAdmin,
  type ConfigFinday,
  type EvenementFinday,
  type GroupePlantageFinday,
  type NiveauQuota,
  type NouvelleAnnonceFinday,
  type PeriodeFinday,
  type TableauFinday,
  type VersionsFinday,
} from "@unichat/shared";
import clsx from "clsx";
import {
  Activity,
  Bell,
  BellOff,
  Bug,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Clock,
  Database,
  Download,
  History,
  Info,
  Link2,
  LoaderCircle,
  Megaphone,
  MonitorSmartphone,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  TriangleAlert,
  UsersRound,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Case } from "../../composants/Case";
import { Interrupteur } from "../../composants/Interrupteur";
import { api } from "../../lib/api";
import { tailleFichier } from "../../lib/format";
import { reconnecter, reconnexionRequise } from "../../lib/reconnexion";
import { Attente, DialogueAction, Pastille, dateHeure, messageErreur, nombre, useChargement } from "./outils";
import { Apparition } from "../../composants/Apparition";

/**
 * Espace Finday de l'administration (docs/FINDAY.md §6). De haut en bas : état
 * du service, indicateurs de la période, quotas de l'offre gratuite, versions,
 * appareils, activité récente, puis annonces, plantages et réglages. Le serveur
 * ne voit aucun contenu de SMS ni d'appel : tout ce qui s'affiche ici est un
 * décompte, une date ou un état, jamais un contenu, et rien n'est estimé sans
 * source (une valeur indisponible s'affiche comme telle).
 */
export function Finday({ onOuvrirCompte }: { onOuvrirCompte: (id: string) => void }) {
  const [periode, setPeriode] = useState<PeriodeFinday>("30j");
  const tableau = useChargement(() => api.admin.finday.tableau(periode), `finday-tableau-${periode}`);
  const versions = useChargement(() => api.admin.finday.versions(), "finday-versions");
  const t = tableau.donnees;
  return (
    <div className="space-y-12 pb-12">
      <EnTete t={t} periode={periode} onPeriode={setPeriode} chargement={!!t && t.periode !== periode} />
      {tableau.erreur ? (
        <p className="text-sm text-danger">{tableau.erreur}</p>
      ) : !t ? (
        <Attente />
      ) : (
        <>
          <Indicateurs t={t} />
          <Quotas t={t} onSeuils={tableau.recharger} />
          <Versions t={t} versions={versions.donnees} />
        </>
      )}
      <SectionAppareils onOuvrirCompte={onOuvrirCompte} versions={versions.donnees} />
      <SectionActivite periode={periode} onOuvrirCompte={onOuvrirCompte} />
      <SectionAnnonces />
      <SectionPlantages />
      <SectionReglages />
    </div>
  );
}

function Titre({ icone: Icone, children, detail, action }: { icone: typeof Smartphone; children: ReactNode; detail?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2.5 text-[17px] text-texte">
          <Icone size={19} className="text-primaire" aria-hidden="true" /> {children}
        </h2>
        {detail && <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-texte-2">{detail}</p>}
      </div>
      {action}
    </div>
  );
}

const LIBELLES_PERIODE: Record<PeriodeFinday, string> = { "24h": "24 h", "7j": "7 jours", "30j": "30 jours" };

/** Fichier CSV au séparateur point-virgule (ouverture directe dans un tableur réglé en français), UTF-8 avec BOM. */
function telechargerCsv(nom: string, lignes: (string | number)[][]) {
  const champ = (v: string | number) => {
    const s = String(v);
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const texte = "﻿" + lignes.map((l) => l.map(champ).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([texte], { type: "text/csv;charset=utf-8" }));
  const lien = document.createElement("a");
  lien.href = url;
  lien.download = nom;
  lien.click();
  URL.revokeObjectURL(url);
}

const iso = (le: number) => new Date(le).toISOString();

// --- En-tête et état du service -----------------------------------------------------

/** État général : le niveau le plus grave parmi les quotas et les appareils privés de réveil. */
function etatService(t: TableauFinday): { niveau: NiveauQuota; raisons: string[] } {
  const raisons: string[] = [];
  const q = t.quotas;
  if (q.niveauStockage === "critique") raisons.push("stockage au-delà du seuil d'alerte");
  if (q.niveauEcritures === "critique") raisons.push("écritures du jour au-delà du seuil d'alerte");
  if (raisons.length > 0) return { niveau: "critique", raisons };
  if (q.niveauStockage === "avertissement") raisons.push("stockage proche du seuil");
  if (q.niveauEcritures === "avertissement") raisons.push("écritures du jour proches du seuil");
  if (t.appareilsSansReveil > 0) {
    raisons.push(`${nombre(t.appareilsSansReveil)} ${t.appareilsSansReveil > 1 ? "appareils sans réveil" : "appareil sans réveil"}`);
  }
  return { niveau: raisons.length > 0 ? "avertissement" : "normal", raisons };
}

function EnTete({ t, periode, onPeriode, chargement }: { t: TableauFinday | null; periode: PeriodeFinday; onPeriode: (p: PeriodeFinday) => void; chargement: boolean }) {
  const etat = t ? etatService(t) : null;
  return (
    <header className="animate-rise flex flex-wrap items-start justify-between gap-x-8 gap-y-4 border-b border-bordure pb-6">
      <div className="min-w-0 max-w-2xl">
        <h2 className="flex items-center gap-2.5 text-[20px] font-semibold text-texte">
          <Smartphone size={21} className="text-primaire" aria-hidden="true" /> Finday
        </h2>
        <p className="mt-1 text-[13.5px] leading-relaxed text-texte-2">
          Téléphones Finday reliés à un compte, synchronisation chiffrée vers le web et consommation de l'offre gratuite.
        </p>
        {etat && (
          <p
            className={clsx(
              "mt-3 flex items-start gap-2 text-[13.5px]",
              etat.niveau === "critique" ? "text-danger" : etat.niveau === "avertissement" ? "text-attention" : "text-texte-2",
            )}
            role={etat.niveau === "critique" ? "alert" : "status"}
          >
            {etat.niveau === "normal" ? (
              <CircleCheck size={16} className="mt-0.5 shrink-0 text-primaire" aria-hidden="true" />
            ) : (
              <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {etat.niveau === "normal" ? "Fonctionnement normal" : etat.niveau === "critique" ? "Intervention requise" : "À surveiller"}
              {etat.raisons.length > 0 && <span className="text-texte-2"> : {etat.raisons.join(", ")}</span>}
            </span>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {chargement && <LoaderCircle size={16} className="animate-spin text-texte-3" aria-label="Chargement de la période" />}
        <div className="inline-flex border border-bordure" role="group" aria-label="Période observée">
          {PERIODES_FINDAY.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onPeriode(p)}
              aria-pressed={periode === p}
              className={clsx(
                "min-h-9 border-r border-bordure px-3 text-[13px] transition-colors last:border-r-0",
                periode === p ? "bg-primaire-doux text-primaire-texte" : "text-texte-2 hover:bg-survol hover:text-texte",
              )}
            >
              {LIBELLES_PERIODE[p]}
            </button>
          ))}
        </div>
        {t && (
          <button
            type="button"
            onClick={() => exporterStatistiques(t)}
            className="inline-flex min-h-9 items-center gap-1.5 border border-bordure px-3 text-[13px] text-texte-2 transition-colors hover:bg-survol hover:text-texte"
          >
            <Download size={15} aria-hidden="true" /> Exporter
          </button>
        )}
      </div>
    </header>
  );
}

function exporterStatistiques(t: TableauFinday) {
  const p = LIBELLES_PERIODE[t.periode];
  const c = t.commandes;
  telechargerCsv(`finday-statistiques-${t.periode}.csv`, [
    ["Indicateur", "Valeur", "Période"],
    ["Appareils actifs", t.appareilsActifs, p],
    ["Appareils sans réveil", t.appareilsSansReveil, p],
    ["Comptes", t.comptes, p],
    ["Comptes synchronisés", t.comptesSyncWeb, p],
    ["Blocs stockés", t.blocs, "total"],
    ["Octets stockés", t.octets, "total"],
    ["Écritures estimées", t.quotas.ecritures24h, "24 h"],
    ["Commandes faites", c.faite, p],
    ["Commandes en échec", c.echec, p],
    ["Commandes en attente", c.attente, p],
    ["Commandes expirées", c.expiree, p],
    [],
    ["Version", "Code", "Appareils"],
    ...t.versions.map((v) => [v.nom, v.code, v.nombre]),
  ]);
}

// --- Indicateurs --------------------------------------------------------------------

function Indicateurs({ t }: { t: TableauFinday }) {
  const c = t.commandes;
  const totalCommandes = c.attente + c.faite + c.echec + c.expiree;
  const terminees = c.faite + c.echec + c.expiree;
  const periode = LIBELLES_PERIODE[t.periode];
  const tuiles: { icone: typeof Smartphone; libelle: string; valeur: string; detail: string; alerte?: boolean }[] = [
    {
      icone: Smartphone,
      libelle: "Appareils actifs",
      valeur: nombre(t.appareilsActifs),
      detail: t.appareilsSansReveil > 0 ? `dont ${nombre(t.appareilsSansReveil)} sans réveil` : `vus sur ${periode}`,
      alerte: t.appareilsSansReveil > 0,
    },
    { icone: UsersRound, libelle: "Comptes", valeur: nombre(t.comptes), detail: "avec au moins un appareil actif" },
    {
      icone: RefreshCw,
      libelle: "Comptes synchronisés",
      valeur: nombre(t.comptesSyncWeb),
      // Taux de synchronisation : part des comptes actifs qui ont activé la copie vers le web.
      detail: t.comptes > 0 ? `${Math.round((t.comptesSyncWeb / t.comptes) * 100)} % des comptes actifs` : "aucun compte actif",
    },
    { icone: Database, libelle: "Stockage utilisé", valeur: tailleFichier(t.octets), detail: `${nombre(t.blocs)} blocs chiffrés` },
    {
      icone: Send,
      libelle: "Commandes du web",
      valeur: nombre(totalCommandes),
      detail: terminees > 0 ? `${Math.round((c.faite / terminees) * 100)} % réussies, ${nombre(c.attente)} en attente` : `aucune terminée sur ${periode}`,
      alerte: c.echec + c.expiree > 0 && c.faite < c.echec + c.expiree,
    },
  ];
  return (
    <section aria-label="Indicateurs clés" className="grid grid-cols-1 border-t border-l border-bordure sm:grid-cols-2 xl:grid-cols-5">
      {tuiles.map((tuile, i) => (
        <div key={tuile.libelle} className={clsx("animate-rise border-r border-b border-bordure px-5 py-5", i < 6 && `stagger-${i + 1}`)}>
          <p className="flex items-center gap-2 text-[13px] text-texte-2">
            <tuile.icone size={15} className="text-texte-3" aria-hidden="true" /> {tuile.libelle}
          </p>
          <p className="mt-2.5 text-[28px] leading-none font-semibold text-texte tabular-nums">{tuile.valeur}</p>
          <p className={clsx("mt-2 text-[12.5px] leading-snug", tuile.alerte ? "text-attention" : "text-texte-3")}>{tuile.detail}</p>
        </div>
      ))}
    </section>
  );
}

// --- Quotas -------------------------------------------------------------------------

const LIBELLES_NIVEAU: Record<NiveauQuota, string> = { normal: "Normal", avertissement: "Avertissement", critique: "Critique" };
const TONS_NIVEAU: Record<NiveauQuota, "neutre" | "attention" | "danger"> = { normal: "neutre", avertissement: "attention", critique: "danger" };

function BlocQuota({
  titre,
  niveau,
  consommation,
  pourcent,
  seuil,
  note,
}: {
  titre: string;
  niveau: NiveauQuota;
  consommation: string;
  pourcent: number;
  seuil: string;
  note: string;
}) {
  return (
    <div className="border border-bordure px-5 py-4" role={niveau === "critique" ? "alert" : undefined}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[14px] text-texte">{titre}</p>
        <Pastille ton={TONS_NIVEAU[niveau]}>{LIBELLES_NIVEAU[niveau]}</Pastille>
      </div>
      <p className="mt-3 flex items-baseline justify-between gap-3">
        <span className="text-[14px] text-texte tabular-nums">{consommation}</span>
        <span className={clsx("text-[20px] font-semibold tabular-nums", niveau === "critique" ? "text-danger" : niveau === "avertissement" ? "text-attention" : "text-texte")}>
          {pourcent < 1 && pourcent > 0 ? "< 1" : Math.round(pourcent)} %
        </span>
      </p>
      <span
        className="mt-2 block h-2 overflow-hidden rounded-full bg-entete"
        role="progressbar"
        aria-label={titre}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(Math.round(pourcent), 100)}
      >
        <span
          className={clsx("block h-full rounded-full", niveau === "critique" ? "bg-danger" : niveau === "avertissement" ? "bg-attention" : "bg-primaire")}
          style={{ width: `${Math.min(Math.max(pourcent, pourcent > 0 ? 1 : 0), 100)}%` }}
        />
      </span>
      <p className="mt-2 text-[12px] leading-snug text-texte-3">
        {seuil} {note}
      </p>
    </div>
  );
}

function Quotas({ t, onSeuils }: { t: TableauFinday; onSeuils: () => void }) {
  const q = t.quotas;
  const [reglage, setReglage] = useState(false);
  return (
    <section className="animate-rise stagger-1">
      <Titre
        icone={Database}
        detail="Part de l'offre gratuite de Cloudflare D1 que prend Finday. Avertissement à 75 % du seuil, état critique au seuil."
        action={
          <button
            type="button"
            onClick={() => setReglage((r) => !r)}
            aria-expanded={reglage}
            className="inline-flex min-h-9 items-center gap-1.5 text-[13px] text-texte-2 transition-colors hover:text-texte"
          >
            <SlidersHorizontal size={15} aria-hidden="true" /> Seuils d'alerte
          </button>
        }
      >
        Consommation des ressources
      </Titre>
      {reglage && (
        <FormulaireSeuils
          q={q}
          onEnregistre={() => {
            setReglage(false);
            onSeuils();
          }}
        />
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <BlocQuota
          titre="Stockage"
          niveau={q.niveauStockage}
          consommation={`${tailleFichier(t.octets)} sur ${tailleFichier(q.budgetOctets)}`}
          pourcent={q.partStockage * 100}
          seuil={`Seuil d'alerte : ${q.seuilStockage} % du budget.`}
          note="Budget réservé à Finday sur les 5 Go de D1."
        />
        <BlocQuota
          titre="Écritures du jour"
          niveau={q.niveauEcritures}
          consommation={`${nombre(q.ecritures24h)} sur ${nombre(q.limiteEcritures)}`}
          pourcent={(q.ecritures24h / q.limiteEcritures) * 100}
          seuil={`Seuil d'alerte : ${nombre(q.seuilEcritures)} par jour.`}
          note="Estimation : blocs mis à jour dans les dernières 24 h, quelle que soit la période choisie."
        />
      </div>
      {q.grosComptes.length > 0 && (
        <div className="mt-6 max-w-3xl">
          <p className="text-[13px] text-texte-2">Comptes qui occupent le plus de place</p>
          <ul className="mt-1.5 border-t border-bordure">
            {q.grosComptes.map((g) => (
              <li key={g.id} className="flex items-center gap-4 border-b border-bordure py-2 text-[14px]">
                <span className="min-w-0 flex-1 truncate text-texte">{g.nom || "Compte sans nom"}</span>
                <span className="shrink-0 text-texte-2 tabular-nums">{nombre(g.blocs)} blocs</span>
                <span className="w-24 shrink-0 text-right text-texte tabular-nums">{tailleFichier(g.octets)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function FormulaireSeuils({ q, onEnregistre }: { q: TableauFinday["quotas"]; onEnregistre: () => void }) {
  const [stockage, setStockage] = useState(String(q.seuilStockage));
  const [ecritures, setEcritures] = useState(String(q.seuilEcritures));
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    const s = Number(stockage);
    const w = Number(ecritures);
    if (!Number.isInteger(s) || s < 10 || s > 100) return setErreur("Seuil de stockage : un nombre entier entre 10 et 100.");
    if (!Number.isInteger(w) || w < 1000 || w > q.limiteEcritures) return setErreur(`Seuil d'écritures : un nombre entier entre 1 000 et ${nombre(q.limiteEcritures)}.`);
    setEnvoi(true);
    setErreur(null);
    try {
      await api.admin.finday.reglages({ seuilStockage: s, seuilEcritures: w });
      onEnregistre();
    } catch (err) {
      setErreur(messageErreur(err, "Enregistrement impossible."));
    } finally {
      setEnvoi(false);
    }
  }
  const champ = "mt-1 block min-h-9 w-36 border border-bordure bg-panneau px-2.5 text-[14px] text-texte tabular-nums outline-none focus:border-primaire";
  return (
    <form onSubmit={enregistrer} className="animate-pop mb-5 flex flex-wrap items-end gap-x-6 gap-y-3 border border-bordure px-5 py-4">
      <label className="text-[13px] text-texte-2">
        Stockage, % du budget
        <input type="number" inputMode="numeric" min={10} max={100} value={stockage} onChange={(e) => setStockage(e.target.value)} className={champ} />
      </label>
      <label className="text-[13px] text-texte-2">
        Écritures par jour
        <input type="number" inputMode="numeric" min={1000} max={q.limiteEcritures} step={1000} value={ecritures} onChange={(e) => setEcritures(e.target.value)} className={champ} />
      </label>
      <button
        type="submit"
        disabled={envoi}
        className="inline-flex min-h-9 items-center gap-2 bg-primaire px-4 text-[13.5px] text-sur-primaire transition-colors hover:bg-primaire-fort disabled:opacity-60"
      >
        {envoi && <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />} Enregistrer
      </button>
      {erreur && (
        <p className="w-full text-[13px] text-danger" role="alert">
          {erreur}
        </p>
      )}
    </form>
  );
}

// --- Versions -----------------------------------------------------------------------

function Versions({ t, versions }: { t: TableauFinday; versions: VersionsFinday | null }) {
  const [tri, setTri] = useState<"nombre" | "version">("version");
  const total = t.versions.reduce((s, v) => s + v.nombre, 0);
  const plusGrand = Math.max(1, ...t.versions.map((v) => v.nombre));
  const recommandee = versions?.derniere?.versionCode ?? null;
  const minimale = versions?.versionMin ?? 0;
  const liste = [...t.versions].sort((a, b) => (tri === "nombre" ? b.nombre - a.nombre || b.code - a.code : b.code - a.code));
  const historique = versions?.historique ?? [];
  return (
    <section className="animate-rise stagger-2">
      <Titre
        icone={History}
        detail={`Appareils ayant envoyé leur rapport de version sur ${LIBELLES_PERIODE[t.periode]}. La version recommandée est la dernière publiée sur GitHub ; sans réponse de GitHub, aucune n'est désignée.`}
        action={
          t.versions.length > 1 ? (
            <div className="inline-flex border border-bordure text-[12.5px]" role="group" aria-label="Trier les versions">
              {(["version", "nombre"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setTri(v)}
                  aria-pressed={tri === v}
                  className={clsx("min-h-8 border-r border-bordure px-2.5 last:border-r-0", tri === v ? "bg-primaire-doux text-primaire-texte" : "text-texte-2 hover:bg-survol")}
                >
                  {v === "version" ? "Par version" : "Par nombre"}
                </button>
              ))}
            </div>
          ) : undefined
        }
      >
        Versions installées
      </Titre>
      {t.versions.length === 0 ? (
        <p className="text-[14px] text-texte-2">Aucun appareil n'a envoyé de rapport de version sur cette période.</p>
      ) : (
        <ul className="max-w-3xl border-t border-bordure">
          {liste.map((v) => {
            const part = total > 0 ? (v.nombre / total) * 100 : 0;
            return (
              <li key={`${v.code}-${v.nom}`} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-4 border-b border-bordure py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)_7rem]">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-[14px] text-texte tabular-nums">
                  {v.nom}
                  {v.code === recommandee && <Pastille ton="accent">Recommandée</Pastille>}
                  {minimale > 0 && v.code < minimale && <Pastille ton="danger">Sous le minimum</Pastille>}
                </span>
                <span className="h-2 min-w-0 overflow-hidden rounded-full bg-entete" aria-hidden="true">
                  <span className="block h-full rounded-full bg-primaire" style={{ width: `${Math.max((v.nombre / plusGrand) * 100, 2)}%` }} />
                </span>
                <span className="text-right text-[13.5px] text-texte-2 tabular-nums">
                  {nombre(v.nombre)} <span className="text-texte-3">· {Math.round(part)} %</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {historique.length > 0 && (
        <div className="mt-6 max-w-3xl">
          <p className="text-[13px] text-texte-2">Historique des publications</p>
          <ul className="mt-1.5 border-t border-bordure">
            {historique.map((p) => (
              <li key={p.versionCode} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 border-b border-bordure py-2 text-[13.5px]">
                <span className="w-24 shrink-0 text-texte tabular-nums">{p.versionNom}</span>
                <span className="min-w-0 flex-1 text-texte-2">
                  {p.source === "ci" ? "publiée le " : "constatée le "}
                  {dateHeure(p.le)}
                </span>
                <span className="shrink-0 text-texte-2 tabular-nums">
                  {nombre(p.appareils)} {p.appareils > 1 ? "appareils" : "appareil"}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[12px] text-texte-3">Appareils actifs sur 30 jours qui ont aujourd'hui chaque version. « Constatée » : date où le serveur l'a lue sur GitHub.</p>
        </div>
      )}
    </section>
  );
}

// --- Appareils ----------------------------------------------------------------------

const PAR_PAGE = 25;

type FiltreStatut = "tous" | "sans-reveil" | "synchronises" | "a-mettre-a-jour";

function SectionAppareils({ onOuvrirCompte, versions }: { onOuvrirCompte: (id: string) => void; versions: VersionsFinday | null }) {
  const { donnees, erreur } = useChargement(() => api.admin.finday.appareils(), "finday-appareils");
  const [recherche, setRecherche] = useState("");
  const [marque, setMarque] = useState("");
  const [version, setVersion] = useState("");
  const [statut, setStatut] = useState<FiltreStatut>("tous");
  const [page, setPage] = useState(0);
  const liste = donnees?.appareils;
  const minimale = versions?.versionMin ?? 0;
  const aMettreAJour = (a: AppareilFindayAdmin) => minimale > 0 && a.versionCode !== null && a.versionCode < minimale;

  const marques = liste ? [...new Set(liste.map((a) => a.marque))].sort((a, b) => a.localeCompare(b)) : [];
  const versionsVues = liste ? [...new Set(liste.map((a) => a.versionNom ?? "Version inconnue"))].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })) : [];
  const terme = recherche.trim().toLowerCase();
  const filtres =
    liste?.filter(
      (a) =>
        (marque === "" || a.marque === marque) &&
        (version === "" || (a.versionNom ?? "Version inconnue") === version) &&
        (statut === "tous" ||
          (statut === "sans-reveil" && !a.notifications) ||
          (statut === "synchronises" && a.syncWeb) ||
          (statut === "a-mettre-a-jour" && aMettreAJour(a))) &&
        (terme === "" || [a.appareil, a.nom, a.pseudo ?? "", ...a.numeros].some((v) => v.toLowerCase().includes(terme))),
    ) ?? [];
  const pages = Math.max(1, Math.ceil(filtres.length / PAR_PAGE));
  const pageCourante = Math.min(page, pages - 1);
  const visibles = filtres.slice(pageCourante * PAR_PAGE, (pageCourante + 1) * PAR_PAGE);
  const changer = <T,>(maj: (v: T) => void) => (v: T) => {
    maj(v);
    setPage(0);
  };

  function exporter() {
    telechargerCsv("finday-appareils.csv", [
      ["Marque", "Modèle", "Compte", "Identifiant", "Numéros", "Version", "Dernière activité", "Connecté le", "Synchronisation web", "Réveil"],
      ...filtres.map((a) => [
        a.marque,
        a.modele,
        a.nom,
        a.pseudo ? `@${a.pseudo}` : "",
        a.numeros.join(" "),
        a.versionNom ?? "",
        iso(a.vuLe),
        iso(a.connecteLe),
        a.syncWeb ? "oui" : "non",
        a.notifications ? "oui" : "non",
      ]),
    ]);
  }

  const selecteur = "min-h-9 border border-bordure bg-panneau px-2 text-[13px] text-texte outline-none focus:border-primaire";
  return (
    <section className="animate-rise stagger-3">
      <Titre
        icone={MonitorSmartphone}
        detail="Téléphones où Finday est connectée à un compte, avec le nom qu'ils déclarent. Un téléphone qui utilise Finday sans compte Internet ne contacte jamais le serveur et n'apparaît pas ici."
        action={
          filtres.length > 0 ? (
            <button type="button" onClick={exporter} className="inline-flex min-h-9 items-center gap-1.5 text-[13px] text-texte-2 transition-colors hover:text-texte">
              <Download size={15} aria-hidden="true" /> Exporter la liste
            </button>
          ) : undefined
        }
      >
        Utilisateurs et appareils{liste ? ` (${nombre(liste.length)})` : ""}
      </Titre>
      {erreur ? (
        <p className="text-sm text-danger">{erreur}</p>
      ) : !liste ? (
        <Attente />
      ) : liste.length === 0 ? (
        <p className="py-3 text-[14px] text-texte-2">Aucun téléphone Finday connecté à un compte.</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-1 basis-60">
              <span className="sr-only">Rechercher un appareil</span>
              <Search size={15} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-texte-3" aria-hidden="true" />
              <input
                type="search"
                value={recherche}
                onChange={(e) => changer(setRecherche)(e.target.value)}
                placeholder="Nom, @identifiant, numéro ou modèle"
                className="min-h-9 w-full border border-bordure bg-panneau pr-2 pl-8 text-[13.5px] text-texte outline-none placeholder:text-texte-3 focus:border-primaire"
              />
            </label>
            <select aria-label="Marque" value={marque} onChange={(e) => changer(setMarque)(e.target.value)} className={selecteur}>
              <option value="">Toutes les marques</option>
              {marques.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select aria-label="Version" value={version} onChange={(e) => changer(setVersion)(e.target.value)} className={selecteur}>
              <option value="">Toutes les versions</option>
              {versionsVues.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <select aria-label="Statut" value={statut} onChange={(e) => changer(setStatut)(e.target.value as FiltreStatut)} className={selecteur}>
              <option value="tous">Tous les statuts</option>
              <option value="sans-reveil">Sans réveil</option>
              <option value="synchronises">Synchronisés avec le web</option>
              {minimale > 0 && <option value="a-mettre-a-jour">Sous la version minimale</option>}
            </select>
          </div>
          {filtres.length === 0 ? (
            <p className="border-t border-bordure py-4 text-[14px] text-texte-2">Aucun appareil ne correspond à ces filtres.</p>
          ) : (
            <div className="border-t border-bordure">
              <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_6rem_9rem_9rem] gap-4 border-b border-bordure px-1 py-2 text-[12px] text-texte-3 lg:grid">
                <span>Appareil</span>
                <span>Compte</span>
                <span>Numéros</span>
                <span>Version</span>
                <span>Dernière activité</span>
                <span>Statut</span>
              </div>
              {visibles.map((a, i) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOuvrirCompte(a.utilisateurId)}
                  className={clsx(
                    "animate-fade grid w-full grid-cols-1 gap-x-4 gap-y-1 border-b border-bordure px-1 py-3 text-left transition-colors hover:bg-survol lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_6rem_9rem_9rem] lg:items-center",
                    i < 6 && `stagger-${i + 1}`,
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2 text-[14.5px] text-texte">
                    <Smartphone size={16} className="shrink-0 text-texte-3" aria-hidden="true" />
                    <span className="truncate">
                      {a.marque}
                      {a.modele && <span className="text-texte-2"> {a.modele}</span>}
                    </span>
                  </span>
                  <span className="min-w-0 truncate text-[13.5px] text-texte lg:text-[14px]">
                    {a.nom}
                    {a.pseudo && <span className="text-texte-2"> @{a.pseudo}</span>}
                  </span>
                  <span className="min-w-0 truncate text-[13px] text-texte-2 tabular-nums">
                    {a.numeros.length > 0 ? a.numeros.join(", ") : <span className="text-texte-3">sans numéro</span>}
                  </span>
                  <span className="text-[13px] text-texte-2 tabular-nums">
                    {a.versionNom ?? "Inconnue"}
                  </span>
                  <span className="text-[13px] text-texte-2">
                    <span className="lg:hidden">Vu </span>
                    {dateHeure(a.vuLe)}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {a.notifications ? <Pastille>Réveil actif</Pastille> : <Pastille ton="danger">Sans réveil</Pastille>}
                    {a.syncWeb && <Pastille ton="accent">Web</Pastille>}
                    {aMettreAJour(a) && <Pastille ton="attention">À mettre à jour</Pastille>}
                  </span>
                </button>
              ))}
            </div>
          )}
          {pages > 1 && (
            <nav className="mt-3 flex items-center justify-between gap-3 text-[13px] text-texte-2" aria-label="Pages des appareils">
              <span className="tabular-nums">
                {pageCourante * PAR_PAGE + 1} à {Math.min((pageCourante + 1) * PAR_PAGE, filtres.length)} sur {nombre(filtres.length)}
              </span>
              <span className="flex gap-2">
                <button type="button" disabled={pageCourante === 0} onClick={() => setPage(pageCourante - 1)} className="min-h-9 border border-bordure px-3 hover:bg-survol disabled:opacity-40">
                  Précédents
                </button>
                <button type="button" disabled={pageCourante >= pages - 1} onClick={() => setPage(pageCourante + 1)} className="min-h-9 border border-bordure px-3 hover:bg-survol disabled:opacity-40">
                  Suivants
                </button>
              </span>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

// --- Activité récente ---------------------------------------------------------------

const ICONES_STATUT: Record<EvenementFinday["statut"], { icone: typeof Info; classe: string; libelle: string }> = {
  ok: { icone: CircleCheck, classe: "text-primaire", libelle: "Réussi" },
  attente: { icone: Clock, classe: "text-attention", libelle: "En attente" },
  erreur: { icone: TriangleAlert, classe: "text-danger", libelle: "Erreur" },
  info: { icone: Info, classe: "text-texte-3", libelle: "Information" },
};

const ICONES_TYPE: Record<EvenementFinday["type"], typeof Info> = {
  commande: Send,
  synchronisation: RefreshCw,
  plantage: Bug,
  publication: History,
  annonce: Megaphone,
  reglages: SlidersHorizontal,
  appareil: Smartphone,
};

function SectionActivite({ periode, onOuvrirCompte }: { periode: PeriodeFinday; onOuvrirCompte: (id: string) => void }) {
  const { donnees, erreur } = useChargement(() => api.admin.finday.activite(periode), `finday-activite-${periode}`);
  const [tout, setTout] = useState(false);
  const evenements = donnees?.evenements;
  const visibles = evenements && !tout ? evenements.slice(0, 15) : evenements;
  const erreurs = evenements?.filter((e) => e.statut === "erreur").length ?? 0;
  return (
    <section className="animate-rise stagger-4">
      <Titre
        icone={Activity}
        detail={`Synchronisations, commandes du web, appareils connectés, publications, plantages et réglages sur ${LIBELLES_PERIODE[periode]}. Aucun contenu : seulement des dates et des états.`}
      >
        Activité récente
        {erreurs > 0 && (
          <Pastille ton="danger">
            {nombre(erreurs)} {erreurs > 1 ? "erreurs" : "erreur"}
          </Pastille>
        )}
      </Titre>
      {erreur ? (
        <p className="text-sm text-danger">{erreur}</p>
      ) : !visibles || !evenements ? (
        <Attente />
      ) : evenements.length === 0 ? (
        <p className="py-3 text-[14px] text-texte-2">Aucune activité sur cette période.</p>
      ) : (
        <>
          <ul className="max-w-4xl border-t border-bordure">
            {visibles.map((e, i) => {
              const statut = ICONES_STATUT[e.statut];
              const IconeType = ICONES_TYPE[e.type];
              const contenu = (
                <>
                  <IconeType size={16} className="mt-0.5 shrink-0 text-texte-3" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] text-texte">{e.titre}</span>
                    {e.detail && <span className="mt-0.5 block truncate text-[12.5px] text-texte-3">{e.detail}</span>}
                  </span>
                  <span className={clsx("flex shrink-0 items-center gap-1.5 text-[12.5px]", statut.classe)}>
                    <statut.icone size={14} aria-hidden="true" />
                    <span className="sr-only">{statut.libelle}</span>
                  </span>
                  <span className="w-32 shrink-0 text-right text-[12.5px] text-texte-2 tabular-nums">{dateHeure(e.le)}</span>
                </>
              );
              const ligne = "flex w-full items-start gap-3 px-1 py-2.5 text-left";
              return (
                <li key={`${e.type}-${e.le}-${i}`} className={clsx("animate-fade border-b border-bordure", i < 6 && `stagger-${i + 1}`)}>
                  {e.compteId ? (
                    <button type="button" onClick={() => onOuvrirCompte(e.compteId!)} className={clsx(ligne, "transition-colors hover:bg-survol")}>
                      {contenu}
                    </button>
                  ) : (
                    <div className={ligne}>{contenu}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {evenements.length > 15 && (
            <button type="button" onClick={() => setTout((v) => !v)} className="mt-2 inline-flex min-h-9 items-center gap-1 text-[13px] text-texte-2 hover:text-texte">
              {tout ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
              {tout ? "Afficher moins" : `Afficher les ${nombre(evenements.length)} événements`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// --- Annonces -----------------------------------------------------------------------

function SectionAnnonces() {
  const { donnees, erreur, recharger } = useChargement(() => api.admin.finday.annonces(), "finday-annonces");
  const [retrait, setRetrait] = useState<AnnonceFindayAdmin | null>(null);

  return (
    <section className="animate-rise stagger-1">
      <Titre icone={Megaphone} detail="Messages affichés par l'agent Finday. Sans cible, l'annonce est pour tous les comptes ; elle reste visible 90 jours.">
        Annonces
      </Titre>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <FormulaireAnnonce onPubliee={recharger} />
        <div className="min-w-0">
          {erreur ? (
            <p className="text-sm text-danger">{erreur}</p>
          ) : !donnees ? (
            <Attente />
          ) : donnees.annonces.length === 0 ? (
            <p className="animate-fade py-6 text-sm text-texte-2">Aucune annonce publiée.</p>
          ) : (
            <ol className="border-t border-bordure">
              {donnees.annonces.map((a, i) => (
                <LigneAnnonce key={a.id} annonce={a} onRetirer={() => setRetrait(a)} className={i < 6 ? `animate-fade stagger-${i + 1}` : undefined} />
              ))}
            </ol>
          )}
        </div>
      </div>
      <Apparition>
        {retrait && (
          <DialogueAction
            titre="Retirer cette annonce ?"
            confirmer="Retirer"
            danger
            explication={
              <>
                <p className="line-clamp-3 border-l-2 border-bordure pl-3 text-texte">{retrait.texte.fr}</p>
                <p className="mt-3">L'agent Finday ne l'affichera plus. L'action est inscrite au journal.</p>
              </>
            }
            onAgir={async () => {
              await api.admin.finday.retirerAnnonce(retrait.id);
              recharger();
            }}
            onFermer={() => setRetrait(null)}
          />
        )}
      </Apparition>
    </section>
  );
}

function LigneAnnonce({ annonce: a, onRetirer, className }: { annonce: AnnonceFindayAdmin; onRetirer: () => void; className?: string }) {
  const retiree = a.retireeLe !== null;
  const versions = [a.versionMin !== undefined && `à partir de ${a.versionMin}`, a.versionMax !== undefined && `jusqu'à ${a.versionMax}`].filter(Boolean).join(", ");
  return (
    <li className={clsx("flex gap-4 border-b border-bordure px-1 py-3.5", className)}>
      <div className="min-w-0 flex-1">
        <p className={clsx("text-[14.5px] leading-snug break-words", retiree ? "text-texte-2 line-through" : "text-texte")}>{a.texte.fr}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <Pastille ton={a.cible ? "accent" : "neutre"}>{a.cible ? `Compte : ${a.cible.nom}` : "Tous les comptes"}</Pastille>
          {retiree && <Pastille ton="danger">Retirée {dateHeure(a.retireeLe!)}</Pastille>}
          {versions && <Pastille>Versions {versions}</Pastille>}
          {a.lien && (
            <a href={a.lien} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-[12.5px] text-primaire-texte hover:underline">
              <Link2 size={12} aria-hidden="true" /> Lien
            </a>
          )}
        </div>
        <p className="mt-1.5 text-[12.5px] text-texte-3">
          {dateHeure(a.date)}
          {a.auteurNom && ` par ${a.auteurNom}`}
          {(a.texte.en || a.texte.mg) && ` · aussi en ${[a.texte.en && "anglais", a.texte.mg && "malgache"].filter(Boolean).join(" et ")}`}
        </p>
      </div>
      {!retiree && (
        <button
          type="button"
          onClick={onRetirer}
          aria-label="Retirer l'annonce"
          title="Retirer"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-texte-2 transition-colors hover:bg-danger-doux hover:text-danger"
        >
          <Trash2 size={18} />
        </button>
      )}
    </li>
  );
}

const CHAMP = "w-full rounded-lg bg-champ px-3 py-2.5 text-[14px] text-texte outline-none placeholder:text-texte-3 focus:ring-2 focus:ring-primaire";

function Etiquette({ texte, facultatif, children }: { texte: string; facultatif?: boolean; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-texte-2">
        {texte}
        {facultatif && <span className="text-texte-3"> (facultatif)</span>}
      </span>
      {children}
    </label>
  );
}

const entierOuNul = (texte: string) => (texte.trim() === "" ? undefined : Number(texte));

function FormulaireAnnonce({ onPubliee }: { onPubliee: () => void }) {
  const [fr, setFr] = useState("");
  const [en, setEn] = useState("");
  const [mg, setMg] = useState("");
  const [lien, setLien] = useState("");
  const [cible, setCible] = useState("");
  const [versionMin, setVersionMin] = useState("");
  const [versionMax, setVersionMax] = useState("");
  const [notifier, setNotifier] = useState(true);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [aReconnecter, setAReconnecter] = useState(false);
  const [publiee, setPubliee] = useState(false);

  async function envoyer(e: FormEvent) {
    e.preventDefault();
    if (aReconnecter) return reconnecter();
    setPubliee(false);
    const texte = { fr: fr.trim(), ...(en.trim() ? { en: en.trim() } : {}), ...(mg.trim() ? { mg: mg.trim() } : {}) };
    const min = entierOuNul(versionMin);
    const max = entierOuNul(versionMax);
    const brouillon: NouvelleAnnonceFinday = {
      texte,
      ...(lien.trim() ? { lien: lien.trim() } : {}),
      ...(cible.trim() ? { cible: cible.trim() } : {}),
      ...(min !== undefined ? { versionMin: min } : {}),
      ...(max !== undefined ? { versionMax: max } : {}),
      notifier,
    };
    if (!texte.fr) return setErreur("Le texte en français est obligatoire.");
    if (min !== undefined && max !== undefined && min > max) return setErreur("La version minimale dépasse la version maximale.");
    const verifie = schemaNouvelleAnnonceFinday.safeParse(brouillon);
    if (!verifie.success) {
      const champ = verifie.error.issues[0]?.path[0];
      return setErreur(
        champ === "lien"
          ? "Le lien doit être une adresse https valide."
          : champ === "versionMin" || champ === "versionMax"
            ? "Les versions sont des nombres entiers positifs."
            : "L'annonce n'est pas valide : vérifiez les champs (1 000 caractères au plus par texte).",
      );
    }
    setEnCours(true);
    setErreur(null);
    try {
      await api.admin.finday.creerAnnonce(verifie.data);
      setFr("");
      setEn("");
      setMg("");
      setLien("");
      setCible("");
      setVersionMin("");
      setVersionMax("");
      setPubliee(true);
      onPubliee();
    } catch (err) {
      setAReconnecter(reconnexionRequise(err));
      setErreur(messageErreur(err, "L'annonce n'a pas pu être publiée."));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <form onSubmit={(e) => void envoyer(e)} className="min-w-0 space-y-4" noValidate>
      <p className="text-[14px] text-texte">Nouvelle annonce</p>
      <Etiquette texte="Texte en français">
        <textarea value={fr} onChange={(e) => setFr(e.target.value)} rows={3} maxLength={1000} required className={clsx(CHAMP, "resize-none")} />
      </Etiquette>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        <Etiquette texte="Texte en anglais" facultatif>
          <textarea value={en} onChange={(e) => setEn(e.target.value)} rows={2} maxLength={1000} className={clsx(CHAMP, "resize-none")} />
        </Etiquette>
        <Etiquette texte="Texte en malgache" facultatif>
          <textarea value={mg} onChange={(e) => setMg(e.target.value)} rows={2} maxLength={1000} className={clsx(CHAMP, "resize-none")} />
        </Etiquette>
      </div>
      <Etiquette texte="Lien" facultatif>
        <input value={lien} onChange={(e) => setLien(e.target.value)} type="url" inputMode="url" placeholder="https://" maxLength={500} className={CHAMP} />
      </Etiquette>
      <Etiquette texte="Compte ciblé, par identifiant" facultatif>
        <input value={cible} onChange={(e) => setCible(e.target.value)} placeholder="Vide : tous les comptes" maxLength={64} spellCheck={false} autoComplete="off" className={clsx(CHAMP, "font-mono text-[13px]")} />
      </Etiquette>
      <div className="grid grid-cols-2 gap-4">
        <Etiquette texte="Version minimale" facultatif>
          <input value={versionMin} onChange={(e) => setVersionMin(e.target.value)} inputMode="numeric" pattern="[0-9]*" placeholder="Code" className={CHAMP} />
        </Etiquette>
        <Etiquette texte="Version maximale" facultatif>
          <input value={versionMax} onChange={(e) => setVersionMax(e.target.value)} inputMode="numeric" pattern="[0-9]*" placeholder="Code" className={CHAMP} />
        </Etiquette>
      </div>
      <Case coche={notifier} onChange={setNotifier} className="text-[14px] text-texte">
        <span className="flex items-center gap-2">
          <Bell size={16} className="text-texte-2" aria-hidden="true" /> Notifier maintenant
        </span>
      </Case>
      {erreur && (
        <p role="alert" className="animate-fade text-[13px] text-danger">
          {erreur}
        </p>
      )}
      {publiee && (
        <p role="status" className="animate-fade text-[13px] text-texte-2">
          Annonce publiée.
        </p>
      )}
      <button
        type="submit"
        disabled={enCours}
        className="inline-flex items-center gap-2 rounded-full bg-primaire px-5 py-2 text-sm font-medium text-sur-primaire transition-colors hover:bg-primaire-fort disabled:opacity-60"
      >
        {enCours ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
        {aReconnecter ? "Se reconnecter" : "Publier"}
      </button>
    </form>
  );
}

// --- Versions et réglages ---------------------------------------------------------------

function SectionReglages() {
  const versions = useChargement(() => api.admin.finday.versions(), "finday-versions");
  const config = useChargement(() => api.finday.config(), "finday-config");
  const erreur = versions.erreur ?? config.erreur;

  return (
    <section className="animate-rise stagger-2">
      <Titre icone={Smartphone} detail="Ces réglages s'appliquent à tous les appareils Finday au prochain rapport d'appareil.">
        Versions et réglages
      </Titre>
      {erreur ? (
        <p className="text-sm text-danger">{erreur}</p>
      ) : versions.donnees && config.donnees ? (
        <Reglages
          versions={versions.donnees}
          config={config.donnees}
          onConfig={config.setDonnees}
          onVersionMin={(versionMin) => versions.setDonnees((v) => v && { ...v, versionMin })}
        />
      ) : (
        <Attente />
      )}
    </section>
  );
}

function Reglages({
  versions,
  config,
  onConfig,
  onVersionMin,
}: {
  versions: VersionsFinday;
  config: ConfigFinday;
  onConfig: (c: ConfigFinday) => void;
  onVersionMin: (v: number) => void;
}) {
  const [minimum, setMinimum] = useState(String(versions.versionMin));
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [aReconnecter, setAReconnecter] = useState(false);
  const { derniere } = versions;

  async function appliquer(changement: { versionMin?: number; messagerieInternet?: boolean; syncWeb?: boolean }, apres: () => void) {
    if (aReconnecter) return reconnecter();
    setEnCours(true);
    setErreur(null);
    try {
      await api.admin.finday.reglages(changement);
      apres();
    } catch (e) {
      setAReconnecter(reconnexionRequise(e));
      setErreur(messageErreur(e, "Le réglage n'a pas pu être enregistré."));
    } finally {
      setEnCours(false);
    }
  }

  const minimumValide = /^\d{1,9}$/.test(minimum.trim());
  const modifie = minimumValide && Number(minimum) !== versions.versionMin;

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <p className="text-[14px] text-texte">Dernière version publiée</p>
        {derniere ? (
          <div className="mt-1.5">
            <p className="text-[24px] leading-tight font-semibold text-texte tabular-nums">
              {derniere.versionName} <span className="text-[14px] font-normal text-texte-3">code {derniere.versionCode}</span>
            </p>
            {derniere.notes && <p className="mt-2 max-w-xl text-[13.5px] leading-relaxed whitespace-pre-line text-texte-2">{derniere.notes}</p>}
          </div>
        ) : (
          <p className="mt-1.5 text-sm text-texte-2">Le serveur n'a pas pu lire la dernière version publiée.</p>
        )}
      </div>

      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (modifie) void appliquer({ versionMin: Number(minimum) }, () => onVersionMin(Number(minimum)));
        }}
      >
        <Etiquette texte="Version minimale, par code">
          <input value={minimum} onChange={(e) => setMinimum(e.target.value)} inputMode="numeric" pattern="[0-9]*" className={clsx(CHAMP, "w-40 tabular-nums")} />
        </Etiquette>
        <button
          type="submit"
          disabled={!modifie || enCours}
          className="rounded-full bg-primaire px-5 py-2 text-sm font-medium text-sur-primaire transition-colors hover:bg-primaire-fort disabled:opacity-40"
        >
          Enregistrer
        </button>
        <p className="basis-full text-[12.5px] text-texte-3">En dessous de ce code, l'agent Finday indique qu'une mise à jour est requise. 0 : aucune exigence.</p>
      </form>

      <ul className="border-t border-bordure">
        <LigneInterrupteur
          titre="Messagerie Internet"
          detail="Désactivée, Finday envoie ses messages par SMS au lieu de passer par UniChat."
          actif={config.messagerieInternet}
          desactive={enCours}
          onChange={(v) => void appliquer({ messagerieInternet: v }, () => onConfig({ ...config, messagerieInternet: v }))}
        />
        <LigneInterrupteur
          titre="Synchronisation web"
          detail="Désactivée, plus aucun appareil ne dépose de données et le web ne peut plus envoyer de SMS."
          actif={config.syncWeb}
          desactive={enCours}
          onChange={(v) => void appliquer({ syncWeb: v }, () => onConfig({ ...config, syncWeb: v }))}
        />
      </ul>
      {erreur && (
        <p role="alert" className="animate-fade text-[13px] text-danger">
          {erreur}
          {aReconnecter && (
            <>
              {" "}
              <button type="button" onClick={() => void reconnecter()} className="font-medium text-primaire-texte hover:underline">
                Se reconnecter
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function LigneInterrupteur({ titre, detail, actif, desactive, onChange }: { titre: string; detail: string; actif: boolean; desactive: boolean; onChange: (v: boolean) => void }) {
  return (
    <li className="flex items-center gap-5 border-b border-bordure py-4">
      <div className="min-w-0 flex-1">
        <p className="text-[14.5px] text-texte">{titre}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-texte-2">{detail}</p>
      </div>
      <Interrupteur actif={actif} onChange={onChange} libelle={titre} desactive={desactive} />
    </li>
  );
}

// --- Plantages ----------------------------------------------------------------------------

/**
 * Rapports de plantage facultatifs et anonymes (docs/FINDAY.md §11), regroupés
 * par empreinte de trace : un même bogue vu cent fois est une ligne, pas cent.
 */
function SectionPlantages() {
  const { donnees, erreur } = useChargement(() => api.admin.finday.plantages(), "finday-plantages");
  const groupes = donnees?.groupes;
  return (
    <section className="animate-rise stagger-2">
      <Titre icone={Bug} detail="Plantages des 7 derniers jours, envoyés par les téléphones qui ont activé les rapports. Aucun compte, aucun numéro : seulement la pile d'appels.">
        Plantages
      </Titre>
      {erreur ? (
        <p className="text-sm text-danger">{erreur}</p>
      ) : !groupes ? (
        <Attente />
      ) : groupes.length === 0 ? (
        <p className="animate-fade py-3 text-[14px] text-texte-2">Aucun plantage signalé cette semaine.</p>
      ) : (
        <ul className="border-t border-bordure">
          {groupes.map((g, i) => (
            <LignePlantage key={g.empreinte} groupe={g} className={i < 6 ? `animate-fade stagger-${i + 1}` : "animate-fade"} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LignePlantage({ groupe: g, className }: { groupe: GroupePlantageFinday; className?: string }) {
  const [ouvert, setOuvert] = useState(false);
  // Première ligne de la pile : le nom de l'exception, le plus parlant pour reconnaître un bogue.
  const titre = g.trace.split("\n", 1)[0] || "Plantage sans titre";
  return (
    <li className={clsx("border-b border-bordure", className)}>
      <button
        type="button"
        onClick={() => setOuvert((o) => !o)}
        aria-expanded={ouvert}
        className="flex w-full items-center gap-4 px-1 py-3 text-left transition-colors hover:bg-survol"
      >
        <span className="w-14 shrink-0 text-[20px] leading-tight font-semibold text-texte tabular-nums">{nombre(g.nombre)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[13px] text-texte">{titre}</span>
          <span className="mt-0.5 block text-[12.5px] text-texte-3">
            {[`dernier ${dateHeure(g.dernier)}`, `versions ${g.versions.join(", ")}`, g.appareils.join(", ")].join(" · ")}
          </span>
        </span>
        {ouvert ? <ChevronUp size={18} className="shrink-0 text-texte-2" aria-hidden="true" /> : <ChevronDown size={18} className="shrink-0 text-texte-2" aria-hidden="true" />}
      </button>
      {ouvert && <pre className="animate-fade mb-3 max-h-96 overflow-auto rounded-lg bg-champ p-3 font-mono text-[12px] leading-relaxed whitespace-pre text-texte">{g.trace}</pre>}
    </li>
  );
}
