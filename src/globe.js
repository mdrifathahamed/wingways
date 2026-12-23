// The Earth, the lines of the routes and the dots.
import * as THREE from 'three';
import map from '../build/map.json';
import { unpack, toXYZ, birds, time, xyz, isGap, angle, between, calOf, segments, KM } from './data.js';

export const COLORS = { sea: '#262626', land: '#000000', coast: '#b9b9b9', line: '#0a50dc', trail: '#5ab4ff', dot: '#ff2fd0' };

// The land as one shape, in degrees. It is painted once for the whole Earth, and again in
// detail around the place that is looked at from close by.
function landShape() {
  const shape = new Path2D(), pts = unpack(map.land.points);
  let at = 0;
  for (const n of map.land.size) {
    for (let i = at; i < at + n; i++) shape[i === at ? 'moveTo' : 'lineTo'](pts[2 * i] / 32767 * 180, pts[2 * i + 1] / 32767 * 180);
    at += n;
  }
  return shape;
}
function picture(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d'), texture = new THREE.CanvasTexture(c);
  return { texture, paint(shape, west, south, east, north) {
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const x = w / (east - west), y = h / (north - south);
    g.setTransform(x, 0, 0, -y, -west * x, north * y); g.fillStyle = '#fff'; g.fill(shape, 'evenodd');
    texture.needsUpdate = true;
  } };
}

