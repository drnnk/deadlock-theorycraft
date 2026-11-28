# Deadlock Theorycraft

**Quel item acheter maintenant ?** Tu choisis ton héros, tes items et tes âmes en poche. L'outil classe
tous les items achetables selon leur gain (dégâts et survie) par âme dépensée, et explique pourquoi.

Site : https://drnnk.github.io/deadlock-theorycraft/ (PC, tablette, téléphone).

## Ce qui est calculé

- Arme : dégâts par balle, cadence, chargeur, rechargement, baisse avec la distance, tirs à la tête,
  DPS en rafale et soutenu.
- Survie : PV, résistances (empilement multiplicatif), barrières, régénération, vol de vie, sur la
  durée du combat choisie.
- Sorts : dégâts par lancer, bonus de puissance spirituelle, temps de recharge, charges, et pour
  chaque achat « tel sort gagne X % parce que… ».
- Effets passifs des items en valeur moyenne (poison, éclairs, bonus conditionnels…).
- Bonus d'investissement par arbre, prix réduit des améliorations, revente (50 %).
- Statistiques réelles des joueurs (items les plus achetés par minute de jeu, par héros).
- Profils des héros sans item : arme, spirit ou hybride ; fragile, moyen ou solide.

Les effets actifs ne sont pas comptés. Les hypothèses à vérifier dans le sandbox du jeu sont listées
dans l'onglet « À vérifier ».

## Mise à jour automatique

Une tâche GitHub vérifie toutes les heures la version du jeu. À chaque patch : nouvelles données,
tests du moteur, republication du site, et une issue « Nouveau patch » (notification par e-mail).
Si les données sont suspectes ou si un test échoue, l'ancienne version reste en ligne et une issue
d'alerte est ouverte.

## Développement

```bash
npm run update   # télécharge les données (api.deadlock-api.com)
npm test         # tests du moteur
npm run build    # produit dist/index.html (un seul fichier)
```

Données : [deadlock-api.com](https://deadlock-api.com), extraites des fichiers du jeu.
Site de fan non officiel, non affilié à Valve. Deadlock et ses visuels appartiennent à Valve Corporation.
