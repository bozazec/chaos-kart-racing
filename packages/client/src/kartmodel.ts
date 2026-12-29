import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { characterById } from "@kart/shared";
import { canvasTex, plain } from "./materials";

/**
 * The racing kart: lofted clear-coated bodywork, wings, tube frame, engine, slick tyres on metal rims, and a driver's
 * body in a race suit. Faces +z, wheels stand on y = 0. Shapes are built once and shared; only the paint is per kart.
 */
type Slot = "paint" | "accent" | "carbon" | "metal" | "dark" | "suit" | "suitTrim" | "glove" | "tail";
interface Section {
  z: number;
  w: number; // half width
  y0: number;
  y1: number;
  /** squareness: 2 = ellipse, higher = boxier */
  n?: number;
}

/** Smooth skin through super-elliptic cross-sections, closed at both ends. */
function loft(sections: Section[], seg = 28, sub = 5): THREE.BufferGeometry {
  const s: Required<Section>[] = [];
  const cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  const at = (i: number) => sections[Math.max(0, Math.min(sections.length - 1, i))]!;
  for (let i = 0; i < sections.length - 1; i++)
    for (let j = 0; j < sub; j++) {
      const t = j / sub;
      const f = (k: "z" | "w" | "y0" | "y1") => cr(at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k], t);
      s.push({ z: at(i).z + (at(i + 1).z - at(i).z) * t, w: Math.max(0.005, f("w")), y0: f("y0"), y1: f("y1"), n: (at(i).n ?? 3) * (1 - t) + (at(i + 1).n ?? 3) * t });
    }
  s.push({ n: 3, ...at(sections.length - 1) });
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  s.forEach((c, i) => {
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const e = 2 / c.n;
      const x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** e * c.w;
      const y = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** e;
      pos.push(x, (c.y0 + c.y1) / 2 + (y * (c.y1 - c.y0)) / 2, c.z);
      uv.push(k / seg, i / s.length);
      if (k < seg && i < s.length - 1) {
        const q = i * (seg + 1) + k;
        idx.push(q, q + 1, q + seg + 1, q + 1, q + seg + 2, q + seg + 1);
      }
    }
  });
  for (const [ring, flip] of [[0, true], [s.length - 1, false]] as const) {
    const c = s[ring]!;
    const o = pos.length / 3;
    pos.push(0, (c.y0 + c.y1) / 2, c.z);
    uv.push(0.5, 0.5);
    for (let k = 0; k < seg; k++) {
      const q = ring * (seg + 1) + k;
      if (flip) idx.push(o, q + 1, q);
      else idx.push(o, q, q + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  // sections run towards -z or +z: make the faces point outwards either way
  if (sections[0]!.z > at(sections.length - 1).z) for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1]!, idx[i]!];
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

type V3 = [number, number, number];
const rbox = (w: number, h: number, d: number, x: number, y: number, z: number, r = 0.03, rx = 0) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)).rotateX(rx).translate(x, y, z);
function tube(pts: V3[], r: number, seg = 24): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "centripetal"), seg, r, 10);
}
const ball = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => new THREE.SphereGeometry(r, 20, 14).scale(sx, sy, sz).translate(x, y, z);

let shapes: Map<Slot, THREE.BufferGeometry> | null = null;
let wheelShapes: { tyre: THREE.BufferGeometry; rim: THREE.BufferGeometry; ring: THREE.BufferGeometry; dark: THREE.BufferGeometry } | null = null;

