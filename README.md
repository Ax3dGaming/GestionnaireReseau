# Gestionnaire Réseau V2

Application web locale (Windows 11 24h/24) permettant d'administrer visuellement un **routeur Cisco 1921**, un **switch 28 ports (1–12 haut, 13–24 bas, 25/26 Gigabit, 27/28 SFP)**, un **Catalyst 1900** ou tout autre équipement **Cisco IOS** via Telnet, SSH (moderne et legacy IOS 15.x) ou câble console (port COM), sans aucune connaissance en code.

---

## 1. Nouveautés majeures par rapport à la V1

- **Façades matérielles fidèles au matériel réel :**
  - Switch 28 ports : rangée haute **1 à 12**, rangée basse **13 à 24**, bloc Gigabit RJ-45 **25 (haut) / 26 (bas)**, bloc fibre **SFP 27 (haut) / 28 (bas)** + face arrière Console.
  - Routeur **Cisco 1921** : voyants façade avant (`SYS`/`ACT`/`PoE`) et **face arrière réaliste** (`ALIM`, `EHWIC 1`, `EHWIC 0`, `Gi0/1`, `Gi0/0`, `AUX`, `CONSOLE`).
  - Préréglages sélectionnables par appareil (`switch_24_2g_2sfp`, `cat1900_classic`, `ios_switch_24`, `cisco_1921`, `generic`).
- **Parc d'appareils évolutif :** ajout, modification et suppression libres d'équipements Cisco dans les Paramètres (plus limité à 2 appareils fixes).
- **Sauvegardes avancées :** comparateur visuel ligne par ligne (**Diff**) entre deux archives ou par rapport au `running-config` en direct, et **restauration en 1 clic** avec prévisualisation des commandes Cisco et sauvegarde de sécurité préalable.
- **Durcissement matériel Cisco :** support explicite des algorithmes SSH legacy nécessaires au Cisco 1921 (`diffie-hellman-group1-sha1`, `group14-sha1`, `ssh-rsa`), Telnet sur socket TCP pur, et file d'attente par appareil empêchant les collisions CLI.
- **Accès réseau local (LAN) optionnel sécurisé :** `127.0.0.1` par défaut ; option activable dans les Paramètres pour piloter depuis un téléphone ou un autre PC du LAN avec mot de passe obligatoire (`scrypt` + cookies signés `HttpOnly` + rate limiting).
- **Architecture Production-Grade :** monorepo TypeScript `strict`, architecture hexagonale, base **SQLite** avec migrations SQL versionnées et réversibles, validation **Zod** à chaque frontière, chiffrement **Windows DPAPI** (avec repli AES-256-GCM), protection **CSRF** et anti **DNS-rebinding** (`Host` allowlist), journal paginé & filtrable, et suite de tests automatisés.

---

## 2. Architecture du projet

```text
GestionnaireReseauV2/
├── INSTALLER.bat                 Installation / réparation 1-clic Windows 11
├── LANCER.bat                    Lancement silencieux sans fenêtre console
├── LISEZ-MOI.txt                 Guide utilisateur rapide
├── .env.example                  Variables d'environnement documentées
├── Dockerfile & docker-compose.yml
├── outils/
│   ├── installer.ps1             Script d'installation (Node 24 LTS, build, raccourcis)
│   └── lancer-cache.vbs          Lanceur silencieux Windows
├── packages/
│   └── shared/                   Contrats Zod, DTOs, validations réseau, builders Cisco, moteur Diff/Restore
└── apps/
    ├── server/                   Serveur Fastify 5 (Hexagonal)
    │   ├── src/config/           Validation centralisée des variables d'environnement
    │   ├── src/domain/           Erreurs typées et ports hexagonaux
    │   ├── src/infrastructure/   SQLite + migrations réversibles, DPAPI/AES, Telnet/SSH/Serial/Simulateur
    │   ├── src/application/      SessionManager, BackupService, DiagnosticService, AuthService, Probes
    │   ├── src/api/              Routes REST, sécurité OWASP (Host, CSRF, CSP, rate-limit)
    │   └── tests/                Tests unitaires & d'intégration (Vitest)
    └── web/                      SPA React 19 + Vite 8 + Tailwind CSS v4
        └── src/
            ├── api/              Client HTTP typé (gestion automatique du jeton CSRF)
            ├── components/       ChassisPanel (façades réalistes), Modal, LoginGate, Toasts
            └── pages/            Accueil, Appareil, Diagnostic, Sauvegardes/Diff, Journal, Paramètres, Aide
```

---

## 3. Installation pas-à-pas

### Sur le PC Windows 11 cible (procédure recommandée)

1. Copiez le dossier `GestionnaireReseauV2` dans `Documents` (ne pas le lancer depuis l'intérieur d'un `.zip` ni dans `Program Files`).
2. Double-cliquez sur **`INSTALLER.bat`**.
   - Si Windows SmartScreen s'affiche : **Informations complémentaires** → **Exécuter quand même**.
   - Node.js 24 LTS est installé automatiquement via `winget` si absent, puis les dépendances et le build sont préparés.
   - À la question « Démarrer automatiquement avec Windows ? », répondez **`O`** pour assurer les sauvegardes quotidiennes 24h/24.
3. Le navigateur s'ouvre sur **`http://localhost:8765`**. Ensuite utilisez le raccourci **« Gestionnaire Réseau V2 »** sur le Bureau.

