import * as THREE from 'three';
import * as D from './data.js';
import { SPECIES, beats } from './species.js';
import { Bird } from './birds.js';
import { earth, routes, dots, trail } from './globe.js';

const $ = id => document.getElementById(id);
const clamp = (x, a, b) => Math.min(Math.max(x, a), b), mix = (a, b, f) => a + (b - a) * f;
const V = () => new THREE.Vector3(), RAD = Math.PI / 180, FOV = 35, TAN = Math.tan(FOV / 2 * RAD);
const specs = D.taxa.map(t => SPECIES[t]);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- State
const today = () => D.calOf((Date.now() - Date.UTC(1990, 0, 1)) / 864e5);      // UTC, like the tracks
const S = {
  cal: today(), year: null, play: !calm, rate: 1, taxon: -1, bird: null, follow: false, before: null,
  lon: 20, lat: 14, dist: 3, heading: 0, tilt: 0, vLon: 0, vLat: 0, idle: true, goal: null,
};

// ---- Scene
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
renderer.setClearColor('#101113');
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FOV, 1, .001, 20);
const lines = routes(), heads = dots(), flock = new THREE.Group();
const globe = earth();
scene.add(globe.group, lines.mesh, heads.mesh, flock);

// Zoom: CLOSEST is the nearest camera distance (1 = 6371 km). Between BIRDS_FROM and BIRDS_FULL
// the dots turn into small birds; from GROW_FROM to CLOSEST the birds and lines grow.
const CLOSEST = .002, BIRDS_FROM = .022, BIRDS_FULL = .012, GROW_FROM = .008, FOLLOW_AT = .0045;
const closeness = () => clamp((BIRDS_FROM - S.dist) / (BIRDS_FROM - BIRDS_FULL), 0, 1);
const growth = () => clamp(Math.log(GROW_FROM / S.dist) / Math.log(GROW_FROM / CLOSEST), 0, 1);
const quality = { ratio: Math.min(devicePixelRatio, 2), birds: 14 };
let W = 1, H = 1, small = false;
function size() {
  W = innerWidth; H = innerHeight; small = W <= 820;
  renderer.setPixelRatio(quality.ratio); renderer.setSize(W, H, false);
  camera.aspect = W / H;
  shift(); chart();
}
const middle = () => (small ? [0, S.taxon < 0 ? 120 : 175] : [-110, 45]);     // free space beside the panels
const shift = () => camera.setViewOffset(W, H, ...middle(), W, H);
const wholeEarth = () => {                                // distance at which the Earth fits
  const fit = Math.min((small ? W : W - 300) / H, small ? .62 : .80) * TAN * .95;
  return 1 / Math.sin(Math.atan(fit)) - 1;
};

// Small pictures of the birds for the list
function portraits() {
  const w = 192, h = 126, s = new THREE.Scene(), c = new THREE.PerspectiveCamera(22, w / h, .01, 50);
  renderer.setPixelRatio(1); renderer.setSize(w, h, false); renderer.setClearColor(0, 0);
  const pics = specs.map(b => {
    const bird = new Bird(b), L = Math.max(b.span, b.len);
    bird.uniforms.uAngle.value.set(b.flight.dihedral + .22, (b.flight.kink || 0) - .12);
    s.add(bird.object);
    c.position.set(L * .55, L * 1.75, L * 1.0); c.lookAt((b.legs ? -.04 : 0) * L, .04 * L, 0);
    renderer.render(s, c);
    const pic = document.createElement('canvas'); pic.width = w; pic.height = h;
    pic.getContext('2d').drawImage(canvas, 0, 0);
    s.remove(bird.object); bird.mesh.material.dispose();
    return pic.toDataURL();
  });
  renderer.setClearColor('#101113', 1);
  return pics;
}

// ---- Camera: a point on the ground, a distance, and a tilt that grows as you come closer
const lift = () => 1 + clamp(S.dist * .004, .0002, .0008);
const eye = { up: V(), east: V(), north: V(), at: V() };
function aimCamera() {
  const a = S.lon * RAD, b = S.lat * RAD;
  eye.up.set(...D.toXYZ(S.lon, S.lat));
  eye.east.set(-Math.sin(a), 0, -Math.cos(a));
  eye.north.set(-Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a));
  const near = 1 - clamp(Math.log(S.dist / .06) / Math.log(1.3 / .06), 0, 1);
  const tilt = clamp(near * 58 + S.tilt, 0, 78) * RAD, h = S.heading * RAD;
  const ahead = V().copy(eye.north).multiplyScalar(Math.cos(h)).addScaledVector(eye.east, Math.sin(h));
  eye.at.copy(eye.up).multiplyScalar(lift());
  camera.position.copy(eye.at).addScaledVector(eye.up, S.dist * Math.cos(tilt)).addScaledVector(ahead, -S.dist * Math.sin(tilt));
  camera.up.copy(ahead).multiplyScalar(Math.cos(tilt)).addScaledVector(eye.up, Math.sin(tilt));
  camera.lookAt(eye.at);
  camera.near = S.dist * .08; camera.far = S.dist + 3; camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
