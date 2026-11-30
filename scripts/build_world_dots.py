#!/usr/bin/env python3
"""Build assets/data/world-dots.json, the dot grid behind the footer visitor map.

The map is a staggered grid of dots in the Equal Earth projection. Each land dot
is tagged with the ISO 3166-1 alpha-2 code of the country it falls in, so the
page can light up a country by code without shipping any real geometry.

This only needs re-running to change the grid density or the crop. Inputs are
two public datasets, passed as local files:

  countries-110m.json  https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json
  countries.json       https://cdn.jsdelivr.net/npm/world-countries@5.1.0/countries.json

Usage:
  python scripts/build_world_dots.py countries-110m.json countries.json \
      > assets/data/world-dots.json
"""
import json
import math
import sys

COLS = 110           # dots across the full width of the projection
LAT_MAX = 84.0       # crop: drop the empty Arctic rows
LAT_MIN = -56.0      # crop: drop Antarctica

A1, A2, A3, A4 = 1.340264, -0.081106, 0.000893, 0.003796
M = math.sqrt(3) / 2


def project(lon, lat):
    """Equal Earth forward projection, degrees -> projected units."""
    t = math.asin(M * math.sin(math.radians(lat)))
    t2 = t * t
    t6 = t2 * t2 * t2
    x = math.radians(lon) * math.cos(t) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)))
    y = t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2))
    return x, y


def unproject(x, y):
    """Equal Earth inverse projection (Newton's method on the latitude term)."""
    t = y
    for _ in range(12):
        t2 = t * t
        t6 = t2 * t2 * t2
        f = t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y
        df = A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)
        step = f / df
        t -= step
        if abs(step) < 1e-9:
            break
    t2 = t * t
    t6 = t2 * t2 * t2
    lon = M * x * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)) / math.cos(t)
    s = math.sin(t) / M
    if abs(s) > 1:
        return None
    return math.degrees(lon), math.degrees(math.asin(s))


X_MAX = project(180, 0)[0]
PITCH = 2 * X_MAX / COLS                 # horizontal distance between dots
ROW_H = PITCH * math.sqrt(3) / 2         # staggered rows pack as a hex lattice
Y_TOP = project(0, LAT_MAX)[1]
Y_BOTTOM = project(0, LAT_MIN)[1]
ROWS = int((Y_TOP - Y_BOTTOM) / ROW_H) + 1


def cell_center(col, row):
    x = -X_MAX + (col + (0.5 if row % 2 else 0.0) + 0.25) * PITCH
    y = Y_TOP - row * ROW_H
    return x, y


def nearest_cell(lon, lat):
    x, y = project(lon, lat)
    row = min(max(round((Y_TOP - y) / ROW_H), 0), ROWS - 1)
    col = round((x + X_MAX) / PITCH - (0.5 if row % 2 else 0.0) - 0.25)
    return min(max(col, 0), COLS - 1), row


def decode_topology(topo):
    """Return {numeric id: [ring, ...]} with rings as lists of (lon, lat)."""
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)

    def ring(indexes):
        out = []
        for i in indexes:
            pts = arcs[i] if i >= 0 else arcs[~i][::-1]
            out.extend(pts if not out else pts[1:])
        return out

    shapes = {}
    for geom in topo["objects"]["countries"]["geometries"]:
        polys = geom["arcs"] if geom["type"] == "MultiPolygon" else [geom["arcs"]]
        rings = [ring(r) for poly in polys for r in poly]
        key = geom.get("id") or "name:" + geom["properties"]["name"]
        shapes.setdefault(key, []).extend(rings)
    return shapes


def contains(rings, lon, lat):
    """Even-odd ray cast over every ring, so holes fall out naturally."""
    inside = False
    for pts, (x0, y0, x1, y1) in rings:
        if not (x0 <= lon <= x1 and y0 <= lat <= y1):
            continue
        j = len(pts) - 1
        for i in range(len(pts)):
            xi, yi = pts[i]
            xj, yj = pts[j]
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                inside = not inside
            j = i
    return inside


def main():
    topo = json.load(open(sys.argv[1], encoding="utf-8"))
    countries = json.load(open(sys.argv[2], encoding="utf-8"))

    by_numeric = {c["ccn3"]: c["cca2"] for c in countries if c.get("ccn3")}
    by_name = {"Kosovo": "XK"}

    shapes = []
    for key, rings in decode_topology(topo).items():
        if key.startswith("name:"):
            code = by_name.get(key[5:], "")
        else:
            code = by_numeric.get(key, "")
        boxed = []
        for pts in rings:
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            boxed.append((pts, (min(xs), min(ys), max(xs), max(ys))))
        shapes.append((code, boxed))

    land = {}
    for row in range(ROWS):
        for col in range(COLS):
            lonlat = unproject(*cell_center(col, row))
            if lonlat is None or abs(lonlat[0]) > 180:
                continue
            for code, rings in shapes:
                if contains(rings, *lonlat):
                    land.setdefault(code or "_", []).extend((col, row))
                    break

    # Where to put a marker for a country too small to own a dot (Singapore,
    # Hong Kong, ...): the grid cell nearest its centre.
    anchors = {}
    for c in countries:
        if c.get("latlng") and len(c["latlng"]) == 2:
            lat, lon = c["latlng"]
            if LAT_MIN <= lat <= LAT_MAX:
                anchors[c["cca2"]] = nearest_cell(lon, lat)

    json.dump(
        {"cols": COLS, "rows": ROWS, "land": dict(sorted(land.items())),
         "anchors": dict(sorted(anchors.items()))},
        sys.stdout, separators=(",", ":"),
    )
    dots = sum(len(v) for v in land.values()) // 2
    print(f"{COLS}x{ROWS} grid, {dots} land dots, {len(land)} countries", file=sys.stderr)


if __name__ == "__main__":
    main()
