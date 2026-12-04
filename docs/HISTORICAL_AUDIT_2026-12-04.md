# Audit historique — 4 décembre 2026

## Verdicts

- Scoring ESPN : **PASS** pour les statistiques disponibles et les 28 règles actives.
- Concordance ESPN/Sleeper par match-joueur : **NON VALIDÉE**. L’API Sleeper publique consultée documente la ligue et les rosters, mais aucune référence NBA par match exploitable n’était disponible.
- Backtest : **QUALIFIÉ pour la baseline L5 uniquement**; les ajustements d’absences, de rotation, de matchup et de contexte restent hors échantillon PIT.
- Modèle High Upside : coefficients conservés. Le rapport Python corrige seulement la sélection : tous les candidats sont contextualisés avant le tri par scénario haut, au lieu de limiter le calcul aux dix premiers centraux.

## Exemples contrôlés

Les lignes ci-dessous sont des matchs ESPN exacts, datés et identifiés. Elles ne constituent pas une comparaison Sleeper tant qu’une ligne Sleeper correspondante n’est pas accessible.

| Joueur | Match ESPN | Statistiques déterminantes | Score recalculé | Statut |
|---|---|---|---:|---|
| Ace Bailey | 2026-12-04, `401910089` | 13 pts, 8 reb, 4 ast, 3 stl, 1 blk, 2 TO | 37,6 | ESPN-only |
| James Harden | 2026-12-04, `401910087` | 19 pts, 5 reb, 9 ast, 1 stl, 5 TO, 4 3PM | 35,5 | ESPN-only |
| Anthony Davis | 2026-12-01, `401910061` | 20 pts, 10 reb, 7 ast, 3 blk, DD | 52,5 | ESPN-only |
| Anthony Davis | 2026-12-04, `401910086` | 19 pts, 14 reb, 4 ast, 1 stl, 3 blk, 2 TO, DD | 50,8 | ESPN-only |

Le cas Davis montre que **52,5 et 50,8 sont deux matchs différents**, pas deux scores du même match : les dates et les identifiants ESPN séparent les deux lignes. Le calcul 50,8 est cohérent avec les statistiques citées; l’écart antérieur est donc une erreur de jointure ou de provenance à investiguer, pas une correction arbitraire du barème.

Sur l’audit de 102 lignes ESPN pour Bailey, Harden, Davis, Hield, Vassell, Ware et Dosunmu, aucune ligne ne possède une référence Sleeper par match; 102/102 restent donc `ESPN_ONLY_SLEEPER_GAME_REFERENCE_UNAVAILABLE`.

## Pourquoi le 45+ était vide

Le reçu du 3 décembre sélectionnait trois matchs : MIA–WAS, CHI–CLE et POR–UTA. Vassell n’était pas dans cette fenêtre, donc son record historique ne le rendait pas éligible ce soir-là. Pour les joueurs éligibles, le maximum de scénario haut affiché dans le reçu était 42,3; un tableau vide à 45+ était donc cohérent avec les données chargées, pas une preuve de potentiel faible universel.

Le statut de roster était `NOT_ROSTERED`, mais la distinction FA/waiver et le verrouillage de sélection n’étaient pas exposés par les réponses utilisées : aucune éligibilité n’est certifiée.

## Backtest sans fuite

Le reçu local contient 959 cibles sur 31 dates, avec uniquement les matchs strictement antérieurs dans chaque historique joueur-équipe. Résultat L5 : MAE **8,74** points. Le proxy haut quantile (quantile 80 % des 20 matchs antérieurs, utilisé uniquement pour diagnostiquer les seuils) donne :

| Seuil | N | VP | FP | FN | Précision | Rappel |
|---:|---:|---:|---:|---:|---:|---:|
| 45+ | 959 | 27 | 24 | 57 | 52,9 % | 32,1 % |
| 50+ | 959 | 15 | 17 | 33 | 46,9 % | 31,3 % |
| 60+ | 959 | 1 | 10 | 12 | 9,1 % | 7,7 % |

Ce proxy n’est pas le High Upside contextualisé : les snapshots pré-match de blessures, rotations, lineups, matchup et disponibilité ne sont pas conservés. Aucune probabilité calibrée ni amélioration de coefficient n’est donc déclarée.

## Joueurs demandés et limites

- Bailey : 23 matchs ESPN auditables, 1 à 45+; le 37,6 du 4 décembre est bien un score ESPN, mais il ne justifie pas une projection 45+.
- Harden : 20 matchs, 3 à 45+; le 35,5 du 4 décembre est vérifié côté ESPN.
- Davis : 19 matchs, 11 à 45+; deux exemples 52,5 et 50,8 sont datés séparément.
- Hield : 19 matchs, 2 à 45+; Vassell : 21 matchs, 1 à 45+.
- Ware et Dosunmu : aucune ligne dans la fenêtre ESPN récupérée; cela signifie historique indisponible dans cet audit, pas absence de potentiel.
- Les snapshots historiques de disponibilité Sleeper, FA/waiver et verrouillage n’existent pas dans ce dépôt; ces dimensions restent inconnues.

La sortie brute et reproductible est [`historical-audit-2026-12-04.json`](../reports/historical-audit-2026-12-04.json). Le collecteur est [`historical-audit.mjs`](../tools/historical-audit.mjs).