const place = p => ({ lat: Math.asin(clamp(p[1] / Math.hypot(...p), -1, 1)) / RAD, lon: Math.atan2(-p[2], p[0]) / RAD });
const turn = (from, to) => ((to - from + 540) % 360 + 360) % 360 - 180;
const flyTo = (lon, lat, dist) => { S.goal = { lon, lat, dist }; S.idle = false; S.vLon = S.vLat = 0; };
const screen = p => { const v = V().set(...p).project(camera); return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H]; };
const facing = p => { const c = camera.position; return p[0] * c.x + p[1] * c.y + p[2] * c.z > 1.0; };

// ---- Moving birds
let shown = [];
const flying = new Map();
const shownNow = h => S.taxon < 0 || h.bird.taxon === S.taxon;
const isChosen = h => S.bird && h.key === S.bird.key;
const BIRD_SIZE = [40, 155];                               // wingspan on the screen, in pixels, for a 1 m bird: small, closest
const birdPixels = h => BIRD_SIZE[0] * (BIRD_SIZE[1] / BIRD_SIZE[0]) ** growth() * clamp(specs[h.bird.taxon].span ** .4, .68, 1.3) * (small ? mix(1, .75, growth()) : 1);

function chooseBirds() {
  const picked = [];
  if (closeness() > 0) {
    const [ox, oy] = middle(), cx = W / 2 - ox, cy = H / 2 - oy;
    const list = shown.filter(h => (isChosen(h) || shownNow(h)) && facing(h.p)).map(h => {
      const [x, y] = screen(h.p);
      return { h, x, y, far: isChosen(h) ? -1 : Math.hypot(x - cx, y - cy) - (flying.has(h.key) ? 20 : 0) };
    }).filter(o => o.x > -40 && o.x < W + 40 && o.y > -40 && o.y < H + 40).sort((a, b) => a.far - b.far);
    for (const o of list) {
      if (picked.length >= quality.birds) break;
      const gap = birdPixels(o.h) * 1.6;
      if (picked.every(q => Math.hypot(q.x - o.x, q.y - o.y) > gap)) picked.push(o);
    }
  }
  const want = new Set(picked.map(o => o.h.key));
  for (const [k, f] of flying) f.leaving = !want.has(k);
  for (const { h } of picked) if (!flying.has(h.key)) {
    const bird = new Bird(specs[h.bird.taxon]);
    bird.object.matrixAutoUpdate = false; flock.add(bird.object);
    const wake = trail();
    flock.add(wake.mesh);
    flying.set(h.key, { bird, trail: wake, grow: 0, dir: null, ring: 8 + Math.random() * 6 });
  }
}

const tmp = { up: V(), fwd: V(), right: V(), pos: V(), m: new THREE.Matrix4() }, way = [0, 0, 0];
function moveBirds(dt, fps) {
  const byKey = new Map(shown.map(h => [h.key, h]));
  const near = closeness();
  for (const [k, f] of flying) {
    const h = byKey.get(k);
    f.grow = clamp(f.grow + (f.leaving || !h ? -dt : dt) * 3, 0, 1);
    if (!h || (f.leaving && !f.grow)) { flock.remove(f.bird.object, f.trail.mesh); f.trail.dispose(); f.bird.mesh.material.dispose(); flying.delete(k); continue; }
    const { up, fwd, right, pos, m } = tmp, spec = specs[h.bird.taxon];
    up.set(...h.p).normalize();
    fwd.set(...D.aim(h, way)); fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    if (!fwd.lengthSq()) fwd.copy(eye.north);
    if (f.dir) fwd.lerp(f.dir, Math.exp(-dt * 5)).addScaledVector(up, -fwd.dot(up)).normalize();
    f.dir = (f.dir || V()).copy(fwd);
    const high = lift();
    pos.copy(up).multiplyScalar(high);
    const pixel = camera.position.distanceTo(pos) * 2 * TAN / H, span = birdPixels(h) * pixel * f.grow * (.5 + .5 * near);
    // A bird that stays in one area does not hang in the air: it flies a loop that begins and
    // ends at its recorded position, where its line arrives.
    const stays = D.kmToday(h) < 40 ? 1 : 0;
    f.rest = mix(f.rest ?? stays, stays, 1 - Math.exp(-dt * 2));
    if (f.rest < .01) f.ring = 0; else f.ring += dt * .5;
    right.crossVectors(fwd, up).normalize();
    const home = pos.clone(), ahead = fwd.clone(), across = right.clone(), r = span * mix(1.5, 1, growth()) * f.rest;
    const loop = (turned, out) => out.copy(home).addScaledVector(across, r * (1 - Math.cos(turned))).addScaledVector(ahead, r * Math.sin(turned));
    let bank = 0;
    if (f.rest >= .01) {
      loop(f.ring, pos);
      fwd.copy(ahead).multiplyScalar(Math.cos(f.ring)).addScaledVector(across, Math.sin(f.ring)); bank = .35 * f.rest;
    }
    // The trail starts at the tail, goes back round the loop and then along the recorded track
    const tail = span * (spec.len / spec.span) * .42, long = span * 9, round = r * Math.min(f.ring, 5.6), track = D.wayBack(h, long);
    f.trail.set((q, out) => {
      const back = tail + q * (long - tail);
      if (r > 1e-7 && (back < round || f.ring > 5.6)) return loop(f.ring - Math.min(back / r, 5.6), out);
      const s = back - (r > 1e-7 ? round : 0);
      let k = 1;
      while (k < track.length - 1 && track[k][3] < s) k++;
      if (track.length < 2) return out.copy(home).addScaledVector(ahead, -s * 1e-3);
      const [u, v] = [track[k - 1], track[k]], w = clamp((s - u[3]) / (v[3] - u[3]), 0, 1);
      return out.set(mix(u[0], v[0], w), mix(u[1], v[1], w), mix(u[2], v[2], w)).normalize().multiplyScalar(high);
    }, pixel * mix(1.6, 4.5, growth()), pixel * mix(7, 20, growth()), .8 * near * f.grow);
    right.crossVectors(fwd, up).normalize();
    up.addScaledVector(right, bank).normalize(); right.crossVectors(fwd, up).normalize();
    m.makeBasis(fwd, up, right).scale(right.setScalar(span / spec.span)).setPosition(pos);
    f.bird.object.matrix.copy(m); f.bird.object.matrixWorldNeedsUpdate = true;
    f.bird.uniforms.uUp.value.copy(tmp.up);
    f.bird.uniforms.uAlpha.value = near * f.grow;
    f.bird.pose(dt, fps / 3.2);
  }
}

