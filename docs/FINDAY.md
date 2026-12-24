# Finday dans UniChat

Finday (application Android SMS, appels, contacts : dépôt
https://github.com/nandrianina-02/Finday, code local `c:\dev\finday`) partage
déjà les comptes, les clés et la messagerie Internet d'UniChat. Ce document
fixe le contrat des deux ajouts suivants. Serveur, web et Finday s'y
conforment ; toute divergence se corrige ici d'abord.

1. **Espace Finday de l'administration** : annonces de l'agent Finday,
   statistiques, versions, réglages à distance.
2. **Finday sur le web** : un espace « Finday » de l'application web UniChat
   montre les SMS, l'historique d'appels et les noms des contacts du
   téléphone, et permet d'envoyer un SMS, que le téléphone envoie avec sa SIM.

## 1. Principes

- **Bout en bout.** Le serveur ne lit jamais un SMS, un numéro de
  correspondant, un nom de contact ni un appel. Il garde des blocs chiffrés
  et des métadonnées neutres (type, identifiant de bloc opaque, date de mise
  à jour, taille).
- **Consentement.** La synchronisation est désactivée par défaut dans Finday ;
  l'utilisateur l'active explicitement. La désactiver efface les copies du
  serveur.
- **Offre gratuite.** D1 : 100 000 écritures par jour pour tout le service.
  Un bloc n'est réécrit que si son contenu a changé ; l'envoi initial est
  étalé (au plus 300 blocs par passage). Workers : 10 ms de calcul et
  50 sous-requêtes par requête, d'où l'envoi Firebase par sujet pour les
  annonces à tous.
- **Rien dans les journaux.** Ni texte, ni numéro, ni code.

## 2. Chiffrement

L'identité du compte (`IdentitePrivee`) est la même sur tous ses appareils
reliés (voir `packages/chiffrement/src/identite.ts`, et son portage Kotlin
`com.finday.app.unichat.chiffrement`). On en tire une clé symétrique :

```
cleSync = deriver(identite.echange.secrete, sel = 32 octets nuls, info = "Finday-sync-v1", taille = 32)
```

`deriver` est HKDF-SHA256 (`primitives.ts` ; `Primitives.kt`, mêmes
paramètres). Un appareil qui n'a pas l'identité (chiffrement « à relier ») ne
peut ni lire ni écrire : il doit d'abord être relié par QR code.

Chiffrement d'un bloc et d'une commande : `sceller` (AES-256-GCM, nonce de
12 octets aléatoire placé devant), puis `versBase64` (base64 « URL » sans
remplissage : `A-Z a-z 0-9 - _`).

| Objet | Données associées (`associe`, UTF-8) |
|---|---|
| Bloc | `"Finday-sync:" + type + ":" + bloc` |
| Commande | `"Finday-commande:" + id` |
| Résultat de commande | (aucun contenu chiffré : seulement un état) |

Les données associées lient le contenu à sa place : le serveur ne peut pas
échanger deux blocs sans que le déchiffrement échoue.

## 3. Contenu des blocs (JSON clair, avant chiffrement)

Identifiant de conversation `c` : les 16 premiers caractères hexadécimaux du
HMAC-SHA256, sous `cleConversation = deriver(cleSync, 32 octets nuls,
"Finday-conversation-v1", 32)`, de la liste triée des adresses normalisées
jointes par `,` (numéro malgache sous la forme `+2613XXXXXXXX`, sinon
l'adresse telle quelle, par exemple un expéditeur alphanumérique « Airtel »).
Une empreinte sans clé ne suffirait pas : les numéros malgaches sont assez
peu nombreux pour être tous essayés, et le serveur retrouverait les
correspondants. Seul Finday calcule `c` ; le web le lit dans l'index.

### type `sms`

- Bloc `index` : la liste des conversations.

  ```json
  { "v": 1, "conversations": [
    { "c": "9f2a…", "a": ["+261341234567"], "d": 1733500000000, "p": "Aperçu du dernier message", "n": 2 }
  ] }
  ```
  `d` : date du dernier message (ms) ; `p` : aperçu (120 caractères au plus) ;
  `n` : non lus.

- Bloc `<c>-<AAAAMM>` : les messages d'une conversation pour un mois (heure
  locale du téléphone).

  ```json
  { "v": 1, "c": "9f2a…", "messages": [
    { "id": "s1234", "d": 1733500000000, "b": "r", "t": "Texte", "m": false, "sim": 1 },
    { "id": "s1235", "d": 1733500060000, "b": "e", "t": "Réponse", "sim": 2, "st": "r" }
  ] }
  ```
  `id` : `s` + identifiant SMS du téléphone, ou `m` + identifiant MMS ;
  `b` : `r` reçu, `e` envoyé, `a` en cours d'envoi, `x` échec ;
  `m` : vrai pour un MMS (le web affiche « Pièce jointe, voir sur le
  téléphone » à côté de son texte) ; `sim` : emplacement de la SIM (à partir
  de 1, la même valeur que dans `appareil/sim` et dans les commandes),
  facultatif ;
  `st` : accusé de réception d'un SMS **envoyé** (`b` = `e`) : `r` remis,
  `x` non remis. Absent tant que l'opérateur n'a rien rapporté : le web
  affiche alors « Envoyé ». Jamais présent sur un message reçu ni sur un MMS.
  États affichés par le web sous une bulle envoyée : `a` « En cours
  d'envoi », `e` sans `st` « Envoyé », `e` + `st:"r"` « Remis », `x` « Échec
  d'envoi », `e` + `st:"x"` « Échec de remise ».

Historique envoyé : douze mois au plus, du plus récent au plus ancien.

### type `appels`

- Bloc `<AAAAMM>` :

  ```json
  { "v": 1, "appels": [ { "id": "a99", "n": "+261341234567", "d": 1733500000000, "du": 64, "k": "r" } ] }
  ```
  `k` : `r` reçu, `e` émis, `m` manqué, `x` refusé, `b` bloqué ; `du` en
  secondes. Douze mois au plus.

### type `contacts`

- Blocs `<i>` (0, 1, 2…) de 500 contacts au plus :

  ```json
  { "v": 1, "contacts": [ { "n": "Rakoto", "t": ["+261341234567"] } ] }
  ```
  Le web s'en sert pour remplacer un numéro par un nom. Rien d'autre (pas
  d'adresse ; les photos ont leur type, ci-dessous).

### type `photos`

- Blocs `<i>` (0, 1, 2…) de 30 vignettes au plus, triées par premier numéro :

  ```json
  { "v": 1, "photos": [ { "t": ["+261341234567"], "j": "/9j/4AAQSkZJRg…" } ] }
  ```
  `t` : numéros normalisés du contact (le web rapproche la vignette d'un
  correspondant par n'importe lequel) ; `j` : JPEG en **base64 standard**
  (avec `+` et `/`, pas la variante « URL » des blocs chiffrés), carré de
  96 px, qualité réduite jusqu'à 6 000 octets au plus. Une photo plus lourde
  est laissée de côté. Au plus 300 vignettes par compte (10 blocs de
  250 Kio environ en clair) : au pire 300 × 6 000 octets, deux fois en
  base64, soit environ 3,2 Mio sur les 40 Mio du quota.

  Finday ne relit une photo que si elle a changé (identifiant de photo du
  contact) et le bloc n'est redéposé que si son contenu a changé (empreinte,
  comme tous les blocs). Un contact sans photo n'a pas d'entrée : le web
  affiche l'initiale de son nom, ou un pictogramme pour un numéro seul ou un
  groupe. Un groupe n'a jamais de vignette.

### type `appareil`

- Bloc `sim` : les SIM du téléphone.

  ```json
  { "v": 1, "sims": [
    { "e": 1, "n": "Telma", "t": "+261341234567", "p": true },
    { "e": 2, "n": "Orange" }
  ] }
  ```
  `e` : emplacement, à partir de 1 (valeur du champ `sim` des messages et des
  commandes) ; `n` : opérateur ou nom de la SIM ; `t` : numéro, seulement s'il
  est connu d'Android (souvent vide) ; `p` : SIM par défaut des SMS. La liste
  est vide quand aucune SIM n'est insérée ; le bloc n'est pas publié si
  l'autorisation de lire l'état du téléphone manque. Avec une seule SIM, le
  web ne montre pas de sélecteur.

Taille d'un bloc chiffré : 512 Kio au plus (base64). Au-delà, Finday coupe le
bloc mensuel en `<c>-<AAAAMM>-2`, `-3`…

## 4. Commandes (web vers téléphone)

Contenu clair d'une commande d'envoi :

```json
{ "v": 1, "type": "sms", "a": ["+261341234567"], "t": "Texte du message", "d": 1733500000000, "sim": 2 }
```

`sim` (facultatif) : emplacement de la SIM qui envoie, de 1 à 4, tel que
publié dans `appareil/sim`. Absent : SIM par défaut des SMS du téléphone. Le
web ne l'envoie que si le téléphone a publié plusieurs SIM. Une valeur
présente mais invalide est refusée (`echec`) ; si la SIM demandée n'est plus
dans le téléphone, la commande passe en `echec` plutôt que de partir par une
autre SIM, qui ferait apparaître un numéro non voulu.

`d` : date de création en millisecondes, chiffrée avec le reste. Le téléphone
refuse une commande dont `d` a plus de 24 heures ou est dans le futur de plus
de 5 minutes : un serveur compromis ne peut pas faire rejouer une ancienne
commande en annonçant une fausse date `creeLe`. Le téléphone garde les
identifiants exécutés plus longtemps que cette validité.

Chaque SMS envoyé sur commande du web est signalé par une notification sur
le téléphone, qui mène à la liste des appareils connectés.

Déroulé :
1. Le web tire `id` (UUID v4), chiffre, `POST /api/finday/commandes`.
2. Le serveur range la commande (`attente`) et réveille les appareils Finday
   du compte par Firebase : données `{ "type": "finday_commande" }`. Il envoie
   aussi `{ "t": "finday_attente" }` aux connexions temps réel pleines du
   compte (section 15) : Finday ouverte lit la commande sans attendre Firebase.
3. Finday lit `GET /api/finday/commandes`, déchiffre, envoie le SMS avec la
   SIM demandée (`sim`, sinon la SIM par défaut), puis
   `POST /api/finday/commandes/:id` avec `{ "etat": "faite" }` ou
   `{ "etat": "echec" }`, et resynchronise la conversation. `faite` signifie
   « confié au réseau » ; l'état réel du SMS (envoyé, remis, échec) vient
   ensuite par le champ `b` / `st` du bloc de messages.
4. Le web suit l'état par `GET /api/finday/commandes/:id` (toutes les 3 s,
   deux minutes au plus) ; au-delà, il affiche « Téléphone injoignable ».

### Synchronisation application fermée

Le réveil Firebase `finday_commande` exécute la commande même Finday fermée
(l'application est lancée par le service de messagerie). Les blocs, eux, ne
dépendaient que des observateurs de la base SMS, actifs seulement quand
Finday tourne, et d'un travail périodique de 6 h. Finday déclenche donc aussi
une synchronisation rapide (WorkManager « expedited », réseau requis) quand
le téléphone change : SMS reçu, SMS envoyé, échoué ou remis (accusés de
l'opérateur), appel terminé, commande du web exécutée. Les déclenchements
rapprochés se fondent en une passe (6 s d'attente, trois passes au plus par
travail) ; rien n'est déclenché si la synchronisation est désactivée. Le web
n'a rien à faire de plus : il relit les blocs toutes les 20 à 30 s.

Une commande en attente depuis plus de 24 heures passe en `expiree` et n'est
plus exécutée (le téléphone vérifie aussi la date).

## 5. Base de données (migration `0014_finday_admin_sync.sql`)

```sql
CREATE TABLE finday_appareils (
  session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  version_code INTEGER NOT NULL,
  version_nom TEXT NOT NULL,
  sync_web INTEGER NOT NULL DEFAULT 0,
  vu_le INTEGER NOT NULL
);
CREATE TABLE finday_annonces (
  id TEXT PRIMARY KEY,
  texte_fr TEXT NOT NULL, texte_en TEXT, texte_mg TEXT,
  lien TEXT,
  cible_utilisateur_id TEXT REFERENCES utilisateurs (id) ON DELETE CASCADE,
  version_min INTEGER, version_max INTEGER,
  auteur_id TEXT NOT NULL,
  publiee_le INTEGER NOT NULL,
  retiree_le INTEGER
);
CREATE TABLE finday_reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL, maj_le INTEGER NOT NULL);
CREATE TABLE finday_blocs (
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  type TEXT NOT NULL, bloc TEXT NOT NULL,
  donnees TEXT NOT NULL, taille INTEGER NOT NULL, maj_le INTEGER NOT NULL,
  PRIMARY KEY (utilisateur_id, type, bloc)
);
CREATE TABLE finday_commandes (
  id TEXT PRIMARY KEY,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  donnees TEXT NOT NULL,
  etat TEXT NOT NULL,
  cree_le INTEGER NOT NULL,
  traitee_le INTEGER
);
```
(index utiles : `finday_appareils (utilisateur_id)`, `finday_annonces (publiee_le)`,
`finday_blocs (utilisateur_id, type, maj_le)`, `finday_commandes (utilisateur_id, etat)`.)

Réglages (`finday_reglages.cle`) : `version_min` (entier, défaut 0),
`messagerie_internet` (`1`/`0`, défaut `1`), `sync_web` (`1`/`0`, défaut `1`).

Quotas par compte : 3 000 blocs, 40 Mio au total (20 Mio avant la section 16) ; au-delà, `PUT` répond
413 `quota_finday`.

## 6. API (session obligatoire, schémas zod dans `packages/shared/src/finday.ts`)

Côté utilisateur (`/api/finday`) :

| Méthode et chemin | Corps / réponse |
|---|---|
| `GET /config` | `{ versionMin, messagerieInternet, syncWeb }` |
| `POST /appareil` | `{ versionCode, versionNom, syncWeb }` → 204. Écrit seulement si une valeur change ou si `vu_le` a plus de 12 h. |
| `GET /annonces` | `{ annonces: [{ id, date, texte: { fr, en?, mg? }, lien?, versionMin?, versionMax? }] }` : celles pour tous et celles ciblant ce compte, non retirées, des 90 derniers jours |
| `GET /sync?type=sms&depuis=0` | `{ blocs: [{ type, bloc, majLe, taille }] }` (sans contenu) |
| `GET /sync/:type/:bloc` | `{ donnees, majLe }` ou 404 |
| `PUT /sync/:type/:bloc` | `{ donnees }` → `{ majLe }` |
| `DELETE /sync/:type/:bloc` | 204 |
| `DELETE /sync` | efface toutes les copies du compte → 204 |
| `POST /commandes` | `{ id, donnees }` → 201 ; réveille Finday |
| `GET /commandes` | `{ commandes: [{ id, donnees, creeLe }] }` : en attente, moins de 24 h |
| `GET /commandes/:id` | `{ id, etat, creeLe, traiteeLe, motif }` (`motif` : raison d'un échec, §15, sinon `null`) |
| `POST /commandes/:id` | `{ etat: "faite" }` ou `{ etat: "echec", motif? }` → 204 (§15) |

`type` ∈ `sms`, `appels`, `contacts`, `photos`, `appareil`, `pieces` ; `bloc` : `^[A-Za-z0-9_-]{1,64}$`.
Si le réglage `sync_web` vaut `0`, `PUT /sync` et `POST /commandes` répondent
503 `finday_sync_coupee`.

Côté administration (`/api/admin/finday`, droit vérifié comme le reste de
l'administration, chaque modification tracée par `tracer`) :

| Méthode et chemin | Rôle |
|---|---|
| `GET /tableau?periode=24h\|7j\|30j` | sur la période (30 j par défaut ou si la valeur est inconnue) : appareils actifs, dont sans jeton de réveil, comptes distincts, comptes avec synchronisation web, répartition des versions `[{ code, nom, nombre }]`, commandes par état ; au total : blocs et taille stockés ; quotas avec seuils réglés et niveaux `normal` / `avertissement` (75 % du seuil) / `critique` (seuil atteint). Les écritures restent mesurées sur 24 h, le quota de D1 étant journalier |
| `GET /activite?periode=` | `{ evenements: EvenementFinday[] }`, 60 au plus, du plus récent : commandes (état), synchronisations (blocs mis à jour par compte), appareils connectés, plantages, publications, annonces, réglages. Jamais de contenu |
| `GET /appareils` | `{ appareils: AppareilFindayAdmin[] }` : un téléphone par session valable ayant un rapport de version ou un jeton de réveil ; marque et modèle tirés du nom déclaré à la connexion, compte, numéros rattachés (principal d'abord), version, réveil, synchronisation web. Un téléphone sans compte Internet n'y figure jamais |
| `GET /annonces` | toutes, les plus récentes d'abord, avec cible (id et nom du compte) |
| `POST /annonces` | `{ texte: { fr, en?, mg? }, lien?, cible?: id de compte, versionMin?, versionMax?, notifier: boolean }` |
| `DELETE /annonces/:id` | retire l'annonce (`retiree_le`) |
| `GET /versions` | `{ derniere: { versionCode, versionName, notes } | null, versionMin, historique: PublicationFinday[] }` ; `derniere` est lue côté serveur dans `https://github.com/nandrianina-02/Finday/releases/download/stable/version.json`. Historique (table `finday_publications`, migration 0018) : date signalée par la CI via `/api/finday-publication` (source `ci`), sinon date où le serveur a lu la version pour la première fois (source `constatee`) ; une date `ci` remplace une date constatée |
| `PUT /reglages` | `{ versionMin?, messagerieInternet?, syncWeb?, seuilStockage? (10 à 100, % du budget), seuilEcritures? (1 000 à 100 000) }` ; les seuils ne sont pas exposés aux téléphones (`/finday/config`) |

Notification d'une annonce : à tous, message Firebase **par sujet**
`finday-annonces` (une seule sous-requête), données
`{ "type": "finday_annonce" }` ; à un compte, à chacun de ses jetons
(`jetons_fcm`). Finday s'abonne au sujet quand ses notifications Internet
sont actives.

Réveil d'essai : `POST /api/push/fcm/essai` (10 par heure) envoie
`{ "type": "essai" }` à chaque appareil Finday du compte et répond
`{ projet, appareils, resultats: [{ accepte, erreur? }] }`. `projet` est le
projet Firebase de la clé du serveur, que Finday compare au sien ; `erreur`
est le code du refus de Google (`SENDER_ID_MISMATCH`, `THIRD_PARTY_AUTH_ERROR`,
`HTTP_404`…), jamais le jeton. Sans secret `FCM_COMPTE_SERVICE` : 503
`notifications_indisponibles`. Les refus du réveil réel sont désormais
consignés dans les journaux du Worker (« réveil Finday refusé par Google »).

Nouvelles actions d'administration : `finday_annonce`, `finday_annonce_retiree`,
`finday_reglages` ; nouveau `cibleType` : `finday`.

## 7. Finday

- Rapport d'appareil au démarrage (une fois par jour au plus), lecture de la
  configuration : en dessous de `versionMin`, l'agent Finday dit qu'une mise à
  jour est requise ; `messagerieInternet = false` fait passer les envois par
  SMS ; `syncWeb = false` suspend la synchronisation.
- L'agent lit `GET /api/finday/annonces` (le fichier `annonces/annonces.json`
  du dépôt n'est plus lu).
- Réglage « Finday sur le web » (Paramètres > Messagerie Internet) :
  interrupteur de synchronisation, « Relier un navigateur » (Finday lit le
  QR code affiché par UniChat web et donne l'identité, rôle donneur, après
  un avertissement : ne lire que le code affiché sur son propre écran),
  liste des appareils connectés avec déconnexion (`GET /api/sessions`,
  `DELETE /api/sessions/:id`), « Effacer les copies du serveur ».

## 8. UniChat web

- Onglet « Finday » de l'administration : tableau, annonces, versions et
  réglages.
- Espace « Finday » de l'application (à côté des discussions) : conversations
  SMS, fil d'une conversation, envoi par le téléphone avec son état, journal
  des appels, noms des contacts. Sans identité sur ce navigateur : invite à
  le relier depuis Finday.

## 9. Connexion web par Finday (QR code)

Comme WhatsApp Web : la page de connexion d'UniChat web affiche un QR code ;
Finday le lit ; le navigateur s'ouvre sur le compte de Finday et reçoit les
clés du compte, en un seul scan. Le navigateur n'a pas besoin d'être déjà
connecté, ni au même compte.

### Principe

Le QR code est un code de liaison ordinaire (`encoderCode`, rôle
`receveur`, voir `packages/chiffrement/src/liaison.ts`) dont le canal est
aussi celui d'une **connexion en attente**. Finday, qui sait déjà lire un
code `r` et donner l'identité (rôle donneur), fait en plus deux appels avant
le déroulé habituel : il lit les informations de la connexion, demande
confirmation à l'utilisateur, puis l'approuve. L'approbation crée la session
du navigateur et la ligne `liaisons` (créateur : la session du navigateur,
rôle `receveur`) ; la suite est la liaison standard.

### Base de données (migration `0015_connexion_qr.sql`)

```sql
CREATE TABLE connexions_qr (
  canal TEXT PRIMARY KEY,
  sondage_hash TEXT NOT NULL,      -- SHA-256 du jeton de sondage, connu du seul navigateur
  appareil TEXT NOT NULL,          -- nomAppareil(User-Agent) du navigateur
  ville TEXT, pays TEXT,           -- lieu(c) du navigateur
  cree_le INTEGER NOT NULL,
  expire_le INTEGER NOT NULL,      -- cree_le + 2 minutes
  utilisateur_id TEXT REFERENCES utilisateurs (id) ON DELETE CASCADE,
  jeton TEXT,                      -- jeton de session en clair, effacé dès que le navigateur l'a pris
  approuvee_le INTEGER,
  retiree_le INTEGER
);
```
La tâche planifiée supprime les lignes de plus d'une heure.

### API

| Méthode et chemin | Session | Rôle |
|---|---|---|
| `POST /api/auth/qr` | non (Origin vérifiée, 20 par 10 min et par IP) | crée la connexion en attente → 201 `{ canal, sondage, expireLe }`. `canal` : 16 octets aléatoires en base64 URL (22 caractères, comme une liaison) ; `sondage` : 32 octets aléatoires, jamais dans le QR code. |
| `GET /api/auth/qr/:canal` + en-tête `X-Sondage` | non (120 par minute et par IP) | `{ etat: "attente" | "approuvee" | "expiree" }`. La première lecture après approbation pose le cookie de session (`poserCookieSession`), efface `jeton` et note `retiree_le` ; les suivantes répondent `{ etat: "utilisee" }`. Sondage faux ou canal inconnu : 404. |
| `GET /api/auth/qr/:canal/infos` | oui (Finday) | `{ appareil, ville, pays, expireLe }` d'une connexion en attente ; 404 `connexion_qr_inconnue` sinon, 410 `connexion_qr_expiree` si expirée. |
| `POST /api/auth/qr/:canal/approuver` | oui, appareil inscrit (il donnera les clés) | crée une session web pour ce compte (`creerSession`, plateforme `web`, appareil et lieu de la ligne), la ligne `liaisons` (canal identique, `createur_session` = la nouvelle session, `createur_role = 'receveur'`, expiration `LIAISON.duree`), garde le jeton → 204. 409 si déjà approuvée, 410 si expirée, 403 si le compte est suspendu. Événement de sécurité journalisé pour le compte (nouvelle connexion par QR code, avec l'appareil). |

### Navigateur

1. « Se connecter avec Finday » sur l'écran de connexion : `POST /api/auth/qr`,
   `preparerCode(canal, "receveur")`, QR code `encoderCode(code)`, renouvelé
   à l'expiration. La paire éphémère, le secret et le canal sont gardés dans
   `sessionStorage` (clé `unichat-connexion-finday`), le sondage en mémoire.
2. Sondage toutes les 2 s. `approuvee` : le cookie est posé, le compte se
   recharge (`/api/moi`).
3. Une fois l'application ouverte, si `sessionStorage` contient une
   connexion Finday de moins de 5 minutes, la fenêtre de liaison s'ouvre
   d'elle-même et poursuit comme l'appareil qui a affiché le code (rôle
   receveur) : attente de la réponse, vérification de la preuve, identité
   ouverte, `messagerie.relier`, historique. `sessionStorage` est vidé à la
   fin, en cas d'échec ou d'expiration.

### Finday

À la lecture d'un code `r` (« Relier un navigateur ») : `GET …/infos`. 200 →
confirmation « Connecter <appareil> (<ville>) à votre compte ? Ce navigateur
pourra lire vos messages et vos SMS synchronisés, et envoyer des SMS depuis
ce téléphone. » → `POST …/approuver` → liaison donneur habituelle. 404 →
liaison donneur habituelle (navigateur déjà connecté au même compte).

## 10. Deux numéros par compte

Un téléphone à double SIM rattache ses deux numéros à un seul compte : un
contact qui connaît l'un ou l'autre trouve le compte (découverte et
recherche exacte), et l'un ou l'autre ouvre la connexion par numéro, vers le
même compte.

### Modèle (migration `0016_telephones_multiples.sql`)

- `telephones_comptes (numero PK, utilisateur_id, principal, verifie_le)` :
  tous les numéros vérifiés, principal compris. Un numéro n'appartient qu'à
  un compte ; deux numéros au plus par compte.
- `utilisateurs.telephone` reste le numéro principal : les clients existants
  continuent de le lire.
- `empreintes_telephone` a une ligne par numéro. Finday n'a rien à changer
  pour la découverte : `POST /api/decouverte` renvoie une empreinte par
  numéro trouvé, et un compte à deux numéros peut donc apparaître deux fois
  (deux empreintes, même carte).
- **Plafond de comptes révélés** : en plus des limites de demandes,
  `POST /api/decouverte` ne révèle que 300 comptes par jour et par lecteur
  (100 sans numéro vérifié), compteur quotidien dans `limites`
  (`decouverte-reveles:<compte>`, une seule écriture par requête, aucune si rien
  n'est rendu). Au-delà, la liste est tronquée puis vide, et la réponse porte
  `plafondAtteint: true` (champ absent sinon). Un compte redemandé le même jour
  compte de nouveau : pas de mémoire de « déjà vu », donc pas d'écriture par compte.

### Routes (session obligatoire, Origin vérifiée, mêmes limites que le principal)

| Route | Rôle |
|---|---|
| `POST /api/moi/telephones` `{ numero }` | Envoie un code par SMS pour un numéro secondaire. 400 si le compte a déjà deux numéros, n'a pas de principal, ou si c'est déjà son numéro ; 409 si le numéro appartient à un autre compte. |
| `POST /api/moi/telephones/verifier` `{ code }` | Vérifie le code et ajoute le numéro (secondaire). Note `telephone_ajoute` dans l'activité. |
| `DELETE /api/moi/telephones/:numero` | Retire un numéro secondaire (`:numero` au format `+261…`, encodé dans l'URL) et son empreinte. 400 pour le principal. Note `telephone_retire`. |

Chaque route répond comme `GET /api/moi` : le type `Moi` gagne
`telephones: string[]` (tous les numéros du compte, le principal d'abord).
`verificationTelephone` indique le code en attente, qu'il s'agisse du
principal ou d'un secondaire.

Les routes du principal sont inchangées (`/api/moi/telephone`,
`/telephone/verifier`, `/telephone/verification`). Particularités :
vérifier un nouveau principal le substitue à l'ancien et laisse le secondaire
en place ; vérifier le secondaire comme principal le promeut ; retirer le
principal (`DELETE /api/moi/telephone`) promeut le secondaire. Un compte
ouvert par numéro ne peut toujours pas retirer son principal.

## 11. Rapports de plantage de Finday (facultatifs)

Désactivés par défaut ; l'utilisateur les active dans Finday (Paramètres,
Confidentialité). Anonymes : ni compte, ni numéro, ni texte.

- **Contenu** : `{ id, date, versionCode, versionNom, appareil, android, trace }`.
  `id` : UUID v4 (dédoublonnage) ; `appareil` : `Build.MANUFACTURER + " " + Build.MODEL` ;
  `android` : `Build.VERSION.SDK_INT` ; `trace` : 16 Kio au plus, **noms de classes
  d'exception et lignes de pile uniquement** — jamais le message des exceptions,
  qui peut contenir un texte, un numéro ou un code.
- **Envoi** : Finday écrit le rapport dans un fichier au moment du plantage, puis
  l'envoie au lancement suivant (`POST /api/finday-plantages`, sans session,
  au plus 20 par heure et par IP), et l'efface une fois accepté.
- **Serveur** : table `finday_plantages (id PK, recu_le, version_code, version_nom,
  appareil, android, empreinte, trace)` ; `empreinte` = SHA-256 de la trace, pour
  regrouper les mêmes plantages ; conservation 30 jours, 5 000 lignes au plus
  (les plus anciennes partent, tâche planifiée).
- **Administration** : `GET /api/admin/finday/plantages` →
  `{ groupes: [{ empreinte, nombre, dernier, versions: number[], appareils: string[], trace }] }`,
  les plus fréquents des 7 derniers jours d'abord ; onglet Finday, section « Plantages ».

### Réalisation côté serveur

- **Chemin exact du dépôt : `POST /api/finday-plantages`**, monté hors de
  `/api/finday` (ce routeur exige une session sur `*`, un rapport doit rester
  anonyme). Corps validé par `schemaPlantageFinday` (`packages/shared/src/finday.ts`,
  champs stricts : `id` UUID, `date`, `versionCode` entier, `versionNom` 40
  caractères, `appareil` 100, `android` entier, `trace` 1 à 16 384 caractères).
  Réponses : 204 (accepté ou doublon, Finday efface son fichier dans les deux
  cas), 400 (corps invalide), 429 (au-delà de 20 par heure et par IP).
- Migration `0017_finday_plantages.sql`. Aucune colonne de compte, de session ni
  d'IP ; l'IP ne sert qu'au compteur horaire de `limites`, effacé sous 24 h.
- Nettoyage dans la tâche planifiée (`nettoyerPlantages`) : 30 jours, puis les
  plus anciens au-delà de 5 000 lignes.
- Administration : `GET /api/admin/finday/plantages`, 100 groupes au plus.

## 12. Appels voix par Internet (Finday)

Étude complète : `docs/APPELS_INTERNET.md` du dépôt Finday. Appels 1-à-1
entre comptes, WebRTC (libwebrtc via `io.getstream:stream-webrtc-android`),
voix Opus, chiffrés de bout en bout par DTLS-SRTP.

### Lot 1 (application ouverte)

- **Serveurs ICE** : `GET /api/appels/ice` (session) →
  `{ iceServers: [{ urls: string[], username?: string, credential?: string }], expireLe }`.
  Le serveur demande des identifiants TURN temporaires (1 h) à Cloudflare Realtime
  avec les secrets `CLOUDFLARE_TURN_CLE_ID` et `CLOUDFLARE_TURN_JETON` ; sans eux,
  seulement `stun:stun.cloudflare.com:3478` (les appels derrière un NAT d'opérateur
  échoueront alors). Limite : 60 demandes par heure et par compte.
- **Signalisation** : par la messagerie chiffrée de bout en bout existante, sous la
  forme de messages de type `appel` qui ne s'affichent pas dans les conversations :
  `{ t: "appel", appel: <uuid>, phase, date, sdp?, candidat? }` avec `phase` ∈
  `offre` (sdp), `reponse` (sdp), `ice` (candidat : `{ sdpMid, sdpMLineIndex, candidate }`),
  `sonne`, `refus`, `occupe`, `fin`, `annule`. Le serveur ne voit que des enveloppes
  chiffrées : il ne peut pas substituer l'empreinte DTLS contenue dans le SDP.
  Une `offre` de plus de 45 s est ignorée à la réception (appel manqué).
- **Clients** : Finday et le web ignorent tout message `t: "appel"` dans l'affichage
  des conversations, les aperçus, les non-lus et les notifications ordinaires.

### Réalisation du lot 1

- **Route** : `GET /api/appels/ice` (`apps/server/src/routes/appels.ts`, logique dans
  `src/lib/appels.ts`, schéma `schemaReponseIce` dans `packages/shared/src/appels.ts`).
  Session obligatoire ; 60 demandes par heure et par compte (compteur `limites`).
- **Appel à Cloudflare** (page « Generate credentials » de Cloudflare Realtime TURN,
  https://developers.cloudflare.com/realtime/turn/generate-credentials/) :
  `POST https://rtc.live.cloudflare.com/v1/turn/keys/{CLOUDFLARE_TURN_CLE_ID}/credentials/generate-ice-servers`,
  en-têtes `Authorization: Bearer {CLOUDFLARE_TURN_JETON}` et `Content-Type: application/json`,
  corps `{ "ttl": 3600 }` (secondes). Réponse 201 `{ iceServers: [{ urls }, { urls, username, credential }] }`,
  renvoyée telle quelle (validée par zod) avec `expireLe` = maintenant + 1 h.
  L'ancienne route `credentials/generate` (objet unique) n'est pas utilisée.
- **Repli** : sans secrets, ou si Cloudflare répond autre chose que 2xx, un corps invalide ou ne
  répond pas, la réponse est `[{ urls: ["stun:stun.cloudflare.com:3478"] }]`, sans erreur. Aucun
  identifiant TURN ni aucun SDP n'est journalisé. Le `fetch` passe par `deps.recuperer`.
- **Firebase** : `envoyerFcm` et `envoyerFcmSujet` (`lib/fcm.ts`) acceptent une durée de vie en
  secondes, par défaut `DUREE_VIE_FCM_DEFAUT` (86 400). Le lot 2 passera 60 pour un appel.
- **Web** : un contenu déchiffré `{ t: "appel" }` est écarté avant toute validation, à deux endroits :
  `lib/chiffrement.ts` (`dechiffrerUne` renvoie `ignore` : ni bulle, ni aperçu, ni non-lu, ni
  « message illisible ») et `sw/dechiffrement.ts` + `public/sw.js` (aucune notification Web Push).
  Finday web partage ce pipeline.

### Mise en service (administrateur)

1. Tableau de bord Cloudflare, Realtime, TURN : créer une clé TURN. Noter son identifiant
   (« TURN Key ID ») et son jeton d'API (« API Token », affiché une seule fois).
2. Depuis `apps/server` :
   ```
   npx wrangler secret put CLOUDFLARE_TURN_CLE_ID
   npx wrangler secret put CLOUDFLARE_TURN_JETON
   ```
3. Vérifier : `GET /api/appels/ice` connecté doit renvoyer une entrée avec `username` et `credential`.
   Tant que les secrets manquent, seul STUN est servi.

### Lot 2 (sonnerie application fermée)

- **Indice de réveil** : l'enveloppe d'une `offre` d'appel porte en clair le champ
  facultatif `urgence: "appel"` (le contenu reste chiffré). Le serveur réveille
  alors les appareils Finday du destinataire avec un message Firebase de priorité
  haute, de durée de vie 60 s, données `{ type: "appel" }`, au lieu du réveil
  ordinaire. C'est la seule métadonnée ajoutée : le serveur apprend qu'un appel
  est tenté, ce qu'il pouvait déjà déduire du trafic. Le champ est refusé sur
  tout autre envoi qu'une action, et limité à 30 par heure et par compte.
- **Finday** : à la réception de `{ type: "appel" }`, Finday se synchronise, lit
  l'offre (ignorée si elle a plus de 45 s) et sonne : notification d'appel plein
  écran (catégorie CALL, `setFullScreenIntent`), appel déclaré à Android par
  Core-Telecom (`androidx.core:core-telecom`), service de premier plan de type
  `phoneCall`. Les candidats ICE sont regroupés (envoi au plus toutes les
  300 ms) pour rester sous les limites d'envoi du serveur.

### Réalisation du lot 2 (serveur)

- **Champ** : `urgence: "appel"` (littéral, facultatif) sur la trame client `chiffre`,
  à côté de `genre`. Schéma `schemaClient` dans `packages/shared/src/temps-reel.ts`.
  Exemple d'offre : `{ t: "chiffre", id, a, genre: "action", urgence: "appel", corps, cles }`.
  Toute autre valeur, ou `genre: "message"` avec le champ, est refusée par
  `{ t: "refuse", id, message: "L'indice d'urgence n'est accepté que sur une action." }`.
  L'enveloppe remise au destinataire (`EnveloppeChiffree`) reprend `urgence`.
- **Limite** : 30 envois marqués par heure et par compte (`APPELS_PAR_HEURE`), compteur D1
  `limites` de clé `appel:<compte>`, une seule écriture par envoi marqué (aucune pour un renvoi
  après coupure ni pour un contact qui a bloqué l'expéditeur). Au-delà :
  `{ t: "refuse", id, message: "Trop d'appels récemment. Réessayez dans quelques minutes." }`.
- **Réveil** : `apps/server/src/temps-reel/boite.ts`, méthode `reveillerFinday` (appelée par
  `recevoir` dans la boîte du destinataire). Avec `urgence` : Firebase `data: { type: "appel" }`
  (sans identifiant de discussion), priorité `HIGH`, `ttl: "60s"`
  (`DUREE_VIE_APPEL_SECONDES`, `lib/fcm.ts`). Sans : `{ type: "message", conversation, de }`, un jour,
  inchangé. `de` est l'identifiant opaque de l'expéditeur (ni nom ni texte) : Finday y lit le nom dans
  sa base et affiche « Nouveau message » dès le réveil, avant la synchronisation qui y met le texte. Le réveil d'appel ignore la sourdine et ne déclenche pas de Web Push. Une action sans
  `urgence` ne réveille personne, comme avant. Jetons morts oubliés dans les deux cas.
- **Plafond d'envoi** : il existait un plafond de 20 envois par 10 s et par session (compteur en
  mémoire de la boîte), commun aux messages et aux actions. Les candidats ICE groupés toutes les
  300 ms en produisent jusqu'à une trentaine par 10 s, auxquels s'ajoutent offre, réponse,
  `sonne` et `fin` : un appel risquait d'être coupé. Les actions ont maintenant un compteur à
  part, à 60 par 10 s ; les messages restent à 20. Sans danger : les actions sont courtes et ne
  créent aucun message visible, le compteur est en mémoire (aucune écriture D1), le plafond
  par session reste en place, et l'abus d'appels est borné par les 30 par heure.
- **Tests** : `apps/server/test/appels-urgence.test.ts` ; le faux Firebase est dans
  `apps/server/vitest.config.ts` (compte de service factice, envois relus par `fcm-journal.test`).

### Lots suivants

Lot 2 : sonnerie application fermée (FCM haute priorité, durée de vie courte,
notification d'appel plein écran, Core-Telecom). Lot 3 : consolidation (changement
de réseau, Bluetooth et haut-parleur, journal d'appels, appels manqués, occupé).

## 13. Bloquer et signaler un compte

Les routes existaient pour le web (migration `0004_moderation.sql`) ; Finday
s'en sert telles quelles. Le motif d'un signalement est ajouté par
`0019_signalements_motif.sql`.

### Effets d'un blocage (filtrés par le serveur)

La personne bloquée n'est jamais avertie : rien dans les réponses ne distingue
un blocage d'un compte silencieux ou introuvable.

| Point | Effet |
|---|---|
| Message direct chiffré (`t: "chiffre"`, genre `message`) | Accepté (`accepte`, `destinataires: 1`), jamais remis : ni boîte, ni temps réel, ni Web Push, ni réveil Firebase (la remise est ce qui les déclenche). |
| Action (réaction, suppression, modification, signalisation d'appel `urgence: "appel"`) | Ni remise ni réveil, dans un sens comme dans l'autre. |
| Moi vers la personne bloquée | Refusé (`refuse` : « Vous avez bloqué ce contact. Débloquez-le pour lui écrire. »). |
| Accusés de lecture, « en train d'écrire », présence | Coupés dans les deux sens. |
| Profil (`GET /api/personnes/:id`, photo) | Vu comme réglé sur « Personne » : ni photo ni infos. |
| Recherche exacte (pseudo, e-mail, numéro) | Je n'apparais plus : même réponse qu'un compte inexistant. |
| Découverte des contacts (`POST /api/decouverte`) | Je n'apparais plus, et la personne bloquée ne m'apparaît plus. |
| Ajout à un groupe (création, ajout de membres) | Refusé : « X ne peut pas être ajouté à ce groupe. » |
| Groupes déjà en commun | **Inchangés** : les messages de groupe restent visibles des deux côtés, comme dans WhatsApp. |

Le Durable Object de chaque boîte garde la relation en cache dix secondes ; un
blocage ou un déblocage vide ce cache dans les deux boîtes et vaut tout de suite.

### Routes (session obligatoire ; Origin vérifiée pour le cookie du web)

| Route | Rôle |
|---|---|
| `GET /api/blocages` | `{ bloques: CarteProfil[] }`, les plus récents d'abord. |
| `POST /api/blocages` `{ id }` | Bloque (201, carte avec `bloque: true`). Idempotent. 400 pour soi-même, 404 si le compte n'existe pas. 60 par heure. Mes autres appareils reçoivent une entrée `blocage` dans leur journal. |
| `DELETE /api/blocages/:id` | Débloque (200, carte avec `bloque: false`). Idempotent. |
| `POST /api/signalements` | Signalement d'une personne ou d'un groupe, 20 par jour et par compte (429 au-delà). Réponse 201 `{ ok: true }`. |

Corps d'un signalement (`schemaSignalement`, strict) :

```json
{
  "type": "personne",
  "cible": "<uuid>",
  "motif": "spam | harcelement | inapproprie | usurpation | autre",
  "details": "facultatif, 500 caractères au plus",
  "messages": [{ "id": "<uuid>", "de": "<uuid de la cible>", "texte": "...", "le": 1700000000000 }],
  "bloquer": true
}
```

- `messages` : 5 au plus, joints par l'application avec le consentement de
  la personne qui signale (le serveur ne garde aucun message). Pour une
  personne, uniquement des messages **reçus d'elle** (`de` = `cible`), sinon 400.
  Liste vide si la personne choisit de ne rien joindre.
- `motif` est facultatif pour les versions antérieures ; les applications à
  jour l'envoient toujours. `details` vide est rangé comme absent.
- `bloquer: true` bloque dans la foulée (personne seulement).
- Les signalements sont effacés après six mois (`lib/nettoyage.ts`).

### Administration

Espace d'administration web, onglet Signalements (`GET /api/admin/signalements`,
`POST /api/admin/signalements/:id/decision`) : motif, détails, messages joints,
puis « Classer sans suite », « Suspendre le compte » ou « Fermer le groupe ».
Une décision traite d'un coup les autres signalements ouverts sur la même cible.

### Finday

Menu de la discussion et menu de l'historique des appels Internet d'un compte :
Bloquer / Débloquer, Signaler (motif, détails, case « joindre les 5 derniers
messages reçus », case « bloquer aussi »). Réglages de la messagerie Internet :
« Comptes bloqués », avec Débloquer. Une discussion avec un compte bloqué
affiche un bandeau et n'offre plus la saisie par Internet.

## 14. Coffre de restauration de la sauvegarde en ligne

La sauvegarde en ligne des discussions Internet de Finday est déposée sur le
Google Drive de la personne (dossier privé `appDataFolder`), jamais sur
UniChat. Jusqu'ici, elle était chiffrée par un code de 20 caractères : sans
serveur pour limiter les essais, un code court aurait été trouvé hors ligne
en quelques heures par qui obtient le fichier. Le coffre reprend le modèle
des messageries à code PIN : le serveur garde la clé et compte les essais.

### Principe

1. À l'activation, Finday tire une clé aléatoire `K` de 32 octets et chiffre
   la sauvegarde avec elle (AES-256-GCM, mode 3 de `BackupCodec`). `K` reste
   sur le téléphone, chiffrée par le Keystore.
2. La personne choisit un code à 6 chiffres. Finday envoie `K` et le code
   (session du compte, TLS) : `PUT /api/finday/coffre`. Sans réponse du
   serveur, la sauvegarde n'est pas activée : personne ne pourrait l'ouvrir.
3. Finday range aussi `K` dans Google Block Store, copié avec la sauvegarde
   Google (chiffrée de bout en bout par le verrouillage d'écran) et lors d'un
   transfert d'appareil à appareil. Sur un nouveau téléphone, `K` est d'abord
   cherchée là : si elle ouvre la sauvegarde, aucun code n'est demandé.
4. Sinon, la personne tape son code : `POST /api/finday/coffre/ouvrir`. Au
   bon code, le serveur rend `K` ; au dixième mauvais code, il l'efface.

Le serveur ne voit jamais la sauvegarde ni un message : il garde une clé de
restauration chiffrée et un vérificateur du code.

### Base de données (migration `0020_finday_coffre.sql`)

```sql
CREATE TABLE finday_coffres (
  utilisateur_id TEXT PRIMARY KEY REFERENCES utilisateurs (id) ON DELETE CASCADE,
  cle_chiffree TEXT,            -- nonce (12) + AES-256-GCM(K), données associées "Finday-coffre:" + compte ; NULL une fois détruite
  sel TEXT,                     -- 16 octets ; NULL une fois détruit
  verificateur TEXT,            -- HMAC-SHA256(sel + "Finday-coffre-code:" + compte + ":" + code) ; NULL une fois détruit
  essais_restants INTEGER NOT NULL,
  cree_le INTEGER NOT NULL,
  maj_le INTEGER NOT NULL
);
```

La suppression du compte efface la ligne (cascade). Logique :
`apps/server/src/lib/coffre-finday.ts` ; schémas : `packages/shared/src/finday.ts`.

**Secret `COFFRE_RESTAURATION_CLE`** : 32 octets aléatoires en base64. HKDF
en tire deux clés : `Finday-coffre-chiffrement-v1` (AES-GCM de `K`) et
`Finday-coffre-verificateur-v1` (HMAC du code). Pourquoi un HMAC et non
PBKDF2 : un million de codes se parcourent en quelques minutes quel que
soit l'étirement, qui coûterait en revanche les 10 ms de calcul d'une
requête ; la protection vient du secret, hors de la base, et du compteur.
Comparaison par `crypto.subtle.verify` (temps constant). Le changer rend
illisibles toutes les clés déposées (500 `coffre_illisible` au bon code) :
les téléphones gardent `K` et Block Store aussi, mais un nouveau téléphone
sans Block Store ne pourrait plus restaurer.

Pose (à lancer par l'administrateur, le secret ne s'affiche jamais) :

```bash
cd apps/server
node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))" | npx wrangler secret put COFFRE_RESTAURATION_CLE
```

### Routes (session obligatoire, sous `/api/finday`)

| Méthode et chemin | Corps / réponse |
|---|---|
| `GET /coffre` | `{ existe, detruit, essaisRestants }` |
| `PUT /coffre` | `{ cle, code }` → `{ existe: true, detruit: false, essaisRestants: 10 }`. Crée ou remplace (y compris un coffre détruit) ; sert au changement de code avec la même `cle`. 10 par heure |
| `POST /coffre/ouvrir` | `{ code }` → `{ cle }` et essais remis à 10 ; mauvais code : 403 `{ erreur: "code_incorrect", message, essaisRestants }` ; détruit : 410 `coffre_detruit` ; absent : 404. 5 essais par 10 minutes (429 au-delà, sans coûter d'essai) |
| `DELETE /coffre` | 204, même sans secret posé |

`cle` : 32 octets en base64 « URL » sans remplissage (43 caractères).
`code` : 6 chiffres. Au dépôt, les codes trop faciles sont refusés (400) :
six chiffres identiques, suites (123456, 987654), motifs répétés (121212,
123123), paires (112233) ; même règle dans Finday (`CodeCoffre.kt`).
Sans secret valable, `GET`, `PUT` et `ouvrir` répondent 503
`coffre_indisponible`.

### Finday

- Fichier Drive : propriété `protection` = `cle-v1` dans `appProperties` pour
  le nouveau mode ; absente pour l'ancien code de 20 caractères, qui reste
  restaurable par la saisie de ce code. L'en-tête du fichier dit aussi le
  mode (octet 3 au lieu de 1).
- Activation : choix du code (deux saisies), refus des codes faciles, dépôt
  au serveur, puis Block Store, puis première sauvegarde.
- « Changer le code » : `PUT` de la même `K` avec le nouveau code ; l'ancien
  code n'est pas demandé (la clé est sur le téléphone).
- Ancien mode : proposition « Passer à un code à 6 chiffres ».
- Désactivation avec suppression de la copie Drive : `DELETE /coffre` et
  effacement de l'entrée Block Store.


## 15. Temps réel et actions à distance

Trois manques : le web relisait les blocs toutes les 20 à 30 s ; Finday fermée
ne synchronisait qu'après un SMS ou un appel, et Finday ouverte regroupait les
changements sur 30 s puis s'accordait 2 minutes de pause ; le web ne savait
qu'envoyer un SMS. Cette section fixe ce qui les comble. Rien ne change au
chiffrement : le serveur ne voit toujours que des blocs et des commandes
opaques.

### Avis temps réel (serveur vers web)

Messages **éphémères** de la boîte du compte (`signalerFinday`, jamais rangés
dans le journal ni rejoués), envoyés aux seules connexions « Finday seul » du
compte (voir plus bas) : les appareils UniChat et Finday n'en ont pas l'usage.

- `{ "t": "finday_bloc", "type": "sms", "bloc": "index", "majLe": 1733500000000 }`
  après chaque `PUT /sync/:type/:bloc` qui a changé le bloc (un dépôt identique
  n'écrit rien et n'avise pas) ; `"majLe": null` après un
  `DELETE /sync/:type/:bloc` qui a retiré un bloc ; `{ "t": "finday_bloc", "type": null, "bloc": null, "majLe": null }`
  après `DELETE /sync` (tout effacé).
- `{ "t": "finday_commande", "id": "…", "etat": "echec", "motif": "role" }`
  après le `POST /commandes/:id` qui clôt la commande (`motif` absent s'il n'y
  en a pas ; un rejeu du même résultat n'avise pas).

Avis aux connexions **pleines** du compte (appareils UniChat et Finday), jamais
aux pages Finday seul :

- `{ "t": "finday_attente" }` après chaque `POST /commandes` : une commande
  attend le téléphone. Finday ouverte lit alors `GET /commandes` tout de suite ;
  sans cet avis, elle dépendait du seul réveil Firebase (réglage « Recevoir les
  messages quand Finday est fermée » coupé, ou secret FCM absent : la commande
  attendait le retour suivant dans l'application). Finday relit aussi ses
  commandes à chaque reconnexion. Les autres clients ignorent ce message.

Aucun contenu, aucun nom de correspondant : seulement les noms de blocs
(déjà opaques) et l'état. Un échec de l'avis n'empêche jamais la réponse de la
route (le dépôt est fait, le web le verra à sa relecture de secours).

La page `/finday` ouvre une connexion temps réel en mode **Finday seul**
(`/api/temps-reel?finday=1`) : cette connexion ne reçoit que les messages
`finday_*`, n'acquitte rien, ne retient pas le journal et ne compte pas dans
la présence (« en ligne ») du compte. Avec la connexion ouverte, la relecture
de secours passe à 2 minutes ; connexion perdue, elle revient à 20-30 s et la
connexion est rouverte avec un délai croissant. Le web tient la connexion pour
perdue quand un maintien (`ping`, toutes les 25 s) reste sans aucune trame en
retour jusqu'au suivant, et la vérifie aussitôt au retour de l'onglet au premier
plan ou du réseau (un `ping` doit recevoir une réponse en 5 s) : une connexion à
demi fermée (veille, changement de réseau) ne passe plus pour ouverte. À chaque avis `finday_bloc`,
le web relit les blocs signalés (regroupés sur 300 ms), pas tout.

Le suivi d'une commande (`GET /commandes/:id` toutes les 3 s) reste en
secours ; l'avis `finday_commande` y met fin aussitôt.

### Synchronisation côté téléphone

- **Finday ouverte** : les observateurs des fournisseurs (SMS, MMS, appels,
  contacts) et des données propres à Finday (épinglage, archives, sourdine,
  indésirables, blocages) déclenchent une passe après 2 s de calme ; deux
  passes sont espacées d'au moins 5 s.
- **Finday fermée** : un travail WorkManager à déclencheurs de contenu
  (`addContentUriTrigger` sur SMS, MMS, journal d'appels et contacts, réseau
  requis) réveille Finday quand ces bases changent, quelle que soit l'app qui
  les modifie ; il se réarme à chaque passage. Les déclenchements rapides
  existants (SMS reçu, accusés, appel terminé, commande exécutée) restent, avec
  un regroupement ramené à 2 s.
- Une passe ne relit en entier que les conversations qui ont changé depuis la
  précédente ; les blocs des autres sont repris tels quels.
- Une passe qui échoue en route (réseau perdu, serveur indisponible) est
  confiée au travail rapide, qui attend le réseau puis réessaie avec un délai
  croissant (quatre reprises au plus) : le changement n'attend plus le suivant.
- La messagerie temps réel de Finday coupe une connexion dont un maintien est
  resté sans aucune trame jusqu'au suivant, et la sonde (réponse attendue en
  5 s) à chaque réseau retrouvé et à chaque réveil Firebase reçu Finday
  ouverte : une connexion à demi fermée ne fait plus perdre messages, appels ni
  commandes.

### Champs ajoutés à l'index `sms/index`

Chaque entrée de `conversations` peut porter, en plus de `c`, `a`, `d`, `p`, `n` :

| Champ | Sens |
|---|---|
| `ep` | épinglée : date d'épinglage (ms) ; absente sinon. Le web trie les épinglées d'abord (`ep` décroissant), puis par `d` |
| `ar` | `true` : archivée. Le web la range dans « Archives » |
| `sp` | `true` : indésirable. Le web la range dans « Indésirables » |
| `mu` | `true` : sourdine active |
| `bl` | `true` : au moins un correspondant est bloqué |
| `b` | sens du dernier message, mêmes valeurs que dans les blocs de messages (`r`, `e`, `a`, `x`) ; absent pour un ancien Finday |
| `st` | accusé du dernier message s'il est envoyé (`r` remis, `x` non remis), comme dans les blocs de messages |

Absent vaut faux. Quand le dernier message vient de l'utilisateur (`b` différent de `r`), le web place devant l'aperçu un pictogramme d'état (en cours, envoyé, remis, échec) au lieu d'un préfixe « Vous : ». Un ancien Finday ne les publie pas : le web affiche alors la
liste comme avant.

### Bloc `appareil/capacites`

```json
{ "v": 1, "actions": ["sms", "lu", "epingler", "archiver", "sourdine", "indesirable", "bloquer", "supprimer", "supprimer_messages", "appeler", "supprimer_appels"],
  "sms": true, "telephone": true }
```

`actions` : types de commande que ce Finday sait exécuter ; `sms` : Finday est
l'application SMS par défaut (sans ce rôle, Android interdit de marquer lu, de
supprimer un SMS ou une conversation) ; `telephone` : Finday est l'application
Téléphone par défaut (sans ce rôle, la suppression d'appels est impossible).
Le web masque une action absente de `actions` et désactive, avec l'explication,
celles qu'un rôle manquant empêche. Sans ce bloc (ancien Finday), le web ne
propose que l'envoi de SMS.

### Nouvelles commandes

Toutes ont la forme `{ "v": 1, "type": …, "d": <date ms>, … }`, mêmes
contrôles de date, d'unicité et de notification que `sms` (section 4). `c` est
l'identifiant de conversation de l'index (16 caractères hexadécimaux) ; le
téléphone le recalcule pour chacune de ses conversations et refuse (`echec`,
motif `introuvable`) celui qu'il ne retrouve pas. `val` est un booléen
obligatoire.

| `type` | Champs | Effet sur le téléphone |
|---|---|---|
| `lu` | `c`, `val` | marque lue (`true`) ou non lue (`false`) |
| `epingler` | `c`, `val` | épingle ou désépingle |
| `archiver` | `c`, `val` | archive ou désarchive |
| `sourdine` | `c`, `val` | sourdine permanente ou levée |
| `indesirable` | `c`, `val` | range en indésirables ou en sort |
| `bloquer` | `c`, `val` | bloque ou débloque tous les correspondants de la conversation |
| `supprimer` | `c` | supprime la conversation |
| `supprimer_messages` | `c`, `ids` (1 à 100 identifiants `s…`/`m…` du bloc de messages) | supprime ces messages |
| `appeler` | `n` (numéro composable), `sim` facultatif | compose le numéro avec la SIM voulue ; l'appel se fait sur le téléphone |
| `supprimer_appels` | `ids` (1 à 100 identifiants `a…`) | supprime ces entrées du journal d'appels |

Une commande inconnue ou mal formée est refusée (`echec`, motif `refusee`).
Après une commande réussie, Finday lance aussitôt une passe : l'index et les
blocs concernés suivent en quelques secondes. Le web applique l'effet sur son
affichage dès l'envoi et le retire si la commande échoue.

`appeler` affiche, comme un envoi de SMS, une notification « appel lancé depuis
le web » sur le téléphone.

### Motif d'échec

`POST /commandes/:id` accepte `{ "etat": "echec", "motif": … }` avec `motif` ∈
`role` (rôle par défaut manquant), `permission` (autorisation Android
refusée), `introuvable` (conversation, message ou appel absent), `sim` (SIM
demandée absente), `refusee` (commande mal formée, inconnue ou périmée),
`envoi` (échec d'Android). `GET /commandes/:id` le rend (`motif` absent ou
`null`). Colonne `motif TEXT` ajoutée à `finday_commandes` (migration
`0021_finday_motif.sql`). Le web traduit chaque motif en une phrase
(« Finday n'est pas l'application SMS par défaut du téléphone », etc.).

## 16. Photos des MMS, SMS programmés, notifications et recherche du web

### Type `pieces` : images des MMS

Nouveau type de bloc (`TYPES_SYNC_FINDAY` gagne `pieces`). Un bloc par image,
nommé `<id du message>-<rang>` (`m123-0`, `m123-1`…) :

```json
{ "v": 1, "id": "m123", "r": 0, "l": 1024, "h": 768, "j": "/9j/4AAQ…" }
```

`j` : JPEG en base64 standard, côté le plus long réduit à 1 024 px au plus,
qualité baissée jusqu'à 100 Kio au plus (une image qui ne tient pas est laissée
de côté). Seules les images (pas l'audio, la vidéo ni les cartes de visite)
des **60 MMS les plus récents des 60 derniers jours** sont publiées ; les autres
disparaissent du serveur comme tout bloc qui n'est plus souhaité. Finday ne
relit une image que si le message est nouveau pour lui.

Dans le bloc de messages, une entrée MMS (`m: true`) porte en plus :
- `pj` : nombre d'images publiées dans `pieces` (rangs 0 à `pj - 1`) ;
- `pa` : nombre de pièces non publiées (autres types, trop lourdes, trop
  anciennes). Le web affiche alors « Pièce jointe, voir sur le téléphone ».

Le web ne lit un bloc `pieces` que quand la bulle s'affiche, et garde l'image
en mémoire pour la session. Un clic l'ouvre en grand.

Quota par compte porté à **40 Mio** (3 000 blocs inchangé) : 60 images de
100 Kio pèsent environ 8 Mio une fois chiffrées.

### Bloc `sms/programmes` : SMS programmés

```json
{ "v": 1, "programmes": [
  { "id": "p12", "a": ["+261341234567"], "t": "Texte", "q": 1733600000000, "sim": 1, "c": "9f2a…" }
] }
```

`q` : date d'envoi prévue (ms) ; `c` : conversation de l'index si elle existe ;
`sim` facultatif. Seuls les SMS programmés encore à envoyer y figurent. Bloc
toujours publié (liste vide s'il n'y en a pas) quand la lecture des SMS est
permise.

### Commandes ajoutées

| `type` | Champs | Effet |
|---|---|---|
| `programmer` | `a` (1 à 10 numéros), `t` (1 à 1 600 caractères), `q` (dans le futur, à un an au plus), `sim` facultatif | programme l'envoi ; notification « SMS programmé depuis le web » sur le téléphone |
| `modifier_programme` | `id`, `t`, `q` | change le texte et la date |
| `annuler_programme` | `id` | annule |
| `envoyer_programme` | `id` | envoie tout de suite |

`id` : identifiant `p…` du bloc `sms/programmes` ; inconnu ou déjà envoyé :
`echec`, motif `introuvable`. Ces quatre types s'ajoutent à
`appareil/capacites.actions` ; le web n'offre la programmation que s'ils y
figurent.

### Notifications du navigateur (web seul, rien côté serveur)

Sur demande de l'utilisateur (bouton dans l'espace Finday, permission
demandée au clic), le navigateur affiche une notification tant que la page
est ouverte, même en arrière-plan :
- **nouveau SMS** : à un avis `finday_bloc` sur `sms/index`, une conversation
  dont `d` a augmenté et `n` a augmenté. Titre : nom du contact (sinon
  numéro) ; texte : l'aperçu `p`, déchiffré dans le navigateur. Pas pour une
  conversation en sourdine (`mu`) ou indésirable (`sp`), ni pour celle qui
  est ouverte et visible ;
- **appel manqué** : une entrée `k: "m"` qui n'était pas connue au relevé
  précédent.

Rien au premier chargement (relevé de départ). Une notification par
conversation (`tag` = `c`), le clic ramène sur la page et ouvre la
conversation. Choix gardé dans le navigateur (`localStorage`), désactivable.

### Recherche, sélection, destinataires (web seul)

- **Recherche** : immédiate dans les noms, numéros et aperçus de l'index et
  dans les contacts ; « Rechercher dans les messages » lit à la demande les
  blocs de messages (avec progression), les garde en mémoire et liste les
  messages trouvés, un clic ouvrant la conversation sur le message.
- **Sélection de messages** : appui long ou case à cocher, puis suppression
  groupée (`supprimer_messages`, 100 au plus par commande, plusieurs
  commandes au-delà).
- **Nouveau message** : destinataires choisis dans les contacts (saisie avec
  propositions, plusieurs destinataires) ou numéro saisi ; envoi immédiat ou
  programmé.
- **Programmés** : vue listant `sms/programmes`, avec modifier, annuler,
  envoyer maintenant ; dans un fil, les envois programmés de la conversation
  s'affichent sous les messages.
