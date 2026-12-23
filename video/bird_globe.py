"""Global bird migration on a turning globe, driven by the rhythm of a song.

Install (once):   pip install numpy pandas opencv-python pillow
                  and ffmpeg (Windows: winget install ffmpeg | Mac: brew install ffmpeg)
1. See it on the laptop, full screen:
       python bird_globe.py song.mp3
   The first time it draws about 1400 frames into a cache. After that it opens at once, and
   draws again only if you change the settings or the song. When it says "Ready", press
   Enter: 3 black seconds, then it plays in its own full-screen window. Esc stops it.
2. Save the vertical reel as a video file, only when you want it:
       python bird_globe.py song.mp3 --save            1080 x 1920
       python bird_globe.py song.mp3 --save --4k       2160 x 3840, slow to draw
   Stopped halfway? Run the same command again and it carries on where it was.

Extra:  --sound        play the song with the preview
        --browser      show it in the browser, if the window is not smooth
        --save --wide  save a 16:9 video instead of the reel
        --fps 60       twice the frames: smoother, but twice the wait
        --still 20     only a picture of second 20 (add --preview for the wide one)

The first run downloads the bird data and the map (about 200 MB) into data/.
Saving writes a silent video, a copy with the song, and the data credits for your post.
To change the video, edit the SETTINGS only.
"""
import argparse
import hashlib
import html
import http.client
import json
import os
import pickle
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path
from queue import Empty, Full, Queue
from threading import Thread

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")   # each worker uses one core
import cv2
import numpy as np
import pandas as pd
from PIL import Image, ImageDraw, ImageFont

# ============================== SETTINGS ==============================
# --- Music (all times in seconds of the song; "auto" = measured from the song)
DROP = "auto"               # where the fast part begins: the countdown ends here
COUNT_FROM = 10             # 10, 9, 8 ... 1
BEATS_PER_COUNT = 2         # one number every 2 beats
FAST_PART_ENDS = "auto"     # where the music calms down: the birds have finished
OUTRO = 6.5                 # seconds of finished network and credits after that
MUSIC_COPY = True           # also save a copy with the song in it

# --- Speed: how strongly the birds follow the music
QUIET_SPEED = 0.10          # speed in the quietest part (loudest = 1)
BEAT_SURGE = 0.35           # extra push on every beat (0 = none)

# --- Picture
WIDTH, HEIGHT, FPS = 1080, 1920, 30     # --wide swaps width and height
BLACK_BEFORE = 3            # black seconds before the countdown when it plays full screen
WORKERS = "auto"            # frames drawn at the same time; lower it if memory runs out
GLOBE_SIZE = 1.16           # globe width / picture width (above 1 = no side margins)
START_LON, TURNS = 25, 1.25 # longitude facing us at the drop, and turns until the end
SEA, LAND = "#262626", "#000000"
COAST, COAST_STRENGTH = "#b9b9b9", 0.50
BORDER_STRENGTH = 0.13      # country borders: 0 = none, 1 = strong
LINE, TRAIL, DOT, PLACE = "#0a50dc", "#5ab4ff", "#ff2fd0", "#b0418a"
DOT_SIZE = 3.0              # radius of a flying bird, in pixels
PLACE_SIZE = 1.1            # radius of the small dots left at resting places
TRAIL_DAYS = 14             # length of the bright trail

# --- Text
# Your name, in the corner all the time. Keep it on one line of code; \n starts a new line
# in the picture. Changing it does not draw the birds again.
COPYRIGHT = "© 2026 Md Rifath Ahamed\nMaster's student\nEcology and Evolutionary Biology\nUniversity of Helsinki"
TITLE = "A year of\nbird migration"
END_TITLE = "A year of bird migration"
# {first} and {last} are the first and last year of the tracks that are really shown.
YEARS_NOTE = "Tracks from {first}\u2013{last},\nshown on one calendar"
INSPIRED_BY = "Inspired by Henrikki Tenkanen's Midsummer movement map"

# --- Data: the year runs from this date (month-day) for 12 months. For each bird the
# script takes the year in which it was tracked over the longest distance.
YEAR_START = "07-01"
MAX_BIRDS = 26              # at most this many per file, so no species takes over
# name, Movebank file id (or a path to your own CSV), licence, authors, doi, and
#   gap    = longest silence in days that is still joined by a line
#   smooth = smoothing in days (light-sensor positions are rough and need more)
DATA = [
    ("White stork", "f0147626-8366-4b23-9a55-b2a76e75acbc", "CC0", "Berthold et al.", "10.5441/001/1.k29d81dh", 6, 1),
    ("Osprey", "d9c00b17-8072-41a1-a44c-1e7612ce9405", "CC0", "Martell & Douglas", "10.5441/001/1.sv6335t3", 6, 1),
    ("Turkey vulture", "d6a353a9-2291-4e2e-9323-5a39ed6976c2", "CC0", "Bildstein et al.", "10.5441/001/1.46ft1k05", 6, 1),
    ("Common cuckoo", "8405a4b2-f3dd-4c09-b84c-8c166a3961f8", "CC0", "Thorup et al.", "10.5441/001/1.vk36vq82", 8, 1),
    ("Montagu's harrier", "c65b34f5-3354-4f28-bda0-eba5bb1e7212", "CC0", "Trierweiler et al.", "10.5441/001/1.tb272jc1", 8, 1),
    ("Hudsonian godwit", "9264d088-0467-4be2-b6da-5618f9560253", "CC0", "Linscott et al.", "10.5441/001/1.t81488n5", 8, 1),
    ("Upland sandpiper", "5d419952-a8d6-4880-a8e9-1b57f89f07c8", "CC0", "Hill & Renfrew", "10.5441/001/1.3pt25757", 8, 1),
    ("Black skimmer", "5b08e842-f374-4ab0-8bed-bfb0de0567af", "CC0", "Davenport et al.", "10.5441/001/1.bs0s09c8", 8, 1),
    ("Fork-tailed flycatcher", "bd0dd702-260e-4f9c-bec7-8e9dbacd8fea", "CC0", "Jahn et al.", "10.5441/001/1.d95m633h", 12, 4),
    ("Far Eastern curlew", "7208165e-8015-4929-9a51-9c8d93bb2177", "CC0", "Lilleyman et al.", "10.5441/001/1.v8r49083", 8, 1),
    ("Red-necked stint", "d6c90366-1a03-4dfc-ad40-29431dc2c30f", "CC0", "Lisovski et al.", "10.5441/001/1.s07tk38d", 20, 2),
    ("Curlew sandpiper", "5bc8dfd5-7106-4871-8edf-7d37917c8a5b", "CC0", "Lisovski et al.", "10.5441/001/1.g2n3ps20", 20, 2),
    ("Bar-tailed godwit", "c1908560-b8b8-4fc4-8b76-d2fbbf7beee9", "CC BY 4.0", "Battley et al.", "10.5441/001/1.327", 20, 1),
    ("Red knot", "62686e70-4f12-458e-8c9d-5a193ca58ea3", "CC BY 4.0", "Battley et al.", "10.5441/001/1.328", 20, 1),
    ("Sabine's gull", "b50f6c9c-32e3-481d-b519-b4838c876cb7", "CC0", "Davis et al.", "10.5441/001/1.c745vb70", 20, 4),
    ("Atlantic puffin", "fdd1cf00-6b2e-42a4-be07-f72cea2d6431", "CC0", "Burnham et al.", "10.5441/001/1.nr8qv005", 20, 4),
    ("Stejneger's petrel", "922b9685-6dcb-44a6-8b74-0995fe38c085", "CC0", "Clay & Brooke", "10.5441/001/1.301", 20, 4),
    ("Juan Fernandez petrel", "d540ae46-0246-4258-a96c-3b32c6599b2b", "CC0", "Brooke & Clay", "10.5441/001/1.733", 20, 4),
    ("Demoiselle crane", "460c7033-3e6d-40f9-b41e-90136b6fd206", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.596", 6, 1),
    ("Demoiselle crane", "a7308cd7-1995-4a71-af95-6a5ad6762702", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.591", 6, 1),
    ("Demoiselle crane", "693bb4fc-0e25-4ae4-8e39-f03425614ee4", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.595", 6, 1),
    ("Demoiselle crane", "ac6bd247-be0e-4897-924f-35eea89dccac", "CC BY 4.0", "Ilyashenko et al.", "10.5441/001/1.592", 6, 1),
]
# ======================================================================

EARTH_KM = 6371.0
MOVEBANK = "https://datarepository.movebank.org/server/api/core/bitstreams/{}/content"
NATURAL_EARTH = ("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
                 "master/geojson/{}.geojson")
MAP_FILES = ("ne_50m_land", "ne_50m_admin_0_boundary_lines_land")
STEP = 0.25                 # days between points on a finished track
FOLDER = Path(__file__).resolve().parent / "data"


def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def ease(a, b, s):
    u = np.clip((s - a) / (b - a), 0, 1)
    return u * u * (3 - 2 * u)


def gauss(values, sigma):
    """Gaussian smoothing along the first axis; sigma in samples."""
    r = max(int(3 * sigma), 1)
    w = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    v = np.pad(values, [(r, r)] + [(0, 0)] * (values.ndim - 1), mode="edge")
    f = lambda c: np.convolve(c, w / w.sum(), mode="valid")
    return f(v) if v.ndim == 1 else np.column_stack([f(c) for c in v.T])


def to_xyz(lon, lat):
    lon, lat = np.radians(lon), np.radians(lat)
    return np.column_stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)])