// ---- Panels
const km = x => (x < 10 ? Math.round(x) : Math.round(x / 10) * 10).toLocaleString('en');
const KIND = { gps: 'GPS tag', argos: 'Argos satellite tag', light: 'Light-level tag', sites: 'Light-level tag, stopovers only' };
const rough = k => k === 'light' || k === 'sites';
let list = [], counts = [];
function speciesList() {
  const pics = portraits();
  $('species').innerHTML = specs.map((b, i) => `<button data-i="${i}" aria-pressed="false"><img alt="" src="${pics[i]}"><span>${b.name}</span><i></i></button>`).join('');
  list = [...$('species').children];
  list.forEach((el, i) => { el.onclick = () => pickSpecies(S.taxon === i ? -1 : i); });
}
function pickSpecies(i) {
  closeAsk(); S.taxon = i; S.bird = null; stopFollow();
  list.forEach((el, k) => el.setAttribute('aria-pressed', k === i));
  chart(); card();
  if (i < 0) { flyTo(S.lon, S.lat, wholeEarth()); return; }
  if (small) list[i].scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  const here = D.heads(S.cal, S.year).filter(h => h.bird.taxon === i);
  if (here.length) {
    const c = [0, 1, 2].map(k => here.reduce((s, h) => s + h.p[k], 0)), p = place(c);
    flyTo(p.lon, p.lat, Math.min(wholeEarth(), 1.7));
  } else flyTo(S.lon, S.lat, wholeEarth());
}
function pickBird(h, follow) {
  S.taxon = h.bird.taxon; S.bird = { key: h.key, id: h.bird.id };
  list.forEach((el, k) => el.setAttribute('aria-pressed', k === S.taxon));
  if (follow) startFollow(h);
  chart(); card();
}
function startFollow(h) {
  const p = place(h.p);
  if (!S.follow && S.rate > .008) { S.before = S.rate; setRate(1 / 144); }
  S.level = false; S.follow = true; flyTo(p.lon, p.lat, Math.min(S.dist, FOLLOW_AT));
  const q = place([0, 1, 2].map(k => h.p[k] + D.aim(h, way)[k] * .01));      // look at the bird from the side
  S.goal.heading = Math.atan2(turn(p.lon, q.lon) * Math.cos(p.lat * RAD), q.lat - p.lat) / RAD + 55;
}
function stopFollow() {
  S.follow = false;
  if (S.before) { setRate(S.before); S.before = null; }
}
const setRate = r => { S.rate = r; $('speed').value = [...$('speed').options].map(o => o.value).find(v => Math.abs(v / r - 1) < .01); };

