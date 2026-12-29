# CarbuMalin

Trouvez la station-service la moins chère **autour de vous** ou **sur votre trajet**, d'après les prix que les stations déclarent au gouvernement.

- Site : <https://almeldawy.github.io/CarbuMalin/>
- Appli Android : <https://github.com/almeldawy/CarbuMalin/releases/latest/download/CarbuMalin.apk>

## Ce que fait l'appli

**Autour de moi**
- Stations dans un rayon de 3 à 50 km, pour le carburant choisi (E10, gazole, SP95, SP98, E85, GPLc).
- Distance par la route pour les stations les mieux placées, coût réel du plein (carburant de l'aller-retour compris).
- Boutons Domicile et Travail pour relancer une recherche en un appui.

**Sur mon trajet**
- Départ (votre position par défaut) et arrivée, avec suggestions d'adresses.
- Itinéraire en voiture, puis toutes les stations à moins de 1, 2 ou 5 km de la route.
- Pour chaque station : position sur le trajet (km), détour estimé, coût réel du plein détour compris. Tri par prix, coût réel ou ordre sur la route.

**Partout**
- Écart de prix avec la moins chère, économie sur un plein et **sur un an** (selon vos km annuels).
- Couleurs sur la carte : vert = parmi les moins chères, orange = parmi les plus chères.
- Filtres : prix récents, ouverte maintenant, 24 h/24, **enseigne** et **services** (lavage, gonflage, boutique…).
- **Fiche station** : tous les prix et leur date, horaires de la semaine, services, itinéraire (choix du GPS), partage d'un lien vers la station.
- Stations suivies (★) à ranger dans l'ordre voulu, avec tendance des prix, lien partageable, fonctionnement hors ligne (derniers prix connus).

Les réglages, stations suivies et enseignes déjà chargées restent dans le navigateur ou le téléphone. Il n'y a ni compte ni serveur.

## Appli Android

Le workflow `.github/workflows/apk.yml` reconstruit l'APK à chaque modification du dépôt, l'essaie sur un téléphone Android virtuel (`tests/test_emulateur.py`, résultats et captures dans la branche `resultats-test`) et le publie, si le test réussit, dans **Releases** (les 3 dernières versions sont gardées). L'appli contient tout le site (pas besoin de réseau pour l'ouvrir), s'affiche en plein écran, garde l'écran allumé, demande la position seulement quand on en a besoin, propose le choix du GPS pour l'itinéraire et signale les nouvelles versions.

Mise à jour : installer le nouvel APK par-dessus l'ancien.

La clé de signature est `android/app/carbumalin.keystore`. Pour la protéger, on peut la mettre dans les secrets du dépôt (`CARBU_KEYSTORE_B64`, `CARBU_KS_PASS`, `CARBU_KEY_PASS`, `CARBU_KEY_ALIAS`) : le workflow les utilise automatiquement s'ils existent.

## Sources des données

- **Prix et horaires** : [Prix des carburants en France, flux instantané v2](https://data.economie.gouv.fr/explore/dataset/prix-des-carburants-en-france-flux-instantane-v2/) (Licence Ouverte 2.0).
- **Adresses** : [géocodage de la Géoplateforme IGN](https://geoservices.ign.fr/documentation/services/services-geoplateforme/geocodage) (Base Adresse Nationale).
- **Itinéraires** : [OSRM](https://project-osrm.org/) (données OpenStreetMap).
- **Enseignes** : © [contributeurs OpenStreetMap](https://www.openstreetmap.org/copyright), via Overpass.
- **Carte** : Esri World Street Map, avec [Leaflet](https://leafletjs.com/) (inclus dans `vendor/`).

Les prix sont ceux déclarés par les stations et peuvent différer à la pompe.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | Page de l'appli |
| `css/style.css`, `js/app.js` | Styles et fonctionnement |
| `css/mouvement.css`, `js/mouvement.js` | Animations : prix qui défilent, listes qui glissent, fiches à tirer |
| `vendor/mouvement/` | NumberFlow, dnd kit (MIT) et licence des icônes Tabler (MIT) |
| `vendor/leaflet/`, `fonts/` | Carte et polices, inclus pour fonctionner hors ligne |
| `manifest.json`, `sw.js` | Appli installable et mode hors ligne (site) |
| `android/` | Projet de l'appli Android |
| `tests/` | Tests automatiques (navigateur, données simulées) |
| `original/` | Anciennes versions de `index.html` et `sw.js`, pour revenir en arrière (29/12/2026 : fichiers `*-avant-mouvement*`) |

> À chaque mise à jour du site, augmentez `VERSION` en haut de `sw.js` (`carbumalin-v8`…) pour que les téléphones récupèrent la nouvelle version.
