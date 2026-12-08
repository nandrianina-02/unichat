import { ArrowLeft, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CONNEXION_QR } from "@unichat/shared";
import { ErreurApi, api } from "../lib/api";
import { useCompte } from "../lib/compte";
import { noterApprobation, oublierConnexionFinday, ouvrirConnexionFinday } from "../lib/connexion-finday";
import { CodeQr } from "./CodeQr";

const pause = (ms: number) => new Promise<void>((resoudre) => setTimeout(resoudre, ms));

/**
 * Connexion par Finday : un QR code que le téléphone lit et approuve. Le
 * code est renouvelé tant que personne ne le lit (deux minutes de validité),
 * et sondé toutes les deux secondes. Une fois approuvé, le cookie de session
 * est posé par la réponse du sondage ; le compte se recharge, et
 * l'application poursuit la liaison des clés (voir lib/connexion-finday.ts).
 */
interface Props {
  /** Absent sur la page « Finday web », où cette connexion est la seule. */
  onRetour?: () => void;
  /** Page à recharger si le profil n'a pas pu être relu après l'approbation : celle d'où la connexion est partie. */
  adresseRetour?: string;
  /** Explication sous le code, quand celle d'UniChat ne convient pas. */
  consigne?: ReactNode;
}

export function ConnexionFinday({ onRetour, adresseRetour = "/", consigne }: Props) {
  const { remplacer } = useCompte();
  const [texte, setTexte] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [approuvee, setApprouvee] = useState(false);
  const [essai, setEssai] = useState(0);
  // Lu à l'approbation seulement : changer de fonction ne doit pas relancer le sondage.
  const remplacerCompte = useRef(remplacer);
  remplacerCompte.current = remplacer;

  useEffect(() => {
    let actif = true;
    let reussie = false;

    async function boucle() {
      while (actif) {
        let code;
        try {
          code = await ouvrirConnexionFinday();
        } catch (e) {
          if (actif) setErreur(e instanceof ErreurApi ? e.message : "Le code n'a pas pu être affiché. Réessayez.");
          return;
        }
        if (!actif) return;
        setTexte(code.texte);

        // Sondage de ce code, jusqu'à son approbation ou son expiration.
        while (actif && Date.now() < code.expireLe + CONNEXION_QR.sondage) {
          await pause(CONNEXION_QR.sondage);
          if (!actif) return;
          try {
            const { etat } = await api.sonderConnexionQr(code.canal, code.sondage);
            if (etat === "approuvee") {
              reussie = true;
              setApprouvee(true);
              noterApprobation();
              remplacerCompte.current(await api.moi());
              return;
            }
            if (etat !== "attente") break;
          } catch (e) {
            // Réseau coupé ou limite atteinte : on réessaie au prochain tour. Code inconnu : on en demande un autre.
            if (e instanceof ErreurApi && e.statut === 404) break;
          }
        }
      }
    }

    void boucle().catch((e) => {
      // Approuvée, mais le profil n'a pas pu être relu : la session existe, un rechargement suffit.
      if (actif && reussie) window.location.assign(adresseRetour);
      else if (actif) setErreur(e instanceof ErreurApi ? e.message : "La connexion a échoué. Réessayez.");
    });
    return () => {
      actif = false;
      // Abandon avant l'approbation : rien à reprendre dans l'application.
      if (!reussie) oublierConnexionFinday();
    };
  }, [essai]);

  return (
    <div className="w-full max-w-xs">
      {onRetour && (
        <button type="button" onClick={onRetour} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-texte-2 hover:text-texte">
          <ArrowLeft size={16} /> Autres façons de se connecter
        </button>
      )}

      {erreur ? (
        <div className="animate-fade flex flex-col items-start gap-3">
          <p role="alert" className="flex items-start gap-2 text-sm leading-relaxed text-texte">
            <TriangleAlert size={18} className="mt-0.5 shrink-0 text-danger" /> {erreur}
          </p>
          <button
            type="button"
            onClick={() => {
              setErreur(null);
              setTexte(null);
              setEssai((n) => n + 1);
            }}
            className="rounded-full bg-primaire px-5 py-2 text-sm font-medium text-sur-primaire transition-colors hover:bg-primaire-fort"
          >
            Afficher un nouveau code
          </button>
        </div>
      ) : approuvee ? (
        <p role="status" className="animate-fade flex items-center gap-3 py-10 text-sm text-texte-2">
          <LoaderCircle size={20} className="shrink-0 animate-spin text-primaire" /> Connexion approuvée. Ouverture de votre compte…
        </p>
      ) : (
        <div className="animate-fade">
          {texte ? (
            <div className="w-fit rounded-lg p-3 ring-1 ring-bordure">
              <CodeQr texte={texte} libelle="Code de connexion par Finday" taille={216} />
            </div>
          ) : (
            <p className="flex h-[240px] w-[240px] items-center justify-center text-texte-2">
              <LoaderCircle size={22} className="animate-spin" />
            </p>
          )}
          <p className="mt-4 text-sm leading-relaxed text-texte-2">
            {consigne ?? (
              <>
                Dans Finday : <span className="text-texte">Paramètres, Messagerie Internet, Relier un navigateur</span>, puis visez ce code.
              </>
            )}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-texte-3">Le code se renouvelle de lui-même. Ce navigateur recevra vos clés et vos messages après votre confirmation sur le téléphone.</p>
        </div>
      )}
    </div>
  );
}
