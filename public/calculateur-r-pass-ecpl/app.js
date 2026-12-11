import { VEHICULES, tarifs, montants, decoder } from "./taxe.js";

const DEPOT = {
  label: "Transports Brun, 1 rue de l'Ancienne Briqueterie, Saint-Hippolyte",
  lat: 48.2185225,
  lon: 7.3924954,
};
const BIAIS = { lat: 48.22, lon: 7.39 };
const STYLE_CARTE = "https://tiles.openfreemap.org/styles/positron";

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const num = (n, d = 0) =>
  n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n) =>
  n.toLocaleString("fr-FR", {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ */
/* Recherche d'adresses : Géoplateforme IGN (France), Photon (étranger) */
/* ------------------------------------------------------------------ */

async function chercherFrance(q, signal) {
  const params = `q=${encodeURIComponent(q)}&limit=5&autocomplete=1&lat=${BIAIS.lat}&lon=${BIAIS.lon}`;
  for (const base of [
    "https://data.geopf.fr/geocodage/search?",
    "https://api-adresse.data.gouv.fr/search/?",
  ]) {
    try {
      const r = await fetch(base + params, { signal });
      if (!r.ok) continue;
      const j = await r.json();
      return (j.features ?? []).map((f) => ({
        label: f.properties.label,
        detail: [f.properties.postcode, f.properties.context].filter(Boolean).join(" · "),
        lat: f.geometry.coordinates[1],
        lon: f.geometry.coordinates[0],
      }));
    } catch (e) {
      if (e.name === "AbortError") throw e;
    }
  }
  return [];
}

async function chercherMonde(q, signal) {
  try {
    const r = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=fr&lat=${BIAIS.lat}&lon=${BIAIS.lon}`,
      { signal },
    );
    if (!r.ok) return [];
    const j = await r.json();
    return (j.features ?? []).map((f) => {
      const p = f.properties;
      const rue = [p.housenumber, p.street].filter(Boolean).join(" ");
      return {
        label: [p.name ?? rue, p.city && p.city !== p.name ? p.city : null]
          .filter(Boolean)
          .join(", "),
        detail: [p.postcode, p.state, p.country].filter(Boolean).join(" · "),
        pays: p.countrycode,
        lat: f.geometry.coordinates[1],
        lon: f.geometry.coordinates[0],
      };
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    return [];
  }
}

async function chercher(q, signal) {
  const [fr, monde] = await Promise.all([chercherFrance(q, signal), chercherMonde(q, signal)]);
  const etranger = monde.filter((m) => m.pays && m.pays !== "FR").slice(0, 3);
  const liste = fr.length ? [...fr, ...etranger] : monde;
  return liste.filter((x) => x.label).slice(0, 8);
}

/** Champ d'adresse avec liste de suggestions, navigable au clavier. */
function champAdresse(inputId) {
  const input = $(inputId);
  const liste = $(`${inputId}-list`);
  const etat = { choix: null, items: [], actif: -1, ctrl: null, minuterie: null };

  const fermer = () => {
    liste.hidden = true;
    input.setAttribute("aria-expanded", "false");
    etat.actif = -1;
  };
  const afficher = () => {
    liste.innerHTML = "";
    etat.items.forEach((it, i) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.id = `${inputId}-opt-${i}`;
      li.setAttribute("aria-selected", i === etat.actif ? "true" : "false");
      li.textContent = it.label;
      if (it.detail) {
        const s = document.createElement("small");
        s.textContent = it.detail;
        li.append(s);
      }
      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        choisir(it);
      });
      liste.append(li);
    });
    liste.hidden = etat.items.length === 0;
    input.setAttribute("aria-expanded", String(!liste.hidden));
  };
  const choisir = (it) => {
    etat.choix = it;
    input.value = it.label;
    fermer();
  };

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "false");
  input.addEventListener("input", () => {
    etat.choix = null;
    clearTimeout(etat.minuterie);
    const q = input.value.trim();
    if (q.length < 3) {
      etat.items = [];
      afficher();
      return;
    }
    etat.minuterie = setTimeout(async () => {
      etat.ctrl?.abort();
      etat.ctrl = new AbortController();
      try {
        etat.items = await chercher(q, etat.ctrl.signal);
        etat.actif = -1;
        afficher();
      } catch {
        /* requête remplacée par une plus récente */
      }
    }, 250);
  });
  input.addEventListener("keydown", (e) => {
    if (liste.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = etat.items.length;
      etat.actif = (etat.actif + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      afficher();
      input.setAttribute("aria-activedescendant", `${inputId}-opt-${etat.actif}`);
    } else if (e.key === "Enter" && etat.actif >= 0) {
      e.preventDefault();
      choisir(etat.items[etat.actif]);
    } else if (e.key === "Escape") {
      fermer();
    }
  });
  input.addEventListener("blur", () => setTimeout(fermer, 120));

  return {
    /** Le point choisi, ou la première suggestion pour le texte tapé. */
    async point() {
      if (etat.choix) return etat.choix;
      const q = input.value.trim();
      if (!q) return null;
      const r = await chercher(q);
      if (r[0]) choisir(r[0]);
      return r[0] ?? null;
    },
    definir(it) {
      etat.choix = it;
      input.value = it.label;
    },
    vider() {
      etat.choix = null;
      input.value = "";
    },
  };
}

/* ------------------------------------------------------------------ */
/* Calcul et affichage                                                 */
/* ------------------------------------------------------------------ */

const depart = champAdresse("depart");
const arrivee = champAdresse("arrivee");
const etape = champAdresse("etape");
depart.definir(DEPOT);

const selVehicule = $("vehicule");
for (const [k, v] of Object.entries(VEHICULES)) selVehicule.append(new Option(v.label, k));

$("toggle-etape").addEventListener("click", () => {
  const champ = $("etape-field");
  champ.hidden = !champ.hidden;
  $("toggle-etape").textContent = champ.hidden ? "+ Ajouter une étape" : "− Retirer l'étape";
  if (champ.hidden) etape.vider();
  else $("etape").focus();
});

let itineraires = [];
let choisi = 0;

function options() {
  return {
    t: tarifs(selVehicule.value, Number($("co2").value), $("abattement").checked),
    ar: $("ar").checked,
    prix: parseFloat($("prix").value),
  };
}

function duree(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h ${String(m).padStart(2, "0")}` : `${m} min`;
}

function afficherAlternatives() {
  const zone = $("alternatives");
  zone.innerHTML = "";
  zone.hidden = itineraires.length < 2;
  if (zone.hidden) return;
  itineraires.forEach((it, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "alt";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(i === choisi));
    const titre = document.createElement("strong");
    titre.textContent = `Itinéraire ${i + 1} · ${num(it.km.total)} km · ${duree(it.duree)}`;
    const sous = document.createElement("span");
    sous.textContent = `${it.resume.join(", ") || "—"} · ${num(it.km.RPASS, 1)} km R-PASS · ${num(it.km.ECPL, 1)} km ECPL`;
    b.append(titre, sous);
    b.addEventListener("click", () => {
      choisi = i;
      afficher();
    });
    zone.append(b);
  });
}

function afficher() {
  if (!itineraires.length) return;
  const { t, ar, prix } = options();
  const it = itineraires[choisi];
  const m = montants(it.km, t, ar);
  const f = ar ? 2 : 1;

  afficherAlternatives();
  $("t-janvier").textContent = eur.format(m.janvier);
  $("t-avril").textContent = eur.format(m.avril);
  const aPrix = Number.isFinite(prix) && prix > 0;
  $("t-janvier-pct").textContent = aPrix ? `soit ${pct(m.janvier / prix)} du prix` : "R-PASS seul";
  $("t-avril-pct").textContent = aPrix ? `soit ${pct(m.avril / prix)} du prix` : "R-PASS + ECPL";
  $("k-rpass").textContent = `${num(it.km.RPASS * f, 1)} km`;
  $("k-ecpl").textContent = `${num(it.km.ECPL * f, 1)} km`;
  $("k-total").textContent = `${num(it.km.total * f)} km`;

  const ul = $("detail-list");
  ul.innerHTML = "";
  if (!it.detail.length) {
    const li = document.createElement("li");
    li.className = "none";
    li.textContent = "Aucune route taxée sur cet itinéraire.";
    ul.append(li);
  }
  for (const d of it.detail) {
    const li = document.createElement("li");
    const gauche = document.createElement("span");
    gauche.textContent = d.route;
    const tag = document.createElement("span");
    tag.className = `tag ${d.reseau === "RPASS" ? "tag-rpass" : "tag-ecpl"}`;
    tag.textContent = d.reseau === "RPASS" ? "R-PASS" : "ECPL";
    gauche.append(tag);
    const droite = document.createElement("span");
    const taux = d.reseau === "RPASS" ? t.rpass : t.ecpl;
    droite.textContent = `${num(d.km * f, 1)} km · ${eur.format(d.km * f * taux)}`;
    li.append(gauche, droite);
    ul.append(li);
  }

  const morceaux = [];
  const suffixe = ar ? " (aller-retour)" : "";
  if (it.km.RPASS > 0)
    morceaux.push(
      `Taxe R-PASS${suffixe} : ${num(it.km.RPASS * f, 1)} km × ${num(t.rpass, 3)} €/km = ${eur.format(m.rpass)} HT`,
    );
  if (it.km.ECPL > 0)
    morceaux.push(
      `Écocontribution ECPL${suffixe}, dès le 2 avril 2027 : ${num(it.km.ECPL * f, 1)} km × ${num(t.ecpl, 3)} €/km = ${eur.format(m.ecpl)} HT`,
    );
  $("ligne").textContent = morceaux.length
    ? morceaux.join(" — ")
    : "Aucune taxe à refacturer sur ce trajet.";

  dessiner(it);
}

/* ------------------------------------------------------------------ */
/* Carte : MapLibre + OpenFreeMap (sans clé ni quota)                   */
/* ------------------------------------------------------------------ */

let carte = null;
let carteChargee = null;

function initCarte() {
  if (carte || !window.maplibregl) return carteChargee;
  maplibregl.setWorkerUrl(new URL("vendor/maplibre-gl-csp-worker.js", document.baseURI).href);
  carte = new maplibregl.Map({
    container: "map",
    style: STYLE_CARTE,
    center: [DEPOT.lon, DEPOT.lat],
    zoom: 7,
    attributionControl: { compact: true },
    cooperativeGestures: true,
    locale: {
      "CooperativeGesturesHandler.WindowsHelpText": "Ctrl + molette pour zoomer",
      "CooperativeGesturesHandler.MacHelpText": "⌘ + molette pour zoomer",
      "CooperativeGesturesHandler.MobileHelpText": "Deux doigts pour déplacer la carte",
      "NavigationControl.ZoomIn": "Zoomer",
      "NavigationControl.ZoomOut": "Dézoomer",
    },
  });
  carte.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
  carteChargee = new Promise((ok) =>
    carte.on("load", () => {
      const vide = { type: "FeatureCollection", features: [] };
      carte.addSource("reseau", { type: "geojson", data: "reseau.geojson" });
      carte.addSource("trajet", { type: "geojson", data: vide });
      carte.addSource("bornes", { type: "geojson", data: vide });
      const ligne = { "line-join": "round", "line-cap": "round" };
      carte.addLayer({
        id: "reseau",
        type: "line",
        source: "reseau",
        layout: ligne,
        paint: {
          "line-color": ["match", ["get", "reseau"], "RPASS", "#2b3a9f", "#e0a100"],
          "line-width": 3,
          "line-opacity": 0.22,
        },
      });
      carte.addLayer({
        id: "trajet-fond",
        type: "line",
        source: "trajet",
        layout: ligne,
        paint: { "line-color": "#ffffff", "line-width": 9 },
      });
      carte.addLayer({
        id: "trajet",
        type: "line",
        source: "trajet",
        layout: ligne,
        paint: {
          "line-color": [
            "match",
            ["get", "reseau"],
            "RPASS",
            "#2b3a9f",
            "ECPL",
            "#e0a100",
            "#8a93a6",
          ],
          "line-width": ["match", ["get", "reseau"], "libre", 4.5, 6],
        },
      });
      carte.addLayer({
        id: "bornes",
        type: "circle",
        source: "bornes",
        paint: {
          "circle-radius": 7,
          "circle-color": ["match", ["get", "role"], "depart", "#14213d", "#ffc21a"],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 3,
        },
      });
      ok();
    }),
  );
  return carteChargee;
}

async function dessiner(it) {
  await initCarte();
  if (!carte) return;
  carte.resize();
  const pts = decoder(it.trace).map(([la, lo]) => [lo, la]);
  const features = it.troncons.map(([a, b, r]) => ({
    type: "Feature",
    properties: { reseau: r ?? "libre" },
    geometry: { type: "LineString", coordinates: pts.slice(a, b + 1) },
  }));
  carte.getSource("trajet").setData({ type: "FeatureCollection", features });
  carte.getSource("bornes").setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { role: "depart" },
        geometry: { type: "Point", coordinates: pts[0] },
      },
      {
        type: "Feature",
        properties: { role: "arrivee" },
        geometry: { type: "Point", coordinates: pts.at(-1) },
      },
    ],
  });
  const lons = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  carte.fitBounds(
    [
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    ],
    { padding: 36, duration: 600 },
  );
}