# ------------------------------ downloads -----------------------------
def data_path(source):
    return Path(source) if source.lower().endswith(".csv") else FOLDER / f"{source}.csv"


def download_all():
    FOLDER.mkdir(exist_ok=True)
    jobs = [(data_path(d[1]), MOVEBANK.format(d[1])) for d in DATA
            if not d[1].lower().endswith(".csv")]
    jobs += [(FOLDER / f"{n}.geojson", NATURAL_EARTH.format(n)) for n in MAP_FILES]
    jobs = [j for j in jobs if not j[0].exists()]

    if jobs:
        print(f"Downloading {len(jobs)} files, one at a time ...", flush=True)
    for i, (path, url) in enumerate(jobs, 1):
        fetch(url, path)
        print(f"  {i} of {len(jobs)}: {path.name}", flush=True)
        time.sleep(1)                                   # be gentle with the data site


def fetch(url, path, tries=7):
    """Download one file; when the site is busy or the line drops, wait and try again."""
    part = path.with_suffix(".part")
    for n in range(tries):
        wait = min(10 * 2 ** n, 120)
        try:
            with urllib.request.urlopen(url, timeout=60) as r, open(part, "wb") as f:
                shutil.copyfileobj(r, f)
                size = r.headers.get("Content-Length")
            if size and part.stat().st_size != int(size):
                raise ConnectionError("the download stopped halfway")
            part.replace(path)
            return
        except urllib.error.HTTPError as e:
            if e.code not in (408, 429) and e.code < 500:
                sys.exit(f"Could not download {url}\n{e}")
            asked = e.headers.get("Retry-After") or ""
            wait = min(int(asked) + 1, 600) if asked.isdigit() else wait
            why = "the site asks for a pause" if e.code == 429 else str(e)
        except (OSError, http.client.HTTPException) as e:
            why = str(e) or type(e).__name__
        if n < tries - 1:
            print(f"  {why}; trying again in {wait} seconds ...", flush=True)
            time.sleep(wait)
    sys.exit("The download site is still busy. Finished files are kept: wait 15 minutes, "
             "then run the same command again.")


