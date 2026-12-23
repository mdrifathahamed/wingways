"""Step 1 of 2: turn the Movebank files into one small file of cleaned tracks.

    pip install numpy pandas
    python scripts/prepare_tracks.py

Downloads the 22 open data sets and the map once into data/ (about 200 MB), then writes
build/tracks.json and build/map.json. Step 2 is `npm run build`.

What is done to the data (nothing is averaged for satellite-tracked birds):
  - rows that Movebank marks as not visible (outliers) are left out
  - satellite tags: the best real position in every 3 h (GPS) or 6 h (Argos) is kept, and
    positions that would need an impossible speed, or a far jump out and back, are dropped
  - light-level tags: rough by nature (often 150 km or more), so the daily positions are
    smoothed over about two days
  - points on a straight, steady stretch are dropped when the line stays within a few km
"""
import base64
import json
import time
import urllib.error
import urllib.request
from multiprocessing import Pool
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data", ROOT / "build"
EPOCH = pd.Timestamp("1990-01-01")
EARTH_KM = 6371.0
MOVEBANK = "https://datarepository.movebank.org/server/api/core/bitstreams/{}/content"
NATURAL_EARTH = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
                 "master/geojson/{}.geojson")
MAPS = {"land": "ne_50m_land", "borders": "ne_50m_admin_0_boundary_lines_land"}

# kind of tag -> hours per kept position, tolerance km, gap days (dashed), break days (no line)
KINDS = {"gps": (3, 4, 2, 15), "argos": (6, 10, 3, 15),
         "light": (0, 15, 4, 25), "sites": (0, 0, 0, 999)}
MAX_KMH = 110

