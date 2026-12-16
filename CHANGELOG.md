# Changelog

Toutes les évolutions notables de **Gestionnaire Réseau** sont documentées ici selon [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et [Conventional Commits](https://www.conventionalcommits.org/).

## [2.0.0] - 2026-12-16

### Ajouté
- **Architecture Hexagonale Full-Stack TypeScript** (`packages/shared`, `apps/server`, `apps/web`) avec typage strict intégral et validation Zod à chaque frontière.
- **Façade switch 28 ports fidèle au matériel réel** : ports `1–12` sur la rangée supérieure, `13–24` sur la rangée inférieure, `25` (haut) & `26` (bas) en Gigabit RJ-45, `27` (haut) & `28` (bas) en SFP fibre, plus face arrière Console.
- **Façade Cisco 1921 réaliste** : voyants avant (`SYS`/`ACT`/`PoE`) et face arrière complète (`ALIM`, `EHWIC 1/0`, `Gi0/1`, `Gi0/0`, `AUX`, `CONSOLE`).
- **Parc d'appareils dynamique** : ajout, modification, réorganisation et suppression d'équipements Cisco IOS / Catalyst 1900 dans SQLite.
- **Comparateur visuel (Diff) & Restauration en 1 clic** des sauvegardes avec prévisualisation des commandes extraites et sauvegarde de sécurité automatique avant restauration.
- **Base de données SQLite (`node:sqlite` WAL)** avec migrations SQL versionnées et réversibles (`001_initial_schema`, `002_seed_default_fleet`) et pagination/recherche sur le journal et les sauvegardes.
- **Support SSH legacy Cisco 1921 (IOS 15.x)** activable par appareil (`diffie-hellman-group1-sha1`, `group14-sha1`, `ssh-rsa`).
- **Option d'accès réseau local (LAN)** protégée par mot de passe (`scrypt` + session `HttpOnly` signée HMAC-SHA256 + rate limiting).
- **Durcissement OWASP** : protection anti DNS-rebinding (`Host` allowlist), CSRF double-submit, headers CSP/Frame/NoSniff, coffre-fort Windows DPAPI via `stdin`.
- **Installateur Windows 11 1-clic** (`INSTALLER.bat`, `outils/installer.ps1`, `LANCER.bat`, `outils/lancer-cache.vbs`) et conteneurisation (`Dockerfile`, `docker-compose.yml`).
- **Suite de tests automatisés Vitest** couvrant validations, builders Cisco, moteur de diff/restauration, migrations réversibles, chiffrement, simulateur, API REST complète et contrôles de sécurité.

## [1.0.0] - 2026-12-16 *(archivée dans `../GestionnaireReseau`)*
- Version initiale Python (Flask/Waitress) pour 1 routeur Cisco 1921 et 1 switch Catalyst 1900 fixes.
