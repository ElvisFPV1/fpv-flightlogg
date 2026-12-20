/**
 * Procedural model of a classic high-wing tractor plane (FPV/ArduPlane trainer style, ~2 m span):
 * lofted fuselage with canopy and FPV camera, NACA 2412 wing with taper and dihedral, ailerons,
 * stabiliser with elevator, fin with rudder, twisted two-blade prop with spinner, nav lights.
 * The prop, its blur disc and the control surfaces are their own nodes so the scene can move them.
 * glTF axes: +Y up, +Z forward (nose), +X to the left. Units: metres.
 */
import { airfoilContour, box, cyl, loft, naca, norm, smoothTable, sphere, type Mesh, type Part, type RGBA, type V3 } from './geometry';

const WHITE: RGBA = [0.93, 0.93, 0.95, 1];
const SURFACE: RGBA = [0.8, 0.81, 0.84, 1]; // control surfaces, slightly darker so the hinge line reads
const ACCENT: RGBA = [1.0, 0.733, 0.0, 1]; // Betaflight yellow, like the app accent
const DARK: RGBA = [0.08, 0.08, 0.09, 1];
const PROP: RGBA = [0.07, 0.07, 0.08, 1];
const METAL: RGBA = [0.6, 0.61, 0.65, 1];
const CANOPY: RGBA = [0.08, 0.13, 0.2, 0.55];
const LENS: RGBA = [0.02, 0.03, 0.06, 1];
const BLUR: RGBA = [0.15, 0.15, 0.16, 0.14];
const NAV_RED: RGBA = [1.0, 0.1, 0.08, 1];
const NAV_GREEN: RGBA = [0.1, 1.0, 0.25, 1];
const NAV_WHITE: RGBA = [1, 1, 1, 1];

/** Moving control surfaces: node, hinge axis (node frame), which command drives it, sign, max deflection */
export interface ControlNode {
  name: string;
  axis: V3;
  key: 'ctrlAileron' | 'ctrlElevator' | 'ctrlRudder';
  /** Rotation for a +1 command, about `axis` by the right-hand rule (positive about +X lifts a trailing edge) */
  sign: 1 | -1;
  maxDeg: number;
}

// ---- Dimensions ----
const WING_Y = 0.1; // wing chord line at the root (sits on top of the fuselage)
const HALF_SPAN = 1.0;
const ROOT_CHORD = 0.3;
const TIP_CHORD = 0.2;
const WING_TE = -0.02; // straight trailing edge, so the aileron hinges are straight lines
const DIHEDRAL = (3 * Math.PI) / 180;
const AIL_IN = 0.46; // aileron span (|x|)
const AIL_OUT = 0.87;
const AIL_HINGE = 0.75; // chord fraction
const WING_AF = [0.02, 0.4, 0.12] as const; // NACA 2412

const TAIL_Y = 0.078;
const STAB_HALF = 0.32;
const STAB_TE = -0.83;
const ELEV_HINGE_Z = -0.785;
const FIN_TE = -0.86; // virtual trailing edge of fin + rudder
const RUDDER_HINGE_Z = -0.785;
const FIN_TOP = 0.28;
const TAIL_AF = [0, 0.4, 0.09] as const; // NACA 0009

const NOSE_Z = 0.52;
const PROP_Z = 0.6;
const PROP_R = 0.15;
const GAP = 0.004; // hinge gap

/** Fuselage: z, half width, half height, centre y */
const FUSELAGE: number[][] = [
  [-0.95, 0.012, 0.018, 0.05],
  [-0.85, 0.018, 0.025, 0.048],
  [-0.65, 0.024, 0.03, 0.042],
  [-0.45, 0.031, 0.038, 0.035],
  [-0.25, 0.044, 0.052, 0.025],
  [-0.05, 0.06, 0.07, 0.015],
  [0.1, 0.067, 0.08, 0.012],
  [0.28, 0.07, 0.082, 0.01],
  [0.4, 0.065, 0.075, 0.005],
  [0.48, 0.055, 0.062, 0],
  [NOSE_Z, 0.042, 0.047, 0],
];