function build() {
  const p: Record<Slot, THREE.BufferGeometry[]> = { paint: [], accent: [], carbon: [], metal: [], dark: [], suit: [], suitTrim: [], glove: [], tail: [] };
  // nose and front bodywork
  p.paint.push(
    loft([{ z: 1.5, w: 0.09, y0: 0.2, y1: 0.31, n: 2.4 }, { z: 1.36, w: 0.17, y0: 0.17, y1: 0.41, n: 2.6 }, { z: 1.0, w: 0.25, y0: 0.15, y1: 0.55, n: 2.8 }, { z: 0.6, w: 0.35, y0: 0.14, y1: 0.7, n: 3 }, { z: 0.36, w: 0.41, y0: 0.14, y1: 0.76, n: 3.2 }]),
  );
  for (const s of [-1, 1]) {
    // side pods, narrowing to the rear, with an intake at the front
    const pod = loft([{ z: 0.5, w: 0.17, y0: 0.2, y1: 0.6, n: 4 }, { z: 0.36, w: 0.22, y0: 0.16, y1: 0.66, n: 4 }, { z: 0, w: 0.23, y0: 0.15, y1: 0.66, n: 3.6 }, { z: -0.4, w: 0.19, y0: 0.16, y1: 0.58, n: 3 }, { z: -0.78, w: 0.08, y0: 0.2, y1: 0.42, n: 2.4 }]);
    p.paint.push(pod.translate(s * 0.58, 0, 0));
    p.dark.push(rbox(0.25, 0.27, 0.03, s * 0.58, 0.41, 0.5, 0.05));
    p.accent.push(rbox(0.47, 0.018, 0.62, s * 0.58, 0.667, 0.02, 0.008));
    // front wing end plates, rear wing end plates, mirrors
    p.accent.push(rbox(0.025, 0.22, 0.42, s * 0.82, 0.2, 1.42, 0.01), rbox(0.025, 0.3, 0.46, s * 0.67, 1.0, -1.24, 0.012));
    p.paint.push(rbox(0.15, 0.09, 0.07, s * 0.62, 0.86, 0.52, 0.03));
    p.metal.push(tube([[s * 0.42, 0.7, 0.45], [s * 0.6, 0.84, 0.5]], 0.012, 4));
    p.dark.push(rbox(0.125, 0.065, 0.01, s * 0.62, 0.86, 0.482, 0.004));
    // suspension, bumper bars, exhausts, roll hoop stays
    for (const [z, y, w] of [[0.95, 0.38, 0.86], [-0.92, 0.45, 0.82]] as const)
      for (const dz of [-0.13, 0.13]) p.metal.push(tube([[s * 0.24, y - 0.06, z + dz], [s * w, y - 0.02, z]], 0.02, 3), tube([[s * 0.24, y + 0.13, z + dz], [s * w, y + 0.06, z]], 0.016, 3));
    p.metal.push(tube([[s * 0.2, 0.42, -0.95], [s * 0.3, 0.42, -1.25], [s * 0.32, 0.55, -1.52]], 0.062));
    p.dark.push(new THREE.CylinderGeometry(0.048, 0.048, 0.02, 14).rotateX(Math.PI / 2 - 0.4).translate(s * 0.323, 0.555, -1.545));
    p.metal.push(tube([[s * 0.24, 0.55, -0.72], [s * 0.42, 0.72, -1.05], [s * 0.42, 0.98, -1.2]], 0.026));
    // seat sides
    p.carbon.push(loft([{ z: -0.55, w: 0.045, y0: 0.3, y1: 1.05, n: 3 }, { z: -0.3, w: 0.05, y0: 0.24, y1: 0.86, n: 3 }, { z: 0.1, w: 0.04, y0: 0.2, y1: 0.56, n: 3 }], 14, 4).translate(s * 0.36, 0, 0));
    // suit: legs reach forward under the cowl, arms bend at the elbow to the wheel
    p.suit.push(tube([[s * 0.15, 0.5, -0.3], [s * 0.2, 0.66, 0.15], [s * 0.17, 0.52, 0.5]], 0.125));
    p.suit.push(tube([[s * 0.27, 1.16, -0.3], [s * 0.43, 0.99, -0.13], [s * 0.41, 0.88, 0.05], [s * 0.2, 0.93, 0.27]], 0.085), ball(0.13, s * 0.26, 1.16, -0.3));
    p.suitTrim.push(tube([[s * 0.285, 1.235, -0.25], [s * 0.45, 1.03, -0.09]], 0.045, 6));
    p.glove.push(ball(0.085, s * 0.165, 0.945, 0.32, 1, 1.1, 0.9), new THREE.CylinderGeometry(0.075, 0.085, 0.09, 14).rotateX(1.3).translate(s * 0.215, 0.925, 0.24));
    p.dark.push(tube([[s * 0.13, 1.24, -0.3], [s * 0.12, 1.1, -0.075], [s * 0.06, 0.8, -0.07]], 0.028, 12)); // harness
    // tail lights
    p.tail.push(rbox(0.16, 0.05, 0.03, s * 0.42, 0.36, -1.36, 0.012));
  }
  // wings
  const wing = (span: number, chord: number, y: number, z: number, tilt: number) => rbox(span, 0.035, chord, 0, y, z, 0.016, tilt);
  p.carbon.push(wing(1.66, 0.3, 0.12, 1.45, -0.1), wing(1.6, 0.14, 0.21, 1.3, -0.42), wing(1.32, 0.34, 1.05, -1.26, 0.16), rbox(1.3, 0.05, 2.1, 0, 0.12, -0.12, 0.02), rbox(0.95, 0.12, 0.35, 0, 0.2, -1.2, 0.04, -0.3));
  p.accent.push(wing(1.32, 0.12, 1.14, -1.41, 0.5));
  // cowl behind the driver, head rest, engine
  p.paint.push(loft([{ z: -0.5, w: 0.3, y0: 0.3, y1: 1.12, n: 2.8 }, { z: -0.72, w: 0.25, y0: 0.3, y1: 1.02, n: 2.6 }, { z: -1.0, w: 0.15, y0: 0.4, y1: 0.76, n: 2.4 }, { z: -1.25, w: 0.06, y0: 0.44, y1: 0.58, n: 2 }]));
  p.dark.push(rbox(0.56, 0.75, 0.1, 0, 0.72, -0.47, 0.05), rbox(0.6, 0.2, 0.5, 0, 0.33, -0.95, 0.04));
  p.metal.push(rbox(0.42, 0.3, 0.36, 0, 0.42, -1.05, 0.03), tube([[-0.26, 0.8, -0.56], [-0.24, 1.2, -0.62], [0, 1.27, -0.64], [0.24, 1.2, -0.62], [0.26, 0.8, -0.56]], 0.03));
  for (let i = 0; i < 6; i++) p.metal.push(rbox(0.46, 0.012, 0.4, 0, 0.3 + i * 0.05, -1.05, 0.005));
  // front bumper hoop
  p.metal.push(tube([[-0.5, 0.17, 1.55], [-0.46, 0.17, 1.67], [0, 0.17, 1.72], [0.46, 0.17, 1.67], [0.5, 0.17, 1.55]], 0.025));
  // steering wheel and column
  p.dark.push(new THREE.TorusGeometry(0.175, 0.024, 10, 28).rotateX(-0.45).translate(0, 0.93, 0.33), rbox(0.2, 0.07, 0.02, 0, 0.93, 0.33, 0.01, -0.45));
  p.metal.push(tube([[0, 0.93, 0.33], [0, 0.66, 0.62]], 0.018, 3));
  // driver's torso, collar
  p.suit.push(loft([{ z: 0, w: 0.2, y0: -0.14, y1: 0.14, n: 2.4 }, { z: 0.25, w: 0.235, y0: -0.15, y1: 0.15, n: 2.4 }, { z: 0.55, w: 0.3, y0: -0.15, y1: 0.16, n: 2.5 }, { z: 0.7, w: 0.2, y0: -0.11, y1: 0.12, n: 2.2 }, { z: 0.76, w: 0.1, y0: -0.09, y1: 0.09, n: 2 }]).rotateX(-Math.PI / 2).translate(0, 0.5, -0.27));
  p.suitTrim.push(new THREE.TorusGeometry(0.12, 0.045, 10, 24).rotateX(Math.PI / 2).translate(0, 1.27, -0.26), rbox(0.43, 0.06, 0.32, 0, 0.72, -0.27, 0.03));

  shapes = new Map();
  for (const k of Object.keys(p) as Slot[]) shapes.set(k, mergeGeometries(p[k].map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => (g.deleteAttribute("uv1"), g))));

  // wheel of radius 1 and width 1 (scaled per axle), axis along x
  const prof = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 40).rotateZ(Math.PI / 2);
  const tyre = prof([[0.62, -0.46], [0.7, -0.5], [0.86, -0.49], [0.95, -0.43], [0.99, -0.33], [1, -0.18], [1, 0.18], [0.99, 0.33], [0.95, 0.43], [0.86, 0.49], [0.7, 0.5], [0.62, 0.46]]);
  const rim: THREE.BufferGeometry[] = [prof([[0.52, -0.4], [0.6, -0.42], [0.64, -0.47], [0.62, -0.44], [0.56, -0.3], [0.52, 0], [0.56, 0.3], [0.62, 0.44], [0.64, 0.47], [0.6, 0.42], [0.52, 0.4]])];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 10; i++) rim.push(new THREE.BoxGeometry(0.06, 0.5, 0.075).translate(0, 0.33, 0).rotateX((i / 10) * Math.PI * 2).translate(s * 0.3, 0, 0));
    rim.push(new THREE.CylinderGeometry(0.13, 0.15, 0.12, 18).rotateZ(Math.PI / 2).translate(s * 0.32, 0, 0));
  }
  const ring = mergeGeometries([-1, 1].map((s) => new THREE.TorusGeometry(0.79, 0.012, 6, 48).rotateY(Math.PI / 2).translate(s * 0.497, 0, 0).toNonIndexed()));
  wheelShapes = { tyre, rim: mergeGeometries(rim.map((g) => (g.index ? g.toNonIndexed() : g))), ring, dark: new THREE.CylinderGeometry(0.5, 0.5, 0.5, 24).rotateZ(Math.PI / 2) };
}

