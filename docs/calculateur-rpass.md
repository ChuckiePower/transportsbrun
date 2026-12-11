# Calculateur R-PASS & ECPL

Page statique servie à l'adresse `/calculateur-r-pass-ecpl` (fichiers dans `public/calculateur-r-pass-ecpl/`, réécriture et
CSP dédiée dans `next.config.ts` ; l'ancienne adresse `/calculateur` y redirige). Elle estime la taxe poids lourds d'un transport : R-PASS en Alsace
dès le 1er janvier 2027, écocontribution ECPL dans le reste du Grand Est dès le 2 avril 2027.

## Fonctionnement

1. Adresses : Géoplateforme IGN (France) et Photon (étranger), appelées par la page, sans clé.
2. Itinéraire : `/api/calculateur` (src/app/api/calculateur, src/lib/calculateur) interroge Valhalla
   en profil poids lourd (poids, essieu, hauteur, longueur, ADR), avec jusqu'à 3 variantes ou une étape.
3. Kilomètres taxés : `trace_attributes` rend la suite exacte des voies OpenStreetMap de l'itinéraire,
   comparées à `src/lib/calculateur/reseau-taxe.json` (2 837 voies : R-PASS ≈ 211 km, ECPL ≈ 534 km,
   pour 204 et 525 km annoncés officiellement).
4. Carte : MapLibre GL (version CSP, dans `vendor/`) et fond OpenFreeMap, sans clé ni quota ;
   le tracé des deux réseaux est dans `reseau.geojson`.
5. Réponses gardées 24 h (CDN + mémoire) ; 40 calculs par IP et par 10 minutes.

Tarifs : en haut de `public/calculateur-r-pass-ecpl/taxe.js`.

## Mettre à jour le réseau taxé

Si une collectivité modifie son réseau, ou une fois par an pour suivre OpenStreetMap :
voir `scripts/calculateur/classify.py` (deux requêtes Overpass, puis le script).

## Moteur d'itinéraire

Par défaut, le serveur public Valhalla de FOSSGIS (gratuit, usage raisonnable). Pour ne dépendre de
personne : `deploy/valhalla/compose.yml` sur le VPS, puis `VALHALLA_URL=http://valhalla:8002` dans `.env`.
Sur Vercel, `VALHALLA_URL` peut pointer vers ce moteur s'il est publié derrière le reverse proxy.
