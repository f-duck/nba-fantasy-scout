# NBA Fantasy Scout

PWA en français pour analyser Sleeper et Sorare, en lecture seule. La version publique est servie par GitHub Pages depuis `main:/docs`. Le relais Cloudflare Workers sert uniquement des requêtes publiques Sorare prédéfinies et le lien vers l’Injury Report NBA. Aucun serveur local ni tâche récurrente n’est requis.

## Utilisation

Ouvrir https://f-duck.github.io/nba-fantasy-scout/ dans Safari. Les comptes publics Sleeper et Sorare préconfigurés se chargent à l’ouverture quand l’appareil est connecté. **Actualiser** reste disponible. Dans Safari sur iPhone/iPad, choisir **Partager → Ajouter à l’écran d’accueil**. Sur Mac, choisir **Fichier → Ajouter au Dock**.

L’application conserve les paramètres, les résultats valides et les boxscores terminés dans IndexedDB sur l’appareil. Le service worker met en cache l’interface. Les données sont séparées par compte de plateforme. Un navigateur neuf utilise les comptes préconfigurés. Les modifications de **Paramètres** restent locales et les favoris, filtres Sorare et corrections restent personnalisables. La réinitialisation restaure les comptes préconfigurés.

## Architecture et sources

- `docs/` contient le HTML/CSS, le manifest, les icônes PNG, le service worker et les modules JavaScript. Le tableau de bord, les effectifs et les scores utilisent l’API publique Sleeper. Le navigateur relève les valeurs de scoring depuis la ligue à chaque actualisation.
- `docs/data.mjs` collecte le calendrier, les classements et les boxscores via ESPN. `docs/official-injuries.mjs` lit le PDF officiel de la NBA côté navigateur avec PDF.js. Un statut est associé à l’équipe, au match et à la date NBA. L’endpoint ESPN depthchart contrôlé répondait `{}`; le cinq « probable » est donc calculé depuis les titularisations des cinq derniers matchs et clairement marqué comme inférence. ESPN complète les blessures si le PDF ne peut pas être lu. Les heures de l’interface utilisent Europe/Paris.
- `docs/engines.mjs` expose désormais une projection standard et une projection contextualisée, le gain calculé, le maximum historique observé, les échantillons et les facteurs avec leurs sources. Les absences confirmées peuvent cumuler leurs deltas historiques sans dépasser 44 minutes; les statuts incertains sont affichés comme scénarios sans augmenter le central. Les cinq récents et la hiérarchie sont observés dans des boxscores terminés, pas des lineups pré-match. Les adaptations pace/défense restent des estimations exploratoires, pas des coefficients validés.
- Le calcul Python High Upside contextualise désormais tout l’univers de candidats de la fenêtre avant le tri par scénario haut; il ne se limite plus aux dix meilleurs centraux. Les scénarios restent non calibrés et ne sont pas des probabilités.
- Le scouting Sleeper classe par défaut le plafond contextualisé (« High Upside ») et filtre à 45+ points; 50+/60+/70+ et tous sont disponibles. La plage basse/centrale/haute est une estimation, sans probabilité. Records et fréquences 45+/50+/60+/70+ utilisent les matchs effectivement chargés, avec couverture de scoring visible. La fenêtre normale charge jusqu’à 20 matchs d’équipe; « Reste de la saison » puis « Charger l’historique » étend à 100 matchs pour le record saisonnier.
- ESPN boxscores n’exposent pas les fautes techniques/flagrantes comme colonnes statistiques. Le parseur lit le play-by-play ESPN des matchs terminés pour les compter selon les champs Sleeper `tf` et `ff`. Si le play-by-play n’est pas disponible, le score concerné est marqué incomplet et exclu des fréquences à scoring couvert. Les rapprochements réalisés entre période Sleeper et matchs individuels ESPN ne justifient pas de présenter tous les scores historiques comme concordants à l’identique.
- `edge/worker.mjs` utilise l’API GraphQL officielle, avec un document public par route et pagination de 30. La galerie évite `totalCount`, trop coûteux pour une requête anonyme. La recherche Sorare interroge aussi les joueurs absents de la galerie. Pour les blessures, le relais sert le dernier rapport officiel et les PDF du domaine NBA selon le format validé. Le cache edge concerne les réponses publiques de source.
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
- Obtenir un flux licite et historisé de lineups pré-match et restrictions de minutes. La documentation PropLine décrit les lineups NBA attendus/confirmés et un historique, mais requiert une clé; aucun secret ni compte n’est intégré. Les pages tierces accessibles s’appuient sur des flux propriétaires dont les conditions d’automatisation ne sont pas établies. La hiérarchie actuelle est estimée depuis les boxscores, par poste et minutes de rotation; les cas sans poste compatible restent non chiffrés. Les caractéristiques repos, marge/blowout, absences défensives et défense par poste sont visibles comme contexte; aucun ajustement chiffré additionnel ne leur est donné sans validation hors échantillon.
- La fenêtre de saison utilise les calendriers disponibles et les échantillons chargés. Selon l’équipe, l’historique peut être partiel. Les forecasts de playoffs et d’après-transfert restent hors périmètre de cette livraison.
- Pour Sorare, confirmer l’éligibilité réelle et les engagements dans le jeu. Les compétitions à cap de scores historiques et configurations exotiques restent à couvrir. Quatre solutions alternatives sont calculées indépendamment. Une optimisation coordonnée de plusieurs compositions à soumettre simultanément reste à développer.
- Le reçu local du 3 décembre donne 959 cibles sur 31 dates, avec MAE 8,74 pour L5 et 8,48 pour minutes × rendement selon l’audit déjà consigné. Ce jeu ne garde pas les snapshots PIT d’injury report, rotations, lineups, rest et matchup. Il ne valide donc ni ces facteurs ni les seuils de confiance; aucune probabilité de surperformance n’est produite.
- L’audit détaillé du 4 décembre est dans [`docs/HISTORICAL_AUDIT_2026-12-04.md`](docs/HISTORICAL_AUDIT_2026-12-04.md). Il sépare score ESPN, jointure de match-joueur, identité/date, champs manquants et bonus; il confirme notamment que les 52,5 et 50,8 d’Anthony Davis appartiennent à deux matchs distincts.
