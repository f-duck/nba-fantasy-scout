# Backtest chronologique High Upside — 5 décembre 2026

## Résultat

Le classement High Upside n'améliore pas de façon régulière les résultats par rapport à la moyenne L5 ou à la projection contextualisée. Sur les 11 dates de holdout, son Top 3 obtient le meilleur taux de 50+ parmi les stratégies évaluables (54,5 %), mais son taux 45+ est inférieur au Top 3 contextualisé et son Top 5 est nettement derrière. Les résultats ne justifient aucun changement de coefficients. Les absences et rotations historiques ne sont pas testables avec les données datées disponibles.

## Protocole et périmètre

- Collecte ESPN terminée le 5 décembre 2026 à 00:00 UTC : calendriers des 30 équipes, 325 boxscores terminés, aucune collecte échouée. L'historique évalué couvre 34 dates NBA; les 4 846 lignes joueur-match ont au moins cinq apparitions antérieures complètes.
- À chaque match cible, les caractéristiques utilisent uniquement les boxscores dont l'heure de début est strictement antérieure à celle du match cible. Les rencontres simultanées ne peuvent donc pas se renseigner mutuellement.
- Découpage chronologique : 23 premières dates pour le développement; les 11 dates suivantes, du 22 novembre au 3 décembre, forment le holdout. Aucun réglage de paramètres n'a été fait sur le holdout.
- Univers : joueurs présents dans les boxscores ESPN de chaque journée et ayant cinq matchs antérieurs scorables. Les snapshots historiques Sleeper (roster, agent libre, waivers, verrouillage) manquent : ce classement n'affirme pas qu'un joueur était sélectionnable dans la ligue.
- Score : calcul à partir des règles de scoring actuelles de la ligue, pas d'archives historiques des règles. Les 325 matchs ont fourni les statistiques requises pour les lignes évaluées; cette couverture technique ne résout pas l'absence de référence Sleeper par match individuel.
- Stratégies : L5 = moyenne fantasy des cinq dernières apparitions; contextualisée = estimation centrale du moteur avec minutes récentes/historiques, rendement par minute, contexte pace/défense antérieur; High Upside = scénario haut du moteur avec quantile 85 % du rendement par minute et le même contexte. Le scénario haut est un scénario déterministe, pas une probabilité.
- Pour chaque Top K, « précision 45+/50+/60+ » = part des K sélections quotidiennes qui atteignent le seuil; « jours avec hit » = part des journées où au moins une sélection atteint le seuil; rappel = part de tous les joueurs éligibles de l'univers qui atteignent le seuil et figurent dans ce Top K. « Faux positifs » ci-dessous = sélections du Top K qui restent sous le seuil.

## Holdout : résultats par stratégie et taille de liste

Chaque cellule de taux présente `hits / sélections (précision)`. Le nombre de sélections est K × 11 journées.

| Stratégie | Top | Score moyen réalisé | 45+ | 50+ | 60+ | Rappel 45+ |
|---|---:|---:|---:|---:|---:|---:|
| Moyenne L5 | 1 | 54,8 | 7/11 (63,6 %) | 5/11 (45,5 %) | 4/11 (36,4 %) | 5,6 % |
| Moyenne L5 | 3 | 49,4 | 19/33 (57,6 %) | 15/33 (45,5 %) | 7/33 (21,2 %) | 15,2 % |
| Moyenne L5 | 5 | 48,4 | 29/55 (52,7 %) | 22/55 (40,0 %) | 11/55 (20,0 %) | 23,2 % |
| Moyenne L5 | 10 | 44,2 | 50/110 (45,5 %) | 34/110 (30,9 %) | 17/110 (15,5 %) | 40,0 % |
| Projection contextualisée | 1 | 56,4 | 7/11 (63,6 %) | 5/11 (45,5 %) | 5/11 (45,5 %) | 5,6 % |
| Projection contextualisée | 3 | 51,0 | 20/33 (60,6 %) | 16/33 (48,5 %) | 7/33 (21,2 %) | 16,0 % |
| Projection contextualisée | 5 | 50,8 | 34/55 (61,8 %) | 25/55 (45,5 %) | 14/55 (25,5 %) | 27,2 % |
| Projection contextualisée | 10 | 45,0 | 54/110 (49,1 %) | 35/110 (31,8 %) | 17/110 (15,5 %) | 43,2 % |
| Potentiel haut (High Upside) | 1 | 56,0 | 7/11 (63,6 %) | 5/11 (45,5 %) | 5/11 (45,5 %) | 5,6 % |
| Potentiel haut (High Upside) | 3 | 52,5 | 21/33 (63,6 %) | 18/33 (54,5 %) | 9/33 (27,3 %) | 16,8 % |
| Potentiel haut (High Upside) | 5 | 48,9 | 30/55 (54,5 %) | 23/55 (41,8 %) | 12/55 (21,8 %) | 24,0 % |
| Potentiel haut (High Upside) | 10 | 43,7 | 50/110 (45,5 %) | 33/110 (30,0 %) | 16/110 (14,5 %) | 40,0 % |
| Absences/rotations PIT | — | Non testable | — | — | — | — |

