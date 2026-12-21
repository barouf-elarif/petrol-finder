# ⛽ Petrol Finder

Application web pour trouver la station essence **la moins chère et la plus proche** en France, avec les prix officiels mis à jour en continu.

## Fonctionnalités

- Recherche par **adresse / ville / code postal** (autocomplétion) ou **géolocalisation**, ou clic sur la carte
- Carburants : Gazole, SP95-E10, SP95, SP98, E85, GPLc
- Rayon de recherche : 5, 10, 20 ou 30 km
- **Prix affichés directement sur la carte**, colorés du vert (moins cher) au rouge (plus cher)
- Trois tris :
  - **Meilleur plan** : coût du plein + carburant consommé pour l'aller-retour jusqu'à la station (selon la taille du plein et la consommation du véhicule)
  - **Prix** au litre
  - **Distance**
- Économie estimée par rapport à la station la plus chère
- Âge du prix signalé (les prix de plus de 3 jours sont mis en évidence, ceux de plus de 30 jours sont ignorés)
- Liens d'itinéraire Google Maps et Waze
- Préférences (carburant, rayon, plein, conso, dernière position) mémorisées dans le navigateur
- Lien partageable : `?q=Lyon&carburant=e10&rayon=20`
- **Thème clair et sombre** (menu « Thème » : Automatique, Clair, Sombre), carte assombrie en mode sombre ; aussi via `?theme=dark`
- **Outre-mer** (Guadeloupe, Martinique, Guyane, La Réunion, Mayotte, Saint-Pierre-et-Miquelon, Saint-Barthélemy, Saint-Martin) : stations classées par distance, avec un raccourci par territoire. Les prix y sont réglementés (identiques partout), donc la plus proche est la moins chère
- **Français / anglais / espagnol** : menu 🇫🇷 FR / 🇬🇧 EN / 🇪🇸 ES en haut à droite (choix mémorisé), ou `?lang=en` / `?lang=es` dans le lien ; le site s'ouvre toujours en français par défaut
- **Partager** : bouton 📲 Partager en haut avec un QR code du site, le lien à copier et le partage du téléphone (WhatsApp, SMS…) ; lien direct vers le QR code : `…/petrol-finder/#partager`
- Interface adaptée au mobile, dans le style de mon site de stage (en rouge)

## Lancer en local

Aucune dépendance ni build : c'est un site statique. Un double-clic sur `index.html` suffit, ou via un petit serveur :

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

> La géolocalisation du navigateur ne fonctionne qu'en `localhost` ou en HTTPS.

## Déployer

N'importe quel hébergement statique convient. Avec **GitHub Pages** : *Settings → Pages → Deploy from a branch → `main` / root*.

## Sources de données

- Prix : [Prix des carburants en France – flux instantané v2](https://data.economie.gouv.fr/explore/dataset/prix-des-carburants-en-france-flux-instantane-v2/) (Ministère de l'Économie, licence Ouverte)
- Géocodage : [Géoplateforme IGN](https://geoservices.ign.fr/documentation/services/services-geoplateforme/geocodage)
- Stations d'outre-mer : © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL), enregistrées dans `data/stations-outre-mer.js`. Pour les mettre à jour : `python3 scripts/maj-stations-outre-mer.py`
- Fond de carte : [Plan IGN](https://geoservices.ign.fr/services-geoplateforme-diffusion) (Géoplateforme, sans clé), affiché avec [Leaflet](https://leafletjs.com/)

## Limites

- Les distances sont calculées à vol d'oiseau ; le coût du trajet utilise une estimation routière (× 1,3).
- Le jeu de données officiel ne contient pas l'enseigne des stations, seulement l'adresse.
- Outre-mer : aucun prix n'est publié en open data ; l'app renvoie vers le site de la préfecture pour le prix du mois.