# -------------------------------- music -------------------------------
class Music:
    """Beats, loudness, the drop and the calm-down, measured from the song."""
    RATE, HOP = 22050, 256

    def __init__(self, path):
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar",
                              str(self.RATE), "-f", "f32le", "-"], capture_output=True)
        x = np.frombuffer(raw.stdout, np.float32)
        if len(x) < self.RATE * 5:
            sys.exit(f"Could not read the song {path}: {raw.stderr.decode()[:300]}")
        n = 1024
        x = np.pad(x, n // 2)
        win = np.lib.stride_tricks.sliding_window_view(x, n)[::self.HOP]
        spec = np.concatenate([np.abs(np.fft.rfft(w * np.hanning(n), axis=1)).astype(np.float32)
                               for w in np.array_split(win, len(win) // 4000 + 1)])
        self.fps = self.RATE / self.HOP
        self.t = np.arange(len(spec)) / self.fps
        logs = np.log1p(20 * spec)
        onset = np.r_[0, np.maximum(np.diff(logs, axis=0), 0).sum(1)]
        db = 20 * np.log10(np.sqrt((spec ** 2).sum(1)) + 1e-6)

        def scale(v, lo, hi):
            a, b = np.percentile(v, [lo, hi])
            return np.clip((v - a) / (b - a), 0, 1)
        # Energy = loudness and how busy the sound is, 0 to 1.
        busy = gauss(onset, 0.6 * self.fps)
        self.energy = 0.6 * scale(gauss(db, 0.15 * self.fps), 6, 80) + 0.4 * scale(busy, 6, 80)

        self.beats = self.find_beats(onset - gauss(onset, 0.5 * self.fps))
        self.bpm = 60 / np.median(np.diff(self.beats))

        # The drop: the first big lasting jump in loudness in the first 90 seconds,
        # comparing 2 s on each side, then moved to the nearest beat.
        k = int(2 * self.fps)
        c = np.r_[0, np.cumsum(self.energy)]
        i = np.arange(k, min(len(self.energy) - k, int(90 * self.fps)))
        jump = (c[i + k] - 2 * c[i] + c[i - k]) / k
        first = np.flatnonzero(jump > 0.6 * jump.max())[0]
        first += jump[first:first + k].argmax()
        self.drop = self.near_beat(i[first] / self.fps) if DROP == "auto" else DROP
        if FAST_PART_ENDS == "auto":
            slow = gauss(self.energy, 0.7 * self.fps)
            late = (self.t > self.drop + 12) & (self.t < self.drop + 50)
            calm = np.flatnonzero(late & (slow < 0.6 * np.median(slow[late])))
            end = calm[0] / self.fps if len(calm) else min(self.drop + 45, self.t[-1] - OUTRO)
            self.end = self.near_beat(end)
        else:
            self.end = FAST_PART_ENDS
        # Each number of the countdown starts on a real beat, the last one ends at the drop.
        i = int(np.abs(self.beats - self.drop).argmin())
        first = max(i - COUNT_FROM * BEATS_PER_COUNT, i % BEATS_PER_COUNT)
        self.counts = np.r_[self.beats[first:i:BEATS_PER_COUNT], self.drop]
        self.start = float(self.counts[0])

    def near_beat(self, s):
        return float(self.beats[np.abs(self.beats - s).argmin()])

    def find_beats(self, onset):
        """Tempo by autocorrelation, then the best chain of beats (Ellis 2007)."""
        o = np.maximum(onset, 0) / onset.std()
        o = gauss(o, 0.015 * self.fps)
        size = 2 ** int(np.ceil(np.log2(2 * len(o))))
        ac = np.fft.irfft(np.abs(np.fft.rfft(o - o.mean(), size)) ** 2)
        lags = np.arange(int(self.fps * 60 / 200), int(self.fps * 60 / 70))
        prefer = np.exp(-0.5 * (np.log2(lags / (self.fps * 0.5)) / 0.6) ** 2)  # near 120 BPM
        comb = sum(np.interp(lags * m, np.arange(len(ac)), ac) for m in (1, 2, 4))
        period = lags[(comb * prefer).argmax()]
        back = np.arange(-2 * period, -period // 2)
        cost = -100 * np.log(-back / period) ** 2
        score, prev = o.copy(), np.full(len(o), -1)
        for i in range(2 * period, len(o)):
            v = score[i + back] + cost
            j = v.argmax()
            score[i] += v[j]
            prev[i] = i + back[j]
        i = len(o) - period + score[-period:].argmax()
        beats = []
        while i >= 0:
            beats.append(i)
            i = prev[i]
        return np.array(beats[::-1]) / self.fps

    def beat_phase(self, s):
        """0 on a beat, rising to 1 at the next."""
        b = self.beats
        k = np.clip(np.searchsorted(b, s, side="right") - 1, 0, len(b) - 2)
        return np.clip((s - b[k]) / (b[k + 1] - b[k]), 0, 1)


# -------------------------------- birds -------------------------------
def read_birds(entry):
    """Tracks of one file: (points, day) on a steady time grid, one bird at a time."""
    name, source, _, _, _, gap, smooth = entry
    wanted = {"timestamp", "location-long", "location-lat", "individual-local-identifier",
              "visible"}
    df = pd.read_csv(data_path(source), usecols=lambda c: c in wanted, low_memory=False)
    df.columns = [{"location-long": "lon", "location-lat": "lat",
                   "individual-local-identifier": "id"}.get(c, c) for c in df.columns]
    if "visible" in df:
        df = df[df["visible"].astype(str).str.lower() == "true"]
    df = df.dropna(subset=["lon", "lat"])
    df = df[(df["lon"] != 0) | (df["lat"] != 0)]
    df["t"] = pd.to_datetime(df["timestamp"], format="mixed")
    found = []
    for _, g in df.groupby("id"):
        g = g.sort_values("t")
        best = None
        for year in range(g["t"].iloc[0].year - 1, g["t"].iloc[-1].year + 1):
            t0 = pd.Timestamp(f"{year}-{YEAR_START}")
            day = ((g["t"] - t0).dt.total_seconds() / 86400).to_numpy()
            use = (day >= 0) & (day < 365)
            if use.sum() < 2:
                continue
            # Half-day medians remove most of the position errors.
            p = pd.DataFrame(to_xyz(g["lon"][use], g["lat"][use]))
            p["day"] = day[use]
            p = p.groupby((p["day"] * 2).astype(int)).median().to_numpy()
            pts, day = p[:, :3], p[:, 3]
            pts /= np.linalg.norm(pts, axis=1, keepdims=True)
            hop = np.linalg.norm(np.diff(pts, axis=0), axis=1) * EARTH_KM
            hours = np.maximum(np.diff(day) * 24, 6)
            bad = np.r_[False, hop / hours > 110] & np.r_[hop / hours > 110, False]
            pts, day = pts[~bad], day[~bad]
            hop = np.linalg.norm(np.diff(pts, axis=0), axis=1) * EARTH_KM
            cuts = np.flatnonzero((np.diff(day) > gap) & (hop > 300)) + 1
            parts = []
            for q, d in zip(np.split(pts, cuts), np.split(day, cuts)):
                if len(d) < 2 or d[-1] - d[0] < 1:
                    continue
                grid = np.arange(np.ceil(d[0] / STEP), d[-1] / STEP).astype(int)
                if len(grid) < 2:
                    continue
                q = np.column_stack([np.interp(grid * STEP, d, c) for c in q.T])
                q /= np.linalg.norm(q, axis=1, keepdims=True)
                q = gauss(q, smooth / STEP)
                q /= np.linalg.norm(q, axis=1, keepdims=True)
                parts.append((q.astype(np.float32), grid * STEP))
            km = sum(np.linalg.norm(np.diff(q, axis=0), axis=1).sum() for q, _ in parts) * EARTH_KM
            if km > 1500 and (best is None or km > best[0]):
                best = (km, parts, t0)
        if best:
            found.append(best)
    found.sort(key=lambda b: -b[0])
    found = found[:MAX_BIRDS]
    dates = [t0 + pd.Timedelta(days=float(p[i][1][i])) for _, p, t0 in found for i in (0, -1)]
    return name, dates, [b[1] for b in found]


class Birds:
    """All tracks in flat arrays, ready to draw."""

    def __init__(self):
        with ThreadPoolExecutor(4) as pool:
            files = list(pool.map(read_birds, DATA))
        parts, self.n, self.species = [], 0, []
        dates = [d for f in files for d in f[1]]
        self.dates = str(min(dates).date()), str(max(dates).date())
        for name, _, birds in files:
            self.n += len(birds)
            if birds and name not in self.species:
                self.species.append(name)
            parts += [p for b in birds for p in b]
        self.parts = parts
        # Line pieces: only where a bird has moved on by 25 km, so resting costs nothing.
        a, b, day, rest, rest_day = [], [], [], [], []
        km_per_day = np.zeros(366)
        for q, d in parts:
            hop = np.linalg.norm(np.diff(q, axis=0), axis=1) * EARTH_KM
            np.add.at(km_per_day, d[1:].astype(int), hop)
            path = np.r_[0, np.cumsum(hop)]
            keep = np.unique(np.r_[0, np.flatnonzero(np.diff((path / 25).astype(int))) + 1,
                                   len(q) - 1])
            a.append(q[keep[:-1]])
            b.append(q[keep[1:]])
            day.append(d[keep[1:]])
            # Resting places: less than 60 km in a day, one small dot for every 4 days.
            daily = path[4::4] - path[:-4:4]
            still = np.flatnonzero(daily < 60)[::4] * 4
            rest.append(q[still])
            rest_day.append(d[still])
        self.a, self.b, self.day = np.vstack(a), np.vstack(b), np.concatenate(day)
        self.rest, self.rest_day = np.vstack(rest), np.concatenate(rest_day)
        self.km = np.r_[0, np.cumsum(km_per_day)]

    def heads(self, day):
        """Positions and brightness of the birds that are being tracked on this day."""
        pos, light = [], []
        for q, d in self.parts:
            if d[0] <= day <= d[-1] + 4:
                f = min((day - d[0]) / STEP, len(d) - 1)
                i = min(int(f), len(d) - 2)
                pos.append(q[i] + (q[i + 1] - q[i]) * (f - i))
                light.append(min((day - d[0]) / 2 + 0.2, 1, max(1 - (day - d[-1]) / 4, 0)))
        return np.array(pos, np.float32).reshape(-1, 3), np.array(light)


def load_birds():
    """The prepared tracks are kept in data/, so only the first run has to read the files."""
    code = json.dumps([DATA, YEAR_START, MAX_BIRDS, STEP, 2]).encode()
    saved = FOLDER / f"tracks_{hashlib.md5(code).hexdigest()[:10]}.pickle"
    own = [data_path(d[1]) for d in DATA]
    if saved.exists() and all(p.stat().st_mtime <= saved.stat().st_mtime for p in own):
        with open(saved, "rb") as f:
            birds = Birds.__new__(Birds)
            birds.__dict__.update(pickle.load(f))
            return birds
    birds = Birds()
    with open(saved, "wb") as f:
        pickle.dump(birds.__dict__, f)
    return birds


# --------------------------------- map --------------------------------
def load_map():
    """A black-and-white land picture for the fill, and lines for coasts and borders."""
    w, h = 4096, 2048
    img = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(img)
    lines = {}
    for name in MAP_FILES:
        a, b = [], []
        with open(FOLDER / f"{name}.geojson", encoding="utf-8") as f:
            shapes = [ft["geometry"] for ft in json.load(f)["features"] if ft["geometry"]]
        for g in shapes:
            c = g["coordinates"]
            if g["type"] == "MultiPolygon":
                rings = [(r, i) for poly in c for i, r in enumerate(poly)]
            elif g["type"] == "Polygon":
                rings = [(r, i) for i, r in enumerate(c)]
            else:
                rings = [(r, None) for r in (c if g["type"] == "MultiLineString" else [c])]
            for ring, hole in rings:
                p = np.array(ring, float)[:, :2]
                if hole is not None:
                    draw.polygon([((x + 180) / 360 * w, (90 - y) / 180 * h) for x, y in p],
                                 fill=0 if hole else 255)
                # Leave out the artificial edges at the date line and the South Pole.
                edge = ((np.abs(p[:-1, 0]) > 179.9) & (np.abs(p[1:, 0]) > 179.9)) \
                    | (p[:-1, 1] < -89) | (p[1:, 1] < -89)
                q = to_xyz(p[:, 0], p[:, 1]).astype(np.float32)
                a.append(q[:-1][~edge])
                b.append(q[1:][~edge])
        lines[name] = np.vstack(a), np.vstack(b)
    return np.asarray(img), lines[MAP_FILES[0]], lines[MAP_FILES[1]]


def font(size, bold=False):
    names = (["Inter-Bold.otf", "Inter-Bold.ttf", "arialbd.ttf", "Arial Bold.ttf",
              "HelveticaNeue.ttc", "DejaVuSans-Bold.ttf"] if bold else
             ["Inter-Regular.otf", "Inter-Regular.ttf", "arial.ttf", "Arial.ttf",
              "HelveticaNeue.ttc", "DejaVuSans.ttf"])
    for n in names:
        try:
            return ImageFont.truetype(n, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


# -------------------------------- scene -------------------------------
class Scene:
    def __init__(self, song, scale=1.0, wide=False):
        cv2.setNumThreads(1)
        self.k = scale
        self.line = max(int(round(scale)), 1)           # line width in pixels
        self.wide = wide
        self.W, self.H = (HEIGHT, WIDTH) if wide else (WIDTH, HEIGHT)
        self.w, self.h = (int(round(v * scale / 2)) * 2 for v in (self.W, self.H))
        self.music = m = Music(song)
        self.birds = load_birds()
        self.land, self.coast, self.border = load_map()
        self.length = m.end + OUTRO - m.start

        # Speed of the birds = energy of the music, with a soft push on every beat.
        s = self.clock = np.arange(m.start, m.end, 1 / 240)
        energy = np.interp(s, m.t, m.energy)
        push = 1 + BEAT_SURGE * np.cos(2 * np.pi * (m.beat_phase(s) - 0.15))
        speed = (QUIET_SPEED + (1 - QUIET_SPEED) * energy ** 1.6) * push
        self.flown = np.r_[0, np.cumsum(speed)][:-1]
        self.flown /= self.flown[-1]
        self.speed = speed
        turn = np.cumsum(gauss(QUIET_SPEED * 2 + energy, 240 * 0.8))
        at_drop = np.interp(m.drop, s, turn)
        self.turned = (turn - at_drop) / (turn[-1] - at_drop)
        # The calendar follows the kilometres, so quiet winter weeks pass quickly and the
        # lines on screen really move at the speed of the music.
        km = gauss(np.diff(self.birds.km), 4)
        share = 0.8 * km / km.sum() + 0.2 / len(km)
        self.day_axis = np.r_[0, np.cumsum(share)] / share.sum()
        self.texts = {}

    # ---- helpers
    def day(self, s):
        return float(np.interp(np.interp(s, self.clock, self.flown), self.day_axis,
                               np.arange(len(self.day_axis)))) if s < self.music.end else 365.0

    def view(self, s):
        m = self.music
        turned = float(np.interp(s, self.clock, self.turned))
        if s > m.end:                                   # keep gliding, slower and slower
            rate = (self.turned[-1] - self.turned[-25]) * 10    # per second
            u = s - m.end
            turned += rate * OUTRO / 2 * (1 - np.exp(-2 * u / OUTRO))
        lon = np.radians(START_LON - 360 * TURNS * turned)
        year = self.day(s) / 365
        lat = np.radians(12 + 16 * np.cos(2 * np.pi * year))   # south in winter, like the birds
        e = np.array([-np.sin(lon), np.cos(lon), 0])
        n = np.array([-np.sin(lat) * np.cos(lon), -np.sin(lat) * np.sin(lon), np.cos(lat)])
        c = np.array([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)])
        # Far away during the countdown, then rushing in towards the drop.
        near = np.clip((s - m.start) / (m.drop - m.start), 0, 1) ** 5
        size = GLOBE_SIZE * (0.62 + 0.38 * near)
        size *= 1 - 0.13 * ease(m.end - 1, m.end + 3, s)
        beat = np.exp(-4 * m.beat_phase(s)) * float(np.interp(s, m.t, m.energy))
        across = self.h * 0.9 if self.wide else self.w
        return np.array([e, n, c], np.float32), size * across / 2 * (1 + 0.006 * beat), beat

    def project(self, p):
        q = p @ self.rot.T
        x = self.cx + q[:, 0] * self.r
        y = self.cy - q[:, 1] * self.r
        return np.column_stack([x, y]), q[:, 2]

    def segments(self, img, a, b, color):
        """Draw many line pieces at once; only those on our side of the globe."""
        pa, za = self.project(a)
        pb, zb = self.project(b)
        ok = (za > 0) & (zb > 0)
        seg = np.stack([pa[ok], pb[ok]], axis=1)
        if len(seg):
            cv2.polylines(img, list((seg * 16).round().astype(np.int32)), False, color,
                          self.line, cv2.LINE_AA, shift=4)

    def circles(self, img, pts, radius, colors):
        for (x, y), c in zip((pts * 16).round().astype(int).tolist(), colors):
            cv2.circle(img, (x, y), int(radius * 16), c, -1, cv2.LINE_AA, shift=4)

    def text(self, img, x, y, s, size, alpha=1.0, bold=False, color="#ffffff", align="left"):
        """x, y in full-size pixels; y is the top of the first line."""
        if alpha <= 0.01 or not s:
            return
        key = (s, size, bold, color, align)
        if key not in self.texts:
            if len(self.texts) > 200:
                self.texts.clear()
            f = font(max(int(size * self.k), 6), bold)
            anchor = {"left": "la", "center": "ma", "right": "ra"}[align]
            draw = ImageDraw.Draw(Image.new("L", (1, 1)))
            box = draw.multiline_textbbox((0, 0), s, font=f, anchor=anchor, align=align,
                                          spacing=size * self.k * 0.25)
            pad = int(12 * self.k) + 2
            im = Image.new("L", (int(box[2] - box[0]) + 2 * pad, int(box[3] - box[1]) + 2 * pad))
            ImageDraw.Draw(im).multiline_text((pad - box[0], pad - box[1]), s, 255, font=f,
                                              anchor=anchor, align=align,
                                              spacing=size * self.k * 0.25)
            mask = np.asarray(im, np.float32) / 255
            shade = np.clip(cv2.GaussianBlur(mask, (0, 0), 5 * self.k + 0.1) * 1.6, 0, 1) * 0.7
            self.texts[key] = mask, shade, int(box[0]) - pad, int(box[1]) - pad
        mask, shade, dx, dy = self.texts[key]
        x0, y0 = int(x * self.k) + dx, int(y * self.k) + dy
        x1, y1 = max(x0, 0), max(y0, 0)
        x2, y2 = min(x0 + mask.shape[1], self.w), min(y0 + mask.shape[0], self.h)
        if x1 >= x2 or y1 >= y2:
            return
        cut = np.s_[y1 - y0:y2 - y0, x1 - x0:x2 - x0]
        part = img[y1:y2, x1:x2].astype(np.float32)
        part *= 1 - (shade[cut] * alpha)[..., None]
        m = (mask[cut] * alpha)[..., None]
        img[y1:y2, x1:x2] = (part * (1 - m) + np.array(rgb(color)) * m).astype(np.uint8)

    # ---- one frame
    def globe(self):
        """Land and sea with a soft shadow at the edge (drawn at half size)."""
        w, h, r = self.w // 2, self.h // 2, self.r / 2
        x = (np.arange(w, dtype=np.float32) + 0.5 - self.cx / 2) / r
        y = (self.cy / 2 - np.arange(h, dtype=np.float32) - 0.5) / r
        x, y = np.meshgrid(x, y)
        d2 = x * x + y * y
        z = np.sqrt(np.maximum(1 - d2, 0))
        e, n, c = self.rot
        px, py, pz = (x * e[i] + y * n[i] + z * c[i] for i in range(3))
        u = (np.arctan2(py, px) / (2 * np.pi) + 0.5) * self.land.shape[1] - 0.5
        v = (0.5 - np.arcsin(np.clip(pz, -1, 1)) / np.pi) * self.land.shape[0] - 0.5
        land = cv2.remap(self.land, u.astype(np.float32), v.astype(np.float32),
                         cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP).astype(np.float32) / 255
        light = 0.35 + 0.65 * np.sqrt(z)
        inside = np.clip((1 - np.sqrt(d2)) * r + 0.5, 0, 1)
        base = np.array(rgb(SEA), np.float32) * (1 - land)[..., None] \
            + np.array(rgb(LAND), np.float32) * land[..., None]
        base *= (light * inside)[..., None]
        # Thin blue air around the globe.
        dist = np.sqrt(d2) - 1
        air = np.where(dist > 0, np.exp(-np.maximum(dist, 0) * 16), np.exp(np.minimum(dist, 0) * 26))
        base += air[..., None] * np.array([6, 34, 92], np.float32) * self.glow
        return cv2.resize(np.clip(base, 0, 255).astype(np.uint8), (self.w, self.h),
                          interpolation=cv2.INTER_LINEAR)

    def frame(self, sec):
        """The picture at `sec` seconds of the video."""
        m, k = self.music, self.k
        s = sec + m.start
        day = self.day(s)
        self.rot, self.r, beat = self.view(s)
        self.cx, self.cy = (self.w * 0.58, self.h * 0.5) if self.wide else (self.w / 2, self.h * 0.47)
        flash = np.exp(-3.2 * (s - m.drop)) if s >= m.drop else 0
        done = ease(m.end - 0.3, m.end + 1.0, s)
        self.glow = 0.75 + 0.5 * beat + 1.2 * flash
        img = self.globe()

        thin = np.zeros_like(img)
        self.segments(thin, *self.coast, tuple(int(c * COAST_STRENGTH) for c in rgb(COAST)))
        if BORDER_STRENGTH:
            lines = np.zeros_like(img)
            self.segments(lines, *self.border, tuple(int(c * BORDER_STRENGTH) for c in rgb(COAST)))
            thin = cv2.max(thin, lines)
        img = cv2.add(img, thin)

        b = self.birds
        ink = np.zeros_like(img)
        old = b.day <= day - TRAIL_DAYS * (1 - done)
        self.segments(ink, b.a[old], b.b[old],
                      tuple(int(min(c * (0.85 + 0.35 * done + 0.15 * beat), 255)) for c in rgb(LINE)))
        c0, c1 = np.array(rgb(LINE)), np.array(rgb(TRAIL))
        for i in range(6):                              # the trail brightens towards the bird
            lo, hi = (day - TRAIL_DAYS * (1 - done) * (1 - j / 6) for j in (i, i + 1))
            new = (b.day > lo) & (b.day <= hi)
            mix = c0 + (c1 - c0) * ((i + 1) / 6) ** 1.5
            self.segments(ink, b.a[new], b.b[new], tuple(int(v) for v in mix))
        pos, light = b.heads(min(day, 364.9))
        # During the countdown the birds appear one after another.
        born = (np.arange(len(pos)) * 0.618) % 1
        ready = np.clip((s - m.start) / (m.drop - m.start) * 1.1 - born, 0, 0.05) / 0.05
        light = light * ready * (1 - 0.6 * done)
        if len(pos):
            pts, z = self.project(pos)
            show = (z > 0.02) & (light > 0.02)
            self.circles(ink, pts[show], DOT_SIZE * k * (1 + 0.35 * beat),
                         [tuple(int(c * v) for c in rgb(DOT)) for v in light[show]])

        # Glow: a blurred small copy, stronger on the beat.
        d = 8 if k > 1.5 else 4
        small = cv2.resize(ink, (self.w // d, self.h // d), interpolation=cv2.INTER_AREA)
        soft = cv2.addWeighted(cv2.GaussianBlur(small, (0, 0), 8.8 * k / d + 0.1), 0.9,
                               cv2.GaussianBlur(small, (0, 0), 36 * k / d + 0.1), 0.9, 0)
        soft = cv2.resize(soft, (self.w, self.h), interpolation=cv2.INTER_LINEAR)
        img = cv2.add(cv2.max(img, ink), cv2.convertScaleAbs(soft, alpha=float(
            0.75 + 0.45 * beat + 0.4 * done + 1.0 * flash)))
        # Resting places get no glow, so they stay small and sharp.
        pts, z = self.project(b.rest[b.rest_day <= day])
        dots = np.zeros_like(img)
        self.circles(dots, pts[z > 0.02], PLACE_SIZE * k, [rgb(PLACE)] * int((z > 0.02).sum()))
        img = cv2.max(img, dots)
        if flash > 0.02:
            img = cv2.add(img, np.full_like(img, (int(70 * flash), int(110 * flash), int(190 * flash))))
        self.words(img, s, day)
        return img

    def words(self, img, s, day):
        m = self.music
        end = ease(m.end + 1.6, m.end + 2.4, s)
        if end:
            img[:] = cv2.convertScaleAbs(img, alpha=float(1 - 0.72 * end))
        if s < m.drop:                                  # the countdown
            i = max(int(np.searchsorted(m.counts, s, side="right")) - 1, 0)
            number = len(m.counts) - 1 - i
            u = (s - m.counts[i]) / (m.counts[i + 1] - m.counts[i])
            # Sizes in small steps so the drawn numbers can be reused.
            big = 0.75 if self.wide else 1
            size = int(round(big * (430 + 170 * np.exp(-9 * u) - 40 * u) / 6)) * 6
            alpha = min(1, u * 14 + 0.3) * (1 - ease(0.72, 1.0, u))
            f = font(max(int(size * self.k), 6), True)
            box = f.getbbox(str(number), anchor="ma")
            y = self.cy / self.k - (box[1] + box[3]) / 2 / self.k
            self.text(img, self.cx / self.k, y, str(number), size, alpha, True, align="center")
            return
        top, low = (90, 740) if self.wide else (190, 1498)
        opening = 1 - ease(m.drop + 3.5, m.drop + 4.5, s)
        self.text(img, 72, top, TITLE, 72, opening, True)
        note = YEARS_NOTE.format(first=self.birds.dates[0][:4], last=self.birds.dates[1][:4])
        self.text(img, 74, top + 200, note, 32, opening, color="#dddddd")
        show = ease(m.drop + 0.2, m.drop + 0.8, s) * (1 - end)
        date = pd.Timestamp(f"2001-{YEAR_START}") + pd.Timedelta(days=min(int(day), 364))
        self.text(img, 72, low, f"{date:%B}", 88, show, True)
        flown = np.interp(day, np.arange(len(self.birds.km)), self.birds.km)
        self.text(img, 74, low + 112, f"{int(flown):,} km tracked", 40, show, color="#dddddd")
        self.text(img, 74, low + 166, f"{self.birds.n} birds, {len(self.birds.species)} species",
                  34, show, color="#a8a8a8")
        if end:
            mid = self.W / 2
            y, size = (70, 24) if self.wide else (420, 28)
            self.text(img, mid, y, END_TITLE, 78, end, True, align="center")
            self.text(img, mid, y + 110, f"{self.birds.n} birds, {len(self.birds.species)} species, "
                      f"{int(self.birds.km[-1]):,} km", 38, end, color="#dddddd", align="center")
            self.text(img, mid, y + 166, note.replace("\n", " "), 30, end, color="#dddddd",
                      align="center")
            y += 224 if self.wide else 260
            self.text(img, mid, y, "DATA: MOVEBANK DATA REPOSITORY", 26, end, True, DOT, "center")
            rows = list(dict.fromkeys(f"{d[0]}: {d[3]}" for d in DATA))
            self.text(img, mid, y + 52, "\n".join(rows), size, end, color="#e6e6e6", align="center")
            y += 52 + len(rows) * size * 1.32 + 34
            self.text(img, mid, y, INSPIRED_BY + "\nMap: Natural Earth", size, end,
                      color="#bdbdbd", align="center")


# --------------------------------- run --------------------------------
scene = None


def start_worker(ready):
    """Every worker gets the prepared scene, so nothing is read or measured twice."""
    global scene
    signal.signal(signal.SIGINT, signal.SIG_IGN)        # Ctrl+C is handled by main()
    cv2.setNumThreads(1)
    scene = ready


def draw_piece(job):
    """Draw about one second of video straight into its own small file."""
    first, last, fps, path, quality = job
    part = path.with_suffix(".tmp.mp4")
    ff = subprocess.Popen(
        ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s",
         f"{scene.w}x{scene.h}", "-r", str(fps), "-i", "-", "-vf",
         "scale=out_color_matrix=bt709:out_range=tv", "-c:v", "libx264", *quality,
         "-bf", "0", "-threads", "2", "-pix_fmt", "yuv420p", "-colorspace", "bt709",
         "-color_primaries", "bt709", "-color_trc", "bt709", "-video_track_timescale",
         str(fps * 512), str(part)], stdin=subprocess.PIPE)
    for i in range(first, last):
        ff.stdin.write(scene.frame(i / fps).tobytes())
    ff.stdin.close()
    if ff.wait():
        raise RuntimeError("ffmpeg could not write a piece of the video")
    part.replace(path)
    return last - first


def clock(sec):
    return f"{int(sec // 60)} min {int(sec % 60):02d} s" if sec >= 60 else f"{int(sec)} s"


def cache_folder(song, options):
    """One folder per kind of video. A new setting, song or option gives a new name."""
    code = Path(__file__).read_text(encoding="utf-8").split("# --------------------------------- run")[0]
    code = re.sub(r"(?m)^COPYRIGHT = .*$", "", code.split("= SETTINGS =", 1)[1])
    h = hashlib.md5(code.encode())
    h.update(Path(song).read_bytes())
    h.update(json.dumps(options).encode())
    folder = FOLDER / f"frames_{options[0]}_{h.hexdigest()[:12]}"
    # Frames from the versions before this one have no "version" file. Only their title and
    # end card are out of date, so take them over; draw_video() redraws those seconds.
    if not folder.exists() and options[1:] == [30, None]:
        for old in FOLDER.glob(f"*_{options[0]}_" + "[0-9a-f]" * 12):
            if old.name.startswith(("cache_", "frames_")) and not (old / "version").exists():
                note = old / "info.json"
                whole = note.exists() and json.loads(note.read_text())["seconds"] > 45
                if whole or (old / "000000.mp4").exists():
                    old.rename(folder)
                    break
    return folder


def drop_old_text(sc, folder, fps):
    """Cut taken-over frames into pieces again and remove the ones with the old text."""
    whole = folder / "frames.mp4"
    if whole.exists():
        count = int(sc.length * fps) // fps
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(whole), "-c", "copy", "-f",
                        "segment", "-segment_frames", ",".join(str(i * fps) for i in
                                                                range(1, count + 1)),
                        "-reset_timestamps", "1", str(folder / "cut%03d.mp4")], check=True)
        for f in sorted(folder.glob("cut*.mp4")):
            f.replace(folder / f"{int(f.stem[3:]) * fps:06d}.mp4")
    m = sc.music
    for f in folder.glob("0*.mp4"):
        if f.stem.isdigit():
            t = m.start + int(f.stem) / fps             # this piece lasts from t to t + 1
            if (t + 1 > m.drop and t < m.drop + 4.6) or t + 1 > m.end + 1.5:
                f.unlink()
    for name in ("frames.mp4", "with_song.mp4", "info.json"):
        (folder / name).unlink(missing_ok=True)


def name_mark(w, h):
    """The copyright name as a small see-through picture, and where it goes."""
    wide = w > h
    k = min(w, h) / 1080
    edge = max(int(2 * k), 1)
    rows = []
    for i, line in enumerate(COPYRIGHT.split("\n")):
        size = (26 if i else 32) - 3 * wide
        rows.append((line, font(max(int(size * k), 8), bold=not i), int(size * k * 1.35)))
    im = Image.new("RGBA", (int(max(f.getlength(t) for t, f, _ in rows)) + 2 * edge + 2,
                            sum(step for _, _, step in rows) + 2 * edge))
    y = edge
    for i, (line, f, step) in enumerate(rows):
        ImageDraw.Draw(im).text((im.width - edge - 1, y), line, (255, 255, 255, 190 if i else 235),
                                font=f, anchor="ra", stroke_width=edge, stroke_fill=(0, 0, 0, 150))
        y += step
    # Reel: upper right, below the app's top bar and above its buttons. Wide: lower right.
    y = h - int(48 * k) - im.height if wide else int(262 * k)
    return im, w - int((48 if wide else 64) * k) - im.width, y


def add_name(video, folder, out, quality):
    """Copy the drawn video to `out` with the name on it."""
    if not COPYRIGHT:
        shutil.copyfile(video, out)
        return
    size = json.loads((folder / "info.json").read_text())["size"]
    im, x, y = name_mark(*size)
    im.save(folder / "name.png")
    print("Adding your name to the video ...", flush=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(video), "-i", str(folder / "name.png"),
                    "-filter_complex", f"[0:v][1:v]overlay={x}:{y}:format=auto,format=yuv420p",
                    "-c:v", "libx264", *quality, "-colorspace", "bt709", "-color_primaries",
                    "bt709", "-color_trc", "bt709", "-movflags", "+faststart", str(out)], check=True)


def draw_video(sc, folder, first, last, fps, quality, big):
    """Draw the missing pieces into the cache. Finished pieces survive a stop."""
    if folder.exists() and not (folder / "version").exists():
        drop_old_text(sc, folder, fps)
    folder.mkdir(exist_ok=True)
    (folder / "version").write_text("2")
    jobs = [(i, min(i + fps, last), fps, folder / f"{i:06d}.mp4", quality)
            for i in range(first, last, fps)]
    todo = [j for j in jobs if not j[3].exists()]
    total = sum(j[1] - j[0] for j in todo)
    if len(todo) < len(jobs):
        print(f"Carrying on: {len(jobs) - len(todo)} of {len(jobs)} pieces were ready", flush=True)
    if todo:
        cores = os.cpu_count() or 2
        workers = (min(cores, 3 if big else 8) if WORKERS == "auto" else WORKERS)
        workers = min(workers, len(todo))
        print(f"Drawing {total} frames of {sc.w} x {sc.h} with {workers} workers ...", flush=True)
        began, ready = time.time(), 0
        with Pool(workers, initializer=start_worker, initargs=(sc,)) as pool:
            for n in pool.imap_unordered(draw_piece, todo):
                ready += n
                left = (time.time() - began) / ready * (total - ready)
                print(f"\r  {100 * ready / total:3.0f}%   about {clock(left)} left      ",
                      end="", flush=True)
        print(f"\r  100%   done in {clock(time.time() - began)}            ")
    names = folder / "list.txt"
    names.write_text("".join(f"file '{j[3].name}'\n" for j in jobs), encoding="utf-8")
    joined = folder / "joined.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-i", str(names), "-c", "copy",
                    "-movflags", "+faststart", str(joined)], check=True)
    for f in [j[3] for j in jobs] + [names] + list(folder.glob("*.tmp.mp4")):
        f.unlink()
    # Older caches of the same kind are of no use any more.
    for old in FOLDER.glob(folder.name.rsplit("_", 1)[0] + "_*"):
        if old != folder and old.is_dir():
            shutil.rmtree(old, ignore_errors=True)
    joined.replace(folder / "frames.mp4")


def add_song(silent, song, info, out):
    fade = max(info["seconds"] - 1.5, 0)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(silent), "-ss",
                    f"{info['song_start']:.3f}", "-i", song, "-map", "0:v", "-map", "1:a",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-af",
                    f"afade=t=out:st={fade:.2f}:d=1.5", "-t", f"{info['seconds']:.3f}",
                    "-movflags", "+faststart", str(out)], check=True)


