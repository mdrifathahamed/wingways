// Unpacks the tracks and answers "where is every bird at this moment?"
import tracks from '../build/tracks.json';
import { SPECIES } from './species.js';

const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
const DAY = 864e5, EPOCH = Date.UTC(1990, 0, 1);
export const KM = 6371;
export const sources = tracks.sources;
export const taxa = Object.keys(SPECIES);
export const unpack = s => new Int16Array(bytes(s));

export const toXYZ = (lon, lat, r = 1) => {
  const a = lon * Math.PI / 180, b = lat * Math.PI / 180;
  return [Math.cos(b) * Math.cos(a) * r, Math.sin(b) * r, -Math.cos(b) * Math.sin(a) * r];
};

// ---- Time. `day` = days since 1990-01-01 (UTC). `cal` = 0..365, a place in a year without
// 29 February, so that all years can share one calendar.
const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const yearStart = y => (Date.UTC(y, 0, 1) - EPOCH) / DAY;
export const dayOf = (y, cal) => yearStart(y) + cal + (leap(y) && cal >= 59 ? 1 : 0);
export const yearOf = day => new Date(EPOCH + day * DAY).getUTCFullYear();
export const calOf = day => {
  const y = yearOf(day), d = day - yearStart(y);
  return leap(y) && d >= 59 ? Math.max(d - 1, 59) : d;
};
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_AT = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
export const dateText = cal => {
  const m = MONTH_AT.findIndex((a, i) => cal < MONTH_AT[i + 1]);
  return `${Math.floor(cal - MONTH_AT[m]) + 1} ${MONTHS[m]}`;
};

const lon = unpack(tracks.lon), lat = unpack(tracks.lat);
const minutes = new Uint32Array(bytes(tracks.minutes)), flag = new Uint8Array(bytes(tracks.flag));

export const time = new Float64Array(minutes.length);
export const xyz = new Float32Array(minutes.length * 3);
for (let i = 0; i < time.length; i++) {
  time[i] = minutes[i] / 1440;
  xyz.set(toXYZ(lon[i] / 32767 * 180, lat[i] / 32767 * 180), i * 3);
}
export const isGap = i => flag[i] === 1;                 // the step that ends in point i was joined

/** One entry per bird; parts = unbroken stretches [first, last] of its track. */
export const birds = [];
let at = 0;
for (const [taxon, name, source, n] of tracks.birds) {
  const parts = [];
  for (let i = at; i < at + n; i++) {
    if (flag[i] === 2) parts.push([i, i]);
    else parts[parts.length - 1][1] = i;
  }
  birds.push({ id: birds.length, taxon: taxa.indexOf(taxon), name, source, parts, first: at, last: at + n - 1 });
  at += n;
}
export const segments = time.length - birds.reduce((s, b) => s + b.parts.length, 0);

/** Every stretch once for each calendar year it touches. */
const visits = [];
export const years = {};
for (const b of birds) for (const [a, z] of b.parts)
  for (let y = yearOf(time[a]); y <= yearOf(time[z]); y++) {
    visits.push({ bird: b, a, z, year: y, hint: a });
    (years[y] ||= new Set()).add(b.id);
  }

export const angle = (i, j) => {
  const d = Math.hypot(xyz[i * 3] - xyz[j * 3], xyz[i * 3 + 1] - xyz[j * 3 + 1], xyz[i * 3 + 2] - xyz[j * 3 + 2]);
  return 2 * Math.asin(Math.min(d / 2, 1));
};

/** Point on the great circle between points i and i+1, written to out. */
export function between(i, f, out) {
  const w = angle(i, i + 1), s = Math.sin(w);
  const p = s < 1e-6 ? 1 - f : Math.sin((1 - f) * w) / s, q = s < 1e-6 ? f : Math.sin(f * w) / s;
  for (let k = 0; k < 3; k++) out[k] = xyz[i * 3 + k] * p + xyz[i * 3 + 3 + k] * q;
  return out;
}

const locate = (v, day) => {
  let i = v.hint;
  if (time[i] > day || i >= v.z) i = v.a;
  if (time[Math.min(i + 40, v.z)] < day) {               // far away: binary search
    let lo = i, hi = v.z;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (time[m] <= day) lo = m; else hi = m; }
    i = lo;
  }
  while (i < v.z - 1 && time[i + 1] <= day) i++;
  return v.hint = i;
};

