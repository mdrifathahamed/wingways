// Builds the small 3D birds in code and makes them fly. No outside models or images are used.
// Model space: x forward, y up, z to the right wing, in metres.
import * as THREE from 'three';
import { beats } from './species.js';

const color = new THREE.Color();
const mix = (a, b, f) => a + (b - a) * f;
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

class Mesh {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.span = []; this.idx = []; }
  add(p, n, c, s = 0) {
    this.pos.push(...p); this.nor.push(...n); this.span.push(s);
    color.set(c); this.col.push(color.r, color.g, color.b);
    return this.span.length - 1;
  }
  /** A sheet of rows x cols points; f(i, j) returns [position, normal, colour, span]. */
  sheet(rows, cols, f) {
    const at = this.span.length;
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) this.add(...f(i / rows, j / cols));
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const a = at + i * (cols + 1) + j, b = a + cols + 1;
      this.idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  /** A tube along x: ring(u) returns [x, y, ry, rz]; paint(u, v), v from -1 (below) to 1. */
  tube(rows, cols, ring, paint, side = 0) {
    this.sheet(rows, cols, (u, w) => {
      const a = w * 2 * Math.PI, [x, y, ry, rz] = ring(u), [x2, , ry2] = ring(Math.min(u + .02, 1)), [x1, , ry1] = ring(Math.max(u - .02, 0));
      const v = Math.sin(a), h = Math.cos(a), slope = -(ry2 - ry1) / ((x2 - x1) || 1e-6);
      const n = new THREE.Vector3(Math.max(Math.min(slope, 3), -3), v, h).normalize();
      return [[x, y + v * ry, side + h * rz], [n.x, n.y, n.z], paint(u, v)];
    });
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aSpan', new THREE.Float32BufferAttribute(this.span, 1));
    g.setIndex(this.idx);
    return g;
  }
}