def write_credits(path):
    rows = [f"{d[0]}: {d[3]}, Movebank Data Repository, https://doi.org/{d[4]} ({d[2]})"
            for d in DATA]
    path.write_text("Bird tracking data\n" + "\n".join(rows) + "\n\n" + INSPIRED_BY
                    + "\nMap: Natural Earth (public domain)\n", encoding="utf-8")


PLAYER = """<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bird migration</title><style>
html,body{margin:0;height:100%;background:#000;overflow:hidden;color:#fff;font:22px sans-serif}
video{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;visibility:hidden}
p{position:fixed;inset:0;margin:auto;height:4em;text-align:center;line-height:2em}
.on{cursor:none}.on p{display:none}
i{position:fixed;right:2.5vw;bottom:4vh;font:1.25vw/1.4 sans-serif;opacity:.85;
  text-align:right;visibility:hidden}i::first-line{font-weight:bold;font-size:1.5vw}</style></head><body>
<video src="VIDEO" preload="auto" playsinline SILENT></video>
<i>NAME</i>
<p>Start filming with your phone, then click here or press space.<br>Esc leaves full screen.</p>
<script>
const v = document.querySelector("video"), b = document.body, n = document.querySelector("i");
const show = x => { v.style.visibility = n.style.visibility = x; };
let timer;
function go() {
  clearTimeout(timer);
  v.pause(); v.currentTime = 0; show("hidden"); b.className = "on";
  if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
  timer = setTimeout(() => { show("visible"); v.play(); }, WAIT);
}
b.onclick = go;
document.onkeydown = e => { if (e.code === "Space") { e.preventDefault(); go(); } };
document.onfullscreenchange = () => {
  if (!document.fullscreenElement) { clearTimeout(timer); v.pause(); b.className = ""; show("hidden"); }
};
</script></body></html>"""