function card() {
  const el = $('card');
  document.body.classList.toggle('picked', S.taxon >= 0); shift();
  if (S.taxon < 0) { el.hidden = true; return; }
  const b = specs[S.taxon], own = D.birds.filter(x => x.taxon === S.taxon), kinds = [...new Set(own.map(x => D.sources[x.source].kind))];
  const from = D.yearOf(Math.min(...own.map(x => D.time[x.first]))), to = D.yearOf(Math.max(...own.map(x => D.time[x.last])));
  el.hidden = false;
  el.innerHTML = `<button class="close" aria-label="Close">Close</button><h2>${b.name}</h2><em>${D.taxa[S.taxon]}</em>
    <p class="note">${b.note}</p><dl>
    ${S.bird ? '<dt>This bird</dt><dd id="c-when"></dd><dt>Last 24 hours</dt><dd id="c-km"></dd>' : `<dt>Birds tracked</dt><dd>${own.length}, ${from}–${to}</dd>`}
    <dt class="more">Wingbeats</dt><dd class="more">about ${beats(b) < 5 ? beats(b).toFixed(1) : Math.round(beats(b))} a second</dd><dt class="more">Wingspan</dt><dd class="more">${b.span < 1 ? Math.round(b.span * 100) + ' cm' : b.span.toFixed(1) + ' m'}</dd>
    <dt class="more">Tracked by</dt><dd class="more">${KIND[kinds[0]]}</dd></dl>
    ${kinds.some(rough) ? `<p class="rough">Rough positions: ${kinds[0] === 'sites' ? 'only the stopovers are known, the way between them is drawn as the shortest line.' : 'these small tags measure light, and can be wrong by 150 km or more.'}</p>` : ''}
    <div class="acts">${S.bird ? `<button class="main" id="c-follow">${S.follow ? 'Stop following' : 'Follow this bird'}</button><button id="c-next">Next bird</button>` : '<button class="main" id="c-next">Follow one bird</button>'}</div>`;
  el.querySelector('.close').onclick = () => pickSpecies(-1);
  const go = $('c-follow');
  if (go) go.onclick = () => { if (S.follow) stopFollow(); else { const h = shown.find(isChosen); if (h) startFollow(h); } card(); };
  $('c-next').onclick = nextBird;
  live();
}
function nextBird() {
  const own = D.heads(S.cal, S.year).filter(h => h.bird.taxon === S.taxon);
  if (!own.length) return jumpToTrack();
  own.sort((a, b) => a.key - b.key);
  const i = own.findIndex(isChosen);
  // First choice: the bird that is travelling most today
  pickBird(i < 0 ? own.reduce((a, b) => (D.kmToday(b) > D.kmToday(a) ? b : a)) : own[(i + 1) % own.length], true);
}
function jumpToTrack() {
  for (let d = 1; d < 365; d++) {
    const cal = (S.cal + d) % 365, h = D.heads(cal, S.year).find(x => x.bird.taxon === S.taxon);
    if (h) { S.cal = cal; say(`No ${specs[S.taxon].name.replace(/^[A-Z](?=[a-z]+ )/, c => c.toLowerCase())} was tracked on that day. Moved to ${D.dateText(cal)}.`); shown = D.heads(cal, S.year); pickBird(h, true); return; }
  }
  say(`This species was not tracked in ${S.year}. Choose another year, or all years.`);
}
let quiet;
const say = text => { $('message').textContent = text; $('message').hidden = false; clearTimeout(quiet); quiet = setTimeout(() => { $('message').hidden = true; }, 6000); };

