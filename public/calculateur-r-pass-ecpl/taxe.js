// Grilles officielles et montants. Les kilomètres taxés viennent de /api/calculateur.

/**
 * Tarifs en c€/km, Euro VI (classe CO2 1 pour l'ECPL, sauf choix contraire).
 * rpassInfra : part « infrastructure » du tarif R-PASS, base de l'abattement de 13 %.
 * Elle est officielle pour la classe D (10,1) ; pour A, B et C on reprend la part de la ligne Euro VII
 * (écart < 0,1 c€).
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

/** Tarifs en €/km, avec ou sans l'abattement usager fréquent (−13 % de la part infrastructure). */
export function tarifs(classe = "D", co2 = 1, abattement = false) {
  const v = VEHICULES[classe] ?? VEHICULES.D;
  const rpass = (v.rpass - (abattement ? 0.13 * v.rpassInfra : 0)) / 100;
  const ecpl = (v.ecpl[co2] ?? v.ecpl[1]) / 100;
  return { rpass, ecpl };
}

/** Montants en € pour des km taxés donnés. */
export function montants(km, t, allerRetour = false) {
  const f = allerRetour ? 2 : 1;
  const rpass = km.RPASS * t.rpass * f;
  const ecpl = km.ECPL * t.ecpl * f;
  return { rpass, ecpl, janvier: rpass, avril: rpass + ecpl };
}

/** Décode une polyligne encodée en précision 6 : [[lat, lon], …] */
export function decoder(trace) {
  const pts = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  while (i < trace.length) {
    for (const axe of [0, 1]) {
      let res = 0;
      let dec = 0;
      let b;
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