function fuselageAt(z: number) {
  const [a, b, cy] = smoothTable(FUSELAGE, z);
  return { a, b, cy };
}

/** Rounded-box (superellipse) cross-section ring */
function superRing(z: number, a: number, b: number, cy: number, n = 28, e = 2.6, cx = 0): V3[] {
  const ring: V3[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    ring.push([cx + a * Math.sign(c) * Math.abs(c) ** (2 / e), cy + b * Math.sign(s) * Math.abs(s) ** (2 / e), z]);
  }
  return ring;
}

function fuselage(): Mesh[] {
  const rings: V3[][] = [];
  const z0 = FUSELAGE[0][0];
  const steps = 44;
  for (let i = 0; i <= steps; i++) {
    const z = z0 + ((NOSE_Z - z0) * i) / steps;
    const { a, b, cy } = fuselageAt(z);
    rings.push(superRing(z, a, b, cy));
  }
  const out = [loft(rings, WHITE)];
  // Yellow stripe along each side: a thin strip just outside the skin
  for (const side of [1, -1]) {
    const strip: V3[][] = [];
    for (let i = 4; i <= steps - 6; i++) {
      const z = z0 + ((NOSE_Z - z0) * i) / steps;
      const { a, b, cy } = fuselageAt(z);
      const row: V3[] = [];
      for (const v of [-0.22, -0.11, 0]) {
        const s = Math.sin(v);
        const c = Math.cos(v);
        const ee = 2 / 2.6;
        row.push([side * (a * 1.012) * Math.abs(c) ** ee, cy + b * 1.012 * Math.sign(s) * Math.abs(s) ** ee, z]);
      }
      strip.push(row);
    }
    out.push(loft(strip, ACCENT, { closed: false }));
  }
  return out;
}

function canopy(): Mesh[] {
  const z0 = 0.27;
  const z1 = 0.47;
  const rings: V3[][] = [];
  for (let i = 0; i <= 16; i++) {
    const z = z0 + ((z1 - z0) * i) / 16;
    const f = Math.sin((Math.PI * i) / 16) ** 0.55;
    const { cy, b } = fuselageAt(z);
    rings.push(superRing(z, Math.max(0.05 * f, 0.001), Math.max(0.05 * f, 0.001), cy + b - 0.012, 24, 2.2));
  }
  return [
    loft(rings, CANOPY, { finish: 'gloss' }),
    // FPV camera behind the canopy glass, tilted up a little
    box([0, 0.085, 0.425], [0.032, 0.032, 0.03], DARK, 0, -0.2),
    cyl([0, 0.088, 0.443], 0.01, 0.014, LENS, 'z', 16, -0.2),
  ];
}

/** Point on a wing station: chord fraction u, chord-relative offset, at span x */
function wingPoint(x: number, u: number, off: number): V3 {
  const c = wingChord(x);
  const le = WING_TE + c;
  return [x, WING_Y + Math.abs(x) * Math.tan(DIHEDRAL) + off * c, le - u * c];
}
function wingChord(x: number) {
  return ROOT_CHORD + (TIP_CHORD - ROOT_CHORD) * Math.min(Math.abs(x) / HALF_SPAN, 1);
}
function wingRing(x: number, u0: number, u1: number): V3[] {
  return airfoilContour(u0, u1, ...WING_AF).map(([u, off]) => wingPoint(x, u, off));
}