/** Numbers that change while the birds move. */
function live() {
  counts = specs.map(() => 0);
  for (const h of shown) counts[h.bird.taxon]++;
  list.forEach((el, i) => { const n = el.lastChild; n.textContent = counts[i]; n.className = counts[i] ? '' : 'none'; el.title = `${specs[i].name}: ${counts[i]} dots on the globe now`; });
  $('date').textContent = D.dateText(S.cal);
  const sec = Math.floor(S.cal % 1 * 86400 + .01), two = x => String(Math.floor(x)).padStart(2, '0');
  $('clock').textContent = S.rate > .05 ? '' : `${two(sec / 3600)}:${two(sec / 60 % 60)}${S.rate < .0001 ? ':' + two(sec % 60) : ''} UTC`;
  const n = new Set(shown.map(h => h.bird.id)).size;
  $('status').textContent = S.year === null ? (small ? `${n} birds, all years` : `${n} birds, all years 1991–2024`) : n ? `${n} ${n === 1 ? 'bird' : 'birds'} tracked on this day in ${S.year}` : `No bird was tracked on this day in ${S.year}`;
  const h = S.bird && shown.find(isChosen);
  if (h && $('c-when')) {
    $('c-when').textContent = `tracked in ${h.year}`;
    $('c-km').textContent = h.gap ? 'signal lost, way estimated' : D.kmToday(h) < 40 ? 'staying in the area' : `${rough(D.sources[h.bird.source].kind) ? 'roughly ' : ''}${km(D.kmToday(h))} km`;
  }
}
function chart() {
  const c = $('chart'), w = c.clientWidth, h = c.clientHeight, r = Math.min(devicePixelRatio, 2);
  if (!w) return;
  c.width = w * r; c.height = h * r;
  const g = c.getContext('2d'), sum = D.kmPerDay(S.year, S.taxon), week = sum.map((_, i) => { let s = 0; for (let k = -3; k <= 3; k++) s += sum[(i + k + 365) % 365]; return s; });
  const top = Math.max(...week, 1);
  g.scale(r, r); g.fillStyle = '#1c3f86'; g.beginPath(); g.moveTo(0, h);
  week.forEach((v, i) => g.lineTo(i / 364 * w, h - 2 - v / top * (h - 4)));
  g.lineTo(w, h); g.fill();
}
function controls() {
  const n = y => D.years[y].size;
  $('year').innerHTML = '<option value="">All years together</option>' + Object.keys(D.years).map(y => `<option value="${y}">${y} (${n(y)} ${n(y) === 1 ? 'bird' : 'birds'})</option>`).join('');
  $('months').innerHTML = D.MONTHS.map((m, i) => `<span style="left:${D.MONTH_AT[i] / 365 * 100}%">${m}</span>`).join('');
  $('year').onchange = e => { closeAsk(); S.year = e.target.value ? +e.target.value : null; S.bird = null; stopFollow(); chart(); shown = D.heads(S.cal, S.year); card(); live(); };
  $('speed').onchange = e => { S.rate = +e.target.value; S.before = null; S.wake = 1; live(); };
  $('play').onclick = () => setPlay(!S.play);
  $('today').onclick = () => { S.cal = today(); };
  $('when').oninput = e => { S.cal = +e.target.value; S.wake = 1; };
  $('whole').onchange = e => { lines.uniforms.uFaint.value = e.target.checked ? .08 : 0; S.wake = 1; };
  $('compass').onclick = compass;
  $('about-open').onclick = () => $('about').showModal();
  setPlay(S.play);
}
const setPlay = p => { S.play = p; $('play').textContent = p ? 'Pause' : 'Play'; $('play').setAttribute('aria-label', p ? 'Pause' : 'Play'); };

function about() {
  const rows = D.sources.map((s, i) => {
    const taxa = [...new Set(D.birds.filter(b => b.source === i).map(b => specs[b.taxon].name))].join(', ');
    return `<tr><td>${taxa}</td><td>${s.authors}</td><td>${KIND[s.kind]}</td><td><a href="https://doi.org/${s.doi}">${s.doi}</a>, ${s.licence}</td></tr>`;
  }).join('');
  $('about').innerHTML = `<h2 id="about-title">What you are looking at</h2>
    <p>Where does a stork go when it leaves its nest in August? Each line on this globe is the answer that one bird gave, because it carried a small tag: ${D.birds.length} birds of ${specs.length} species, and ${D.time.length.toLocaleString('en')} positions between 1991 and 2024. The birds move at the pace of the recorded times, so a godwit crossing the Pacific overtakes a crane that is resting.</p>
    <ul>
    <li><b>Which year is it?</b> By default all years share one calendar. Two birds that seem to travel together may therefore have flown a decade apart, and a bird tracked for three years appears three times. Choose a year to see only the birds that were tracked in it.</li>
    <li><b>Why are some lines dashed?</b> The tag was silent for more than two to four days while the bird moved on, so the route between the two positions is unknown and the shortest line is drawn. After about two weeks of silence (25 days for light-level tags) the line stops.</li>
    <li><b>How exact are the positions?</b> GPS and Argos positions are cleaned of impossible jumps but not smoothed. Small birds carry tags that only measure light, and these can be wrong by 150 km or more; their tracks are smoothed over about two days. For the bar-tailed godwit and the red knot, only the stopovers are known.</li>
    <li><b>Do more dots mean more birds?</b> No. They mean more tags. White storks fill the map because 150 of them were tracked, not because they outnumber the stints.</li>
    <li><b>Are the 3D birds real?</b> Their routes are, but their bodies are simple models drawn far larger than life. Wingbeat rates are calculated from body size (Pennycuick 1996). A bird that stays in one area is drawn flying loops beside its recorded position.</li>
    <li><b>What are the blue hills in the time bar?</b> The distance flown by the tracked birds on each day of the year.</li></ul>
    <h3>Controls</h3><p>Drag to turn, scroll or pinch to zoom, right-drag or twist to look around. Click a line or a dot to follow that bird. The compass turns north up again; press it once more to see the whole Earth. Space plays and pauses, the left and right arrows move one day. The faint grid that appears close to the ground has lines every 0.1 and 0.02 degrees.</p>
    <h3>Data</h3><div style="overflow-x:auto"><table><tr><th>Species</th><th>Authors</th><th>Tag</th><th>Source</th></tr>${rows}</table></div>
    <p>All data come from the Movebank Data Repository. Changes made: outliers removed, positions thinned, light-level tracks smoothed. Map: Natural Earth, public domain.</p>
    <h3>Credits</h3><p>© 2026 Md Rifath Ahamed, Master's student, Ecology and Evolutionary Biology, University of Helsinki. Look inspired by Henrikki Tenkanen's Midsummer movement map. Built with three.js (MIT) and the Barlow typeface (OFL). Code and README are on <a href="https://github.com/mdrifathahamed/wingways">GitHub</a>.</p>
    <form method="dialog"><button class="main">Back to the birds</button></form>`;
}

