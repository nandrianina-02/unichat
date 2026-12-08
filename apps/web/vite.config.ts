import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * version.json : le script d'entrée de cette construction. L'application
 * ouverte le compare au sien pour savoir qu'une nouvelle version est en
 * ligne (src/lib/version.ts).
 */
function version(): Plugin {
  return {
    name: "unichat-version",
    apply: "build",
    generateBundle(_, fichiers) {
      const entree = Object.values(fichiers).find((f) => f.type === "chunk" && f.isEntry && f.name === "application");
      if (entree) this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ script: `/${entree.fileName}` }) });
    },
  };
}

/** En développement, /finday doit ouvrir finday.html comme le fait Cloudflare en production. */
function adresseFinday(): Plugin {
  return {
    name: "finday-adresse",
    apply: "serve",
    configureServer(serveur) {
      serveur.middlewares.use((req, _res, suite) => {
        if (req.url === "/finday" || req.url?.startsWith("/finday?")) req.url = req.url.replace("/finday", "/finday.html");
        suite();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), version(), adresseFinday()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      // Pages publiques en HTML statique : lisibles sans JavaScript, par les
      // visiteurs comme par Google, qui les exige pour publier la connexion.
      // Chemins relatifs au dossier de l'application web.
      input: {
        application: "index.html",
        confidentialite: "confidentialite.html",
        conditions: "conditions.html",
        // « Finday web » : page à part, servie à /finday (voir finday.html).
        finday: "finday.html",
      },
    },
  },
});
