"""Use NYC's actual borough boundaries rather than a bounding box including NJ."""
from functools import lru_cache
from threading import Lock
import time

import requests

URL = "https://data.cityofnewyork.us/resource/gthc-hcne.geojson"
_cache = (0, ())
_lock = Lock()
_named_parts = ()


def polygons():
    global _cache, _named_parts
    with _lock:
        if _cache[1] and time.time() - _cache[0] < 86400:
            return _cache[1]
        try:
            r = requests.get(URL, params={"$limit": 5}, timeout=12)
            r.raise_for_status()
            features = r.json()["features"]
            if len(features) != 5:
                raise ValueError("Expected five boroughs")
            parts = []
            named = []
            for f in features:
                g = f["geometry"]
                for rings in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
                    xs, ys = zip(*[(p[0], p[1]) for p in rings[0]])
                    part = ((min(xs), min(ys), max(xs), max(ys)), rings)
                    parts.append(part)
                    props = f.get("properties", {})
                    name = str(props.get("boroname") or props.get("boro_name") or "").lower()
                    named.append((name, part))
            if not parts:
                raise ValueError("Empty borough geometry")
            _cache = time.time(), tuple(parts)
            _named_parts = tuple(named)
            _contains.cache_clear()
        except (requests.RequestException, KeyError, TypeError, ValueError):
            if not _cache[1]:
                raise
        return _cache[1]


def inside_ring(x, y, ring):
    inside = False
    a = ring[-1]
    for b in ring:
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            inside = not inside
        a = b
    return inside


@lru_cache(maxsize=10000)
def _contains(x, y):
    for (xmin, ymin, xmax, ymax), rings in _cache[1]:
        if xmin <= x <= xmax and ymin <= y <= ymax and inside_ring(x, y, rings[0]):
            if not any(inside_ring(x, y, hole) for hole in rings[1:]):
                return True
    return False


def contains(lon, lat):
    polygons()
    return _contains(float(lon), float(lat))


def borough_at(lon, lat):
    polygons()
    for name, ((xmin, ymin, xmax, ymax), rings) in _named_parts:
        if xmin <= lon <= xmax and ymin <= lat <= ymax and inside_ring(lon, lat, rings[0]) and not any(inside_ring(lon,lat,hole) for hole in rings[1:]):
            return name
    return None
