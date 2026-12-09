import { ALERTE_ECRITURES_JOUR_FINDAY, schemaNouvelleAnnonceFinday, type AnnonceFindayAdmin, type ConfigFinday, type GroupePlantageFinday, type NouvelleAnnonceFinday, type TableauFinday, type VersionsFinday } from "@unichat/shared";
import clsx from "clsx";
import { Bell, Bug, ChevronDown, ChevronUp, Database, Link2, LoaderCircle, Megaphone, MonitorSmartphone, Send, Smartphone, Trash2, TriangleAlert, UsersRound } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Case } from "../../composants/Case";
import { Interrupteur } from "../../composants/Interrupteur";
import { api } from "../../lib/api";
import { tailleFichier } from "../../lib/format";
import { reconnecter, reconnexionRequise } from "../../lib/reconnexion";
import { Attente, DialogueAction, Pastille, dateHeure, messageErreur, nombre, useChargement } from "./outils";
import { Apparition } from "../../composants/Apparition";

/**
 * Espace Finday de l'administration (docs/FINDAY.md §6) : chiffres du service,
 * annonces de l'agent Finday, version minimale et interrupteurs à distance.
 * Le serveur ne voit aucun contenu de SMS ni d'appel : ces chiffres sont des
 * décomptes de blocs chiffrés, jamais leur contenu.
 */
export function Finday({ onOuvrirCompte }: { onOuvrirCompte: (id: string) => void }) {
  return (
    <div className="space-y-12 pb-12">
      <SectionTableau />
      <SectionUtilisateurs onOuvrirCompte={onOuvrirCompte} />
      <SectionAppareils onOuvrirCompte={onOuvrirCompte} />
      <SectionAnnonces />
      <SectionPlantages />
      <SectionReglages />
    </div>
  );
}

