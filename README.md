# CarbuMalin

Trouvez la station-service la moins chère autour de vous, d'après les prix que les stations déclarent au gouvernement.

## Ce que fait l'appli

- Liste les stations dans un rayon de 3 à 50 km, de la moins chère à la plus chère, pour le carburant choisi (E10, gazole, SP95, SP98, E85, GPLc).
- Affiche l'écart de prix avec la station la moins chère et les prix des autres carburants de chaque station.
- Calcule le **coût réel du plein** : le prix du plein plus le carburant consommé pour l'aller-retour jusqu'à la station.
- Filtre les stations **ouvertes maintenant**, celles ouvertes 24 h/24 et celles dont le prix a moins de 3 jours.
- Permet de **suivre ses stations habituelles** (★), affichées en haut de la page avec leur prix du moment.
- Propose des adresses pendant la saisie, et fournit un **lien partageable** (`?fuel=gazole&r=10&q=Lyon`).
- Montre les stations sur une carte, avec l'itinéraire vers chacune.

Les préférences, les favoris et les enseignes déjà chargées sont gardés dans le navigateur (`localStorage`). Il n'y a ni compte ni serveur.

## Sources des données

- **Prix et horaires** : [Prix des carburants en France, flux instantané v2](https://data.economie.gouv.fr/explore/dataset/prix-des-carburants-en-france-flux-instantane-v2/) (data.economie.gouv.fr, Licence Ouverte 2.0).
- **Adresses** : [service de géocodage de la Géoplateforme IGN](https://geoservices.ign.fr/documentation/services/services-geoplateforme/geocodage) (Base Adresse Nationale).
- **Enseignes** : © [contributeurs OpenStreetMap](https://www.openstreetmap.org/copyright), via l'API Overpass, rapprochées de chaque station par leur position.
- **Fond de carte** : Esri World Street Map, affiché avec [Leaflet](https://leafletjs.com/).

Les prix sont ceux déclarés par les stations et peuvent différer à la pompe.

## Lancer l'appli

L'appli tient dans un seul fichier `index.html`, sans installation ni compilation.

- **En ligne** : publiez le dossier sur GitHub Pages (ou tout hébergement statique). Le bouton « Me localiser » exige une page en **HTTPS**.
- **En local** : depuis le dossier, lancez par exemple `python3 -m http.server 8000`, puis ouvrez <http://localhost:8000>. En ouvrant directement le fichier (`file://`), la localisation ne marche pas.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | L'appli complète (HTML, CSS et JavaScript) |
| `logo.png` | Logo 512 × 512, aussi utilisé comme icône |
| `favicon-32.png` | Icône d'onglet |
| `apple-touch-icon.png` | Icône d'écran d'accueil sur iPhone et iPad |
| `manifest.json` | Fiche de l'appli installable (nom, couleurs, icônes) |
| `sw.js` | Service worker : ouverture sans réseau, derniers prix connus hors ligne |
| `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | Icônes Android |
| `.github/workflows/apk.yml` | Construction de l'APK et de l'AAB sur GitHub |
| `.github/scripts/twa-manifest.js` | Réglages de l'appli Android, déduits du dépôt |

> À chaque mise à jour de `index.html`, changez `VERSION` en haut de `sw.js` (`carbumalin-v2`, `v3`…) pour que les téléphones récupèrent la nouvelle version.

## Créer l'APK Android (avec GitHub)

Le workflow `.github/workflows/apk.yml` fabrique l'APK et l'AAB sur les serveurs de GitHub, avec [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap). L'appli Android ouvre le site en plein écran (Trusted Web Activity) : chaque mise à jour du site arrive dans l'appli sans republier.

**Une seule fois :**

1. Publiez le site sur GitHub Pages et vérifiez qu'il s'ouvre.
2. Dans le dépôt : **Settings → Secrets and variables → Actions → New repository secret**, nom `KEYSTORE_PASSWORD`, avec un mot de passe d'au moins 8 caractères. Notez-le en lieu sûr.
3. **Actions → Construire l'APK Android → Run workflow**.
4. À la fin, téléchargez l'artefact **nouvelle-cle**, ouvrez `KEYSTORE_BASE64.txt` et copiez tout son contenu dans un nouveau secret `KEYSTORE_BASE64`. Gardez aussi une copie de ce fichier hors de GitHub, puis supprimez l'artefact.
5. Mettez le fichier `assetlinks.json` (artefact **CarbuMalin-x.y.z**) dans `.well-known/assetlinks.json` à la racine du domaine, c'est-à-dire dans le dépôt `<compte>.github.io`, avec un fichier vide `.nojekyll` à la racine de ce dépôt.

**À chaque nouvelle version :** relancez le workflow avec un nouveau numéro (1.1.0…). La même clé est réutilisée et le code de version augmente tout seul.

Sans la clé et son mot de passe, aucune mise à jour ne pourra être publiée sur le Play Store.

Variables facultatives (**Settings → Secrets and variables → Actions → Variables**) : `SITE_URL` si le site n'est pas à `https://<compte>.github.io/<dépôt>/`, et `PACKAGE_ID` pour choisir l'identifiant de l'appli (par défaut `io.github.<compte>.carbumalin`).
