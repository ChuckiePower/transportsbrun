import { z } from "zod";
import {
  calculerItineraires,
  ErreurItineraire,
  type Itineraire,
} from "@/lib/calculateur/itineraire";
import { rateLimit } from "@/lib/rate-limit";

/**
 * Calculateur R-PASS / ECPL : itinéraires poids lourd et km sur les routes taxées.
 * GET /api/calculateur?pts=lat,lon|lat,lon[|lat,lon]&classe=D&adr=0
 *
 * En GET pour que le CDN (Vercel) et le navigateur gardent les réponses : un même trajet
 * n'interroge le moteur d'itinéraire qu'une fois par jour.
 */
const coord = z
  .string()
  .regex(/^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/)
  .transform((s) => {
    const [lat, lon] = s.split(",").map(Number) as [number, number];
    return { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 };
  })
  .refine((p) => p.lat > 35 && p.lat < 60 && p.lon > -10 && p.lon < 25, "Point hors zone");

const schema = z.object({
  pts: z
    .string()
    .max(200)
    .transform((s) => s.split("|"))
    .pipe(z.array(coord).min(2).max(3)),
  classe: z.enum(["A", "B", "C", "D"]).default("D"),
  adr: z.enum(["0", "1"]).default("0"),
});

// Réponses gardées en mémoire (utile hors Vercel, sur le VPS)
const cache = new Map<string, { t: number; data: Itineraire[] }>();
const CACHE_MS = 24 * 3600 * 1000;
const CACHE_MAX = 500;

function ip(req: Request) {
  return (
    (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() ||
    req.headers.get("x-real-ip") ||
    "?"
  );
}

export async function GET(req: Request) {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    return Response.json(
      { erreur: "Paramètres invalides." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const { pts, classe, adr } = parsed.data;
  const cle = `${pts.map((p) => `${p.lat},${p.lon}`).join("|")}|${classe}|${adr}`;
  const enCache = cache.get(cle);
  const entetes = {
    "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
  };
  if (enCache && Date.now() - enCache.t < CACHE_MS) {
    return Response.json({ itineraires: enCache.data, moteur: "cache" }, { headers: entetes });
  }

  const limite = rateLimit(`calculateur:${ip(req)}`, { max: 40, windowMs: 10 * 60 * 1000 });
  if (!limite.ok) {
    return Response.json(
      { erreur: "Trop de calculs d'affilée. Réessayez dans quelques minutes." },
      {
        status: 429,
        headers: { "Retry-After": String(limite.retryAfterSeconds), "Cache-Control": "no-store" },
      },
    );
  }

  try {
    const data = await calculerItineraires(pts, classe, adr === "1");
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(cle, { t: Date.now(), data });
    return Response.json({ itineraires: data, moteur: "valhalla" }, { headers: entetes });
  } catch (e) {
    const message =
      e instanceof ErreurItineraire
        ? e.message
        : "Le calcul d'itinéraire ne répond pas pour le moment. Réessayez dans un instant.";
    if (!(e instanceof ErreurItineraire)) console.error("[calculateur]", e);
    return Response.json(
      { erreur: message },
      {
        status: e instanceof ErreurItineraire ? 422 : 502,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