Les 125 joueurs éligibles à 45+, 68 à 50+ et 26 à 60+ constituent les dénominateurs du rappel sur les 11 journées. Le High Upside Top 3 trouve 21/125 joueurs à 45+, 18/68 à 50+ et 9/26 à 60+; il laisse donc respectivement 104, 50 et 17 résultats sous ces seuils hors de son Top 3. Top 10 High Upside : 50/125, 33/68 et 16/26; il manque encore 75 joueurs à 45+.

Le taux de journées avec au moins un succès dans le Top K complète la précision par sélection :

| Stratégie | Top | Au moins un 45+ | Au moins un 50+ | Au moins un 60+ |
|---|---:|---:|---:|---:|
| Moyenne L5 | 1 | 7/11 (63,6 %) | 5/11 (45,5 %) | 4/11 (36,4 %) |
| Moyenne L5 | 3 | 9/11 (81,8 %) | 9/11 (81,8 %) | 6/11 (54,5 %) |
| Moyenne L5 | 5 | 10/11 (90,9 %) | 10/11 (90,9 %) | 7/11 (63,6 %) |
| Moyenne L5 | 10 | 10/11 (90,9 %) | 10/11 (90,9 %) | 8/11 (72,7 %) |
| Projection contextualisée | 1 | 7/11 (63,6 %) | 5/11 (45,5 %) | 5/11 (45,5 %) |
| Projection contextualisée | 3 | 9/11 (81,8 %) | 9/11 (81,8 %) | 6/11 (54,5 %) |
| Projection contextualisée | 5 | 10/11 (90,9 %) | 10/11 (90,9 %) | 8/11 (72,7 %) |
| Projection contextualisée | 10 | 10/11 (90,9 %) | 10/11 (90,9 %) | 8/11 (72,7 %) |
| Potentiel haut (High Upside) | 1 | 7/11 (63,6 %) | 5/11 (45,5 %) | 5/11 (45,5 %) |
| Potentiel haut (High Upside) | 3 | 9/11 (81,8 %) | 9/11 (81,8 %) | 7/11 (63,6 %) |
| Potentiel haut (High Upside) | 5 | 10/11 (90,9 %) | 10/11 (90,9 %) | 8/11 (72,7 %) |
| Potentiel haut (High Upside) | 10 | 10/11 (90,9 %) | 10/11 (90,9 %) | 8/11 (72,7 %) |

## Développement et stabilité temporelle

Sur les 23 dates de développement, la précision 45+ du Top 3 est de 63,8 % (L5), 68,1 % (contextualisée) et 65,2 % (High Upside). Au seuil 50+, elle est de 47,8 %, 50,7 % et 50,7 %; au seuil 60+, de 26,1 %, 27,5 % et 26,1 %. Sur holdout, High Upside Top 3 progresse à 63,6 %, 54,5 % et 27,3 %, mais la projection contextualisée conserve le meilleur 45+ du Top 5 (61,8 % contre 54,5 %). L'avantage est donc dépendant du K et du seuil, et non une amélioration stable démontrée.