function wing(): Mesh[] {
  const out: Mesh[] = [];
  // Centre section, root to aileron on both sides (kinked at the centre for the dihedral)
  const centre: V3[][] = [];
  for (let i = 0; i <= 8; i++) centre.push(wingRing(-AIL_IN + (2 * AIL_IN * i) / 8, 0, 1));
  out.push(loft(centre, WHITE));
  for (const side of [1, -1]) {
    // In front of the aileron
    const fwd: V3[][] = [];
    for (let i = 0; i <= 6; i++) fwd.push(wingRing(side * (AIL_IN + ((AIL_OUT - AIL_IN) * i) / 6), 0, AIL_HINGE - GAP / ROOT_CHORD));
    out.push(loft(fwd, WHITE));
    // Rounded yellow tip: chord and thickness shrink towards the end
    const tip: V3[][] = [];
    const n = 8;
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      const x = side * (AIL_OUT + (HALF_SPAN - AIL_OUT) * f);
      const k = Math.sqrt(Math.max(1 - f * f, 0.02)); // elliptical end, shrinking about 45 % chord
      tip.push(airfoilContour(0, 1, ...WING_AF).map(([u, off]) => wingPoint(x, 0.45 + (u - 0.45) * k, off * k)));
    }
    out.push(loft(tip, ACCENT));
    // Nav light at the tip: red on the left (+X), green on the right
    const lp = wingPoint(side * HALF_SPAN, 0.45, 0);
    out.push(sphere([lp[0] + side * 0.006, lp[1], lp[2]], 0.011, side > 0 ? NAV_RED : NAV_GREEN, 'glow', 10));
  }
  return out;
}

/** Aileron node for one side (side +1 = left wing, +X) */
function aileron(side: 1 | -1): { part: Part; ctl: ControlNode } {
  const xi = side * (AIL_IN + 0.006);
  const xo = side * (AIL_OUT - 0.006);
  const hinge = (x: number): V3 => wingPoint(x, AIL_HINGE, naca(AIL_HINGE, ...WING_AF).yc);
  const hi = hinge(xi);
  const ho = hinge(xo);
  const origin: V3 = [(hi[0] + ho[0]) / 2, (hi[1] + ho[1]) / 2, (hi[2] + ho[2]) / 2];
  const rel = (p: V3): V3 => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  const rings: V3[][] = [];
  for (let i = 0; i <= 6; i++) {
    const x = xi + ((xo - xi) * i) / 6;
    rings.push(wingRing(x, AIL_HINGE + GAP / ROOT_CHORD, 1).map(rel));
  }
  // Servo horn under the inner end
  const hp = rel(wingPoint(xi + side * 0.06, AIL_HINGE + 0.03, -0.04));
  const meshes = [loft(rings, SURFACE), box([hp[0], hp[1] - 0.008, hp[2]], [0.003, 0.018, 0.016], DARK)];
  // Axis along the hinge, always pointing towards +X, so +rotation lifts the trailing edge
  const axis = norm(side > 0 ? [ho[0] - hi[0], ho[1] - hi[1], ho[2] - hi[2]] : [hi[0] - ho[0], hi[1] - ho[1], hi[2] - ho[2]]);
  const name = side > 0 ? 'aileronL' : 'aileronR';
  // Roll right (+): right aileron up (+), left aileron down (-)
  return { part: { name, translation: origin, meshes }, ctl: { name, axis, key: 'ctrlAileron', sign: side > 0 ? -1 : 1, maxDeg: 22 } };
}

/** Horizontal stabiliser: straight trailing edge and hinge, tapered leading edge */
function stabChord(x: number) {
  return 0.17 - 0.06 * Math.min(Math.abs(x) / STAB_HALF, 1);
}
function stabPoint(x: number, u: number, off: number): V3 {
  const c = stabChord(x);
  return [x, TAIL_Y + off * c, STAB_TE + c - u * c];
}

