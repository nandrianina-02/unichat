import clsx from "clsx";

/**
 * Bulle de l'icône de Finday, F découpé : le fond de la page apparaît à
 * travers. Même géométrie que ic_launcher_foreground.xml de l'application
 * Android (repère 108, bulle entre 32 et 76).
 */
export function LogoFinday({ className, plein = true }: { className?: string; plein?: boolean }) {
  return (
    <svg viewBox="30 30 48 51" aria-hidden="true" className={clsx(plein ? "text-primaire" : "text-texte-3", className)}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M44,32L64,32A12,12 0,0 1,76 44L76,58A12,12 0,0 1,64 70L47,70L36,79L38,68.2A12,12 0,0 1,32 58L32,44A12,12 0,0 1,44 32Z M46,40L63,40L63,45.5L52,45.5L52,49L60,49L60,54.5L52,54.5L52,62L46,62Z"
      />
    </svg>
  );
}

/** Écran d'attente de la page : même rendu que celui de finday.html, pour que le passage de l'un à l'autre ne se voie pas. */
export function ChargementFinday() {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-fond">
      <div className="flex w-72 flex-col items-center">
        <LogoFinday plein={false} className="size-16" />
        <div className="mt-12 h-1 w-full overflow-hidden rounded-full bg-bordure">
          <div className="barre-chargement h-full rounded-full bg-primaire" />
        </div>
        <p className="mt-6 text-[17px] text-texte">Finday</p>
      </div>
    </div>
  );
}