/* ------------------------------------------------------------------ */

async function calculer(e) {
  e?.preventDefault();
  const err = $("erreur");
  err.hidden = true;
  const bouton = $("calculer");
  bouton.disabled = true;
  bouton.firstElementChild.textContent = "Calcul en cours…";
  try {
    const [p1, p2, pe] = await Promise.all([
      depart.point(),
      arrivee.point(),
      $("etape-field").hidden ? null : etape.point(),
    ]);
    if (!p1) throw new Error("Indiquez un départ.");
    if (!p2) throw new Error("Indiquez une arrivée.");
    const pts = [p1, pe, p2]
      .filter(Boolean)
      .map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`)
      .join("|");
    const url = `/api/calculateur?pts=${encodeURIComponent(pts)}&classe=${selVehicule.value}&adr=${$("adr").checked ? 1 : 0}`;
    const r = await fetch(url);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.itineraires?.length)
      throw new Error(j.erreur ?? "Le calcul n'a pas abouti. Réessayez.");
    itineraires = j.itineraires;
    choisi = 0;
    $("vide").hidden = true;
    $("resultat").hidden = false;
    afficher();
    if (window.matchMedia("(max-width: 60rem)").matches)
      $("resultat").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (ex) {
    err.textContent = ex.message || "Une erreur est survenue.";
    err.hidden = false;
  } finally {
    bouton.disabled = false;
    bouton.firstElementChild.textContent = "Calculer";
  }
}

$("form").addEventListener("submit", calculer);
for (const id of ["co2", "ar", "abattement", "prix"]) $(id).addEventListener("input", afficher);
// Le gabarit et l'ADR changent l'itinéraire lui-même : on recalcule
for (const id of ["vehicule", "adr"])
  $(id).addEventListener("change", () => {
    if (itineraires.length) calculer();
  });

$("copier").addEventListener("click", async () => {
  const b = $("copier");
  try {
    await navigator.clipboard.writeText($("ligne").textContent);
    b.textContent = "Copié";
  } catch {
    b.textContent = "Sélectionnez le texte";
  }
  setTimeout(() => (b.textContent = "Copier"), 1800);
});