function outline({ size, points }, radius, color, opacity) {
  const pts = unpack(points), out = [];
  let at = 0;
  for (const n of size) {
    for (let i = at; i < at + n - 1; i++) {
      const [x1, y1, x2, y2] = [0, 1, 2, 3].map(k => pts[2 * i + k] / 32767 * 180);
      if ((Math.abs(x1) > 179.9 && Math.abs(x2) > 179.9) || y1 < -89 || y2 < -89) continue;
      out.push(...toXYZ(x1, y1, radius), ...toXYZ(x2, y2, radius));
    }
    at += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
}

export function earth() {
  const group = new THREE.Group(), shape = landShape(), whole = picture(4096, 2048), near = picture(1024, 1024);
  whole.paint(shape, -180, -90, 180, 90); whole.texture.anisotropy = 4;
  const uniforms = {
    map: { value: whole.texture }, close: { value: near.texture }, area: { value: new THREE.Vector4(0, 0, 0, 0) },
    sea: { value: new THREE.Color(COLORS.sea) }, land: { value: new THREE.Color(COLORS.land) }, grid: { value: 0 },
  };
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec2 vUv; varying vec3 vN, vP;
      void main(){ vUv = uv; vN = position; vP = position; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform sampler2D map, close; uniform vec4 area; uniform vec3 sea, land; uniform float grid; varying vec2 vUv; varying vec3 vN, vP;
      // thin lines of latitude and longitude, n to a degree
      float net(vec2 at, float n){ vec2 g = at*n, w = fwidth(g), l = 1. - smoothstep(vec2(0.), w*1.3, abs(fract(g + .5) - .5)); return max(l.x*step(w.x, .4), l.y*step(w.y, .4)); }
      void main(){
        vec2 at = vec2(0.);
        float m = texture2D(map, vUv).r;
        vec2 q = vec2(-1.);
        if (area.z > 0.) {                                // the exact place on a round Earth, not on the flat facet
          vec3 d = normalize(vP - cameraPosition); float b = dot(cameraPosition, d), c = dot(cameraPosition, cameraPosition) - 1.;
          vec3 n = cameraPosition + d*(c/(-b + sqrt(max(b*b - c, 0.))));
          float lon = atan(-n.z, n.x)/6.2831853 + .5;
          if (lon - area.x > 1.) lon -= 1.; else if (lon < area.x) lon += 1.;
          q = (vec2(lon, asin(clamp(n.y, -1., 1.))/3.14159265 + .5) - area.xy)/area.zw;
          at = vec2(lon*360., asin(clamp(n.y, -1., 1.))*57.29578);
        }
        vec2 side = min(q, 1. - q);
        float inside = clamp(min(side.x, side.y)*30., 0., 1.);
        m = mix(m, texture2D(close, q).r, inside);
        float w = max(fwidth(m)*.7, mix(.04, .3, inside));
        float edge = 1. - max(dot(normalize(vN), normalize(cameraPosition - vP)), 0.);
        vec3 ground = vec3(0.);
        if (area.z > 0. && grid > 0.) ground = vec3(.024,.027,.032)*(net(at, 10.)*min(grid, 1.) + net(at, 50.)*clamp(grid - 1., 0., 1.)*.6);
        vec3 c = ground + mix(sea, land, smoothstep(.5 - w, .5 + w, m));
        c = c*(1. - .55*pow(edge, 3.)) + vec3(.02,.09,.26)*pow(edge, 5.);
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
  }));
  const glow = new THREE.Mesh(new THREE.SphereGeometry(1.10, 96, 48), new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec3 vP;
      void main(){ vec3 d = normalize(vP - cameraPosition); float b = length(cameraPosition - d*dot(cameraPosition, d));
        float a = pow(clamp((1.10 - b)/.10, 0., 1.), 3.); gl_FragColor = vec4(vec3(.05,.17,.42)*a, 1.); }`,
  }));
  const borders = outline(map.borders, 1.00003, COLORS.coast, .16);
  group.add(ball, glow, borders, outline(map.land, 1.00003, COLORS.coast, .5));
  let last = null;
  const sharpen = (lon, lat, dist) => {
    uniforms.grid.value = Math.max(Math.min(Math.log2(.02 / dist), 1), 0) + Math.max(Math.min(Math.log2(.008 / dist), 1), 0);
    lon = ((lon + 540) % 360 + 360) % 360 - 180;
    if (dist > .25) { uniforms.area.value.z = 0; last = null; return; }
    const high = Math.max(dist * 57 * 3, .5), wide = high / Math.max(Math.cos(lat * Math.PI / 180), .15);
    if (last && Math.abs(lon - last.lon) < last.wide * .3 && Math.abs(lat - last.lat) < last.high * .3 && high / last.high > .5 && high / last.high < 1.3) return;
    last = { lon, lat, wide, high };
    near.paint(shape, lon - wide, lat - high, lon + wide, lat + high);
    uniforms.area.value.set((lon - wide + 180) / 360, (lat - high + 90) / 180, wide / 180, high / 90);
  };
  return { group, sharpen };
}

/** Every step of every bird as a thin ribbon; the shader decides what is lit at this moment. */
// Every step of every track: first point, length, and the way flown before it.
const steps = [];
for (const b of birds) {
  let path = 0;
  for (const [a, z] of b.parts) for (let i = a; i < z; i++) { const w = angle(i, i + 1); steps.push([i, w, path, b]); path += w; }
}
// A long step is cut into short straight pieces. From close by they must be very short, or a
// line would sink below the bird that flies along it; then only the surroundings are built.
// Times are kept relative to `base`, because the graphics card counts in few digits.
function pieces(longest, around = null, base = { day: 0, cal: 0 }) {
  const A = [], B = [], T = [], M = [], p = [0, 0, 0];
  const far = (q, reach) => Math.hypot(q[0] - around.p[0], q[1] - around.p[1], q[2] - around.p[2]) > reach;
  for (const [i, w, path, b] of steps) {
    if (around && far([xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]], around.reach + w)) continue;
    const n = Math.max(Math.ceil(w / longest), 1), dt = (time[i + 1] - time[i]) / n;
    let from = between(i, 0, p).slice();
    for (let k = 0; k < n; k++) {
      const to = between(i, (k + 1) / n, p).slice();
      if (!around || n === 1 || !far(to, around.reach)) {
        const day = time[i] + dt * k;
        A.push(...from); B.push(...to);
        T.push(day - base.day, calOf(day) - base.cal, dt, path + k * w / n);
        M.push(b.id, b.taxon, isGap(i + 1) ? 1 : 0);
      }
      from = to;
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const add = (name, list, n) => g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(list), n));
  add('aA', A, 3); add('aB', B, 3); add('aT', T, 4); add('aM', M, 3);
  g.instanceCount = T.length / 4;
  return g;
}
export function routes() {
  const uniforms = {
    uSize: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 1.4 }, uSwell: { value: 1 }, uLift: { value: 1.0008 }, uNear: { value: .001 }, uAll: { value: 1 },
    uNow: { value: 0 }, uCal: { value: 0 }, uTrail: { value: 45 }, uFaint: { value: .08 },
    uYear: { value: new THREE.Vector2(-1e6, 1e6) }, uTaxon: { value: -1 }, uBird: { value: -1 }, uDash: { value: .01 },
    uLine: { value: new THREE.Color(COLORS.line) }, uBright: { value: new THREE.Color(COLORS.trail) },
  };
  const mesh = new THREE.Mesh(pieces(.035), new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 aA, aB, aM; attribute vec4 aT;
      uniform vec2 uSize, uYear; uniform float uWidth, uSwell, uLift, uNear, uAll, uNow, uCal, uTrail, uFaint, uTaxon, uBird;
      varying float vAge, vPath, vGap, vHide;
      void main(){
        float age = uAll > .5 ? mod(uCal - aT.y, 365.) : uNow - aT.x;
        bool routes = uFaint > 0. && (uAll > .5 || (aT.x >= uYear.x && aT.x < uYear.y));
        float dim = 1.;
        if (uBird >= 0.) dim = abs(aM.x - uBird) < .5 ? 1.7 : .22;
        else if (uTaxon >= 0.) dim = abs(aM.y - uTaxon) < .5 ? 1.4 : .10;
        bool lit = age >= 0. && age - aT.z < uTrail;
        if (!lit && !routes) { gl_Position = vec4(2., 2., 2., 1.); return; }
        vec4 a = projectionMatrix*viewMatrix*vec4(aA*uLift, 1.), b = projectionMatrix*viewMatrix*vec4(aB*uLift, 1.);
        if (max(a.w, b.w) <= uNear) { gl_Position = vec4(2., 2., 2., 1.); return; }
        float from = 0., to = 1.;                         // cut off the part behind the camera
        if (a.w < uNear) from = (uNear - a.w)/(b.w - a.w); else if (b.w < uNear) to = (uNear - a.w)/(b.w - a.w);
        vec4 a0 = a; a = mix(a0, b, from); b = mix(a0, b, to);
        float along = mix(from, to, position.x);
        vec2 d = (b.xy/b.w - a.xy/a.w)*uSize; float l = length(d);
        d = l > 1e-4 ? d/l : vec2(1., 0.);
        float near = lit ? exp(-max(age, 0.)/6.) : 0.;
        float width = uWidth*(1. + .9*near*uSwell)*(dim > 1. ? 1. + .4*uSwell : 1.);
        vec4 q = position.x < .5 ? a : b;
        q.xy += (vec2(-d.y, d.x)*position.y*width*.5 + d*(position.x - .5)*.6)/uSize*2.*q.w*.5*2.;
        gl_Position = q;
        vAge = age - aT.z*along; vPath = aT.w + distance(aA, aB)*along; vGap = aM.z; vHide = dim;
        if (!lit) vAge = 1e5;
      }`,
    fragmentShader: `uniform vec3 uLine, uBright; uniform float uTrail, uFaint, uDash;
      varying float vAge, vPath, vGap, vHide;
      void main(){
        bool lit = vAge >= 0. && vAge < uTrail;
        float a = lit ? pow(1. - vAge/uTrail, 1.3)*.85 : 0.;
        a = max(a, uFaint*(vHide > 1. ? 3. : 1.));
        if (vGap > .5) { if (fract(vPath/uDash) > .5) discard; a *= .75; }
        vec3 c = mix(uLine, uBright, lit ? exp(-vAge/7.) : 0.);
        gl_FragColor = vec4(c, min(a*vHide, 1.));
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  const coarse = mesh.geometry;
  let made = null;
  /** Choose the lines for this view. p = place looked at, dist = distance of the camera. */
  const detail = (p, dist, day, cal) => {
    if (dist > .05) {
      if (made) { mesh.geometry = coarse; made.g.dispose(); made = null; }
    } else if (!made || Math.hypot(p[0] - made.p[0], p[1] - made.p[1], p[2] - made.p[2]) > made.reach * .15
      || dist < made.dist * .6 || dist > made.dist * 1.6 || Math.abs(day - made.base.day) > 3 || Math.abs(cal - made.base.cal) > 3) {
      const base = { day, cal }, reach = Math.sqrt(2 * dist) * 1.3 + .02, g = pieces(Math.sqrt(dist * .0033), { p, reach }, base);
      if (made) made.g.dispose();
      made = { g, p: [...p], reach, dist, base }; mesh.geometry = g;
    }
    const base = made ? made.base : { day: 0, cal: 0 };
    uniforms.uNow.value = day - base.day; uniforms.uCal.value = cal - base.cal;
    return base.day;
  };
  return { mesh, uniforms, detail };
}

export function dots(max = 2000) {
  const g = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(max * 3), 3), look = new THREE.BufferAttribute(new Float32Array(max * 2), 2);
  g.setAttribute('position', pos); g.setAttribute('aLook', look);
  const uniforms = { uLift: { value: 1.0008 }, uSize: { value: 5 }, uColor: { value: new THREE.Color(COLORS.dot) } };
  const mesh = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `attribute vec2 aLook; uniform float uSize, uLift; varying vec2 vLook;
      void main(){ vLook = aLook; gl_Position = projectionMatrix*viewMatrix*vec4(position*uLift, 1.); gl_PointSize = uSize*aLook.x; }`,
    fragmentShader: `uniform vec3 uColor; varying vec2 vLook;
      void main(){ float d = length(gl_PointCoord - .5)*2.; float a = 1. - smoothstep(.75, 1., d);
        if (vLook.y < 0.) a *= smoothstep(.45, .65, d);
        gl_FragColor = vec4(uColor, a*abs(vLook.y)); 
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  return { mesh, uniforms, set(list, style) {
    const n = Math.min(list.length, max);
    for (let i = 0; i < n; i++) { pos.setXYZ(i, ...list[i].p); look.setXY(i, ...style(list[i])); }
    pos.needsUpdate = look.needsUpdate = true; g.setDrawRange(0, n);
  } };
}
/** The pale trail that streams from the tail of a 3D bird and widens and fades behind it. */
const TRAIL = 64;
const trailLook = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  vertexShader: `attribute vec2 aLook; varying vec2 vLook; void main(){ vLook = aLook; gl_Position = projectionMatrix*viewMatrix*vec4(position, 1.); }`,
  fragmentShader: `varying vec2 vLook;
    void main(){ float a = vLook.x*(1. - vLook.y*vLook.y); gl_FragColor = vec4(mix(vec3(.10,.36,.85), vec3(.72,.86,1.), vLook.x), a);
      #include <colorspace_fragment>
    }`,
});
export function trail() {
  const g = new THREE.BufferGeometry(), index = [];
  const pos = new THREE.BufferAttribute(new Float32Array(TRAIL * 9), 3), look = new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 2);
  g.setAttribute('position', pos); g.setAttribute('aLook', look);
  for (let i = 0; i < TRAIL - 1; i++) for (const k of [0, 1]) { const a = i * 3 + k; index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
  g.setIndex(index);
  const mesh = new THREE.Mesh(g, trailLook), dir = new THREE.Vector3(), up = new THREE.Vector3(), side = new THREE.Vector3();
  mesh.frustumCulled = false;
  /** at(f, out): point for f = 0 (tail) to 1 (end). Widths in the units of the globe. */
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  return { mesh, set(at, thin, wide, light) {
    for (let i = 0; i < TRAIL; i++) {
      const f = i / (TRAIL - 1);
      at(Math.max(f - .01, 0), a); at(Math.min(f + .01, 1), b); dir.subVectors(b, a);
      at(f, a); up.copy(a).normalize(); side.crossVectors(up, dir).normalize().multiplyScalar((thin + (wide - thin) * f) / 2);
      for (const k of [-1, 0, 1]) { const n = i * 3 + k + 1; pos.setXYZ(n, a.x + side.x * k, a.y + side.y * k, a.z + side.z * k); look.setXY(n, light * (1 - f) ** 1.6, k); }
    }
    pos.needsUpdate = look.needsUpdate = true;
  }, dispose: () => g.dispose() };
}
export { segments, KM };