function stabiliser(): { parts: Part[]; ctl: ControlNode } {
  const main: V3[][] = [];
  const elev: V3[][] = [];
  const origin: V3 = [0, TAIL_Y, ELEV_HINGE_Z];
  const rel = (p: V3): V3 => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  for (let i = 0; i <= 10; i++) {
    const x = -STAB_HALF + (2 * STAB_HALF * i) / 10;
    const c = stabChord(x);
    const uh = (STAB_TE + c - ELEV_HINGE_Z) / c;
    main.push(airfoilContour(0, uh - GAP / c, ...TAIL_AF).map(([u, off]) => stabPoint(x, u, off)));
    const xe = Math.max(Math.min(x, STAB_HALF - 0.005), -STAB_HALF + 0.005);
    elev.push(airfoilContour(uh + GAP / c, 1, ...TAIL_AF).map(([u, off]) => rel(stabPoint(xe, u, off))));
  }
  const horn = box([0.03, -0.012, -0.012], [0.003, 0.016, 0.014], DARK);
  return {
    parts: [{ meshes: [loft(main, WHITE)] }, { name: 'elevator', translation: origin, meshes: [loft(elev, SURFACE), horn] }],
    // Pitch up (+): trailing edge up
    ctl: { name: 'elevator', axis: [1, 0, 0], key: 'ctrlElevator', sign: 1, maxDeg: 22 },
  };
}

/** Fin: stations along y, thickness along x */
function finLe(y: number) {
  const f = Math.min(Math.max((y - TAIL_Y) / (FIN_TOP - TAIL_Y), 0), 1);
  return -0.6 - 0.15 * f;
}
function finPoint(y: number, u: number, off: number): V3 {
  const le = finLe(y);
  const c = le - FIN_TE;
  return [off * c, y, le - u * c];
}

function fin(): { parts: Part[]; ctl: ControlNode } {
  const main: V3[][] = [];
  const rud: V3[][] = [];
  const origin: V3 = [0, (TAIL_Y + 0.02 + FIN_TOP) / 2, RUDDER_HINGE_Z];
  const rel = (p: V3): V3 => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const y = 0.045 + ((FIN_TOP - 0.045) * i) / n;
    const c = finLe(y) - FIN_TE;
    const uh = (finLe(y) - RUDDER_HINGE_Z) / c;
    // Rounded top: the last station shrinks
    const k = i === n ? 0.35 : 1;
    main.push(airfoilContour(0, uh - GAP / c, ...TAIL_AF).map(([u, off]) => finPoint(y, u, off * k)));
    const yr = Math.max(y, TAIL_Y + 0.025); // rudder clears the elevator
    rud.push(airfoilContour(uh + GAP / c, 1, ...TAIL_AF).map(([u, off]) => rel(finPoint(yr, u, off * k))));
  }
  return {
    parts: [
      { meshes: [loft(main, WHITE), sphere([0, FIN_TOP + 0.004, RUDDER_HINGE_Z - 0.03], 0.008, NAV_WHITE, 'glow', 8)] },
      { name: 'rudder', translation: origin, meshes: [loft(rud, ACCENT), box([0.012, -0.08, -0.012], [0.016, 0.003, 0.014], DARK)] },
    ],
    // Yaw right (+): trailing edge to the right (-X) = positive rotation about +Y
    ctl: { name: 'rudder', axis: [0, 1, 0], key: 'ctrlRudder', sign: 1, maxDeg: 25 },
  };
}

