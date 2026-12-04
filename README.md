# NBA Fantasy Scout

PWA en français pour analyser Sleeper et Sorare, en lecture seule. La version publique est servie par GitHub Pages depuis `main:/docs`. Le relais Cloudflare Workers sert uniquement des requêtes publiques Sorare prédéfinies et le lien vers l’Injury Report NBA. Aucun serveur local ni tâche récurrente n’est requis.

## Utilisation

Ouvrir https://f-duck.github.io/nba-fantasy-scout/ dans Safari. Enregistrer l’identifiant de ligue, le nom du manager et le pseudo Sorare dans **Paramètres**, puis utiliser **Actualiser**. Dans Safari sur iPhone/iPad, choisir **Partager → Ajouter à l’écran d’accueil**. Sur Mac, choisir **Fichier → Ajouter au Dock**.

L’application conserve les paramètres, les résultats valides et les boxscores terminés dans IndexedDB sur l’appareil. Le service worker met en cache l’interface. Les données sont séparées par compte de plateforme. Un profil de navigateur neuf commence sans réglages. La réinitialisation de l’app efface les données de ce navigateur.

## Architecture et sources

- `docs/` contient le HTML/CSS, le manifest, les icônes PNG, le service worker et les modules JavaScript. Le tableau de bord, les effectifs et les scores utilisent l’API publique Sleeper. Le navigateur relève les valeurs de scoring depuis la ligue à chaque actualisation.
- `docs/data.mjs` collecte le calendrier, les classements, les rapports structurés de blessures et les boxscores via ESPN. Le lien vers le rapport officiel NBA est disponible dans les fiches et les paramètres. Les États NBA utilisent des plages horaires Europe/Paris. Les matchs passés restent accessibles dans l’historique.
- `docs/engines.mjs` reprend les méthodes minutes × rythme, shrinkage, ratings par possession et opportunités du collecteur Python. Les splits exigent des observations avec et sans coéquipier, dont une ligne DNP identifiable. Les signaux sont des associations. Les seuils 40/50/60 sont des comptages observés. Certains champs de scoring, dont les fautes techniques et flagrantes du boxscore ESPN, peuvent manquer et sont affichés. Les points courants du matchup proviennent directement de Sleeper.
- `edge/worker.mjs` utilise l’API GraphQL officielle, avec un document public par route et pagination de 30. La galerie évite `totalCount`, trop coûteux pour une requête anonyme. Le relais n’accepte aucun document GraphQL utilisateur, OAuth ou mutation. Le cache edge de cinq minutes concerne uniquement les réponses publiques de source.
- L’optimiseur Sorare choisit au plus une carte par joueur et utilise de la programmation dynamique par place et demi-étoile. Il calcule quatre variantes séparées, filtre rareté, In-Season, positions et engagements saisis. En mode meilleur match, il compare les estimations de matches et retient la plus élevée. La projection Sorare Classic de Game Week reste distincte. Les règles Divination locales et les corrections manuelles sont appliquées séparément de `power`.
- Les anciens collecteurs Python restent disponibles pour le diagnostic à la demande. Les reçus existants sont conservés dans `runs/`, ignorés par Git. Une configuration locale ignorée par Git `.local-profile.json` peut contenir les clés `league`, `manager`, `sorare`, `sorare_keychain_account`. Les variables `NBA_SCOUT_*` ont la priorité. Les éventuels secrets de la voie OAuth historique restent dans le trousseau macOS.

## Validation et déploiement

```sh
python3 -m pytest -q
node --test tests/*.test.mjs
python3 -m http.server 8760 --bind 127.0.0.1 --directory docs
```

GitHub Pages est configuré pour publier `main:/docs` sur HTTPS. Comparer `gh api repos/f-duck/nba-fantasy-scout/pages/builds/latest --jq .commit` au SHA de la livraison. Le relais edge publie `edge/worker.mjs` comme module ES sur `nba-fantasy-scout-api` avec une date de compatibilité `2026-12-04`. Dans Cloudflare, utiliser le téléversement Workers API multipart module + métadonnées et activer le sous-domaine `workers.dev` de ce Worker seul. Le health check est `/health`. Le dépôt ne contient aucun identifiant de connexion ni jeton.

## Limites et suite

- L’API Sleeper publique fournit les rosters. Le statut individuel FA/waiver doit être confirmé dans Sleeper. Les pistes de roster utilisent L10 et l’échantillon en plus de la projection immédiate. Les trades et les paliers privés restent à vérifier.
- Blessures structurées via ESPN, rapport officiel NBA en lien. L’intégration des cinq de départ confirmés, de toutes les causes d’absence, des transferts historisés et du statut pré-match à l’instant exact reste à compléter. Le rang adverse points pour/contre est distinct des ratings estimés sur les boxscores récents.
- La fenêtre de saison utilise les calendriers disponibles et les échantillons chargés. Selon l’équipe, l’historique peut être partiel. Les forecasts de playoffs et d’après-transfert restent hors périmètre de cette livraison.
- Pour Sorare, confirmer l’éligibilité réelle et les engagements dans le jeu. Les compétitions à cap de scores historiques et configurations exotiques restent à couvrir. Quatre solutions alternatives sont calculées indépendamment. Une optimisation coordonnée de plusieurs compositions à soumettre simultanément reste à développer.
- L’ancien chiffre de 1 956 lignes était calculé sur un mélange de joueurs. Le backtest corrigé compare L5 à minutes × rendement en respectant l’identité du joueur, l’équipe et l’antériorité stricte. Les absences et le matchup historique restent à capturer avant de comparer le modèle complet ou de calibrer des probabilités.