let weave: THREE.CanvasTexture | null = null;
const carbonTex = () =>
  (weave ??= (() => {
    const t = canvasTex(64, 64, (c) => {
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          c.fillStyle = (x + y) % 4 < 2 ? "#3a3c40" : "#17181a";
          c.fillRect(x * 8, y * 8, 8, 8);
        }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(8, 8);
    return t;
  })());

const plates = new Map<number, THREE.MeshStandardMaterial>();
function numberPlate(id: number) {
  let m = plates.get(id);
  if (!m) {
    const t = canvasTex(256, 256, (c) => {
      c.fillStyle = "#f4f4f0";
      c.beginPath();
      c.arc(128, 128, 122, 0, 7);
      c.fill();
      c.fillStyle = "#101114";
      c.font = "900 150px system-ui, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(String(id + 1), 128, 138);
    });
    m = new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2 });
    plates.set(id, m);
  }
  return m;
}

export function buildKartBody(characterId: number, gold: boolean): THREE.Group {
  if (!shapes) build();
  const { body, accent, trim, metal } = characterById(characterId).kart;
  const g = new THREE.Group();
  const paint = gold
    ? new THREE.MeshPhysicalMaterial({ color: 0xffb52e, metalness: 1, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.03 })
    : new THREE.MeshPhysicalMaterial({ color: body, metalness: metal ? 0.6 : 0.15, roughness: metal ? 0.32 : 0.45, clearcoat: 1, clearcoatRoughness: 0.04 });
  const suit = new THREE.MeshPhysicalMaterial({ color: trim, roughness: 0.82, sheen: 0.35, sheenRoughness: 0.5, sheenColor: new THREE.Color(trim) });
  const mats: Record<Slot, THREE.Material> = {
    paint,
    accent: new THREE.MeshPhysicalMaterial({ color: accent, roughness: 0.4, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06 }),
    carbon: plain(0x9a9a9a, 0.38, 0.25, {}),
    metal: plain(0xc4c7ca, 0.28, 1),
    dark: plain(0x0c0d0f, 0.65),
    suit,
    suitTrim: plain(accent, 0.75),
    glove: plain(0x15161a, 0.8),
    tail: plain(0xff1810, 0.3, 0, { emissive: 0xff1408, emissiveIntensity: 2.2 }),
  };
  const carbon = mats.carbon as THREE.MeshStandardMaterial;
  carbon.map = carbonTex();
  for (const [k, geo] of shapes!) {
    const m = new THREE.Mesh(geo, mats[k]);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  // race number on the nose and on the back of the cowl
  const plate = numberPlate(characterId);
  const nose = new THREE.Mesh(new THREE.CircleGeometry(0.14, 28), plate);
  nose.position.set(0, 0.632, 0.86);
  nose.rotation.set(-Math.PI / 2 + 0.4, 0, Math.PI, "XYZ");
  const back = new THREE.Mesh(new THREE.CircleGeometry(0.13, 28), plate);
  back.position.set(0, 1.0, -1.45);
  back.rotation.y = Math.PI;
  g.add(nose, back);

  const wheels: { steer: THREE.Group; spin: THREE.Group; r: number; front: boolean }[] = [];
  const rubber = plain(0x141414, 0.82);
  const rimMat = plain(gold ? 0xffc85a : 0xb9bdc2, 0.25, 1);
  const ringMat = plain(accent, 0.6);
  for (const [x, z, r, w] of [[-0.98, 0.95, 0.4, 0.36], [0.98, 0.95, 0.4, 0.36], [-0.98, -0.92, 0.48, 0.5], [0.98, -0.92, 0.48, 0.5]] as const) {
    const steer = new THREE.Group();
    steer.position.set(x, r, z);
    const spin = new THREE.Group();
    for (const [geo, m] of [[wheelShapes!.tyre, rubber], [wheelShapes!.rim, rimMat], [wheelShapes!.ring, ringMat], [wheelShapes!.dark, mats.dark]] as const) {
      const o = new THREE.Mesh(geo, m);
      o.scale.set(geo === wheelShapes!.dark ? w * 0.6 : w, r, r);
      o.castShadow = o.receiveShadow = true;
      spin.add(o);
    }
    steer.add(spin);
    g.add(steer);
    wheels.push({ steer, spin, r, front: z > 0 });
  }
  g.userData.wheels = wheels;
  return g;
}

/** Spins and steers the wheels and leans the body, all derived from how the kart moved since the last frame. */
export function animateKart(kart: THREE.Group, dt: number) {
  const body = kart.userData.body as THREE.Group | undefined;
  if (!body || dt <= 0) return;
  const st = (kart.userData.motion ??= { x: kart.position.x, z: kart.position.z, h: kart.rotation.y, v: 0, steer: 0, acc: 0, roll: 0 }) as { x: number; z: number; h: number; v: number; steer: number; acc: number; roll: number };
  const dx = kart.position.x - st.x;
  const dz = kart.position.z - st.z;
  const dh = Math.atan2(Math.sin(kart.rotation.y - st.h), Math.cos(kart.rotation.y - st.h));
  Object.assign(st, { x: kart.position.x, z: kart.position.z, h: kart.rotation.y });
  if (Math.hypot(dx, dz) > 12) return; // teleported
  const v = (dx * Math.sin(kart.rotation.y) + dz * Math.cos(kart.rotation.y)) / dt;
  const k = 1 - Math.exp(-10 * dt);
  st.acc += (Math.max(-60, Math.min(60, (v - st.v) / dt)) - st.acc) * (1 - Math.exp(-3 * dt));
  st.v += (v - st.v) * k;
  st.steer += (Math.max(-0.45, Math.min(0.45, (dh / dt) * 0.22 * Math.sign(v || 1))) - st.steer) * k;
  for (const w of body.userData.wheels as { steer: THREE.Group; spin: THREE.Group; r: number; front: boolean }[]) {
    w.spin.rotation.x += (v * dt) / w.r;
    if (w.front) w.steer.rotation.y = st.steer;
  }
  // the body settles into a lean; steering itself can flip from one frame to the next
  st.roll += (st.steer * Math.min(1, Math.abs(st.v) / 25) * 0.07 - st.roll) * (1 - Math.exp(-5 * dt));
  body.rotation.z = st.roll;
  body.rotation.x = -st.acc * 0.0007;
}
export const kartSpeed = (kart: THREE.Group) => (kart.userData.motion?.v as number | undefined) ?? 0;
export const kartSteer = (kart: THREE.Group) => (kart.userData.motion?.steer as number | undefined) ?? 0;