/** Twisted propeller blade along +X (in the prop plane z = 0); `flip` = second blade */
function propBlade(flip: boolean): Mesh {
  const pitch = 0.15; // geometric pitch (m), about 6"
  const r0 = 0.018;
  const rings: V3[][] = [];
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const r = r0 + ((PROP_R - r0) * i) / n;
    const f = (r - r0) / (PROP_R - r0);
    let chord = 0.034 * (1 - 0.3 * f) + 0.006 * Math.sin(Math.PI * Math.min(f * 1.6, 1));
    if (f > 0.82) chord *= Math.sqrt(Math.max(1 - ((f - 0.82) / 0.18) ** 2, 0.04)); // rounded tip
    const thick = 0.14 - 0.07 * f;
    const beta = Math.atan(pitch / (2 * Math.PI * r)); // blade angle
    const ring = airfoilContour(0, 1, 0.04, 0.4, thick, 8).map(([u, off]): V3 => {
      // chord along +Y (direction of travel when spinning about +Z), offset along +Z, then pitch
      const y = (0.5 - u) * chord;
      const z = off * chord;
      const yb = y * Math.cos(beta) - z * Math.sin(beta);
      const zb = y * Math.sin(beta) + z * Math.cos(beta);
      return flip ? [-r, -yb, zb] : [r, yb, zb];
    });
    rings.push(ring);
  }
  return loft(rings, PROP);
}

function propeller(): Part[] {
  // Spinner: cylinder blending into an elliptical nose
  const rings: V3[][] = [];
  const R = 0.032;
  for (let i = 0; i <= 14; i++) {
    const z = -0.03 + (0.085 * i) / 14;
    const r = z <= 0 ? R : R * Math.sqrt(Math.max(1 - (z / 0.055) ** 2, 0));
    const ring: V3[] = [];
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2;
      ring.push([Math.cos(a) * r, Math.sin(a) * r, z]);
    }
    rings.push(ring);
  }
  return [
    { name: 'prop0', translation: [0, 0, PROP_Z], meshes: [loft(rings, ACCENT, { finish: 'metal' }), propBlade(false), propBlade(true)] },
    { name: 'disc0', translation: [0, 0, PROP_Z], meshes: [cyl([0, 0, 0], PROP_R, 0.002, BLUR, 'z', 48)] },
  ];
}

function details(): Mesh[] {
  const top = (z: number) => {
    const { cy, b } = fuselageAt(z);
    return cy + b;
  };
  return [
    // Motor and mount on the firewall
    cyl([0, 0, NOSE_Z + 0.004], 0.04, 0.008, DARK, 'z', 24),
    cyl([0, 0, NOSE_Z + 0.03], 0.03, 0.042, METAL, 'z', 24),
    cyl([0, 0, NOSE_Z + 0.055], 0.008, 0.02, DARK, 'z', 10),
    // GPS puck behind the wing
    cyl([0, top(-0.12) + 0.004, -0.12], 0.024, 0.01, DARK, 'y', 20),
    cyl([0, top(-0.12) + 0.0095, -0.12], 0.02, 0.002, WHITE, 'y', 20),
    // RC/telemetry antennas, swept back
    box([0, top(-0.32) + 0.003, -0.32], [0.014, 0.006, 0.02], DARK),
    cyl([0, top(-0.32) + 0.05, -0.345], 0.0025, 0.1, DARK, 'y', 8, -0.5),
    cyl([0.014, 0.0, -0.05], 0.002, 0.09, DARK, 'y', 8, 1.2), // belly whip (left)
    // Wing hold-down dowels / bolts
    cyl([0.03, WING_Y + 0.028, 0.18], 0.005, 0.006, METAL, 'y', 10),
    cyl([-0.03, WING_Y + 0.028, 0.18], 0.005, 0.006, METAL, 'y', 10),
  ];
}

function buildPlane(): { parts: Part[]; controls: ControlNode[] } {
  const ailL = aileron(1);
  const ailR = aileron(-1);
  const stab = stabiliser();
  const f = fin();
  const parts: Part[] = [
    { meshes: [...fuselage(), ...canopy(), ...wing(), ...details()] },
    ...stab.parts,
    ...f.parts,
    ailL.part,
    ailR.part,
    ...propeller(),
  ];
  return { parts, controls: [ailL.ctl, ailR.ctl, stab.ctl, f.ctl] };
}

let built: ReturnType<typeof buildPlane> | null = null;

/** The plane's glTF parts and its moving control surfaces (built once) */
export function plane() {
  return (built ??= buildPlane());
}