function build(b) {
  const m = new Mesh(), half = b.span / 2, { bill, tail, legs, wing: w, paint } = b;
  const total = b.len - bill.len - tail.len, front = total * .40 + b.neck * .60, rear = front - total;
  const trunk = total - b.neck - b.head * 1.4;            // length of the body itself

  // Body, neck and head in one skin
  const radius = x => {
    const u = (x - rear) / trunk, body = u < 0 || u > 1.12 ? 0 : b.fat * Math.sin(Math.PI * Math.min(u * .80 + .12, 1)) ** .8;
    const h = (x - (front - b.head)) / b.head, head = Math.abs(h) < 1 ? b.head * Math.sqrt(1 - h * h) : 0;
    const neck = x > rear + trunk * .6 && x < front - b.head * .6 ? mix(b.fat * .55, b.head * .62, smooth(rear + trunk * .7, rear + trunk + b.neck * .5, x)) : 0;
    return Math.max(body, head, neck, b.head * .05);
  };
  const soft = x => { let r = 0; for (let k = -2; k <= 2; k++) r += radius(Math.min(Math.max(x + k * total * .018, rear), front)); return r / 5; };
  const lift = x => b.head * .35 * smooth(rear + trunk * .6, front, x);
  m.tube(44, 20, u => { const x = mix(rear, front, u), r = u > .995 ? b.head * .1 : soft(x); return [x, lift(x), r, r * .94]; }, paint.body);
  for (const s of [-1, 1]) m.tube(6, 8, u => { const r = b.head * .17 * Math.sin(Math.PI * u); return [front - b.head * .72 + b.head * .34 * u, lift(front) + b.head * .28, r, r]; }, () => '#050506', s * b.head * .80);

  // Bill: curve > 0 bends up, < 0 down; `lower` makes the lower half longer; `blunt` is the puffin
  const billPart = (up, len) => m.tube(14, 8, u => {
    const d = bill.deep * (bill.blunt ? Math.sqrt(Math.max(1 - u ** 2.2, 0)) : 1 - u * .82) * .5;
    const y = lift(front) + (bill.curve || 0) * u * u - (bill.hook || 0) * bill.deep * .55 * smooth(.6, 1, u) + up * d * .45;
    return [front - b.head * .22 + (len + b.head * .22) * u, y, d * (up ? .62 : 1), d * (bill.blunt ? .38 : .8)];
  }, u => (u > .55 && bill.tip) || (u < .42 && bill.base) || bill.color);
  if (bill.lower) { billPart(1, bill.len); billPart(-1, bill.len * bill.lower); } else billPart(0, bill.len);

  // Legs trailing behind
  if (legs) for (const s of [-1, 1]) {
    const r = Math.max(b.head * .13, b.span * .0022), from = legs.feet ? rear + tail.len * .2 : rear + trunk * .25, to = rear - tail.len - legs.len;
    m.tube(8, 6, u => [mix(from, to, u), -b.fat * (legs.feet ? .45 : .35) * (1 - u * .5), r * (u > .9 ? 1.4 : 1), r * (u > .86 ? (legs.feet ? 5 : 2) : 1)], () => legs.color, s * b.fat * .3);
  }

  // Tail
  for (const under of [0, 1]) m.sheet(16, 24, (u, j) => {
    const side = j * 2 - 1, a = Math.abs(side);
    let len = tail.len, wide = mix(b.fat * .35, tail.wide, u ** .8);
    if (tail.type === 'round') len *= 1 - .22 * a * a;
    if (tail.type === 'fork') len *= .72 + .28 * a;
    if (tail.type === 'streamers') { len *= .32 + .68 * smooth(.45, 1, a); wide = mix(b.fat * .35, tail.wide, u ** 1.3); }
    const x = rear + trunk * .08 - (len + trunk * .08) * u;
    return [[x, (under ? -1 : 1) * b.span * .0016 - a * a * tail.wide * .06, side * wide], [0, under ? -1 : 1, 0], paint.tail(u, a, under)];
  });

  // Wings: an arm, a hand that sweeps back, and open finger feathers for the soarers
  const skin = w.fingers ? .80 : 1;
  const lead = s => (s < w.bend ? w.fwd * Math.sin(s / w.bend * Math.PI / 2) : mix(w.fwd, -w.back, ((s - w.bend) / (1 - w.bend)) ** 1.55)) + w.root * .45;
  const chord = s => {
    const base = mix(w.root, w.wrist, smooth(0, w.bend, s));
    if (s < w.bend) return base;
    const h = (s - w.bend) / (1 - w.bend);
    return w.wrist * Math.max(1 - h ** w.round, .02) ** (w.round > 2 ? .5 : .85);
  };
  for (const side of [-1, 1]) for (const under of [0, 1]) {
    const up = under ? -1 : 1;
    m.sheet(48, 16, (i, c) => {
      const s = i * skin, k = chord(s), thick = .055 * k * Math.sqrt(c) * (1 - c) * 2.6 + .003, camber = .10 * k * c * (1 - c) * 4 * .5;
      return [[(lead(s) - k * c) * half, (camber + up * thick * .5) * half, 0], [mix(.35, -.25, c), up, 0], paint.wing(s, c, under), side * s];
    });
    for (let f = 0; f < w.fingers; f++) {
      const q = w.fingers === 1 ? 0 : f / (w.fingers - 1), s0 = skin - .05, from = lead(s0) - chord(s0) * (.04 + .86 * q);
      const reach = 1 - .13 * q * q - .05 * (1 - q) ** 3, end = from + .05 - .20 * q, width = chord(s0) / w.fingers * .62;
      m.sheet(10, 2, (i, c) => {
        const s = mix(s0, reach, i), k = width * Math.sqrt(Math.max(1 - i ** 5, .02));
        return [[(mix(from, end, i) + (c - .5) * -k) * half, (up * .002 - q * .004) * half, 0], [0, up, 0], paint.wing(Math.min(s, .99), .25 + q * .7, under), side * s];
      });
    }
  }
  return m.geometry();
}

