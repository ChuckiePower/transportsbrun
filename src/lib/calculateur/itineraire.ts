import "server-only";
import reseau from "./reseau-taxe.json";

/**
 * Itinéraire poids lourd et kilomètres sur les réseaux taxés R-PASS (Alsace) et ECPL (Grand Est).
 *
 * 1. Valhalla (profil « truck » : poids, essieu, hauteur, ADR) calcule jusqu'à 3 itinéraires.
 * 2. trace_attributes rend, pour chaque itinéraire, la suite exacte des voies OpenStreetMap parcourues.
 * 3. Chaque voie est comparée à la liste des voies taxées (reseau-taxe.json, construite par
 *    scripts/calculateur/classify.py à partir des définitions officielles des deux réseaux).
 *
 * Le moteur est configurable (VALHALLA_URL) : le serveur public FOSSGIS par défaut, ou une
 * instance auto-hébergée (deploy/valhalla) pour n'avoir aucune limite d'usage.
 */

export type Reseau = "RPASS" | "ECPL";
export type Classe = "A" | "B" | "C" | "D";
export type Point = { lat: number; lon: number };

export type Itineraire = {
  /** Polyligne encodée (précision 6) du tracé complet */
  trace: string;
  /** Tronçons du tracé par réseau : [indice de début, indice de fin, réseau ou null] */
  troncons: [number, number, Reseau | null][];
  km: { total: number; RPASS: number; ECPL: number };
  /** Kilomètres par route taxée, du plus long au plus court */
  detail: { route: string; reseau: Reseau; km: number }[];
  /** Grandes routes empruntées, pour distinguer les variantes */
  resume: string[];
  duree: number;
};

const VALHALLA = (process.env.VALHALLA_URL || "https://valhalla1.openstreetmap.de").replace(
  /\/+$/,
  "",
);

/** Gabarits par classe de PTRA (valeurs prudentes pour les restrictions de circulation) */
const CAMIONS: Record<Classe, Record<string, number>> = {
  D: { weight: 44, axle_load: 11.5, height: 4, width: 2.55, length: 16.5 },
  C: { weight: 26, axle_load: 11.5, height: 4, width: 2.55, length: 12 },
  B: { weight: 18, axle_load: 10, height: 3.8, width: 2.55, length: 10 },
  A: { weight: 12, axle_load: 8, height: 3.5, width: 2.5, length: 8 },
};

/** Libellé affiché pour chaque route du réseau */
const LIBELLES: Record<string, string> = {
  D83: "RD83",
  D502: "RD502",
  D504: "RD504",
  D1363: "RD1363",
  N4: "RN4",
  N44: "RN44",
  N52: "RN52",
  N431: "RN431",
};

const voies = new Map<number, { reseau: Reseau; route: string }>();
for (const r of ["RPASS", "ECPL"] as const) {
  for (const [route, ids] of Object.entries(reseau[r] as Record<string, number[]>)) {
    for (const id of ids) voies.set(id, { reseau: r, route: LIBELLES[route] ?? route });
  }
}

class ErreurItineraire extends Error {}
export { ErreurItineraire };