/** All birds with a track on this date. year = null means all years on one calendar. */
export function heads(cal, year) {
  const found = [];
  for (const v of visits) {
    if (year !== null && v.year !== year) continue;
    const day = dayOf(v.year, cal);
    if (day < time[v.a] || day > time[v.z]) continue;
    const i = locate(v, day), f = (day - time[i]) / (time[i + 1] - time[i]);
    found.push({ key: v.bird.id * 100 + v.year - 1990, bird: v.bird, year: v.year, v, i, day, gap: isGap(i + 1), p: between(i, f, [0, 0, 0]) });
  }
  return found;
}

/** Kilometres moved in the last 24 hours, along the recorded track. */
export function kmToday(h) {
  const from = Math.max(h.day - 1, time[h.v.a]);
  let i = h.i, km = 0, end = h.day;
  for (; i >= h.v.a; i--) {
    const start = Math.max(time[i], from);
    km += angle(i, i + 1) * KM * Math.max(end - start, 0) / (time[i + 1] - time[i]);
    if (time[i] <= from) break;
    end = time[i];
  }
  return km;
}

/** The line nearest to a place on the ground (q), at most `reach` away (1 = 6371 km).
 *  rate(bird, day) gives a penalty for a line, or Infinity when it is not on the screen. */
export function lineAt(q, reach, rate) {
  const [x, y, z] = q, p = [0, 0, 0];
  let best = null, least = reach;
  for (const b of birds) for (const [a, end] of b.parts) for (let i = a, k = a * 3; i < end; i++, k += 3) {
    const ax = xyz[k], ay = xyz[k + 1], az = xyz[k + 2], dx = xyz[k + 3] - ax, dy = xyz[k + 4] - ay, dz = xyz[k + 5] - az;
    const len = dx * dx + dy * dy + dz * dz;
    if (len < 1e-14) continue;
    const f = Math.min(Math.max(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / len, 0), 1);
    // Quick look along the straight line, which lies up to len / 8 below the ground
    if (Math.hypot(ax + dx * f - x, ay + dy * f - y, az + dz * f - z) > least + len / 6) continue;
    between(i, f, p);
    const day = time[i] + (time[i + 1] - time[i]) * f, d = Math.hypot(p[0] - x, p[1] - y, p[2] - z);
    if (d >= least) continue;
    const worth = d + rate(b, day) * reach;
    if (worth < least) { least = worth; best = { bird: b, day, p: [...p] }; }
  }
  return best;
}

/** The direction of flight: the present step, or the last one that really went somewhere. */
export function aim(h, out) {
  let i = h.i;
  while (i > h.v.a && angle(i, i + 1) * KM < 15) i--;
  if (angle(i, i + 1) * KM < 15) i = h.i;
  for (let k = 0; k < 3; k++) out[k] = xyz[i * 3 + 3 + k] - xyz[i * 3 + k];
  return out;
}

/** The points a bird passed, going back along its track from where it is now, up to `far`
 *  (1 = 6371 km). Points: [x, y, z, distance back]. */
export function wayBack(h, far) {
  const way = [[...h.p, 0]];
  let gone = 0;
  for (let i = h.i; i >= h.v.a && gone < far; i--) {
    const p = way[way.length - 1], x = xyz[i * 3], y = xyz[i * 3 + 1], z = xyz[i * 3 + 2];
    const step = Math.hypot(p[0] - x, p[1] - y, p[2] - z);
    if (step < 1e-9) continue;
    const f = Math.min((far - gone) / step, 1);
    gone += step * f;
    way.push([p[0] + (x - p[0]) * f, p[1] + (y - p[1]) * f, p[2] + (z - p[2]) * f, gone]);
  }
  return way;
}

/** Kilometres flown per day of the year, for the small chart in the time bar. */
export function kmPerDay(year, taxon) {
  const sum = new Float64Array(365);
  for (const b of birds) if (taxon < 0 || b.taxon === taxon) for (const [a, z] of b.parts) for (let i = a; i < z; i++) {
    const n = Math.max(Math.ceil(time[i + 1] - time[i]), 1), km = angle(i, i + 1) * KM / n;
    for (let k = 0; k < n; k++) {
      const d = time[i] + (time[i + 1] - time[i]) * (k + .5) / n;
      if (year === null || yearOf(d) === year) sum[Math.min(Math.floor(calOf(d)), 364)] += km;
    }
  }
  return sum;
}