# Movebank file id, kind of tag, licence, authors, doi. The species comes from the file.
DATA = [
    ("f0147626-8366-4b23-9a55-b2a76e75acbc", "argos", "CC0", "Berthold et al.", "10.5441/001/1.k29d81dh"),
    ("d9c00b17-8072-41a1-a44c-1e7612ce9405", "argos", "CC0", "Martell & Douglas", "10.5441/001/1.sv6335t3"),
    ("d6a353a9-2291-4e2e-9323-5a39ed6976c2", "gps", "CC0", "Bildstein et al.", "10.5441/001/1.46ft1k05"),
    ("8405a4b2-f3dd-4c09-b84c-8c166a3961f8", "argos", "CC0", "Thorup et al.", "10.5441/001/1.vk36vq82"),
    ("c65b34f5-3354-4f28-bda0-eba5bb1e7212", "argos", "CC0", "Trierweiler et al.", "10.5441/001/1.tb272jc1"),
    ("9264d088-0467-4be2-b6da-5618f9560253", "argos", "CC0", "Linscott et al.", "10.5441/001/1.t81488n5"),
    ("5d419952-a8d6-4880-a8e9-1b57f89f07c8", "argos", "CC0", "Hill & Renfrew", "10.5441/001/1.3pt25757"),
    ("5b08e842-f374-4ab0-8bed-bfb0de0567af", "argos", "CC0", "Davenport et al.", "10.5441/001/1.bs0s09c8"),
    ("bd0dd702-260e-4f9c-bec7-8e9dbacd8fea", "light", "CC0", "Jahn et al.", "10.5441/001/1.d95m633h"),
    ("7208165e-8015-4929-9a51-9c8d93bb2177", "gps", "CC0", "Lilleyman et al.", "10.5441/001/1.v8r49083"),
    ("d6c90366-1a03-4dfc-ad40-29431dc2c30f", "light", "CC0", "Lisovski et al.", "10.5441/001/1.s07tk38d"),
    ("5bc8dfd5-7106-4871-8edf-7d37917c8a5b", "light", "CC0", "Lisovski et al.", "10.5441/001/1.g2n3ps20"),
    ("c1908560-b8b8-4fc4-8b76-d2fbbf7beee9", "sites", "CC BY 4.0", "Battley et al.", "10.5441/001/1.327"),
    ("62686e70-4f12-458e-8c9d-5a193ca58ea3", "sites", "CC BY 4.0", "Battley et al.", "10.5441/001/1.328"),
    ("b50f6c9c-32e3-481d-b519-b4838c876cb7", "light", "CC0", "Davis et al.", "10.5441/001/1.c745vb70"),
    ("fdd1cf00-6b2e-42a4-be07-f72cea2d6431", "light", "CC0", "Burnham et al.", "10.5441/001/1.nr8qv005"),
    ("922b9685-6dcb-44a6-8b74-0995fe38c085", "light", "CC0", "Clay & Brooke", "10.5441/001/1.301"),
    ("d540ae46-0246-4258-a96c-3b32c6599b2b", "light", "CC0", "Brooke & Clay", "10.5441/001/1.733"),
    ("460c7033-3e6d-40f9-b41e-90136b6fd206", "gps", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.596"),
    ("a7308cd7-1995-4a71-af95-6a5ad6762702", "gps", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.591"),
    ("693bb4fc-0e25-4ae4-8e39-f03425614ee4", "gps", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.595"),
    ("ac6bd247-be0e-4897-924f-35eea89dccac", "gps", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.592"),
]
# A few unfiltered Argos positions put harriers on Baffin Island and in the mid-Atlantic. The
# birds of this study breed in Europe and winter in West Africa: west, south, east, north limits.
RANGE = {"Circus pygargus": (-20, -5, 60, 62)}
LC_RANK = {"3": 0, "2": 1, "1": 2, "0": 3, "A": 4, "B": 5}


def fetch(url, path):
    if path.exists():
        return
    print("downloading", path.name, flush=True)
    part = path.with_suffix(".part")
    for n in range(7):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                part.write_bytes(r.read())
            part.replace(path)
            time.sleep(1)                       # be gentle with the data site
            return
        except (urllib.error.URLError, OSError) as e:
            print("  busy, waiting:", e, flush=True)
            time.sleep(min(10 * 2 ** n, 120))
    raise SystemExit(f"Could not download {url}. Run the same command again later.")


def xyz(lon, lat):
    lon, lat = np.radians(lon), np.radians(lat)
    return np.column_stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)])


def km(a, b):
    return 2 * EARTH_KM * np.arcsin(np.clip(np.linalg.norm(a - b, axis=-1) / 2, 0, 1))


def drop_spikes(p, t, kind):
    """Take out positions the bird cannot have reached, or that it leaves again at once."""
    fast, far = {"gps": (MAX_KMH, 60), "argos": (90, 250), "light": (90, 1200)}[kind]
    ok = np.ones(len(p), bool)
    for _ in range(40):
        i = np.flatnonzero(ok)
        if len(i) < 4:
            break
        q, u, bad = p[i], t[i], np.zeros(len(i), bool)
        step, hours = km(q[1:], q[:-1]), np.maximum(np.diff(u), 1)
        path = np.r_[0, np.cumsum(step)]
        # Far out and back to the same place within 11 days: up to 4 wrong positions in a row
        for n in (2, 3, 4, 5):
            if len(q) <= n:
                continue
            way, direct = path[n:] - path[:-n], km(q[n:], q[:-n])
            span = u[n:] - u[:-n]                   # very far trips count as wrong for up to 40 days
            wrong = (way > 2 * far) & (span < 264) | (kind == "argos") & (way > 3000) & (span < 960)
            for a in np.flatnonzero(wrong & (direct < .25 * way)):
                legs = step[a], step[a + n - 1]
                if min(legs) > .5 * far and not bad[a:a + n + 1].any():
                    bad[a + 1:a + n] = True
        # Impossibly fast: drop the end of the step that lies further off its other neighbour
        for a in np.flatnonzero((step / hours > fast) & (step > 60)):
            if not bad[max(a - 1, 0):a + 3].any():
                before = step[a - 1] if a else np.inf
                after = step[a + 1] if a + 1 < len(step) else np.inf
                bad[a if before > after else a + 1] = True
        if not bad.any():
            break
        ok[i[bad]] = False
    return p[ok], t[ok]


def spread_stays(p, t):
    """Stopovers with dates that touch or overlap: leave time to fly between them (65 km/h)."""
    t = t.copy()
    for i in range(1, len(t) - 2, 2):           # rows are first day, last day, first day, ...
        need, middle = km(p[i], p[i + 1]) / 65, (t[i] + t[i + 1]) / 2
        if t[i + 1] - t[i] < need:
            t[i] = max(middle - need / 2, t[i - 1] + .5)
            t[i + 1] = min(max(middle + need / 2, t[i] + need), t[i + 2] - .5)
    return t


def smooth(p, t, days):
    q = np.empty_like(p)
    for i in range(len(p)):
        a, b = np.searchsorted(t, [t[i] - 72 * days, t[i] + 72 * days])
        w = np.exp(-0.5 * ((t[a:b] - t[i]) / (24 * days)) ** 2)
        q[i] = w @ p[a:b]
    return q / np.linalg.norm(q, axis=1, keepdims=True)


def simplify(p, t, tol):
    """Douglas-Peucker in space AND time, so the speed along the line stays right too."""
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        f = ((t[a + 1:b] - t[a]) / (t[b] - t[a]))[:, None]
        q = p[a] * (1 - f) + p[b] * f
        q /= np.linalg.norm(q, axis=1, keepdims=True)
        d = km(p[a + 1:b], q)
        i = int(d.argmax())
        if d[i] > tol:
            i += a + 1
            keep[i] = True
            stack += [(a, i), (i, b)]
    return keep


def read(job):
    index, (source, kind, *_) = job
    hours, tol, gap, stop = KINDS[kind]
    want = {"timestamp", "location-long", "location-lat", "individual-local-identifier", "visible",
            "argos:lc", "individual-taxon-canonical-name", "start-timestamp", "end-timestamp"}
    df = pd.read_csv(RAW / f"{source}.csv", usecols=lambda c: c in want, low_memory=False)
    if "visible" in df:
        df = df[df["visible"].astype(str).str.lower() == "true"]
    df = df.rename(columns={"location-long": "lon", "location-lat": "lat"}).dropna(subset=["lon", "lat"])
    df = df[(df["lon"] != 0) | (df["lat"] != 0)]
    hour = lambda c: (pd.to_datetime(c, format="mixed") - EPOCH).dt.total_seconds() / 3600
    df["t"] = hour(df["timestamp"])
    if kind == "sites":                         # one row per stay: use its first and last day
        a, b = df.copy(), df.copy()
        a["t"], b["t"] = hour(df["start-timestamp"]), hour(df["end-timestamp"])
        df["mid"] = df["t"]
        a["mid"], b["mid"] = df["mid"], df["mid"]
        df = pd.concat([a, b]).dropna(subset=["t"]).sort_values(["mid", "t"], kind="stable")
    birds = []
    keys = ["individual-taxon-canonical-name", "individual-local-identifier"]
    for (taxon, name), g in df.groupby(keys):
        if taxon in RANGE:
            west, south, east, north = RANGE[taxon]
            g = g[g["lon"].between(west, east) & g["lat"].between(south, north)]
        g = g.sort_values("mid" if kind == "sites" else "t", kind="stable")
        if hours:
            g["bin"] = (g["t"] // hours).astype(int)
            g["rank"] = g["argos:lc"].astype(str).map(LC_RANK).fillna(6) if kind == "argos" else 0
            g = g[g["rank"] < 6].sort_values(["bin", "rank", "t"]).drop_duplicates("bin")
        elif kind == "light":
            g = g.drop_duplicates("t")
        if len(g) < 3:
            continue
        p, t = xyz(g["lon"], g["lat"]), g["t"].to_numpy()
        if kind == "sites":
            t = spread_stays(p, t)
            order = np.argsort(t, kind="stable")
            p, t = p[order], t[order]
        else:
            p, t = drop_spikes(p, t, kind)
        if len(p) < 3:
            continue
        d, dt = km(p[1:], p[:-1]), np.diff(t) / 24
        cut = np.flatnonzero(dt > stop) + 1
        parts = []
        for q, u in zip(np.split(p, cut), np.split(t, cut)):
            if len(u) < 3 or u[-1] - u[0] < 48:
                continue
            if kind == "light":
                q = smooth(q, u, 1.0)
            d, dt = km(q[1:], q[:-1]), np.diff(u) / 24
            missing = np.r_[False, (dt > gap) & (d > 100)]
            k = np.unique(np.r_[0, np.flatnonzero(missing), np.flatnonzero(missing) - 1, len(q) - 1])
            keep = np.zeros(len(q), bool)
            for a, b in zip(k[:-1], k[1:]):
                keep[a:b + 1] |= simplify(q[a:b + 1], u[a:b + 1], tol)
            parts.append((q[keep], u[keep], missing[keep]))
        if not parts:
            continue
        every = np.vstack([q for q, _, _ in parts])
        if km(every[:, None], every[None, ::max(len(every) // 50, 1)]).max() < 500:
            continue                            # never left the area: no migration to show
        flags = np.concatenate([np.r_[2, m[1:].astype(int)] for _, _, m in parts])
        u = np.concatenate([u for _, u, _ in parts])
        lon = np.degrees(np.arctan2(every[:, 1], every[:, 0]))
        lat = np.degrees(np.arcsin(np.clip(every[:, 2], -1, 1)))
        birds.append(dict(taxon=taxon, name=str(name), source=index, lon=lon, lat=lat, t=u, flag=flags))
    return birds


def b64(a):
    return base64.b64encode(a.tobytes()).decode()


def main():
    RAW.mkdir(exist_ok=True)
    OUT.mkdir(exist_ok=True)
    for d in DATA:
        fetch(MOVEBANK.format(d[0]), RAW / f"{d[0]}.csv")
    for n in MAPS.values():
        fetch(NATURAL_EARTH.format(n), RAW / f"{n}.geojson")

    with Pool() as pool:
        birds = [b for f in pool.map(read, list(enumerate(DATA)), chunksize=1) for b in f]
    deg = lambda name: np.round(np.concatenate([b[name] for b in birds]) / 180 * 32767).astype("<i2")
    tracks = dict(
        epoch="1990-01-01",
        sources=[dict(kind=d[1], licence=d[2], authors=d[3], doi=d[4]) for d in DATA],
        birds=[[b["taxon"], b["name"], b["source"], len(b["t"])] for b in birds],
        lon=b64(deg("lon")), lat=b64(deg("lat")),
        minutes=b64(np.round(np.concatenate([b["t"] for b in birds]) * 60).astype("<u4")),
        flag=b64(np.concatenate([b["flag"] for b in birds]).astype("u1")))
    (OUT / "tracks.json").write_text(json.dumps(tracks, ensure_ascii=False), encoding="utf-8")

    world = {}
    for key, n in MAPS.items():
        rings = []
        for f in json.loads((RAW / f"{n}.geojson").read_text(encoding="utf-8"))["features"]:
            g = f["geometry"]
            c = g["coordinates"]
            rings += {"Polygon": lambda: c, "MultiPolygon": lambda: [r for p in c for r in p],
                      "LineString": lambda: [c], "MultiLineString": lambda: c}[g["type"]]()
        pts = np.round(np.vstack([np.array(r)[:, :2] for r in rings]) / 180 * 32767).astype("<i2")
        world[key] = dict(size=[len(r) for r in rings], points=b64(pts))
    (OUT / "map.json").write_text(json.dumps(world))

    table = pd.DataFrame([dict(taxon=b["taxon"], points=len(b["t"]), gaps=int((b["flag"] == 1).sum()),
                               first=b["t"][0], last=b["t"][-1]) for b in birds])
    table = table.groupby("taxon").agg(birds=("points", "size"), points=("points", "sum"),
                                       gaps=("gaps", "sum"), first=("first", "min"), last=("last", "max"))
    for c in ("first", "last"):
        table[c] = (EPOCH + pd.to_timedelta(table[c], unit="h")).dt.date
    print(table, "\n", len(birds), "birds,", table["points"].sum(), "points")


if __name__ == "__main__":
    main()