const vertexShader = `
  attribute float aSpan; attribute vec3 color;
  uniform float uHalf, uBend, uRoot, uCurl; uniform vec2 uAngle;
  varying vec3 vColor, vN, vP;
  float bendAt(float s){ return uAngle.x + uAngle.y*smoothstep(uBend-.14, uBend+.14, s) + uCurl*smoothstep(.72, 1., s); }
  void main(){
    vec3 p = position, n = normal;
    if (aSpan != 0.) {
      float s = abs(aSpan), side = sign(aSpan), y = 0., z = 0.;
      for (int i = 0; i < 8; i++) { float a = bendAt(s*(float(i)+.5)/8.); y += sin(a); z += cos(a); }
      float a = bendAt(s);
      p.y = position.y*cos(a) + y*s/8.*uHalf;
      p.z = side*(uRoot + z*s/8.*uHalf - position.y*sin(a));
      n = vec3(normal.x, normal.y*cos(a), -side*normal.y*sin(a));
    }
    vColor = color;
    vec4 w = modelMatrix*vec4(p, 1.);
    vP = w.xyz; vN = normalize(mat3(modelMatrix)*n);
    gl_Position = projectionMatrix*viewMatrix*w;
  }`;
const fragmentShader = `
  uniform vec3 uUp; uniform float uAlpha;
  varying vec3 vColor, vN, vP;
  void main(){
    vec3 n = normalize(vN), v = normalize(cameraPosition - vP), l = normalize(uUp*.9 + v*.8);
    float light = .40 + .62*max(dot(n, l), 0.);
    float rim = pow(1. - abs(dot(n, v)), 3.);
    vec3 soft = mix(vec3(dot(vColor, vec3(.3,.6,.1))), vColor, .80);   // muted, like feathers in haze
    vec3 c = soft*light*vec3(.95,.97,1.) + vec3(.30,.36,.44)*rim*.28 + vec3(.026,.028,.032);
    gl_FragColor = vec4(c, uAlpha);
    #include <colorspace_fragment>
  }`;

const cache = {};
export class Bird {
  constructor(spec) {
    this.spec = spec;
    this.rate = beats(spec);
    const g = cache[spec.name] ||= build(spec);
    const f = spec.flight;
    this.uniforms = {
      uHalf: { value: spec.span / 2 }, uBend: { value: spec.wing.bend }, uRoot: { value: spec.fat * .35 },
      uCurl: { value: spec.wing.fingers ? .28 : .04 }, uAngle: { value: new THREE.Vector2() },
      uUp: { value: new THREE.Vector3(0, 1, 0) }, uAlpha: { value: 1 },
    };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide, transparent: true }));
    this.mesh.frustumCulled = false;
    this.object = new THREE.Group();
    this.object.add(this.mesh);
    this.phase = Math.random() * 6; this.clock = Math.random() * 20; this.f = f;
    this.pose(0);
  }
  /** Move the wings on by dt seconds. maxRate keeps fast wings readable on slow computers. */
  pose(dt, maxRate = 14) {
    const f = this.f, t = this.clock += dt;
    const wave = (period, share) => { const x = (t / period) % 1; return smooth(0, .06, x) * (1 - smooth(share, share + .10, x)); };
    const work = { flap: 1, soar: wave(11, .16), mixed: wave(6, .55), arc: wave(7, .16) }[f.style];
    this.phase += dt * 2 * Math.PI * Math.min(this.rate, maxRate) * mix(.35, 1, work);
    let p = this.phase;
    if (f.snap) p += .45 * Math.sin(p);                     // slow down, quick up
    const amp = f.amp * work;
    this.uniforms.uAngle.value.set(f.dihedral + amp * Math.sin(p) + .06 * amp, (f.kink || 0) + amp * .75 * Math.sin(p - 1.1) - .08);
    const o = this.mesh;
    o.position.y = -Math.sin(p) * amp * this.spec.span * .035 + (f.bob || 0) * this.spec.span * Math.sin(t * 5);
    o.rotation.x = (f.rock || 0) * Math.sin(t * 1.3) * (.6 + .4 * Math.sin(t * .47));
    if (f.style === 'arc') { o.rotation.x = .95 * Math.sin(t * .9); o.position.y += Math.abs(Math.sin(t * .9)) * this.spec.span * .25; o.rotation.z = .16 * Math.sin(t * 1.8); }
  }
}