// ---- Mouse, touch and keys
const fingers = new Map();
let moved = 0, pinch = null;
function hit(x, y, reach) {
  let best = null, d0 = reach;
  for (const h of shown) if (facing(h.p)) {
    const [a, b] = screen(h.p), f = flying.get(h.key), d = Math.hypot(a - x, b - y) - (f ? birdPixels(h) * .3 : 0) - (shownNow(h) ? 4 : 0);
    if (d < d0) { d0 = d; best = h; }
  }
  return best;
}
/** The line under the pointer: { bird, day, p }, and the bird itself if it is on its way now. */
function lineHit(x, y, pixels) {
  const eyeAt = camera.position, ray = V().set(x / W * 2 - 1, 1 - y / H * 2, .5).unproject(camera).sub(eyeAt).normalize();
  const r = lift(), b = eyeAt.dot(ray), c = eyeAt.lengthSq() - r * r, root = b * b - c;
  if (root < 0) return null;
  const away = -b - Math.sqrt(root), q = V().copy(eyeAt).addScaledVector(ray, away).divideScalar(r), whole = $('whole').checked;
  const slant = Math.min(1 / Math.max(-ray.dot(q), .3), 2.5), reach = pixels * away * 2 * TAN / H * slant;
  const now = D.dayOf(S.year ?? 2000, S.cal), age = day => (S.year === null ? (S.cal - D.calOf(day) + 365) % 365 : now - day);
  const found = D.lineAt([q.x, q.y, q.z], reach, (bird, day) => {
    if (S.taxon >= 0 && !S.bird && bird.taxon !== S.taxon) return Infinity;
    const a = age(day);
    if (a >= 0 && a < 45) return 0;                       // bright line of a bird on its way
    return whole && (S.year === null || D.yearOf(day) === S.year) ? .4 : Infinity;
  });
  if (found) {
    const a = age(found.day);
    found.head = a >= 0 && a < 45 && shown.find(h => h.bird === found.bird && Math.abs(h.day - found.day - a) < 2);
  }
  return found;
}
/** Compass: first north up again; when north is up already, back to the whole Earth. */
function compass() {
  closeAsk(); S.idle = false; S.vLon = S.vLat = 0; S.wake = 1;
  const straight = Math.abs(turn(0, S.heading)) < 2 && Math.abs(S.tilt) < 2;
  if (S.goal) delete S.goal.heading;
  S.level = true;
  if (straight || S.dist > .8) { stopFollow(); flyTo(S.lon, 14, wholeEarth()); if (S.taxon >= 0) card(); }
}
function closeAsk() { S.ask = null; $('ask').hidden = true; S.wake = 1; }
/** The pop-up at a clicked line. */
function askToFollow(line) {
  S.ask = line; S.wake = 1;
  const el = $('ask'), when = `${D.dateText(D.calOf(line.day))} ${D.yearOf(line.day)}`;
  el.innerHTML = `<button class="close" aria-label="Close">×</button><b>${specs[line.bird.taxon].name}</b><span>Passed here on ${when}.${line.head ? '' : ' Following starts on that day.'}</span><button class="main">Follow this bird</button>`;
  el.querySelector('.close').onclick = closeAsk;
  el.querySelector('.main').onclick = () => {
    let head = line.head && shown.find(h => h.key === line.head.key);
    if (!head) {                                          // go to the day when it was here
      S.cal = D.calOf(line.day); shown = D.heads(S.cal, S.year);
      head = shown.find(h => h.bird === line.bird && h.year === D.yearOf(line.day));
    }
    closeAsk();
    if (head) { pickBird(head, true); live(); }
  };
  el.hidden = false; placeAsk();
}
function placeAsk() {
  const el = $('ask'), [x, y] = screen(S.ask.p);
  if (!facing(S.ask.p)) return closeAsk();
  el.style.transform = `translate(${clamp(x + 14, 8, W - el.offsetWidth - 8)}px,${clamp(y + 14, 8, H - el.offsetHeight - (small ? 200 : 140))}px)`;
}
const pixelAngle = () => S.dist * 2 * TAN / H / RAD;
function drag(dx, dy) {
  const h = S.heading * RAD, k = Math.min(pixelAngle(), .35), ex = dx * Math.cos(h) - dy * Math.sin(h), ny = dy * Math.cos(h) + dx * Math.sin(h);
  const a = -ex * k / Math.max(Math.cos(S.lat * RAD), .25), b = ny * k;
  S.lon += a; S.lat = clamp(S.lat + b, -88, 88); S.vLon = a; S.vLat = b;
}
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (fingers.size === 1) moved = 0;
  pinch = null; S.level = S.idle = false; S.vLon = S.vLat = 0; $('tip').hidden = true; S.wake = 1;
  if (S.ask) closeAsk();
});
canvas.addEventListener('pointermove', e => {
  const was = fingers.get(e.pointerId);
  if (!was) {
    if (e.pointerType !== 'mouse') return;
    if (e.timeStamp - (S.hovered || 0) < 50) return;
    S.hovered = e.timeStamp;
    const h = hit(e.clientX, e.clientY, 14), line = !h && !S.ask && lineHit(e.clientX, e.clientY, 7), t = $('tip'), any = h || line;
    canvas.classList.toggle('over', !!any); t.hidden = !any;
    if (any) { t.textContent = `${specs[any.bird.taxon].name}, tracked in ${h ? h.year : D.yearOf(line.day)}. Click to follow`; t.style.left = Math.min(e.clientX + 14, W - t.offsetWidth - 8) + 'px'; t.style.top = e.clientY + 14 + 'px'; }
    return;
  }
  const dx = e.clientX - was[0], dy = e.clientY - was[1];
  fingers.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.hypot(dx, dy); S.wake = 1;
  if (moved < 5) return;
  if (fingers.size === 2) {
    const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), w = Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD;
    if (pinch) { zoom(pinch.d / Math.max(d, 1)); S.heading -= turn(pinch.w, w); }
    pinch = { d, w }; return;
  }
  S.goal = null; canvas.classList.add('drag');
  if (e.buttons & 2 || e.shiftKey || S.follow) { S.heading += dx * .3; S.tilt = clamp(S.tilt - dy * .2, -60, 78); }
  else drag(dx, dy);
});
const release = e => {
  if (!fingers.delete(e.pointerId)) return;
  pinch = null; canvas.classList.remove('drag');
  if (e.type === 'pointerup' && moved < 5) { const h = hit(e.clientX, e.clientY, e.pointerType === 'mouse' ? 16 : 28); if (h) pickBird(h, true); else { const line = lineHit(e.clientX, e.clientY, e.pointerType === 'mouse' ? 9 : 22); if (line) askToFollow(line); } }
};
canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
canvas.addEventListener('contextmenu', e => e.preventDefault());
const zoom = f => { S.idle = false; S.wake = 1; if (S.goal) S.goal.dist = clamp(S.goal.dist * f, CLOSEST, wholeEarth() * 1.3); S.dist = clamp(S.dist * f, CLOSEST, wholeEarth() * 1.3); };
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const f = Math.exp(clamp(e.deltaY * (e.deltaMode ? 30 : 1), -120, 120) * .0016), before = S.dist;
  zoom(f);
  if (f < 1 && !S.follow && !S.goal) {                    // come closer to where the mouse points
    const [ox, oy] = middle(), cx = W / 2 - ox, cy = H / 2 - oy, k = 1 - S.dist / before;
    const v = [S.vLon, S.vLat]; drag((cx - e.clientX) * k, (cy - e.clientY) * k); [S.vLon, S.vLat] = v;
  }
}, { passive: false });
addEventListener('keydown', e => {
  if ($('about').open || /SELECT|INPUT/.test(e.target.tagName)) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); setPlay(!S.play); }
  if (e.key === 'ArrowRight') S.cal = (S.cal + 1) % 365;
  if (e.key === 'ArrowLeft') S.cal = (S.cal + 364) % 365;
  if (e.key === '+' || e.key === '=') zoom(.8);
  if (e.key === '-') zoom(1.25);
  if (e.key === 'Escape' && S.ask) closeAsk();
  else if (e.key === 'Escape' && S.taxon >= 0) pickSpecies(-1);
  S.wake = 1;
});
addEventListener('resize', () => { size(); S.wake = 1; });

