"""Construit le réseau taxé R-PASS / ECPL à partir d'OpenStreetMap.

Étapes (depuis ce dossier) :
  curl -s -X POST --data-urlencode data@q_all.ql  https://overpass-api.de/api/interpreter -o ways.json
  curl -s -X POST --data-urlencode data@q_poly.ql https://overpass-api.de/api/interpreter -o poly.json
  pip install shapely && python3 classify.py
Sorties : src/lib/calculateur/reseau-taxe.json (voies taxées) et
public/calculateur-r-pass-ecpl/reseau.geojson (tracé simplifié pour la carte).
"""
import json, math, re, os
from shapely.geometry import LineString as _LS
from shapely.ops import polygonize, unary_union
ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.abspath(os.path.join(ICI, '..', '..'))

def _polygones():
    d = json.load(open(os.path.join(ICI, 'poly.json')))
    res = {}
    for e in d['elements']:
        lines = [_LS([(p['lon'], p['lat']) for p in m['geometry']]) for m in e.get('members', []) if m['type'] == 'way' and m.get('role') in ('outer', '') and m.get('geometry')]
        res[e['tags'].get('name')] = unary_union(list(polygonize(unary_union(lines))))
    return res
from shapely.geometry import LineString, Point
from shapely.prepared import prep
polys = _polygones()
alsace = prep(polys['Bas-Rhin'].union(polys['Haut-Rhin']))
ems = prep(polys['Strasbourg Eurométropole'])
ge = prep(polys['Grand Est'])
d = json.load(open(os.path.join(ICI, 'ways.json')))

def km(coords):
    R=6371.0088; s=0
    for (lo1,la1),(lo2,la2) in zip(coords, coords[1:]):
        a=math.radians; h=math.sin(a(la2-la1)/2)**2+math.cos(a(la1))*math.cos(a(la2))*math.sin(a(lo2-lo1)/2)**2
        s+=2*R*math.asin(math.sqrt(h))
    return s

def toks(ref): return {re.sub(r'\s+','',t).upper() for t in (ref or '').split(';') if t.strip()}
ROUTES_OK = {'motorway','motorway_link','trunk','trunk_link','primary','primary_link','secondary','secondary_link'}
RP = {'A35','A36','D1363','D502','D504'}
EC = {'A30','A31','A33','A313','N4','N44','N52','N431'}
out = {}   # way_id -> (cat, ref)
stats = {}
rejets = {}
for e in d['elements']:
    t = e['tags']; hw = t.get('highway')
    if hw not in ROUTES_OK: continue
    coords = [(p['lon'], p['lat']) for p in e['geometry']]
    mid = LineString(coords).interpolate(0.5, normalized=True)
    T = toks(t.get('ref'))
    toll = t.get('toll') == 'yes' or t.get('toll:hgv') == 'yes'
    L = km(coords)
    cat = None; ref = None
    if alsace.contains(mid):
        if T & RP:
            ref = sorted(T & RP)[0]
            if toll: rejets[('peage',ref)] = rejets.get(('peage',ref),0)+L
            elif ems.contains(mid): rejets[('EMS',ref)] = rejets.get(('EMS',ref),0)+L
            else: cat = 'RPASS'
        elif T & {'D83','N83'}:
            ref = 'D83'
            if 48.115 < mid.y < 48.265: cat = 'RPASS'
            else: rejets[('D83 hors Sélestat-Colmar','D83')] = rejets.get(('D83 hors Sélestat-Colmar','D83'),0)+L
    elif ge.contains(mid) and T & EC:
        ref = sorted(T & EC, key=len)[0]
        if toll: rejets[('peage',ref)] = rejets.get(('peage',ref),0)+L
        elif ref == 'N44' and mid.y >= 48.98: rejets[('N44 nord de Châlons','N44')] = rejets.get(('N44 nord de Châlons','N44'),0)+L
        else: cat = 'ECPL'
    if cat:
        one = t.get('oneway') in ('yes','-1') or hw.startswith('motorway')
        out[e['id']] = [cat, ref]
        k=(cat,ref); s=stats.setdefault(k,[0,0,0]); s[0]+=L; s[1]+= L/2 if one else L; s[2]+=1
tot={}
for (c,r),(l,net,n) in sorted(stats.items()):
    print(f"{c:6} {r:6} ways {n:4}  somme {l:7.1f} km  ~réseau {net:7.1f} km")
    tot[c]=tot.get(c,0)+net
print('TOTAL réseau approx', {k: round(v) for k,v in tot.items()})
print('rejets', {k: round(v,1) for k,v in rejets.items()})
res = {"meta": {"source": "OpenStreetMap (ODbL), extraction Overpass", "rpass_km": round(tot.get('RPASS', 0)), "ecpl_km": round(tot.get('ECPL', 0))}, "RPASS": {}, "ECPL": {}}
for wid, (c, r) in out.items():
    res[c].setdefault(r, []).append(int(wid))
for c in ("RPASS", "ECPL"):
    for r in res[c]: res[c][r].sort()
json.dump(res, open(os.path.join(RACINE, 'src/lib/calculateur/reseau-taxe.json'), 'w'), separators=(',', ':'))
print('ways retenues', len(out))

# Tracé simplifié du réseau pour la carte
from shapely.geometry import mapping, MultiLineString
from shapely.ops import linemerge
geo = {"type": "FeatureCollection", "features": []}
for cat in ("RPASS", "ECPL"):
    ids = {k for k, v in out.items() if v[0] == cat}
    lines = [LineString([(p['lon'], p['lat']) for p in e['geometry']]) for e in d['elements'] if e['id'] in ids]
    m = linemerge(lines).simplify(0.0004, preserve_topology=False)
    g = mapping(m)
    def r(c): return [round(c[0],5), round(c[1],5)]
    if g["type"] == "LineString": coords = [[r(c) for c in g["coordinates"]]]
    else: coords = [[r(c) for c in l] for l in g["coordinates"]]
    geo["features"].append({"type": "Feature", "properties": {"reseau": cat}, "geometry": {"type": "MultiLineString", "coordinates": coords}})
json.dump(geo, open(os.path.join(RACINE, 'public/calculateur-r-pass-ecpl/reseau.geojson'), 'w'), separators=(',', ':'))
