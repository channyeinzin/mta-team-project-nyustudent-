"""Street/borough and station fallback for NYC GeoSearch's address index."""
import re
import sqlite3
import requests
import database
import buses
import nyc_boundary
from import_bus import DB

BOROUGHS = ('staten island','manhattan','brooklyn','queens','bronx')


def local_places(query, focus=None):
    text = query.lower().replace(',', ' ')
    borough = next((b for b in BOROUGHS if re.search(r'\b'+b+r'\b',text)), None)
    if borough:
        text = re.sub(r'\b'+borough+r'\b',' ',text)
    text = re.sub(r'\b(?:nyc|ny|new york|station|subway)\b',' ',text)
    words = database.search_words(text)
    if not words:
        return []
    def score(name):
        tokens = database.search_words(name)
        if not all(any(t == w or (not w.isdigit() and t.startswith(w)) for t in tokens) for w in words):
            return None
        return (len(tokens) - len(words), -sum(w in tokens for w in words))
    def distance(p):
        return database.distance_miles(focus['lat'],focus['lon'],p['lat'],p['lon']) if focus else 0
    results = []
    try:
        for s in database.get_all_stations():
            rank = score(s['name'])
            if rank is None or borough and str(s.get('borough','')).lower() != borough:
                continue
            results.append((rank,distance(s),dict(s,kind='station',label=f"{s['name']} · {s.get('borough') or 'NYC'} · Subway")))
    except sqlite3.Error:
        pass
    results.sort(key=lambda x: (x[0],x[1]))
    stations = [r[2] for r in results[:5]]
    # Match street/intersection names from the real bus stop catalog, not an invented house number.
    stops = []
    if DB.is_file():
        try:
            for s in buses.catalog()[0].values():
                rank = score(s['name'])
                if rank is not None:
                    stops.append((rank,distance(s),s))
            stops.sort(key=lambda x: (x[0],x[1]))
            found = []
            seen = set()
            for _,_,s in stops:
                # Validate a named borough; if boundary data is down do not mislabel stops.
                if borough and nyc_boundary.borough_at(s['lon'],s['lat']) != borough:
                    continue
                key = (s['name'], round(s['lat'],4), round(s['lon'],4))
                if key in seen:
                    continue
                seen.add(key)
                found.append(dict(s,kind='bus-stop',label=f"{s['name']} · {borough.title()+' · ' if borough else ''}Bus stop"))
                if len(found) == 5:
                    break
            stations.extend(found)
        except (sqlite3.Error, requests.RequestException, ValueError, KeyError, TypeError):
            pass
    return stations
