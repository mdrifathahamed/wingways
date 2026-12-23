// The 20 birds: size, flight and colours. To change how a bird looks, edit it here.
//
// span, len, mass, area : wingspan (m), bill tip to tail tip (m), mass (kg), wing area (m2).
//    Rounded typical values. The wingbeat rate is calculated from them (see beats()).
// wing   : outline of the wing -> birds.js
//    root, wrist = width of the wing there (part of the half-span); bend = where the wrist is;
//    fwd = how far the wrist reaches forward; back = how far the tip sweeps back;
//    round = shape of the tip (small = pointed); fingers = number of open "finger" feathers
// flight : style 'soar' | 'flap' | 'mixed' | 'arc' ; amp = depth of the beat (radians);
//    dihedral = wings held up in a V (+) or down (-); kink = bent wrist, like an M
// paint  : colours. wing(s, c, under): s 0 body..1 tip, c 0 front..1 rear edge
//          body(u, v): u 0 tail..1 bill, v -1 belly..1 back ; tail(u, w, under): w 0 middle..1 side

const W = '#f3f1ec', K = '#17171a';

const wader = { root: .36, wrist: .27, bend: .42, fwd: .10, back: .34, round: 1.15, fingers: 0 };
const petrel = { root: .24, wrist: .22, bend: .42, fwd: .16, back: .26, round: 1.3, fingers: 0 };
const crane = { root: .50, wrist: .46, bend: .45, fwd: .06, back: .02, round: 4, fingers: 6 };

// Pterodroma petrels: grey above with a dark M across the wings, white below
const petrelWing = (grey, dark) => (s, c, under) => under
  ? (c < .10 && s > .35 || s > .93 || c > .93 ? '#4a4d52' : W)
  : (s > .45 ? (c < .55 + .3 * (s - .45) ? dark : '#6d7278') : Math.abs(c - (.25 + s * .6)) < .17 ? dark : grey);

