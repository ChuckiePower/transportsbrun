import { VEHICULES, tarifs, analyser, montants } from "./taxe.js";

const DEPOT = { label: "Dépôt Transports Brun, Saint-Hippolyte", lat: 48.2185225, lon: 7.3924954 };
const BIAIS = { lat: 48.22, lon: 7.39 };
const OSRM = "https://router.project-osrm.org/route/v1/driving/";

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
/* Recherche d'adresses : Géoplateforme (France), Photon (étranger)    */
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
/* Itinéraire, calcul et affichage                                    */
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

let carte = null;
let calque = null;
let routes = [];
let choisie = 0;

function nomRoutes(route) {
  const brut = route.legs.map((l) => l.summary).join(", ");
  const vus = new Set();
  return brut
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) =>
      s
        .replace(/^N 83$/, "A35")
        .replace(/^D (\d+)/, "RD$1")
        .replace(/^A (\d+)/, "A$1")
        .replace(/^N (\d+)/, "RN$1"),
    )
    .filter((s) => (vus.has(s) ? false : vus.add(s)))
    .slice(0, 3)
    .join(", ");
}

function options() {
  return {
    t: tarifs(selVehicule.value, Number($("co2").value), $("abattement").checked),
    ar: $("ar").checked,
    prix: parseFloat($("prix").value),
  };
}

function afficherAlternatives() {
  const zone = $("alternatives");
  zone.innerHTML = "";
  if (routes.length < 2) {
    zone.hidden = true;
    return;
  }
  zone.hidden = false;
  routes.forEach((r, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "alt";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(i === choisie));
    const titre = document.createElement("strong");
    titre.textContent = `Itinéraire ${i + 1} · ${num(r.a.km.total)} km`;
    const sous = document.createElement("span");
    sous.textContent = `${nomRoutes(r.route) || "—"} · ${num(r.a.km.RPASS)} km R-PASS · ${num(r.a.km.ECPL)} km ECPL`;
    b.append(titre, sous);
    b.addEventListener("click", () => {
      choisie = i;
      afficher();
    });
    zone.append(b);
  });
}

function afficher() {
  if (!routes.length) return;
  const { t, ar, prix } = options();
  const { a } = routes[choisie];
  const m = montants(a.km, t, ar);

  afficherAlternatives();
  $("t-janvier").textContent = eur.format(m.janvier);
  $("t-avril").textContent = eur.format(m.avril);
  const aPrix = Number.isFinite(prix) && prix > 0;
  $("t-janvier-pct").textContent = aPrix ? `soit ${pct(m.janvier / prix)} du prix` : "R-PASS seul";
  $("t-avril-pct").textContent = aPrix ? `soit ${pct(m.avril / prix)} du prix` : "R-PASS + ECPL";

  const f = ar ? 2 : 1;
  $("k-rpass").textContent = `${num(a.km.RPASS * f)} km`;
  $("k-ecpl").textContent = `${num(a.km.ECPL * f)} km`;
  $("k-total").textContent = `${num(a.km.total * f)} km`;

  const ul = $("detail-list");
  ul.innerHTML = "";
  if (!a.detail.length) {
    const li = document.createElement("li");
    li.className = "none";
    li.textContent = "Aucune route taxée sur cet itinéraire.";
    ul.append(li);
  }
  for (const d of a.detail) {
    const li = document.createElement("li");
    const gauche = document.createElement("span");
    gauche.textContent = d.nom;
    const tag = document.createElement("span");
    tag.className = `tag ${d.cat === "RPASS" ? "tag-rpass" : "tag-ecpl"}`;
    tag.textContent = d.cat === "RPASS" ? "R-PASS" : "ECPL";
    gauche.append(tag);
    const droite = document.createElement("span");
    const taux = d.cat === "RPASS" ? t.rpass : t.ecpl;
    droite.textContent = `${num(d.km * f)} km · ${eur.format(d.km * f * taux)}`;
    li.append(gauche, droite);
    ul.append(li);
  }

  const morceaux = [];
  const suffixe = ar ? " (aller-retour)" : "";
  if (a.km.RPASS >= 0.5)
    morceaux.push(
      `Taxe R-PASS${suffixe} : ${num(a.km.RPASS * f)} km × ${num(t.rpass, 3)} €/km = ${eur.format(m.rpass)} HT`,
    );
  if (a.km.ECPL >= 0.5)
    morceaux.push(
      `Écocontribution ECPL${suffixe}, dès le 2 avril 2027 : ${num(a.km.ECPL * f)} km × ${num(t.ecpl, 3)} €/km = ${eur.format(m.ecpl)} HT`,
    );
  $("ligne").textContent = morceaux.length
    ? morceaux.join(" — ")
    : "Aucune taxe à refacturer sur ce trajet.";

  dessiner(a);
}

function dessiner(a) {
  if (!window.L) return;
  if (!carte) {
    carte = L.map("map", { scrollWheelZoom: false, attributionControl: true });
    L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
      maxZoom: 18,
      subdomains: "abcd",
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · &copy; CARTO',
    }).addTo(carte);
  }
  calque?.remove();
  calque = L.featureGroup();
  const styles = {
    RPASS: { color: "#2b3a9f", weight: 6, opacity: 0.95 },
    ECPL: { color: "#e0a100", weight: 6, opacity: 0.95 },
    null: { color: "#9aa3b5", weight: 4, opacity: 0.9 },
  };
  for (const tr of a.traces) L.polyline(tr.coords, styles[tr.cat]).addTo(calque);
  const premier = a.traces[0]?.coords[0];
  const dernier = a.traces.at(-1)?.coords.at(-1);
  const pastille = (p, couleur) =>
    L.circleMarker(p, {
      radius: 7,
      color: "#fff",
      weight: 3,
      fillColor: couleur,
      fillOpacity: 1,
    }).addTo(calque);
  if (premier) pastille(premier, "#14213d");
  if (dernier) pastille(dernier, "#ffc21a");
  calque.addTo(carte);
  setTimeout(() => {
    carte.invalidateSize();
    carte.fitBounds(calque.getBounds(), { padding: [24, 24] });
  }, 50);
}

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
    const pts = [p1, pe, p2].filter(Boolean);
    const coords = pts.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
    const alt = pts.length === 2 ? "&alternatives=3" : "";
    const r = await fetch(`${OSRM}${coords}?overview=false&steps=true&geometries=geojson${alt}`);
    if (!r.ok) throw new Error("Le calcul d'itinéraire ne répond pas. Réessayez dans un instant.");
    const j = await r.json();
    if (j.code !== "Ok" || !j.routes?.length)
      throw new Error("Aucun itinéraire trouvé entre ces deux points.");
    routes = j.routes.map((route) => ({ route, a: analyser(route) }));
    choisie = 0;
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
for (const id of ["vehicule", "co2", "ar", "abattement", "prix"])
  $(id).addEventListener("input", afficher);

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