def screen_size():
    """Real pixels of the main screen, also when Windows enlarges everything."""
    if sys.platform == "win32":
        import ctypes
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except (AttributeError, OSError):
            ctypes.windll.user32.SetProcessDPIAware()
        return ctypes.windll.user32.GetSystemMetrics(0), ctypes.windll.user32.GetSystemMetrics(1)
    return 1920, 1080


class Frames(Thread):
    """Unpacks the cached frames ahead of time, already at the size of the screen."""

    def __init__(self, video, w, h):
        super().__init__(daemon=True)
        self.film = cv2.VideoCapture(str(video))
        self.fps = self.film.get(cv2.CAP_PROP_FPS)
        fw, fh = (self.film.get(p) for p in (cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT))
        k = min(w / fw, h / fh)
        self.size = int(round(fw * k)), int(round(fh * k))
        self.at = (w - self.size[0]) // 2, (h - self.size[1]) // 2
        self.black = np.zeros((h, w, 3), np.uint8)
        self.mark = None
        if COPYRIGHT:
            im, x, y = name_mark(*self.size)
            px = np.asarray(im).astype(np.float32)
            a = px[..., 3:] / 255
            self.mark = np.s_[y:y + im.height, x:x + im.width], px[..., 2::-1] * a, 1 - a
        self.ready, self.stopped = Queue(40), False       # 40 frames, about 1.3 seconds

    def run(self):
        i = 0
        while not self.stopped:
            ok, frame = self.film.read()
            if not ok:
                break
            frame = cv2.resize(frame, self.size, interpolation=cv2.INTER_LINEAR)
            if self.mark:
                where, ink, rest = self.mark
                frame[where] = (frame[where] * rest + ink).astype(np.uint8)
            if frame.shape != self.black.shape:
                full = self.black.copy()
                full[self.at[1]:self.at[1] + self.size[1], self.at[0]:self.at[0] + self.size[0]] = frame
                frame = full
            self.put((i, frame))
            i += 1
        self.put((i, None))
        self.film.release()

    def put(self, item):
        while not self.stopped:
            try:
                return self.ready.put(item, timeout=0.2)
            except Full:
                pass