### En développement local

```bash
pnpm install
cp .env.example .env
pnpm build
pnpm test
pnpm lint
pnpm start
```

### Avec Docker (optionnel)

```bash
docker compose up -d --build
```

---

## 4. Stack technique, dépendances & coûts (BOM logicielle)

**Hypothèses de charge retenues :** 1 à 5 utilisateurs simultanés sur réseau local (LAN / localhost), parc de 2 à 20 équipements Cisco, 1 sauvegarde quotidienne par appareil (rétention 100 fichiers/appareil ≈ 20 Mo sur disque), fonctionnement continu 24h/24 sur PC Windows 11 existant.

### 4.1 Dépendances & Librairies clés

| Catégorie | Outil / Service | Version / Plan | Rôle | Alternative Open-Source / Self-Hosted | Coût mensuel estimé |
|---|---|---|---|---|---|
| Runtime | Node.js LTS | 24.x (MIT) | Exécution backend, SQLite natif (`node:sqlite`), crypto | Deno, Bun, Python 3.12 | 0 € |
| Langage | TypeScript | 5.8+ (Apache 2.0) | Typage strict partagé front/back | Flow, JSDoc strict | 0 € |
| API HTTP | Fastify + `@fastify/cookie`, `@fastify/rate-limit`, `@fastify/static` | 5.x (MIT) | Serveur REST, headers sécurité, rate limiting, SPA statique | Hono, Express | 0 € |
| Validation | Zod | 3.24+ (MIT) | Validation schémas DTO, entrées API et `.env` | Valibot, TypeBox | 0 € |
| Logs | Pino | 9.x (MIT) | Logs JSON structurés avec masquage des en-têtes sensibles | Winston, Bunyan | 0 € |
| SSH Cisco | ssh2 | 1.16+ (MIT) | Client SSH2 avec support KEX/ciphers legacy Cisco 1921 | Paramiko (Python), OpenSSH | 0 € |
| Console série | serialport | 13.x (MIT) | Connexion câble console RJ-45 / USB (ports COM Windows) | pyserial (Python) | 0 € |
| UI Frontend | React 19 + Lucide React | 19.x / 0.487+ (MIT / ISC) | Interface interactive, façades matérielles, diff visuel | Vue 3, Svelte 5 | 0 € |
| Build & CSS | Vite + Tailwind CSS v4 | 6.x / 4.x (MIT) | Bundling rapide et design système utilitaire | esbuild, UnoCSS | 0 € |
| Qualité & Tests | Vitest + ESLint + Prettier | 3.x / 9.x / 3.x (MIT) | Tests unitaires/intégration, lint et formatage | Jest, Biome | 0 € |

### 4.2 Infrastructure & Hébergement

| Catégorie | Outil / Service | Version / Plan | Rôle | Alternative Open-Source / Self-Hosted | Coût mensuel estimé |
|---|---|---|---|---|---|
| Serveur / Compute | PC Windows 11 existant (24h/24) | Local self-hosted | Hébergement local 100 % privé sans cloud | Mini-PC Linux / Raspberry Pi / Docker | 0 € |
| Base de données | SQLite (`node:sqlite` WAL) | Intégré Node 24 (Domaine public) | Paramètres, parc appareils, index sauvegardes, journal | PostgreSQL, DuckDB | 0 € |
| Stockage sauvegardes | Système de fichiers local (`donnees/sauvegardes/`) | Local NTFS | Archives `.txt` vérifiées par empreinte SHA-256 | MinIO / NAS local | 0 € |

### 4.3 Services tiers & APIs externes

| Catégorie | Outil / Service | Version / Plan | Rôle | Alternative Open-Source / Self-Hosted | Coût mensuel estimé |
|---|---|---|---|---|---|
| Authentification | Intégrée (`scrypt` + HMAC cookies) + Windows DPAPI | Local natif | Accès LAN optionnel par mot de passe et coffre-fort secrets | Authentik, Authelia | 0 € |
| APIs externes / Cloud | **Aucune** | N/A | Zéro donnée envoyée sur Internet après installation | N/A | **0 €** |

**Coût d'exploitation mensuel total estimé : 0 €/mois (100 % auto-hébergé et open-source).**

---

## 5. Sécurité & Durcissement OWASP

- **Secrets chiffrés :** les mots de passe Telnet/SSH/Enable sont chiffrés via **Windows DPAPI** (`CurrentUser`, passés via `stdin` pour ne jamais apparaître en ligne de commande) avec repli AES-256-GCM hors Windows.
- **Anti DNS-Rebinding :** validation stricte de l'en-tête HTTP `Host` (`localhost`, `127.0.0.1`, `[::1]`, et uniquement les IP LAN locales du PC lorsque le mode LAN est activé).
- **Protection CSRF :** jeton double-submit (`gr_csrf` + en-tête `x-csrf-token`) exigé sur toutes les requêtes mutantes (`POST`, `PATCH`, `DELETE`).
- **Headers de sécurité :** `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- **Protection anti-injection :** commandes `ping` exécutées via `execFile` sans shell ; validation stricte des entrées Cisco (IPv4, masques contigus, noms, VLAN, rejet des caractères de contrôle) ; chemins de sauvegardes confinés à `donnees/sauvegardes/`.