async function valhalla<T>(chemin: string, corps: unknown): Promise<T> {
  const r = await fetch(`${VALHALLA}/${chemin}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "TransportsBrun-Calculateur/2.0 (+https://transports-brun.com)",
    },
    body: JSON.stringify(corps),
    signal: AbortSignal.timeout(20_000),
  });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string; error_code?: number };
  if (!r.ok) {
    if (j.error_code === 442 || j.error_code === 171)
      throw new ErreurItineraire("Aucun itinéraire poids lourd trouvé entre ces points.");
    throw new Error(`Valhalla ${chemin} : ${r.status} ${j.error ?? ""}`);
  }
  return j;
}

/** Décode une polyligne encodée en précision 6 (format Valhalla) */
export function decoder(trace: string): [number, number][] {
  const pts: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  while (i < trace.length) {
    for (const axe of [0, 1]) {
      let res = 0;
      let dec = 0;
      let b: number;
      do {
        b = trace.charCodeAt(i++) - 63;
        res |= (b & 0x1f) << dec;
        dec += 5;
      } while (b >= 0x20);
      const d = res & 1 ? ~(res >> 1) : res >> 1;
      if (axe === 0) lat += d;
      else lon += d;
    }
    pts.push([lat / 1e6, lon / 1e6]);
  }
  return pts;
}

function encoder(pts: [number, number][]): string {
  let out = "";
  let plat = 0;
  let plon = 0;
  const enc = (v: number) => {
    let s = v < 0 ? ~(v << 1) : v << 1;
    while (s >= 0x20) {
      out += String.fromCharCode((0x20 | (s & 0x1f)) + 63);
      s >>= 5;
    }
    out += String.fromCharCode(s + 63);
  };
  for (const [la, lo] of pts) {
    const a = Math.round(la * 1e6);
    const o = Math.round(lo * 1e6);
    enc(a - plat);
    enc(o - plon);
    plat = a;
    plon = o;
  }
  return out;
}

type Trip = {
  legs: { shape: string; summary: { length: number; time: number } }[];
  summary: { length: number; time: number };
};
type Arete = {
  way_id?: number;
  length?: number;
  begin_shape_index?: number;
  end_shape_index?: number;
  names?: string[];
};

const REF = /^([ADNM])\s?(\d+)$/i;

async function analyserTrip(
  trip: Trip,
  camion: Record<string, number | boolean>,
): Promise<Itineraire> {
  const tous: [number, number][] = [];
  const troncons: [number, number, Reseau | null][] = [];
  const km = { total: 0, RPASS: 0, ECPL: 0 };
  const parRoute = new Map<string, { reseau: Reseau; km: number }>();
  const grandes = new Map<string, number>();

  for (const leg of trip.legs) {
    const pts = decoder(leg.shape);
    const decalage = tous.length === 0 ? 0 : tous.length - 1;
    tous.push(...(tous.length === 0 ? pts : pts.slice(1)));
    const ta = await valhalla<{ edges?: Arete[] }>("trace_attributes", {
      encoded_polyline: leg.shape,
      shape_match: "edge_walk",
      costing: "truck",
      costing_options: { truck: camion },
      filters: {
        attributes: [
          "edge.way_id",
          "edge.length",
          "edge.begin_shape_index",
          "edge.end_shape_index",
          "edge.names",
        ],
        action: "include",
      },
    });
    for (const e of ta.edges ?? []) {
      const L = e.length ?? 0;
      km.total += L;
      const v = e.way_id !== undefined ? voies.get(e.way_id) : undefined;
      if (v) {
        km[v.reseau] += L;
        const p = parRoute.get(v.route) ?? { reseau: v.reseau, km: 0 };
        p.km += L;
        parRoute.set(v.route, p);
      }
      const ref = (e.names ?? []).map((n) => n.trim()).find((n) => REF.test(n));
      if (ref) {
        const [, l, n] = ref.match(REF)!;
        const nom = `${l!.toUpperCase() === "D" ? "RD" : l!.toUpperCase() === "N" ? "RN" : l!.toUpperCase()}${n}`;
        grandes.set(nom, (grandes.get(nom) ?? 0) + L);
      }
      const a = (e.begin_shape_index ?? 0) + decalage;
      const b = (e.end_shape_index ?? 0) + decalage;
      const cat = v?.reseau ?? null;
      const dernier = troncons.at(-1);
      if (dernier && dernier[2] === cat && dernier[1] === a) dernier[1] = b;
      else troncons.push([a, b, cat]);
    }
  }

  return {
    trace: encoder(tous),
    troncons,
    km: { total: round(km.total), RPASS: round(km.RPASS), ECPL: round(km.ECPL) },
    detail: [...parRoute.entries()]
      .map(([route, p]) => ({ route, reseau: p.reseau, km: round(p.km) }))
      .filter((d) => d.km >= 0.1)
      .sort((x, y) => y.km - x.km),
    resume: [...grandes.entries()]
      .filter(([, k]) => k >= 5)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3)
      .map(([n]) => n),
    duree: Math.round(trip.summary.time / 60),
  };
}

const round = (n: number) => Math.round(n * 10) / 10;

export async function calculerItineraires(
  points: Point[],
  classe: Classe,
  adr: boolean,
): Promise<Itineraire[]> {
  const camion = { ...CAMIONS[classe], hazmat: adr };
  const r = await valhalla<{ trip: Trip; alternates?: { trip: Trip }[] }>("route", {
    locations: points.map((p) => ({ lat: p.lat, lon: p.lon, radius: 150 })),
    costing: "truck",
    costing_options: { truck: camion },
    alternates: points.length === 2 ? 2 : 0,
    directions_type: "none",
    units: "kilometers",
  });
  const trips = [r.trip, ...(r.alternates ?? []).map((a) => a.trip)];
  const res: Itineraire[] = [];
  for (const t of trips) res.push(await analyserTrip(t, camion));
  // Variantes identiques (mêmes km au dixième) : on n'en garde qu'une
  return res.filter(
    (it, i) =>
      res.findIndex(
        (o) => o.km.total === it.km.total && o.km.RPASS === it.km.RPASS && o.km.ECPL === it.km.ECPL,
      ) === i,
  );
}