def play_window(video, wav):
    """One showing, full screen. Frames follow the clock: a late one is skipped."""
    win, title = sys.platform == "win32", "Bird migration"
    screen = screen_size()
    frames = Frames(video, *screen)
    if win:
        import ctypes
        import winsound
        user = ctypes.windll.user32
        ctypes.windll.winmm.timeBeginPeriod(1)            # exact waiting
        user.GetAsyncKeyState(0x1B)
        user.SetCursorPos(*screen)                 # mouse out of the picture
    cv2.namedWindow(title, cv2.WINDOW_NORMAL | cv2.WINDOW_FREERATIO | cv2.WINDOW_GUI_NORMAL)
    cv2.moveWindow(title, 0, 0)
    cv2.resizeWindow(title, *screen)
    cv2.setWindowProperty(title, cv2.WND_PROP_FULLSCREEN, cv2.WINDOW_FULLSCREEN)
    cv2.imshow(title, frames.black)
    cv2.waitKey(1)
    cv2.setWindowProperty(title, cv2.WND_PROP_TOPMOST, 1)
    frames.start()
    start, sound = time.perf_counter() + BLACK_BEFORE, None
    shown = skipped = 0

    def escape():
        key = cv2.waitKey(1) & 0xFF
        return key == 27 or (win and user.GetAsyncKeyState(0x1B) & 0x8000)
    try:
        while True:
            try:
                i, frame = frames.ready.get(timeout=0.002)
            except Empty:
                if escape() or (not frames.is_alive() and frames.ready.empty()):
                    break
                continue
            due = start + i / frames.fps
            stop = False
            while time.perf_counter() < due and not stop:
                stop = escape()
            if stop or frame is None:
                break
            if wav and sound is None:
                sound = (winsound.PlaySound(str(wav), winsound.SND_ASYNC | winsound.SND_FILENAME) or 1
                         if win else subprocess.Popen(["ffplay", "-nodisp", "-autoexit", "-v",
                                                       "error", str(wav)]))
            if time.perf_counter() > due + 1 / frames.fps:
                skipped += 1
                continue
            cv2.imshow(title, frame)
            shown += 1
            if escape():
                break
    finally:
        frames.stopped = True
        if win:
            winsound.PlaySound(None, 0)
            ctypes.windll.winmm.timeEndPeriod(1)
        elif sound:
            sound.terminate()
        cv2.destroyAllWindows()
        cv2.waitKey(1)
    print(f"  {shown} frames shown, {skipped} skipped")