## Exemples réels du holdout

Projections faites avant le match. Les scores sont recalculés des boxscores ESPN avec le barème Sleeper actuel. « Hit » signifie score réalisé ≥45; « faux positif » signifie scénario haut ≥45 mais score <45; « manqué Top 10 » signifie performance ≥45 classée après le dixième rang High Upside ce jour-là.

| Date | Joueur | Projection centrale | Potentiel haut | Score réalisé | Verdict |
|---|---|---:|---:|---:|---|
| 2026-12-02 | Luka Doncic | 51,9 | 60,3 | 89,9 | Hit 45+ |
| 2026-11-29 | Victor Wembanyama | 64,4 | 85,8 | 85,5 | Hit 45+ |
| 2026-11-22 | Nikola Jokic | 53,0 | 60,2 | 78,1 | Hit 45+ |
| 2026-11-23 | Scottie Barnes | 43,6 | 52,5 | 65,0 | Hit 45+ malgré centrale <45 |
| 2026-12-03 | Bam Adebayo | 42,2 | 51,9 | 58,1 | Hit 45+ malgré centrale <45 |
| 2026-11-23 | Shai Gilgeous-Alexander | 48,4 | 55,7 | 57,5 | Hit 45+ |
| 2026-11-22 | Franz Wagner | 50,0 | 59,9 | 36,6 | Faux positif 45+ |
| 2026-11-22 | Cade Cunningham | 49,1 | 59,2 | 29,3 | Faux positif 45+ |
| 2026-11-23 | James Harden | 43,1 | 47,8 | 23,7 | Faux positif 45+ |
| 2026-11-22 | Ausar Thompson | 35,9 | 48,2 | 47,9 | Manqué Top 10, rang 11 |
| 2026-11-22 | Bam Adebayo | 39,2 | 43,0 | 74,0 | Manqué Top 10, rang 17 |
| 2026-11-22 | Buddy Hield | 18,7 | 22,6 | 54,4 | Manqué Top 10, rang 71 |

Les 49 faux positifs listés dans le fichier de résultats sont les candidats du Top 10 High Upside avec scénario haut ≥45 et score <45. Les 75 manqués correspondent aux joueurs à 45+ situés après le Top 10; les cas ci-dessus illustrent des sous-estimations marquées, mais ne permettent pas d'attribuer leur cause à une absence ou à un changement de rotation.

## Facteurs vérifiés et non vérifiables

**Évalués sans fuite temporelle :** rendements et minutes des matchs antérieurs, quantiles de rendement par minute, facteurs pace/défense calculés exclusivement depuis les résultats antérieurs, classement quotidien, score réalisé selon le barème actuel, fréquences et rappels sur les trois seuils.

**Non évalués :** statut Sleeper agent libre/roster et verrouillage historique; absences annoncées à l'heure de décision; titularisations, minutes projetées, restrictions, rotations et changements de rôle datés; barèmes historiques de la ligue; identité de chaque boxscore rapprochée d'une référence statistique Sleeper par joueur-match. Les matchs ESPN sont de vrais matchs archivés, mais la comparaison ne certifie pas l'exactitude historique individuelle face à Sleeper.

L'absence d'une stratégie d'opportunités absences/rotations dans le tableau est donc **non testable**, pas une stratégie à score nul. Les situations d'échantillon court (<5 matchs scorables) sont exclues; les joueurs de ce groupe ne doivent pas être interprétés comme des potentiels faibles.

## Reproductibilité

Le collecteur et le calcul sont dans [`tools/high-upside-backtest.mjs`](../tools/high-upside-backtest.mjs), les tests PIT et métriques dans [`tests/high-upside-backtest.test.mjs`](../tests/high-upside-backtest.test.mjs), et l'instantané complet (toutes les journées, métriques, exemples, faux positifs et manqués) dans [`reports/high-upside-backtest-2026-12-05.json`](../reports/high-upside-backtest-2026-12-05.json). Régénérer les données demande un accès réseau aux calendriers/boxscores ESPN.
