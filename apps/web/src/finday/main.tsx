import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { FournisseurCompte } from "../lib/compte";
import "../styles.css";
// Après styles.css : à spécificité égale, la dernière feuille l'emporte.
import "./finday.css";
import { PageFinday } from "./PageFinday";

// Ni service worker, ni lien de contact, ni contrôle de version : ces mécanismes
// sont ceux de l'application UniChat, dont cette page est indépendante.
createRoot(document.getElementById("racine")!).render(
  <StrictMode>
    <FournisseurCompte>
      <PageFinday />
    </FournisseurCompte>
  </StrictMode>,
);