def play(folder, song, info, sound):
    """Wait for Enter, then show it. Press Enter again for another take."""
    wav = folder / "song.wav" if sound else None
    if sound and not wav.exists():
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{info['song_start']:.3f}", "-t",
                        f"{info['seconds']:.3f}", "-i", song, str(wav)], check=True)
    ask = "\nReady. Start filming with your phone, then press Enter here (Esc stops it) ... "
    while not input(ask).strip():
        try:
            play_window(folder / "frames.mp4", wav)
        except cv2.error:
            print("This computer could not open the window, so here it is in the browser.")
            play_browser(folder / "frames.mp4", False)
            return
        ask = "Press Enter to play it again, or type q and Enter to finish ... "


def play_browser(video, sound):
    """Full screen in the browser, which plays video on the graphics chip."""
    page = (video.parent / f"play_{video.stem}.html").resolve()
    page.write_text(PLAYER.replace("VIDEO", video.name).replace("NAME", html.escape(COPYRIGHT).replace("\n", "<br>")).replace("SILENT", "" if sound else "muted")
                    .replace("WAIT", str(int(BLACK_BEFORE * 1000))), encoding="utf-8")
    print("\nOpening it in your browser. Start filming, then click the page.")
    if not webbrowser.open(page.as_uri()):
        print(f"If nothing opens, open this file: {page}")