export const SPECIES = {
  'Ciconia ciconia': {
    name: 'White stork', span: 2.0, len: 1.08, mass: 3.4, area: .54,
    neck: .26, head: .034, fat: .085, bill: { len: .17, deep: .019, color: '#e0402a' },
    tail: { len: .16, wide: .11, type: 'fan' }, legs: { len: .30, color: '#e0402a' },
    wing: { root: .42, wrist: .40, bend: .45, fwd: .07, back: .02, round: 4, fingers: 7 },
    flight: { style: 'soar', amp: .42, dihedral: .03 },
    note: 'Soars on warm rising air with flat, fingered wings, neck and red legs stretched out.',
    paint: { wing: (s, c) => (c > .48 || s > .74 ? K : W), body: () => W, tail: () => W },
  },
  'Pandion haliaetus': {
    name: 'Osprey', span: 1.6, len: .58, mass: 1.5, area: .30,
    neck: .02, head: .036, fat: .062, bill: { len: .032, deep: .015, hook: 1, color: '#26262a' },
    tail: { len: .19, wide: .10, type: 'fan' },
    wing: { root: .36, wrist: .30, bend: .45, fwd: .12, back: .10, round: 3, fingers: 4 },
    flight: { style: 'mixed', amp: .38, dihedral: .10, kink: -.32 },
    note: 'Steady shallow beats and glides, long wings bent at the wrist like a flat M.',
    paint: {
      wing: (s, c, under) => !under ? '#4a3a30' : s > .38 && s < .52 && c < .5 ? '#2b2320'
        : c > .5 ? (Math.floor(c * 9) % 2 ? '#8f857a' : '#c9c1b5') : W,
      body: (u, v) => u > .82 ? (Math.abs(v - .15) < .28 ? '#33281f' : W) : v > .1 ? '#4a3a30' : W,
      tail: (u, w, under) => Math.floor(u * 6) % 2 ? '#6b5a4c' : under ? '#d5cdc0' : '#8d7b6a',
    },
  },
  'Cathartes aura': {
    name: 'Turkey vulture', span: 1.75, len: .69, mass: 1.6, area: .44,
    neck: .02, head: .026, fat: .075, bill: { len: .035, deep: .013, hook: 1, color: '#efe6d2' },
    tail: { len: .27, wide: .10, type: 'round' },
    wing: { root: .42, wrist: .40, bend: .47, fwd: .08, back: .04, round: 4, fingers: 6 },
    flight: { style: 'soar', amp: .40, dihedral: .30, rock: .16 },
    note: 'Holds its wings in a V and rocks from side to side, almost never flapping.',
    paint: {
      wing: (s, c, under) => under && c > .42 ? '#a9a5a3' : under && s > .72 ? '#8d8987' : '#2b2220',
      body: u => u > .86 ? '#c8443a' : '#2b2220', tail: (u, w, under) => under ? '#8f8a87' : '#2b2220',
    },
  },
  'Cuculus canorus': {
    name: 'Common cuckoo', span: .58, len: .33, mass: .11, area: .058,
    neck: .005, head: .017, fat: .026, bill: { len: .022, deep: .006, hook: .4, color: '#4a4636' },
    tail: { len: .155, wide: .038, type: 'round' },
    wing: { root: .33, wrist: .28, bend: .38, fwd: .09, back: .34, round: 1.4, fingers: 0 },
    flight: { style: 'flap', amp: .48, dihedral: -.16 },
    note: 'Quick shallow beats, wings hardly raised above the back, with a long tail behind.',
    paint: {
      wing: (s, c, under) => under ? (Math.floor(c * 9) % 2 ? '#a5abb0' : '#e8e8e6') : s > .5 ? '#4d545b' : '#7b858d',
      body: (u, v) => u > .66 || v > 0 ? '#87929a' : Math.floor(u * 26) % 2 ? '#3f4448' : W,
      tail: (u, w) => u > .92 ? W : (w < .15 && Math.floor(u * 9) % 2) ? '#d9dadb' : '#454b52',
    },
  },
  'Circus pygargus': {
    name: "Montagu's harrier", span: 1.12, len: .45, mass: .30, area: .145,
    neck: .01, head: .023, fat: .035, bill: { len: .018, deep: .009, hook: 1, color: '#26262a' },
    tail: { len: .22, wide: .055, type: 'round' },
    wing: { root: .30, wrist: .27, bend: .46, fwd: .09, back: .16, round: 2.6, fingers: 3 },
    flight: { style: 'mixed', amp: .45, dihedral: .22, rock: .08 },
    note: 'Light and buoyant: a few beats, then a wavering glide with wings in a V.',
    paint: {
      wing: (s, c, under) => s > .56 ? K : under ? (c > .55 && Math.abs(c - .7) < .07 ? K : '#d5d8da')
        : Math.abs(c - .62) < .06 ? K : '#8f989f',
      body: (u, v) => u > .6 || v > 0 ? '#8f989f' : W, tail: (u, w) => w > .55 && Math.floor(u * 6) % 2 ? '#b9a290' : '#a7afb4',
    },
  },
  'Limosa haemastica': {
    name: 'Hudsonian godwit', span: .72, len: .39, mass: .25, area: .060,
    neck: .035, head: .016, fat: .033, bill: { len: .082, deep: .0055, curve: .012, color: '#d9855f', tip: '#26262a' },
    tail: { len: .075, wide: .035, type: 'fan' }, legs: { len: .035, color: '#4a4f55' },
    wing: wader, flight: { style: 'flap', amp: .55, dihedral: .04 },
    note: 'Fast, even beats for thousands of kilometres without a stop.',
    paint: {
      wing: (s, c, under) => under ? (c < .55 ? '#1d1c1c' : '#8c8781') : s > .5 ? (Math.abs(c - .62) < .1 ? W : '#2a2624')
        : Math.abs(c - .85) < .08 ? W : '#6b6058',
      body: (u, v) => u < .1 ? W : v > .15 ? '#5c5048' : u > .8 ? '#a89a8b' : '#8d4a33', tail: u => u > .3 ? K : W,
    },
  },
  'Bartramia longicauda': {
    name: 'Upland sandpiper', span: .66, len: .30, mass: .16, area: .055,
    neck: .035, head: .0135, fat: .029, bill: { len: .030, deep: .005, curve: -.003, color: '#c9a94a', tip: '#3a3228' },
    tail: { len: .085, wide: .033, type: 'round' },
    wing: wader, flight: { style: 'flap', amp: .42, dihedral: -.05 },
    note: 'Quick, stiff, shallow beats; a small head on a thin neck and a long tail.',
    paint: {
      wing: (s, c, under) => under ? (Math.floor((c + s) * 9) % 2 ? '#5b4b3b' : '#d8cbb5') : s > .55 ? '#3a3028' : Math.floor(c * 7) % 2 ? '#9b8261' : '#6b563f',
      body: (u, v) => v > .1 ? '#8a7152' : u > .55 ? '#d3bd97' : '#efe7d8', tail: (u, w) => w > .7 || u > .92 ? W : Math.floor(u * 8) % 2 ? '#4a3b2c' : '#a88a63',
    },
  },
  'Rynchops niger': {
    name: 'Black skimmer', span: 1.15, len: .45, mass: .30, area: .11,
    neck: .02, head: .024, fat: .034, bill: { len: .085, deep: .013, lower: 1.28, color: '#e2442f', tip: K },
    tail: { len: .11, wide: .045, type: 'fork' },
    wing: { root: .27, wrist: .23, bend: .42, fwd: .12, back: .30, round: 1.2, fingers: 0 },
    flight: { style: 'flap', amp: .52, dihedral: .30 },
    note: 'Slow, springy beats held high above the body; the lower half of the bill is longer.',
    paint: {
      wing: (s, c, under) => under ? (s > .6 ? '#5b5b5e' : '#dcdcda') : c > .9 && s < .6 ? W : K,
      body: (u, v) => v > (u > .85 ? -.05 : .0) ? K : W, tail: (u, w) => w > .5 ? W : '#4b4a4a',
    },
  },
  'Tyrannus savana': {
    name: 'Fork-tailed flycatcher', span: .37, len: .38, mass: .030, area: .019,
    neck: .002, head: .0125, fat: .0165, bill: { len: .014, deep: .005, color: K },
    tail: { len: .255, wide: .055, type: 'streamers' },
    wing: { root: .38, wrist: .33, bend: .40, fwd: .07, back: .22, round: 1.8, fingers: 0 },
    flight: { style: 'flap', amp: .70, dihedral: .05, bob: .10 },
    note: 'A 30-gram songbird towing tail streamers longer than its own body.',
    paint: {
      wing: (s, c, under) => under ? '#c9cac9' : c > .4 || s > .5 ? '#4a4643' : '#8d9296',
      body: (u, v) => u > .76 && v > -.05 ? K : v > .1 ? '#9ba1a5' : W, tail: () => K,
    },
  },
  'Numenius madagascariensis': {
    name: 'Far Eastern curlew', span: 1.10, len: .63, mass: .85, area: .13,
    neck: .06, head: .021, fat: .050, bill: { len: .180, deep: .008, curve: -.052, color: '#6e4a3f', tip: '#2a2321' },
    tail: { len: .11, wide: .05, type: 'fan' }, legs: { len: .03, color: '#6f7a84' },
    wing: { ...wader, round: 1.4, wrist: .29 }, flight: { style: 'flap', amp: .48, dihedral: .04 },
    note: 'The largest wader: slow, gull-like beats behind a very long down-curved bill.',
    paint: {
      wing: (s, c, under) => s > .6 && !under ? '#3b3029' : Math.floor((c * 7 + s * 3)) % 2 ? '#8b7257' : under ? '#b9a78d' : '#5f4b39',
      body: (u, v) => v > .1 ? '#7a634b' : '#b89f7e', tail: u => Math.floor(u * 7) % 2 ? '#5f4b39' : '#a08767',
    },
  },
  'Calidris ruficollis': {
    name: 'Red-necked stint', span: .31, len: .15, mass: .026, area: .012,
    neck: .004, head: .0095, fat: .0145, bill: { len: .018, deep: .0035, color: K },
    tail: { len: .036, wide: .018, type: 'fan' },
    wing: wader, flight: { style: 'flap', amp: .68, dihedral: .02 },
    note: 'As light as a slice of bread, with a whirr of wings from Australia to the Arctic.',
    paint: {
      wing: (s, c, under) => under ? '#ecebe7' : Math.abs(c - .66) < .09 ? W : s > .5 ? '#3a322c' : '#7d6650',
      body: (u, v) => u > .72 ? (v > .55 ? '#6a4d38' : '#b8603c') : v > .1 ? '#7d6046' : W, tail: (u, w) => w < .35 ? '#2f2823' : '#b5b0a8',
    },
  },
  'Calidris ferruginea': {
    name: 'Curlew sandpiper', span: .44, len: .20, mass: .060, area: .021,
    neck: .012, head: .0110, fat: .0185, bill: { len: .038, deep: .004, curve: -.007, color: K },
    tail: { len: .046, wide: .021, type: 'fan' }, legs: { len: .012, color: K },
    wing: wader, flight: { style: 'flap', amp: .62, dihedral: .02 },
    note: 'Rapid beats, a white rump and a gently curved bill; brick red in breeding dress.',
    paint: {
      wing: (s, c, under) => under ? '#efeeea' : Math.abs(c - .66) < .09 ? W : s > .5 ? '#3a332e' : '#7d6c5e',
      body: (u, v) => u < .14 ? W : v > .25 ? '#6d5142' : '#a4472c', tail: () => '#8e8a86',
    },
  },
  'Limosa lapponica': {
    name: 'Bar-tailed godwit', span: .76, len: .39, mass: .35, area: .063,
    neck: .035, head: .017, fat: .036, bill: { len: .092, deep: .0058, curve: .012, color: '#d58a78', tip: '#26262a' },
    tail: { len: .075, wide: .036, type: 'fan' }, legs: { len: .012, color: '#3a3a3d' },
    wing: wader, flight: { style: 'flap', amp: .55, dihedral: .03 },
    note: 'Flaps without rest across the Pacific, between Alaska and New Zealand.',
    paint: {
      wing: (s, c, under) => under ? '#c4bcb1' : s > .55 ? '#3b332d' : '#80705f',
      body: (u, v) => v > .25 ? '#6b5847' : '#b2552f', tail: u => Math.floor(u * 8) % 2 ? '#4b4038' : '#ddd6ca',
    },
  },
  'Calidris canutus': {
    name: 'Red knot', span: .55, len: .24, mass: .13, area: .034,
    neck: .006, head: .0145, fat: .0265, bill: { len: .034, deep: .005, color: K },
    tail: { len: .055, wide: .028, type: 'fan' },
    wing: wader, flight: { style: 'flap', amp: .58, dihedral: .02 },
    note: 'Stocky and fast, beating without pause between far-apart mudflats.',
    paint: {
      wing: (s, c, under) => under ? '#c9c8c4' : Math.abs(c - .66) < .06 ? W : s > .5 ? '#3d3935' : '#837a70',
      body: (u, v) => v > .3 ? '#7a6a5a' : '#b65f3a', tail: () => '#9a9793',
    },
  },
  'Xema sabini': {
    name: "Sabine's gull", span: .88, len: .33, mass: .19, area: .080,
    neck: .008, head: .019, fat: .030, bill: { len: .027, deep: .008, color: K, tip: '#e8c53a' },
    tail: { len: .10, wide: .045, type: 'fork' },
    wing: { root: .29, wrist: .26, bend: .42, fwd: .13, back: .26, round: 1.25, fingers: 0 },
    flight: { style: 'flap', amp: .48, dihedral: .10 },
    note: 'Light, tern-like beats. The black, white and grey triangles on its wings are unmistakable.',
    paint: {
      wing: (s, c, under) => under ? (s > .85 ? '#55585c' : W) : s > .45 && c < .5 + (s - .45) * 1.0 ? K : c > .15 + s * 1.0 ? W : s > .45 ? W : '#7f868d',
      body: (u, v) => u > .74 ? '#43474c' : v > .3 && u > .2 ? '#7f868d' : W, tail: () => W,
    },
  },
  'Fratercula arctica': {
    name: 'Atlantic puffin', span: .55, len: .28, mass: .40, area: .037,
    neck: .002, head: .027, fat: .044, bill: { len: .036, deep: .030, blunt: 1, color: '#e8642c', base: '#5c6673' },
    tail: { len: .042, wide: .030, type: 'round' }, legs: { len: .004, color: '#f07a2a', feet: 1 },
    wing: { root: .30, wrist: .29, bend: .42, fwd: .08, back: .20, round: 1.9, fingers: 0 },
    flight: { style: 'flap', amp: .62, dihedral: .02 },
    note: 'Heavy body, tiny wings: it must whirr about ten beats a second to stay up.',
    paint: {
      wing: (s, c, under) => under ? '#75777a' : K,
      body: (u, v) => u > .72 ? (v > .62 ? K : Math.abs(v) < .62 ? '#e4e2de' : u < .78 ? K : '#cfcdca') : u > .62 || v > -.05 ? K : W, tail: () => K,
    },
  },
  'Pterodroma longirostris': {
    name: "Stejneger's petrel", span: .60, len: .28, mass: .15, area: .044,
    neck: .003, head: .0155, fat: .0255, bill: { len: .025, deep: .008, hook: .7, color: K },
    tail: { len: .10, wide: .032, type: 'round' },
    wing: petrel, flight: { style: 'arc', amp: .40, dihedral: 0, kink: -.12 },
    note: 'Rides the wind over the waves in high, banking arcs, beating only now and then.',
    paint: {
      wing: petrelWing('#7f878e', '#33363b'), body: (u, v) => u > .74 && v > -.05 ? '#2b2d31' : v > .1 ? '#7f878e' : W,
      tail: (u, w, under) => under ? W : '#4a4e54',
    },
  },
  'Pterodroma externa': {
    name: 'Juan Fernández petrel', span: .96, len: .43, mass: .45, area: .105,
    neck: .005, head: .023, fat: .040, bill: { len: .038, deep: .012, hook: .7, color: K },
    tail: { len: .14, wide: .045, type: 'round' },
    wing: petrel, flight: { style: 'arc', amp: .36, dihedral: 0, kink: -.12 },
    note: 'Long stiff wings and steep wind-powered arcs across the open Pacific.',
    paint: {
      wing: petrelWing('#878d92', '#3c3f44'), body: (u, v) => u > .80 && v > .1 ? '#33363a' : v > .1 ? '#878d92' : W,
      tail: (u, w, under) => under ? W : u < .2 ? '#d9d9d6' : '#5b6066',
    },
  },
  'Anthropoides virgo': {
    name: 'Demoiselle crane', span: 1.70, len: .92, mass: 2.4, area: .42,
    neck: .27, head: .026, fat: .072, bill: { len: .065, deep: .010, color: '#8c8f5a', tip: '#d9764a' },
    tail: { len: .15, wide: .09, type: 'round' }, legs: { len: .24, color: K },
    wing: crane, flight: { style: 'mixed', amp: .42, dihedral: .03, snap: 1 },
    note: 'Slow downstroke and a quick flick up, neck and legs straight, in lines and Vs.',
    paint: {
      wing: (s, c) => (s > .68 || c > .72 ? '#2a2b2f' : '#aab1b7'),
      body: (u, v) => u > .95 && v > .4 ? '#aab1b7' : u > .52 ? (v < .35 || u > .62 ? '#1d1e21' : '#aab1b7') : '#aab1b7', tail: u => u > .5 ? '#4b4f55' : '#9aa1a8',
    },
  },
  'Grus vipio': {
    name: 'White-naped crane', span: 2.05, len: 1.27, mass: 5.3, area: .62,
    neck: .40, head: .032, fat: .095, bill: { len: .14, deep: .014, color: '#b9b48a' },
    tail: { len: .19, wide: .11, type: 'round' }, legs: { len: .30, color: '#d88f92' },
    wing: crane, flight: { style: 'mixed', amp: .40, dihedral: .03, snap: 1 },
    note: 'Big and stately, with slow deep beats, a white stripe down the neck and pink legs.',
    paint: {
      wing: (s, c) => (s > .7 ? '#26272b' : c > .7 ? '#3d4046' : c < .35 ? '#c3c8cb' : '#8d949b'),
      body: (u, v) => u > .95 ? (v < .5 ? '#c3392f' : W) : u > .45 ? (v > .0 ? W : '#5d646c') : '#747b83', tail: u => u > .6 ? '#33363b' : '#747b83',
    },
  },
};

/** Wingbeats per second from size (Pennycuick 1996, J. Exp. Biol. 199, 1613-1618). */
export const beats = b => b.mass ** (3 / 8) * 9.81 ** .5 * b.span ** (-23 / 24) * b.area ** (-1 / 3) * 1.2 ** (-3 / 8);
