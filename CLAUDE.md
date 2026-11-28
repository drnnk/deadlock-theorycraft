# Deadlock Theorycraft — instructions pour Claude

L'utilisateur parle français, écrit vite et ne lit pas les longues explications techniques : réponses
courtes, concrètes, en français. Jamais de tiret cadratin.

## Architecture

- `scripts/update-data.mjs` : télécharge `api.deadlock-api.com/v1/assets/{items,heroes,steam-info}` et
  `/v2/patches`, réduit tout dans `data/game.json`. Refuse d'écraser les données si elles sont suspectes.
  L'ancien hôte `assets.deadlock-api.com` ne répond plus (502).
- `scripts/update-popular.mjs` : statistiques d'achat par héros et minute dans `data/popular.json` (`/v1/analytics/item-stats`,
  7 jours, `bucket=hero`). Non critique.
- `src/engine.js` : moteur (UMD, sans dépendance). Stats innées = propriétés `sec: 'innate'` additionnées
  automatiquement ; effets passifs codés à la main dans `PROCS` (clé = `class_name` de l'item).
- `src/app.js`, `src/style.css`, `src/index.html` : interface. `scripts/build.mjs` assemble un seul
  fichier `dist/index.html` (publié sur la branche `gh-pages`).
- `buildCode` (engine) : code de build collable en jeu = Base64(trame zstd brute(protobuf)), champ 1 hero_build_id ≠ 0 obligatoire, items par id numérique. Non testé en jeu par nous.
- `.github/workflows/update.yml` : toutes les heures, mise à jour + tests + publication + issue « patch ».

## Règles

- Node : dans le bac à sable cloud, lancer les scripts avec `NODE_USE_ENV_PROXY=1`.
- Tout item à passif doit avoir une entrée dans `PROCS` (le test « tout item avec un passif est codé »
  le vérifie). Un effet non chiffrable : `util: true` ; de mêlée : `melee: true`.
- Les propriétés avec `pct: 1` sont des pourcentages, jamais des dégâts fixes.
- Hypothèses non vérifiées en jeu : onglet « À vérifier » (`CHECKS` dans `src/app.js`). Quand
  l'utilisateur envoie une mesure du sandbox, en faire un test dans `test/engine.test.mjs`.

- Objets actifs : modèle générique (activeMods / activeExtra) en valeur moyenne, utilisés dès qu'ils sont prêts ; 1er actif 90 %, 2e 55 %, 3e+ 30 % ; avertissement dès le 2e.
- Phase de lane (`laneScore`, jusqu'à 4000 âmes investies) : poids des dégâts relevé (+0,3, max 0,85), farm compté (`NonPlayerBonusWeaponPower`), régénération comptée (~25 s entre deux échanges), part d'achat des joueurs en bonus (`popFactor`). Utilisée par l'atelier et l'ordre d'achat.
- Deux réglages distincts : profil de combat (ARCHETYPES : durée, distance, priorité, part de vitalité) = comment on joue ; type de dégâts (STYLES : ad / ap / hybride, auto d'après les joueurs) = quels arbres d'items.

## Prochaines étapes

1. Sorts : soins et contrôles comptés de façon générique (ccHard, ccSleep, ralentis, silence ; soins par lancer, régén, % des dégâts). Reste : effets spéciaux (zones, cumuls, invocations). Modèles spécifiques des héros dont le kit passe par l'arme (Haze : Fixation, Bullet Dance…).
2. Mesures sandbox de l'utilisateur → tests, puis corriger les hypothèses.
3. Phase 2 : fenêtre « toujours au premier plan » sous Windows.