def main():
    ap = argparse.ArgumentParser(description="Bird migration video timed to a song")
    ap.add_argument("song")
    ap.add_argument("--save", action="store_true", help="save the reel as a video file")
    ap.add_argument("--4k", action="store_true", dest="uhd", help="save it with 4 times the pixels")
    ap.add_argument("--wide", action="store_true", help="save 16:9 instead of vertical")
    ap.add_argument("--sound", action="store_true", help="play the song with the preview")
    ap.add_argument("--fps", type=int, default=FPS, help=f"frames per second (normally {FPS})")
    ap.add_argument("--still", type=float, nargs="+", metavar="SECOND", help="save single frames")
    ap.add_argument("--part", type=float, nargs=2, metavar=("FROM", "TO"),
                    help="only these seconds of the video")
    ap.add_argument("--preview", "--play", action="store_true",
                    help="show it on the laptop (this is what happens without --save)")
    ap.add_argument("--browser", action="store_true", help="show the preview in the browser")
    ap.add_argument("--no-play", action="store_true", help="draw the preview, do not open it")
    a = ap.parse_args()
    if not Path(a.song).exists():
        sys.exit(f"Song not found: {a.song}")
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg was not found. See the install lines at the top of this file.")
    save = a.save or a.uhd or (a.wide and not a.preview)
    preview = a.preview if a.still else not save
    kind = "preview" if preview else "reel" + "_wide" * a.wide + "_4k" * a.uhd
    scale = 2 / 3 if preview else 2.0 if a.uhd else 1.0
    fps = a.fps
    quality = ["-preset", "veryfast", "-crf", "18", "-maxrate", "60M" if a.uhd else "16M",
               "-bufsize", "90M" if a.uhd else "24M"]
    folder = cache_folder(a.song, [kind, fps, a.part])
    video, note = folder / "frames.mp4", folder / "info.json"

    if a.still or not all((folder / n).exists() for n in ("version", "frames.mp4", "info.json")):
        download_all()
        print("Measuring the music and reading the tracks ...", flush=True)
        sc = Scene(a.song, scale, preview or a.wide)
        m, b = sc.music, sc.birds
        print(f"  {m.bpm:.1f} beats per minute, countdown from {m.start:.2f} s of the song, drop at "
              f"{m.drop:.2f} s, calm at {m.end:.2f} s\n  {b.n} birds, {len(b.species)} species, "
              f"{b.km[-1]:,.0f} km, tracked from {b.dates[0]} to {b.dates[1]}\n"
              f"  The video is {sc.length:.1f} s long", flush=True)
        if a.still:
            for sec in a.still:
                im = Image.fromarray(sc.frame(sec))
                if COPYRIGHT:
                    mark, x, y = name_mark(*im.size)
                    im.paste(mark, (x, y), mark)
                im.save(f"still_{sec:g}.png")
                print("saved", f"still_{sec:g}.png")
            return
        t0, t1 = a.part or (0, sc.length)
        first, last = int(round(t0 * fps)), int(min(t1, sc.length) * fps)
        try:
            draw_video(sc, folder, first, last, fps, quality, a.uhd)
        except KeyboardInterrupt:
            sys.exit("\nStopped. Run the same command again to carry on.")
        note.write_text(json.dumps({"song_start": m.start + first / fps,
                                    "seconds": (last - first) / fps}))
    else:
        print("Using the frames in the cache.")
    info = json.loads(note.read_text())
    short, long = int(1080 * scale), int(1920 * scale)
    info["size"] = [long, short] if preview or a.wide else [short, long]
    note.write_text(json.dumps(info))

    if not save:
        if a.browser:
            if a.sound:
                video = folder / "with_song.mp4"
                if not video.exists():
                    add_song(folder / "frames.mp4", a.song, info, video)
            play_browser(video, a.sound)
        elif not a.no_play:
            play(folder, a.song, info, a.sound)
        return
    out = Path("bird_globe" + "_wide" * a.wide + "_4k" * a.uhd + "_part" * bool(a.part) + ".mp4")
    add_name(video, folder, out, quality)
    print("saved", out, "(silent)")
    if MUSIC_COPY:
        both = out.with_name(out.stem + "_with_music.mp4")
        add_song(out, a.song, info, both)
        print("saved", both)
    write_credits(Path("bird_globe_credits.txt"))
    print("saved bird_globe_credits.txt (paste it in your post)")
    print("Adding the song afterwards? The first frame belongs at "
          f"{info['song_start']:.2f} seconds of the song.")


if __name__ == "__main__":
    main()
