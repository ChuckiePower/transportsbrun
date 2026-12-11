// Calcul des km taxés R-PASS / ECPL sur un itinéraire OSRM, et des montants.
// Module pur (sans DOM) : utilisé par la page et par les tests.

/**
 * Grilles officielles en c€/km, Euro VI (CO2 classe 1 pour l'ECPL).
 * rpassInfra : part « infrastructure » du tarif R-PASS, base de l'abattement de 13 %.
 * Elle est officielle pour la classe D (10,1) ; pour A, B et C on reprend la part de la ligne Euro VII (écart < 0,1 c€).
 */
export const VEHICULES = {
  D: {
    label: "Semi 44 t (plus de 32 t)",
    rpass: 14.6,
    rpassInfra: 10.1,
    ecpl: { 1: 22.4, 2: 21.6, 4: 18.4 },
  },
  C: {
    label: "Porteur 18 à 32 t",
    rpass: 11.5,
    rpassInfra: 7.2,
    ecpl: { 1: 16.4, 2: 15.7, 4: 13.1 },
  },
  B: {
    label: "Porteur 12 à 18 t",
    rpass: 8.8,
    rpassInfra: 5.8,
    ecpl: { 1: 14.6, 2: 14.1, 4: 12.1 },
  },
  A: {
    label: "Porteur moins de 12 t",
    rpass: 7.4,
    rpassInfra: 5.1,
    ecpl: { 1: 12.1, 2: 11.7, 4: 10.1 },
  },
};

export const DATES = { rpass: "1er janvier 2027", ecpl: "2 avril 2027" };

/** Tarifs en €/km pour un véhicule, avec ou sans l'abattement usager fréquent (−13 % de la part infrastructure). */
export function tarifs(classe = "D", co2 = 1, abattement = false) {
  const v = VEHICULES[classe] ?? VEHICULES.D;
  const rpass = (v.rpass - (abattement ? 0.13 * v.rpassInfra : 0)) / 100;
  const ecpl = (v.ecpl[co2] ?? v.ecpl[1]) / 100;
  return { rpass, ecpl };
}

function refs(step) {
  return String(step.ref ?? "")
    .toUpperCase()
    .replace(/\s+/g, "")
    .split(";")
    .filter(Boolean);
}

/**
 * Catégorie d'un petit tronçon : "RPASS", "ECPL" ou null.
 * Règles tirées des délibérations (réseaux taxés) et calées sur OpenStreetMap,
 * qui numérote encore « N 83 » l'A35 entre Sélestat et Mulhouse.
 */
export function categorie(stepRefs, lon, lat) {
  const r = new Set(stepRefs);
  // --- R-PASS (Collectivité européenne d'Alsace) ---
  if (r.has("A35")) {
    const dansEurometropole = lat > 48.483 && lat < 48.675 && lon > 7.6 && lon < 7.9;
    return dansEurometropole ? null : "RPASS";
  }
  if (r.has("A36")) return lon >= 7.14 ? "RPASS" : null; // concédée (APRR) à l'ouest de Burnhaupt
  if (r.has("D83") || r.has("N83")) {
    if (lat > 48.115 && lat < 48.265) return "RPASS"; // RD83 Sélestat – Colmar
    if (lat > 47.55 && lat <= 48.115 && lon >= 7.37) return "RPASS"; // couloir A35 Colmar – Mulhouse
    return null; // RD83 Colmar – Rouffach – Cernay : non taxée
  }
  if (r.has("D1363") || r.has("D502") || r.has("D504")) return "RPASS";
  // --- ECPL (Région Grand Est, hors Alsace) ---
  if (["A30", "A33", "A313", "N44", "N52", "N431", "N4"].some((x) => r.has(x))) return "ECPL";
  if (r.has("A31")) return lat > 48.62 ? "ECPL" : null; // concédée (APRR) au sud de Gye
  return null;
}

export function distanceKm(a, b) {
  const R = 6371.0088;
  const toRad = (d) => (d * Math.PI) / 180;
  const [lon1, lat1] = a.map(toRad);
  const [lon2, lat2] = b.map(toRad);
  const h =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Analyse un itinéraire OSRM (steps=true, geometries=geojson).
 * Renvoie les km par réseau, les tronçons à tracer et le détail par route taxée.
 */
export function analyser(route) {
  const km = { RPASS: 0, ECPL: 0, total: route.distance / 1000 };
  const traces = []; // [{cat, coords: [[lat, lon], ...]}]
  const parRoute = new Map(); // "A35|RPASS" -> km
  let courant = null;

  for (const leg of route.legs) {
    for (const step of leg.steps) {
      const g = step.geometry?.coordinates ?? [];
      const sr = refs(step);
      const nom = step.ref ? String(step.ref).split(";")[0].trim() : step.name || "";
      for (let i = 0; i + 1 < g.length; i++) {
        const a = g[i];
        const b = g[i + 1];
        const L = distanceKm(a, b);
        const cat = categorie(sr, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        if (cat) {
          km[cat] += L;
          const cle = `${libelleRoute(nom, cat, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)}|${cat}`;
          parRoute.set(cle, (parRoute.get(cle) ?? 0) + L);
        }
        if (!courant || courant.cat !== cat) {
          courant = { cat, coords: [[a[1], a[0]]] };
          traces.push(courant);
        }
        courant.coords.push([b[1], b[0]]);
      }
    }
  }

  const detail = [...parRoute.entries()]
    .map(([cle, k]) => {
      const [nom, cat] = cle.split("|");
      return { nom, cat, km: k };
    })
    .filter((d) => d.km >= 0.5)
    .sort((x, y) => y.km - x.km);

  return { km, traces, detail };
}

/** Nom lisible d'une route taxée (OSM appelle encore N 83 l'A35 Colmar – Mulhouse). */
function libelleRoute(nom, cat, lon, lat) {
  const n = nom.replace(/\s+/g, " ").trim();
  const compact = n.toUpperCase().replace(/\s/g, "");
  if (cat === "RPASS" && (compact === "D83" || compact === "N83")) {
    return lat <= 48.115 ? "A35" : "RD83";
  }
  if (/^D ?(\d+)$/i.test(n)) return n.replace(/^D ?/i, "RD");
  if (/^N ?(\d+)$/i.test(n)) return n.replace(/^N ?/i, "RN");
  if (/^A ?(\d+)$/i.test(n)) return n.replace(/^A ?/i, "A");
  return n || (cat === "RPASS" ? "Réseau R-PASS" : "Réseau ECPL");
}

/** Montants en € pour des km taxés donnés. */
export function montants(km, t, allerRetour = false) {
  const f = allerRetour ? 2 : 1;
  const rpass = km.RPASS * t.rpass * f;
  const ecpl = km.ECPL * t.ecpl * f;
  return { rpass, ecpl, janvier: rpass, avril: rpass + ecpl };
}