// ---- One frame
let last = 0, count = 0, slow = 0, fps = 60, told = 0;
function step(dt, real = dt) {
  if (S.play) {
    S.cal += S.rate * Math.min(real, 1);
    if (S.cal >= 365) { S.cal %= 365; if (S.bird && S.year === null) S.bird.key++; }   // 31 Dec -> 1 Jan of the next year
  }
  shown = D.heads(S.cal, S.year);
  const mine = S.bird && shown.find(isChosen);
  if (S.bird && !mine) { say('The recording of this bird ends here.'); S.bird = null; stopFollow(); card(); }
  if (S.follow && mine) {                                 // go along with the bird, then ease in the rest
    const p = place(mine.p);
    if (S.along && S.along.key === mine.key && Math.abs(turn(S.along.lon, p.lon)) < 5) { S.lon += turn(S.along.lon, p.lon); S.lat += p.lat - S.along.lat; }
    S.along = { key: mine.key, ...p };
  } else S.along = null;
  if (S.goal) {
    const g = S.goal, f = calm ? 1 : 1 - Math.exp(-dt * 2.6);
    if (S.follow && mine) Object.assign(g, place(mine.p));
    if (g.heading !== undefined) S.heading += turn(S.heading, g.heading) * f;
    const dLon = turn(S.lon, g.lon);
    S.lon += dLon * f; S.lat += (g.lat - S.lat) * f; S.dist *= (g.dist / S.dist) ** f;
    if (Math.abs(dLon) + Math.abs(g.lat - S.lat) < S.dist * .4 && Math.abs(Math.log(g.dist / S.dist)) < .01) S.goal = null;
  } else if (S.follow && mine) {
    const p = place(mine.p), f = 1 - Math.exp(-dt * 6);
    S.lon += turn(S.lon, p.lon) * f; S.lat += (p.lat - S.lat) * f;
  } else if (!fingers.size) {
    if (S.idle && S.play) S.lon -= dt * 1.2;
    S.lon += S.vLon; S.lat = clamp(S.lat + S.vLat, -88, 88);
    const f = Math.exp(-dt * 4); S.vLon *= f; S.vLat *= f;
  }
}
function draw(dt) {
  if ((S.level || S.dist > .8 && !S.follow) && !fingers.size) {
    const f = Math.exp(-dt * (S.level ? 5 : 3));
    S.heading = turn(0, S.heading) * f; S.tilt *= f;
    if (Math.abs(S.heading) + Math.abs(S.tilt) < .05) S.level = false;
  }   // north up again
  aimCamera(); $('needle').setAttribute('transform', `rotate(${(-S.heading).toFixed(1)})`);
  globe.sharpen(S.lon, S.lat, S.dist);
  const u = lines.uniforms, r = quality.ratio;
  const day = D.dayOf(S.year ?? 2000, S.cal), baseDay = lines.detail(D.toXYZ(S.lon, S.lat), S.dist, day, S.cal);
  u.uSize.value.set(W * r, H * r); u.uWidth.value = Math.max(1.15 * r, 1.1) * mix(1, 3.4, growth());
  u.uSwell.value = clamp((S.dist - .02) / .4, 0, 1); u.uNear.value = camera.near; u.uLift.value = lift();
  u.uAll.value = S.year === null ? 1 : 0; 
  u.uYear.value.set(D.yearStart(S.year ?? 2000) - baseDay, D.yearStart((S.year ?? 2000) + 1) - baseDay);
  u.uTaxon.value = S.taxon; u.uBird.value = S.ask ? S.ask.bird.id : S.bird ? S.bird.id : -1; u.uDash.value = S.dist * 2 * TAN / H * 11;
  heads.uniforms.uLift.value = u.uLift.value;
  heads.uniforms.uSize.value = 4.6 * r * (small ? 1.1 : 1);
  heads.set(shown, h => [(isChosen(h) ? 1.5 : 1) , (S.bird ? (isChosen(h) ? 1 : .35) : shownNow(h) ? 1 : .13) * (flying.has(h.key) ? Math.max(1 - closeness() * 1.2 * flying.get(h.key).grow, 0) : 1) * (h.gap ? -1 : 1)]);
  if (count % 8 === 0) chooseBirds();
  moveBirds(dt, fps);
  if (S.ask) placeAsk();
  renderer.render(scene, camera);
}
function frame(t) {
  requestAnimationFrame(frame);
  const real = (t - last) / 1000, dt = Math.min(real, .1);
  last = t; count++;
  if (real < .5) fps = mix(fps, 1 / Math.max(real, .004), .05);
  const busy = S.play || S.goal || S.level || flying.size || fingers.size || S.idle || Math.abs(S.vLon) + Math.abs(S.vLat) > 1e-4 || S.wake || S.cal !== S.seen;
  if (!busy) return;                                      // nothing moves: let the computer rest
  S.wake = 0; S.seen = S.cal;
  step(dt, real); draw(dt);
  $('when').value = S.cal;
  if (t - told > 200) { told = t; live(); }
  // Slow computer: fewer pixels first, then fewer 3D birds
  slow = real < .5 && real > .042 ? slow + 1 : Math.max(slow - 2, 0);
  if (slow > 25) {
    slow = 0;
    if (quality.ratio > .75) { quality.ratio = Math.max(quality.ratio * .75, .75); size(); } else quality.birds = Math.max(quality.birds - 4, 5);
  }
}

controls(); about(); speciesList(); size();
S.dist = wholeEarth();
shown = D.heads(S.cal, S.year); live();
step(0); draw(0);
$('loading').remove();
if (location.hash === '#test') window.wingways = { S, D, step, draw, live, pickSpecies, pickBird, nextBird, flying, specs, quality, get shown() { return shown; } };
else requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