function Titre({ icone: Icone, children, detail }: { icone: typeof Smartphone; children: ReactNode; detail?: string }) {
  return (
    <div className="mb-4">
      <h2 className="flex items-center gap-2.5 text-[17px] text-texte">
        <Icone size={19} className="text-primaire" aria-hidden="true" /> {children}
      </h2>
      {detail && <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-texte-2">{detail}</p>}
    </div>
  );
}

// --- Tableau -----------------------------------------------------------------------

function SectionTableau() {
  const { donnees, erreur } = useChargement(() => api.admin.finday.tableau(), "finday-tableau");
  return (
    <section className="animate-rise">
      <Titre icone={Smartphone} detail="Appareils Finday qui se sont signalés dans les 30 derniers jours, et état de la synchronisation chiffrée.">
        Tableau de bord
      </Titre>
      {erreur ? <p className="text-sm text-danger">{erreur}</p> : donnees ? <Chiffres t={donnees} /> : <Attente />}
    </section>
  );
}

function SectionUtilisateurs({ onOuvrirCompte }: { onOuvrirCompte: (id: string) => void }) {
  const { donnees, erreur } = useChargement(() => api.admin.finday.utilisateurs(), "finday-utilisateurs");
  const liste = donnees?.utilisateurs;
  return (
    <section className="animate-rise stagger-1">
      <Titre icone={UsersRound} detail="Comptes dont un téléphone utilise Finday. « Version inconnue » : installée avant le rapport de version, elle se signale dès sa mise à jour.">
        Utilisateurs
      </Titre>
      {erreur ? (
        <p className="text-sm text-danger">{erreur}</p>
      ) : !liste ? (
        <Attente />
      ) : liste.length === 0 ? (
        <p className="py-3 text-[14px] text-texte-2">Aucun téléphone Finday ne s'est encore signalé.</p>
      ) : (
        <ul className="border-t border-bordure">
          {liste.map((u, i) => (
            <li key={u.id} className={clsx("animate-fade border-b border-bordure", i < 6 && `stagger-${i + 1}`)}>
              <button type="button" onClick={() => onOuvrirCompte(u.id)} className="flex w-full items-center gap-4 px-1 py-3 text-left transition-colors hover:bg-survol">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] text-texte">
                    {u.nom}
                    {u.pseudo && <span className="text-texte-2"> @{u.pseudo}</span>}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-texte-3">
                    {[u.telephone, `vu ${dateHeure(u.vuLe)}`, u.appareils > 1 && `${u.appareils} appareils`].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  {u.syncWeb && <Pastille ton="accent">Web</Pastille>}
                  <Pastille>{u.versionNom ?? (u.versionCode !== null ? String(u.versionCode) : "Version inconnue")}</Pastille>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --- Appareils ---------------------------------------------------------------------

function SectionAppareils({ onOuvrirCompte }: { onOuvrirCompte: (id: string) => void }) {
  const { donnees, erreur } = useChargement(() => api.admin.finday.appareils(), "finday-appareils");
  const [marque, setMarque] = useState<string | null>(null);
  const liste = donnees?.appareils;
  // Décompte par marque, la plus répandue d'abord : il sert aussi de filtre.
  const marques = liste
    ? [...liste.reduce((m, a) => m.set(a.marque, (m.get(a.marque) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    : [];
  const visibles = liste?.filter((a) => marque === null || a.marque === marque);
  return (
    <section className="animate-rise stagger-2">
      <Titre
        icone={MonitorSmartphone}
        detail="Téléphones où Finday est connectée à un compte, avec le nom déclaré par le téléphone. Un téléphone qui utilise Finday sans compte Internet ne contacte jamais le serveur et n'apparaît pas ici."
      >
        Appareils{liste ? ` (${nombre(liste.length)})` : ""}
      </Titre>
      {erreur ? (
        <p className="text-sm text-danger">{erreur}</p>
      ) : !liste || !visibles ? (
        <Attente />
      ) : liste.length === 0 ? (
        <p className="py-3 text-[14px] text-texte-2">Aucun téléphone Finday connecté à un compte.</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]" role="group" aria-label="Filtrer par marque">
            <BoutonMarque actif={marque === null} onClick={() => setMarque(null)}>
              Toutes
            </BoutonMarque>
            {marques.map(([m, n]) => (
              <BoutonMarque key={m} actif={marque === m} onClick={() => setMarque(marque === m ? null : m)}>
                {m} <span className="text-texte-3">{n}</span>
              </BoutonMarque>
            ))}
          </div>
          <ul className="border-t border-bordure">
            {visibles.map((a, i) => (
              <li key={a.id} className={clsx("animate-fade border-b border-bordure", i < 6 && `stagger-${i + 1}`)}>
                <button type="button" onClick={() => onOuvrirCompte(a.utilisateurId)} className="flex w-full items-center gap-4 px-1 py-3 text-left transition-colors hover:bg-survol">
                  <Smartphone size={18} className="shrink-0 text-texte-3" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] text-texte">
                      {a.marque}
                      {a.modele && <span className="text-texte-2"> {a.modele}</span>}
                    </p>
                    <p className="mt-0.5 truncate text-[12.5px] text-texte-3">
                      {[
                        a.pseudo ? `${a.nom} @${a.pseudo}` : a.nom,
                        a.numeros.length > 0 ? a.numeros.join(", ") : "sans numéro",
                        `vu ${dateHeure(a.vuLe)}`,
                      ].join(" · ")}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    {a.syncWeb && <Pastille ton="accent">Web</Pastille>}
                    {!a.notifications && <Pastille ton="danger">Sans réveil</Pastille>}
                    <Pastille>{a.versionNom ?? (a.versionCode !== null ? String(a.versionCode) : "Version inconnue")}</Pastille>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function BoutonMarque({ actif, onClick, children }: { actif: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={actif}
      className={clsx("border-b py-0.5 transition-colors", actif ? "border-primaire text-texte" : "border-transparent text-texte-2 hover:text-texte")}
    >
      {children}
    </button>
  );
}

function Chiffres({ t }: { t: TableauFinday }) {
  const c = t.commandes7j;
  const totalCommandes = c.attente + c.faite + c.echec + c.expiree;
  const tuiles: { libelle: string; valeur: string; detail?: string }[] = [
    { libelle: "Appareils actifs, 30 jours", valeur: nombre(t.appareilsActifs) },
    { libelle: "Comptes", valeur: nombre(t.comptes), detail: "avec au moins un appareil actif" },
    { libelle: "Comptes synchronisés", valeur: nombre(t.comptesSyncWeb), detail: "synchronisation web activée" },
    { libelle: "Blocs stockés", valeur: nombre(t.blocs), detail: tailleFichier(t.octets) },
    {
      libelle: "Commandes, 7 jours",
      valeur: nombre(totalCommandes),
      detail: `${nombre(c.faite)} faites, ${nombre(c.echec)} en échec, ${nombre(c.attente)} en attente, ${nombre(c.expiree)} expirées`,
    },
  ];
  const plusGrand = Math.max(1, ...t.versions.map((v) => v.nombre));
  const q = t.quotas;

  return (
    <div className="space-y-8">
      <Quotas q={q} octets={t.octets} />
      <div className="grid grid-cols-2 border-t border-l border-bordure md:grid-cols-5">
        {tuiles.map((tuile) => (
          <div key={tuile.libelle} className="border-r border-b border-bordure px-4 py-4">
            <p className="text-[12.5px] text-texte-2">{tuile.libelle}</p>
            <p className="mt-1.5 text-[24px] leading-tight font-semibold text-texte tabular-nums">{tuile.valeur}</p>
            {tuile.detail && <p className="mt-0.5 text-[12px] leading-snug text-texte-3">{tuile.detail}</p>}
          </div>
        ))}
      </div>

      <div className="max-w-xl">
        <p className="text-[14px] text-texte">Versions installées</p>
        {t.versions.length === 0 ? (
          <p className="mt-2 text-sm text-texte-2">Aucun appareil ne s'est signalé.</p>
        ) : (
          <ul className="mt-2 border-t border-bordure">
            {t.versions.map((v) => (
              <li key={v.code} className="flex items-center gap-4 border-b border-bordure py-2.5">
                <span className="w-28 shrink-0 text-[14px] text-texte tabular-nums">
                  {v.nom} <span className="text-texte-3">({v.code})</span>
                </span>
                <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-primaire-doux" aria-hidden="true">
                  <span className="block h-full rounded-full bg-primaire" style={{ width: `${Math.max((v.nombre / plusGrand) * 100, 2)}%` }} />
                </span>
                <span className="w-12 shrink-0 text-right text-[13.5px] text-texte-2 tabular-nums">{nombre(v.nombre)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Surveille la part de l'offre gratuite D1 que prend Finday (5 Go et 100 000
 * écritures par jour pour tout le service). Les écritures sont une estimation :
 * le nombre de blocs mis à jour dans les dernières 24 h.
 */
function Quotas({ q, octets }: { q: TableauFinday["quotas"]; octets: number }) {
  const pourcent = Math.round(q.partStockage * 100);
  const alerte = q.alerteStockage || q.alerteEcritures;
  return (
    <div className="animate-rise max-w-3xl">
      <p className="flex items-center gap-2 text-[14px] text-texte">
        <Database size={16} className="text-texte-2" aria-hidden="true" /> Quotas de l'offre gratuite
        {alerte && (
          <Pastille ton="danger">
            <TriangleAlert size={12} className="mr-1 inline" aria-hidden="true" />
            Seuil dépassé
          </Pastille>
        )}
      </p>
      <div className="mt-3 grid gap-6 md:grid-cols-2">
        <div role={q.alerteStockage ? "alert" : undefined}>
          <p className="flex items-baseline justify-between text-[13px] text-texte-2">
            <span>Stockage</span>
            <span className={clsx("tabular-nums", q.alerteStockage && "text-danger")}>
              {tailleFichier(octets)} sur {tailleFichier(q.budgetOctets)} ({pourcent} %)
            </span>
          </p>
          <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-primaire-doux" aria-hidden="true">
            <span className={clsx("block h-full rounded-full", q.alerteStockage ? "bg-danger" : "bg-primaire")} style={{ width: `${Math.min(Math.max(pourcent, octets > 0 ? 1 : 0), 100)}%` }} />
          </span>
          <p className="mt-1 text-[12px] text-texte-3">Budget réservé à Finday sur les 5 Go de D1. Alerte au-delà de 80 %.</p>
        </div>
        <div role={q.alerteEcritures ? "alert" : undefined}>
          <p className="flex items-baseline justify-between text-[13px] text-texte-2">
            <span>Écritures estimées, 24 h</span>
            <span className={clsx("tabular-nums", q.alerteEcritures && "text-danger")}>{nombre(q.ecritures24h)} sur 100 000 par jour</span>
          </p>
          <p className="mt-1.5 text-[12px] text-texte-3">Blocs mis à jour dans la dernière journée, pour tout le service. Alerte au-delà de {nombre(ALERTE_ECRITURES_JOUR_FINDAY)}.</p>
        </div>
      </div>
      {q.grosComptes.length > 0 && (
        <div className="mt-5">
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
    </div>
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
