#!/usr/bin/env python3
"""Met à jour data/stations-outre-mer.js à partir d'OpenStreetMap (API Overpass).

Les stations d'outre-mer ne figurent pas dans le flux officiel des prix des carburants :
on les récupère une fois depuis OpenStreetMap et on les enregistre dans le projet, pour que
l'application reste rapide et fonctionne même hors serveur (ouverture du fichier en local).

Utilisation :  python3 scripts/maj-stations-outre-mer.py
Données © les contributeurs d'OpenStreetMap, licence ODbL.
"""
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request

# Mêmes emprises que TERRITORIES dans app.js : [sud, ouest, nord, est]
TERRITOIRES = {
    "971": [15.8, -61.9, 16.55, -60.95],    # Guadeloupe
    "972": [14.38, -61.25, 14.9, -60.8],    # Martinique
    "973": [2.1, -54.6, 5.8, -51.6],        # Guyane
    "974": [-21.4, 55.2, -20.85, 55.85],    # La Réunion
    "975": [46.7, -56.45, 47.15, -56.1],    # Saint-Pierre-et-Miquelon
    "976": [-13.05, 44.95, -12.6, 45.35],   # Mayotte
    "977": [17.86, -62.96, 17.97, -62.78],  # Saint-Barthélemy
    "978": [18.04, -63.16, 18.13, -62.96],  # Saint-Martin
}

SERVEURS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

SORTIE = pathlib.Path(__file__).resolve().parent.parent / "data" / "stations-outre-mer.js"


def requete(bbox):
    s, w, n, e = bbox
    q = f'[out:json][timeout:60];nwr["amenity"="fuel"]({s},{w},{n},{e});out center tags;'
    corps = urllib.parse.urlencode({"data": q}).encode()
    for essai in range(4):
        for url in SERVEURS:
            try:
                req = urllib.request.Request(url, data=corps, headers={"User-Agent": "petrol-finder/1.0"})
                with urllib.request.urlopen(req, timeout=90) as r:
                    return json.load(r)["elements"]
            except Exception as err:  # serveur saturé ou en panne : on essaie le suivant
                print(f"  {url} : {err}", file=sys.stderr)
        time.sleep(10 * (essai + 1))
    raise RuntimeError("Aucun serveur Overpass n'a répondu")


def station(el, code):
    t = el.get("tags", {})
    lat = el.get("lat", el.get("center", {}).get("lat"))
    lon = el.get("lon", el.get("center", {}).get("lon"))
    if lat is None or lon is None:
        return None
    rue = " ".join(x for x in [t.get("addr:housenumber"), t.get("addr:street")] if x)
    ville = " ".join(x for x in [t.get("addr:postcode"), t.get("addr:city")] if x)
    return {
        "id": f"osm-{el['type']}-{el['id']}",
        "t": code,
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "nom": t.get("name") or t.get("brand") or "Station-service",
        "marque": t.get("brand") or t.get("operator") or "",
        "adresse": ", ".join(x for x in [rue, ville] if x),
        "h24": t.get("opening_hours") == "24/7",
    }


def main():
    stations = []
    for code, bbox in TERRITOIRES.items():
        elements = requete(bbox)
        trouvees = [s for s in (station(el, code) for el in elements) if s]
        print(f"{code} : {len(trouvees)} stations")
        stations.extend(trouvees)
        time.sleep(2)  # on ménage les serveurs bénévoles

    stations.sort(key=lambda s: (s["t"], s["id"]))
    contenu = (
        "// Généré par scripts/maj-stations-outre-mer.py — ne pas modifier à la main.\n"
        f"// Stations-service d'outre-mer, © les contributeurs d'OpenStreetMap (ODbL). Mise à jour : {time.strftime('%Y-%m-%d')}\n"
        f"window.STATIONS_OUTRE_MER = {json.dumps(stations, ensure_ascii=False, separators=(',', ':'))};\n"
    )
    SORTIE.write_text(contenu, encoding="utf-8")
    print(f"{len(stations)} stations écrites dans {SORTIE}")


if __name__ == "__main__":
    main()
