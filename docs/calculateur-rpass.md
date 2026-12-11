# Calculateur R-PASS & ECPL

Page statique servie à l'adresse `/calculateur-r-pass-ecpl` (fichiers dans `public/calculateur-r-pass-ecpl/`, réécriture et
CSP dédiée dans `next.config.ts` ; l'ancienne adresse `/calculateur` y redirige). Elle estime la taxe poids lourds d'un transport : R-PASS en Alsace
dès le 1er janvier 2027, écocontribution ECPL dans le reste du Grand Est dès le 2 avril 2027.

## Fonctionnement

1. Adresses : Géoplateforme IGN (France) et Photon (étranger), sans clé.
2. Itinéraire : OSRM (`router.project-osrm.org`, profil voiture), jusqu'à 3 variantes, ou une étape imposée.
3. `taxe.js` découpe l'itinéraire et compte les km sur les routes taxées
   (A35 et A36 non concédées hors Eurométropole, RD83 Sélestat–Colmar, RD1363, RD502, RD504 ;
   A30, A31 non concédée, A33, A313, RN4, RN44, RN52, RN431), puis applique les grilles officielles.
4. Fond de carte OpenStreetMap (tile.openstreetmap.org, usage modéré), Leaflet 1.9.4 copié dans `vendor/`.

Tarifs et règles de découpe : en haut de `public/calculateur-r-pass-ecpl/taxe.js`.

## Limites

- Le serveur public OSRM est gratuit, sans garantie, réservé à un usage modéré, et calcule un itinéraire
  de voiture. Pour un usage intensif ou un vrai itinéraire poids lourd : OpenRouteService
  (profil `driving-hgv`, clé gratuite) derrière une route API.
- Estimation à environ 5 km près : le relevé du boîtier télépéage fait foi.
