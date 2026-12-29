import * as THREE from "three";
import type { Steps } from "./loading";
import { trackPoint, type Track, type TrackScenery } from "@kart/shared";
import { bake, bx, canvasTex, cone, cyl, dome, group, hash, plain, scan, tex } from "./materials";
import { quality } from "./gfx";
import { Forest, type TreeKind, type TreeSpot } from "./vegetation";
import { groundUniforms } from "./circuit";

/**
 * City scenery: landmarks, a river with a bridge, city blocks, trees and lamps. Purely visual and built only from the
 * track's own points, so every peer sees the same scene without any extra data on the wire.
 * Landmarks are modelled with their base centred on the origin and their front facing +z.
 */
const marble = () => scan("plaster", 6, 0xfff6ea, {}, 1.9);
const lime = () => scan("ashlar", 5, 0xfff2dc);
const paleStone = () => scan("ashlar", 7, 0xfffaf0, {}, 1.35);
const rubble = () => scan("stone", 5, 0xffeedd);
const concrete = () => scan("concrete", 6, 0xf4f0e8, {}, 1.5);
const roofRed = () => scan("tiles", 3.2, 0xffd9c8);
const copper = () => scan("plaster", 5, 0x8fc0ae);
const lead = () => scan("plaster", 5, 0x9aaaa8, { roughness: 0.7, metalness: 0.2 }, 1.3);
const gilt = () => plain(0xf0b93a, 0.22, 1);
const bronze = () => plain(0xb8863a, 0.35, 1);
const shade = () => plain(0x14161a, 0.9);
const glass = () => plain(0x1c2830, 0.08, 0.6);
const earth = () => scan("meadow", 6, 0x9fb070);

const cross = (h: number, m: THREE.Material, x: number, y: number, z = 0) => group(bx(h * 0.09, h, h * 0.09, m, x, y, z), bx(h * 0.55, h * 0.09, h * 0.09, m, x, y + h * 0.62, z));

/** Row(s) of windows on a wall facing +z at depth z: recessed-looking glass, stone surround, sill, optional round arch. */
function windows(w: number, y0: number, z: number, cols: number, rows: number, ww: number, wh: number, dy: number, trim: THREE.Material, arch = false): THREE.Group {
  const g = new THREE.Group();
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = cols === 1 ? 0 : -w / 2 + ww + (c * (w - 2 * ww)) / (cols - 1);
      const y = y0 + r * dy;
      const f = ww * 0.14;
      g.add(bx(ww, wh, 0.08, glass(), x, y, z), bx(ww + 3 * f, f * 1.4, 0.45, trim, x, y - f * 1.4, z), bx(f, wh, 0.3, trim, x - ww / 2 - f / 2, y, z), bx(f, wh, 0.3, trim, x + ww / 2 + f / 2, y, z), bx(f * 0.5, wh, 0.14, trim, x, y, z));
      if (arch) {
        const pane = new THREE.Mesh(new THREE.CircleGeometry(ww / 2, 16, 0, Math.PI), glass());
        pane.position.set(x, y + wh, z + 0.05);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(ww / 2 + f / 2, f * 0.7, 6, 14, Math.PI), trim);
        rim.position.set(x, y + wh, z + 0.05);
        g.add(pane, rim);
      } else g.add(bx(ww + 2 * f, f, 0.4, trim, x, y + wh, z));
    }
  return g;
}
const turned = (o: THREE.Object3D, ry: number, x = 0, z = 0) => {
  o.rotation.y = ry;
  o.position.x += x;
  o.position.z += z;
  return o;
};
const around = (f: () => THREE.Object3D) => [0, 1, 2, 3].map((i) => turned(f(), (i * Math.PI) / 2));
/** Crenellations along x. */
const merlons = (w: number, y: number, d: number, m: THREE.Material, step = 2.2) => {
  const g = new THREE.Group();
  for (let x = -w / 2 + step / 4; x <= w / 2; x += step) g.add(bx(step * 0.55, 1.5, d, m, x, y));
  return g;
};

// ------------------------------------------------------------------ Belgrade
/** Temple of Saint Sava: white marble, big central dome on a windowed drum, four small domes, gilded crosses. */
function templeOfSaintSava() {
  const w = marble();
  const t = scan("plaster", 6, 0xf0e8d8, {}, 1.5);
  const g = group(bx(30, 16, 30, w), bx(36, 1.2, 36, t), ...around(() => group(bx(14, 13, 4, w, 0, 0, 15.5), bx(15, 0.9, 5, t, 0, 13, 15.5), windows(13, 3, 17.55, 3, 1, 2.4, 6, 0, t, true), windows(8, 2, 15.05, 1, 1, 0.1, 0.1, 0, t), bx(30.8, 0.9, 1, t, 0, 15.4, 14.9), bx(30.6, 0.5, 0.8, t, 0, 8, 14.9))));
  for (const s of [-1, 1]) g.add(...around(() => { const q = windows(4, 9.6, 15.05, 2, 1, 1.2, 3.4, 0, t, true); q.position.x = s * 11; return group(q); }));
  for (const [i, r] of [[0, 0], [1, Math.PI / 2], [2, Math.PI], [3, -Math.PI / 2]] as const) {
    void i;
    const half = dome(7, lead(), 0, 14, 0, 0.75);
    g.add(turned(group(half), r).translateZ(13));
  }
  g.add(cyl(11, 11.4, 9, w, 0, 16, 0, 48), cyl(11.7, 11.7, 0.8, t, 0, 24.6, 0, 48), dome(11.6, lead(), 0, 25.4, 0, 0.95), cyl(1, 1.4, 1.6, gilt(), 0, 36.2, 0), cross(8.5, gilt(), 0, 37.6));
  for (let i = 0; i < 20; i++) g.add(turned(windows(1, 18, 11.1, 1, 1, 1.5, 4, 0, t, true), (i / 20) * Math.PI * 2));
  for (const [x, z] of [[-12.5, -12.5], [12.5, -12.5], [-12.5, 12.5], [12.5, 12.5]] as const) g.add(cyl(3.2, 3.2, 8, w, x, 16, z), cyl(3.5, 3.5, 0.5, t, x, 23.6, z), dome(3.5, lead(), x, 24, z), cross(3.2, gilt(), x, 27.4, z));
  return g;
}
/** Kalemegdan fortress: stone curtain wall, two round towers, a gate. */
function kalemegdan() {
  const s = rubble();
  const g = group(bx(64, 9, 5, s), merlons(60, 9, 5, s), bx(11, 14, 8, scan("ashlar", 5)), merlons(11, 14, 8, scan("ashlar", 5), 2));
  for (const x of [-32, 32]) g.add(cyl(5, 6, 16, s, x), cyl(5.7, 5.7, 1.2, s, x, 15), cone(6.4, 6.5, roofRed(), x, 16.2), ...[0, 1, 2].map((k) => bx(0.7, 2, 0.4, shade(), x + (k - 1) * 2.4, 9, 5.1 - Math.abs(k - 1) * 0.6)));
  g.add(bx(4.6, 6, 0.3, shade(), 0, 0, 4), new THREE.Mesh(new THREE.CircleGeometry(2.3, 20, 0, Math.PI).translate(0, 6, 4.16), shade()), new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.35, 8, 20, Math.PI).translate(0, 6, 4.1), paleStone()));
  for (let i = 0; i < 6; i++) g.add(bx(2, 9, 1.6, s, -26 + i * 10.4, 0, 3));
  g.add(bx(84, 2, 14, earth(), 0, -1, 2));
  return g;
}
/** Glass tower with a twisting set-back crown. */
function waterfrontTower() {
  const skin = facade("glass");
  const g = new THREE.Group();
  const tower = (w: number, h: number, y: number, r: number) => {
    const m = bx(w, h, w, skin, 0, y);
    m.rotation.y = r;
    return m;
  };
  for (let i = 0; i < 8; i++) g.add(tower(13 - i * 0.22, 11, i * 11, i * 0.05), turned(group(bx(13.3 - i * 0.22, 0.5, 13.3 - i * 0.22, plain(0xd8dcde, 0.4, 0.5), 0, i * 11 + 10.7)), i * 0.05));
  g.add(turned(group(bx(8, 9, 8, skin, 0, 88)), 0.4), cyl(0.12, 0.35, 16, plain(0xd0d4d8, 0.3, 1), 0, 97));
  return g;
}

// ------------------------------------------------------------------ Budapest
/** Hungarian Parliament: long neo-gothic hall, ribbed central dome, rows of pinnacles. */
function parliament() {
  const w = lime();
  const t = paleStone();
  const roof = scan("tiles", 4, 0x9a5a48);
  const pin = (x: number, y: number, z: number, h = 7) => group(bx(1, h * 0.4, 1, t, x, y, z), cone(0.75, h * 0.6, t, x, y + h * 0.4, z, 4));
  const g = group(bx(84, 13, 18, w), bx(84.8, 0.8, 18.8, t, 0, 12.6));
  const gable = new THREE.Shape([new THREE.Vector2(-8, 0), new THREE.Vector2(8, 0), new THREE.Vector2(0, 9)]);
  const rg = new THREE.ExtrudeGeometry(gable, { depth: 82, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-41, 13, 0);
  const ruv = rg.attributes.uv!;
  for (let i = 0; i < ruv.count; i++) ruv.setXY(i, ruv.getX(i) / 4, ruv.getY(i) / 4);
  g.add(new THREE.Mesh(rg, roof));
  for (const z of [1, -1]) {
    const f = group(windows(80, 1.6, 9.05, 21, 1, 1.7, 3.2, 0, t, true), windows(80, 7.4, 9.05, 21, 1, 1.5, 3, 0, t, true));
    for (let x = -40; x <= 40; x += 4) f.add(bx(0.6, 13.4, 0.7, t, x, 0, 9.2), pin(x, 13.4, 9.1, 4.5));
    g.add(turned(f, z > 0 ? 0 : Math.PI));
  }
  for (const x of [-36, 36, -13, 13]) {
    const h = Math.abs(x) > 20 ? 20 : 26;
    g.add(bx(9, h, 21, w, x), windows(8, 3, 10.55, 3, Math.floor(h / 6), 1.4, 3.2, 5.6, t, true).translateX(x), cone(6.2, 15, copper(), x, h, 6, 4), cone(6.2, 15, copper(), x, h, -6, 4));
    for (const sx of [-4.2, 4.2]) for (const z of [-10, 10]) g.add(pin(x + sx, h, z, 8));
  }
  g.add(cyl(9, 9, 17, w, 0, 13, 0, 16), cyl(9.6, 9.6, 0.8, t, 0, 30, 0, 16), dome(9.2, scan("tiles", 4, 0x8a4438), 0, 30.8, 0, 1.25), cyl(1.6, 2, 4, t, 0, 41.8, 0, 8), cone(1.7, 13, gilt(), 0, 45.8, 0, 8));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    g.add(pin(Math.sin(a) * 9.8, 26, Math.cos(a) * 9.8, 11), turned(windows(1, 19, 9, 1, 1, 1.5, 6.5, 0, t, true), a + Math.PI / 16));
  }
  return g;
}
/** Fisherman's Bastion: white terraced arcade with conical stone towers. */
function fishermansBastion() {
  const w = paleStone();
  const t = scan("plaster", 6);
  const g = group(bx(48, 6, 8, w), bx(36, 5, 6, w, 0, 6, -1), windows(44, 1, 4.05, 11, 1, 2.2, 2.6, 0, t, true), windows(33, 7, 2.05, 9, 1, 1.8, 2.2, 0, t, true), bx(49, 0.5, 8.8, t, 0, 5.8), bx(37, 0.5, 6.8, t, 0, 10.8, -1), merlons(47, 6.3, 0.8, t, 1.6).translateZ(3.9));
  const tower = (x: number, z: number, r: number, h: number) => {
    g.add(cyl(r, r * 1.08, h, w, x, 0, z, 20), cyl(r * 1.16, r * 1.16, 0.7, t, x, h - 0.4, z, 20), cone(r * 1.2, r * 2.6, scan("ashlar", 3, 0xd8d8cc), x, h + 0.3, z, 20), cyl(0.12, 0.25, 1.6, t, x, h + r * 2.6, z));
    for (let i = 0; i < 7; i++) g.add(turned(windows(1, h - 4.4, r + 0.02, 1, 1, 1.1, 2, 0, t, true), (i / 7) * 6.283, x, z));
  };
  for (const x of [-21, -8, 8, 21]) tower(x, 0, 3.6, 12);
  tower(0, -4, 5, 19);
  return g;
}
/** Matthias-style church: gothic tower with an openwork stone spire and a patterned roof. */
function churchSpire() {
  const w = lime();
  const t = paleStone();
  const g = group(bx(9, 32, 9, w), bx(9.8, 0.7, 9.8, t, 0, 11), bx(9.8, 0.7, 9.8, t, 0, 22), cone(5.4, 28, t, 0, 32, 0, 8), cross(3, gilt(), 0, 59.5), bx(12, 13, 24, w, 0, 0, -16));
  g.add(...around(() => group(windows(6, 13, 4.55, 2, 1, 1.5, 6, 0, t, true), windows(6, 24, 4.55, 2, 1, 1.6, 5, 0, t, true))), bx(3.4, 6, 0.3, shade(), 0, 0, 4.6));
  for (const [x, z] of [[-4.5, -4.5], [4.5, -4.5], [-4.5, 4.5], [4.5, 4.5]] as const) g.add(bx(1.5, 34, 1.5, t, x, 0, z), cone(1.3, 8, t, x, 34, z, 4));
  const rg = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-7, 0), new THREE.Vector2(7, 0), new THREE.Vector2(0, 9)]), { depth: 24, bevelEnabled: false }).translate(0, 13, -28);
  const uv = rg.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 4, uv.getY(i) / 4);
  g.add(new THREE.Mesh(rg, roofRed()));
  return g;
}

// ------------------------------------------------------------------ Skopje
/** Millennium Cross on Vodno: a steel lattice cross, lit, on a wooded hill. */
function millenniumCross() {
  const hill = new THREE.Mesh(new THREE.ConeGeometry(70, 50, 48, 16), scan("meadow", 1, 0x6f9058));
  const p = hill.geometry.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const t = (y + 25) / 50;
    p.setXYZ(i, x * (1 + 0.1 * Math.sin(z * 0.11)), 50 * t ** 1.7 - 25 + 3 * Math.sin(x * 0.13) * Math.cos(z * 0.1) * (1 - t) * Math.min(1, t * 4), z * (1 + 0.1 * Math.cos(x * 0.1)));
  }
  hill.geometry.computeVertexNormals();
  hill.position.y = 24;
  const uv = hill.geometry.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 60, uv.getY(i) * 12);
  const lit = plain(0xf4f6ff, 0.5, 0.2, { emissive: 0xdfe8ff, emissiveIntensity: 1.6 });
  const g = group(hill, bx(8, 4, 8, concrete(), 0, 46));
  const truss = (len: number, horizontal: boolean, y: number) => {
    const n = Math.round(len / 3);
    const w = 1.6;
    const t = new THREE.Group();
    for (const [a, b] of [[-w, -w], [w, -w], [-w, w], [w, w]] as const) t.add(bx(0.32, len, 0.32, lit, a, 0, b));
    for (let i = 0; i < n; i++)
      for (const s of [-1, 1]) {
        const d = bx(0.18, Math.hypot(3, 2 * w), 0.18, lit, 0, 0, s * w);
        d.position.y = (i + 0.5) * (len / n);
        d.rotation.z = (i % 2 ? 1 : -1) * Math.atan2(2 * w, 3);
        t.add(d);
      }
    if (horizontal) {
      t.rotation.z = Math.PI / 2;
      t.position.set(len / 2, y, 0);
    } else t.position.y = y;
    return t;
  };
  g.add(truss(42, false, 49), truss(24, true, 77));
  return g;
}
/** Warrior on a Horse: bronze rider on a tall marble column in a lit fountain pool. */
function warriorOnHorse() {
  const b = bronze();
  const w = marble();
  const lit = plain(0xffffff, 0.5, 0, { emissive: 0xffd9a0, emissiveIntensity: 1.6 });
  const water = plain(0x184a66, 0.04, 0.2, { emissive: 0x0f5f88, emissiveIntensity: 0.6 });
  const g = group(cyl(16.5, 17, 1.1, w, 0, 0, 0, 56), cyl(15.6, 15.6, 0.2, water, 0, 1.0, 0, 56), cyl(5.5, 6.4, 3, w, 0, 1, 0, 32), cyl(3.2, 3.6, 19, w, 0, 4, 0, 32), cyl(3.7, 3.7, 0.6, b, 0, 10, 0, 32), cyl(3.7, 3.7, 0.6, b, 0, 16, 0, 32), cyl(5, 3.6, 2, w, 0, 22.5, 0, 32), bx(8.5, 1.4, 11, w, 0, 24.4));
  for (let i = 0; i < 16; i++) g.add(cyl(0.16, 0.16, 0.5, lit, Math.cos((i * Math.PI) / 8) * 14.6, 1.1, Math.sin((i * Math.PI) / 8) * 14.6, 8));
  const limbTo = (a: number[], c: number[], r0: number, r1: number) => {
    const va = new THREE.Vector3(...(a as [number, number, number]));
    const vb = new THREE.Vector3(...(c as [number, number, number]));
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(1, va.distanceTo(vb), 6, 14), b);
    m.scale.set((r0 + r1) / 2, 1, (r0 + r1) / 2);
    m.position.copy(va).add(vb).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.sub(va).normalize());
    return m;
  };
  const blob = (r: number, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), b);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    return m;
  };
  // rearing horse: hind legs planted, chest and forelegs up
  const h = group(blob(1.7, 0, 4.2, -1.4, 0.95, 1, 1.15), blob(1.6, 0, 6, 1.1, 0.9, 1.05, 1.2), blob(1.55, 0, 5.1, -0.1, 0.88, 0.95, 1.4), limbTo([0, 6.6, 1.9], [0, 9, 3.2], 0.85, 0.6), limbTo([0, 9.2, 3.1], [0, 8.6, 4.8], 0.5, 0.36));
  for (const s of [-0.8, 0.8]) h.add(limbTo([s, 3.8, -1.8], [s, 1.9, -1.1], 0.6, 0.4), limbTo([s, 1.9, -1.1], [s, 0.2, -2], 0.32, 0.24), limbTo([s, 5.9, 2], [s, 5.9, 3.8], 0.42, 0.3), limbTo([s, 5.9, 3.8], [s, 4.4, 4.2 + s * 0.3], 0.26, 0.2), limbTo([s * 0.4, 9.9, 3], [s * 0.45, 10.5, 2.9], 0.14, 0.08));
  h.add(limbTo([0, 4.4, -2.9], [0, 2.4, -4], 0.35, 0.2));
  h.add(limbTo([0, 6.6, -0.1], [0, 8.8, 0.1], 0.72, 0.8), blob(0.55, 0, 10.3, 0.2, 0.9, 1.1, 1), limbTo([0.7, 8.7, 0.1], [1.5, 10, 0.2], 0.26, 0.2), limbTo([1.5, 10, 0.2], [1.6, 11.6, 0.4], 0.2, 0.16), bx(0.12, 3.4, 0.26, b, 1.62, 11.6, 0.4));
  for (const s of [-1.1, 1.1]) h.add(limbTo([s * 0.6, 6.6, 0], [s * 1.35, 5.2, 0.7], 0.4, 0.3), limbTo([s * 1.35, 5.2, 0.7], [s * 1.3, 3.8, 0.3], 0.26, 0.2));
  h.position.y = 25.6;
  g.add(h);
  return g;
}
/** Porta Macedonia: triumphal arch with relief panels. */
function portaMacedonia() {
  const w = marble();
  const t = paleStone();
  const g = group(bx(9, 24, 10, w, -11), bx(9, 24, 10, w, 11), bx(31, 9, 10, w, 0, 24), bx(33, 1, 12, t, 0, 32.6), bx(33, 0.9, 12, t, 0, 23.6), bx(24, 3, 8, w, 0, 33.6));
  const spandrel = new THREE.Shape();
  spandrel.moveTo(-6.5, 0).lineTo(-6.5, 7).lineTo(6.5, 7).lineTo(6.5, 0).absarc(0, 0, 6.4, 0, Math.PI, false);
  g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(spandrel, { depth: 9.8, bevelEnabled: false }).translate(0, 17, -4.9), plain(0xe8e2d4, 0.8)));
  for (const s of [1, -1]) {
    const f = new THREE.Group();
    for (const x of [-15, -7, 7, 15]) f.add(cyl(0.7, 0.8, 21, w, x, 1.4, 5.7), bx(2, 1.4, 1.8, t, x, 0, 5.7), bx(2, 1, 1.8, t, x, 22.4, 5.7));
    for (const x of [-11, 11]) for (const y of [4, 10.5, 17]) f.add(bx(4.6, 4.6, 0.4, t, x, y, 5));
    f.add(new THREE.Mesh(new THREE.TorusGeometry(6.6, 0.5, 8, 32, Math.PI).translate(0, 17, 5.1), t));
    g.add(turned(f, s > 0 ? 0 : Math.PI));
  }
  return g;
}

// ------------------------------------------------------------------ Niš
/** Niš Fortress (Ottoman, 18th c.): thick stone curtain wall, round bastions and the tall Stambol gate. */
function nisFortress() {
  const s = rubble();
  const a = scan("ashlar", 5, 0xf4e4cc);
  const g = group(bx(72, 10, 6, s), merlons(66, 10, 6, s), bx(15, 21, 12, a), bx(15.8, 1, 12.8, paleStone(), 0, 21), merlons(15, 22, 12.6, a, 2), cone(6.4, 5, roofRed(), 0, 22.4, 0, 4));
  // pointed gate arch with a pale surround
  const arch = (r: number, h: number) => {
    const sh = new THREE.Shape();
    sh.moveTo(-r, 0).lineTo(-r, h).quadraticCurveTo(-r * 0.8, h + r * 0.95, 0, h + r * 1.45).quadraticCurveTo(r * 0.8, h + r * 0.95, r, h).lineTo(r, 0);
    return new THREE.ExtrudeGeometry(sh, { depth: 0.4, bevelEnabled: false });
  };
  g.add(new THREE.Mesh(arch(4.2, 7.5).translate(0, 0, 5.8), plain(0xcfc3a8, 0.85)), new THREE.Mesh(arch(3, 6.5).translate(0, 0, 5.95), shade()), bx(4, 1.6, 0.3, plain(0xe4dcc8, 0.8), 0, 15.4, 6));
  for (const x of [-37, 37]) {
    g.add(cyl(6.5, 7.4, 15, s, x, 0, 0, 36), cyl(6.9, 6.9, 0.8, a, x, 14.4, 0, 36));
    for (let i = 0; i < 12; i++) g.add(turned(group(bx(2, 1.7, 1, s, 0, 15.2, 5.9)), (i / 12) * 6.283, x));
  }
  g.add(bx(6, 9, 34, s, -34, 0, -20), bx(6, 9, 34, s, 34, 0, -20), bx(90, 2, 16, earth(), 0, -1, 3));
  return g;
}

/** Bubanj Memorial "Three Fists" (Bubanjski heroji): three board-marked concrete forearms ending in raised fists. */
function bubanjMemorial() {
  const c = concrete();
  const mound = dome(26, earth(), 0, -4, 0, 0.36);
  const g = group(mound, bx(36, 1.4, 13, scan("concrete", 4), 0, 4.6));
  const fist = (x: number, z: number, h: number, lean: number, w: number) => {
    const f = new THREE.Group();
    f.add(cyl(w * 0.62, w * 0.92, h, c, 0, 0, 0, 8), cyl(w * 0.78, w * 0.62, w * 0.35, c, 0, h, 0, 8));
    const palm = bx(w * 1.35, w * 1.05, w * 1.05, c, 0, h + w * 0.3, -w * 0.05);
    f.add(palm);
    // four curled fingers and a thumb across them
    for (let i = 0; i < 4; i++) f.add(bx(w * 0.32, w * 0.62, w * 0.5, c, (i - 1.5) * w * 0.345, h + w * 0.72, w * 0.42), bx(w * 0.32, w * 0.34, w * 0.9, c, (i - 1.5) * w * 0.345, h + w * 1.3, w * 0.05));
    const th = bx(w * 0.95, w * 0.3, w * 0.34, c, w * 0.12, h + w * 0.42, w * 0.68);
    th.rotation.z = 0.28;
    f.add(th);
    f.position.set(x, 5.4, z);
    f.rotation.z = lean;
    return f;
  };
  g.add(fist(-11, 0, 22, 0.09, 4.2), fist(0, 1, 32, 0, 5), fist(11, 0, 26, -0.09, 4.4));
  return g;
}

/** Skull Tower (Ćele kula): small rubble tower set with rows of skulls, sheltered by a chapel roof on pillars. */
function celeKula() {
  const w = scan("plaster", 5, 0xf4ecd8, {}, 1.7);
  const t = paleStone();
  const g = group(bx(18, 0.9, 18, t), bx(15.4, 0.4, 15.4, t, 0, 0.9));
  const tower = group(bx(7, 7.5, 7, scan("stone", 3), 0, 1), bx(7.5, 0.5, 7.5, t, 0, 8.5));
  const bone = plain(0xd8ccb0, 0.85);
  const skullGeo = new THREE.SphereGeometry(0.34, 12, 10).scale(0.9, 1.05, 0.9);
  const jaw = new THREE.BoxGeometry(0.34, 0.2, 0.34);
  const eyeGeo = new THREE.SphereGeometry(0.09, 6, 5);
  for (let row = 0; row < 7; row++)
    for (let i = 0; i < 6; i++)
      for (let k = 0; k < 4; k++) {
        if (hash(row * 31 + i * 7 + k) < 0.25) continue; // many sockets are empty today
        const sk = new THREE.Group();
        const head = new THREE.Mesh(skullGeo, bone);
        const j = new THREE.Mesh(jaw, bone);
        j.position.set(0, -0.3, 0.1);
        sk.add(head, j);
        for (const ex of [-0.12, 0.12]) {
          const e = new THREE.Mesh(eyeGeo, shade());
          e.position.set(ex, -0.03, 0.27);
          sk.add(e);
        }
        sk.position.set((i - 2.5) * 1.0, 1.7 + row * 1.0, 3.48);
        tower.add(turned(group(sk), (k * Math.PI) / 2));
      }
  g.add(tower);
  for (const [x, z] of [[-6.6, -6.6], [6.6, -6.6], [-6.6, 6.6], [6.6, 6.6]] as const) g.add(bx(1.5, 12, 1.5, w, x, 1, z), bx(2, 0.6, 2, t, x, 12.4, z));
  g.add(bx(16, 1.4, 16, w, 0, 13), bx(16.8, 0.4, 16.8, t, 0, 14.4));
  const roof = cone(12.4, 6, roofRed(), 0, 14.8, 0, 4);
  roof.rotation.y = Math.PI / 4;
  g.add(roof, cross(4, gilt(), 0, 20.4));
  return g;
}

// ------------------------------------------------------------------ city blocks
let nightCity = false;
const facades = new Map<string, THREE.MeshStandardMaterial>();
/** One storey-and-bay grid of windows as colour, roughness and (at night) lit windows. A tile is 4 bays by 4 storeys. */
function facade(kind: "glass" | number): THREE.MeshStandardMaterial {
  const key = `${kind}|${nightCity}`;
  let m = facades.get(key);
  if (m) return m;
  const S = 512;
  const isGlass = kind === "glass";
  const wall = isGlass ? "#8fa3ad" : `#${kind.toString(16).padStart(6, "0")}`;
  const seed = isGlass ? 5 : kind % 97;
  const layer = (what: "c" | "r" | "e") => (c: CanvasRenderingContext2D) => {
    c.fillStyle = what === "c" ? wall : what === "r" ? "#00e000" : "#000";
    c.fillRect(0, 0, S, S);
    if (what === "c" && !isGlass)
      for (let i = 0; i < 700; i++) {
        c.fillStyle = `rgba(${hash(i) < 0.5 ? "0,0,0" : "255,255,255"},.035)`;
        c.fillRect(hash(i + 1) * S, hash(i + 2) * S, 4 + hash(i + 3) * 50, 4 + hash(i + 4) * 60);
      }
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const [px, py] = [x * 128, y * 128];
        const r = hash(seed + x * 5 + y * 17);
        const [wx, wy, ww, wh] = isGlass ? [px + 3, py + 4, 122, 104] : [px + 38, py + 24, 52, 78];
        if (what === "c") {
          if (!isGlass) {
            c.fillStyle = "rgba(255,255,255,.5)";
            c.fillRect(wx - 8, wy - 8, ww + 16, wh + 14);
            c.fillStyle = "rgba(0,0,0,.35)";
            c.fillRect(wx - 10, wy + wh + 6, ww + 20, 4);
          }
          const gr = c.createLinearGradient(0, wy, 0, wy + wh);
          gr.addColorStop(0, isGlass ? "#2c4656" : "#10161b");
          gr.addColorStop(1, isGlass ? "#3d5b6c" : "#27323a");
          c.fillStyle = gr;
          c.fillRect(wx, wy, ww, wh);
          if (!isGlass) {
            c.fillStyle = `rgba(235,228,212,${0.25 + r * 0.6})`; // curtains
            if (r > 0.4) c.fillRect(wx, wy, ww * (0.2 + r * 0.2), wh);
            c.fillStyle = "#e9e6de";
            c.fillRect(wx + ww / 2 - 2, wy, 4, wh);
            c.fillRect(wx, wy + wh * 0.32, ww, 4);
          }
        } else if (what === "r") {
          c.fillStyle = isGlass ? "#001060" : "#001800";
          c.fillRect(wx, wy, ww, wh);
        } else if (hash(seed + x * 9 + y * 23) > 0.45) {
          c.fillStyle = r > 0.7 ? "#cfe0ff" : "#ffc574";
          c.globalAlpha = 0.35 + 0.65 * r;
          c.fillRect(wx, wy, ww, wh);
          c.globalAlpha = 1;
        }
      }
      if (what === "c" && !isGlass) {
        c.fillStyle = "rgba(0,0,0,.18)";
        c.fillRect(0, y * 128 + 122, S, 3);
        c.fillStyle = "rgba(255,255,255,.25)";
        c.fillRect(0, y * 128 + 118, S, 4);
      }
    }
  };
  const mk = (w: "c" | "r" | "e") => {
    const t = canvasTex(S, S, layer(w), w !== "r");
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  m = new THREE.MeshStandardMaterial({ map: mk("c"), roughnessMap: mk("r"), roughness: 1, metalness: isGlass ? 0.55 : 0 });
  if (nightCity) {
    m.emissiveMap = mk("e");
    m.emissive.setHex(0xffffff);
    m.emissiveIntensity = 0.9;
  }
  m.userData.size = 13; // 4 storeys of 3.25 m
  facades.set(key, m);
  return m;
}

const WALLS = [0xd9c39a, 0xcfa98a, 0xe0d8c4, 0xb9b8ae, 0xd8b48c, 0xc4cbb8, 0xc98f74];
/** A row house: whole storeys and bays, cornice, tiled hip roof or flat roof with a parapet. */
function townhouse(i: number): THREE.Group {
  const bays = 4 + Math.floor(hash(i) * 5);
  const floors = 3 + Math.floor(hash(i + 7) * 4);
  const [w, h, d] = [bays * 3.25, floors * 3.25, 11];
  const box = bx(w, h, d, facade(WALLS[i % WALLS.length]!), 0, 0.8);
  const uv = box.geometry.attributes.uv!;
  // start every face at a window bay
  const p = box.geometry.attributes.position!;
  const n = box.geometry.attributes.normal!;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, (Math.abs(n.getX(k)) > 0.5 ? p.getZ(k) + d / 2 : p.getX(k) + w / 2) / 13, (p.getY(k) + h / 2) / 13);
  const trim = scan("plaster", 5, 0xe8e2d4);
  const g = group(box, bx(w + 0.3, 0.8, d + 0.3, scan("stone", 4)), bx(w + 1, 0.6, d + 1, trim, 0, h + 0.6));
  if (hash(i + 3) > 0.3) {
    const H = 3.4;
    const [a, b, c] = [w / 2 + 0.6, d / 2 + 0.6, Math.max(0.5, w / 2 - d / 2)];
    const y = h + 1.2;
    const q = (pts: number[][]) => pts;
    const faces = [q([[-a, y, b], [a, y, b], [c, y + H, 0], [-c, y + H, 0]]), q([[a, y, -b], [-a, y, -b], [-c, y + H, 0], [c, y + H, 0]]), q([[a, y, b], [a, y, -b], [c, y + H, 0]]), q([[-a, y, -b], [-a, y, b], [-c, y + H, 0]])];
    const pos: number[] = [];
    const tuv: number[] = [];
    faces.forEach((f, fi) => {
      for (const t of f.length === 4 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 2]])
        for (const k of t) {
          const v = f[k]!;
          pos.push(...v);
          tuv.push((fi < 2 ? v[0]! : v[2]!) / 3.2, ((v[1]! - y) * 2) / 3.2);
        }
    });
    const rg = new THREE.BufferGeometry();
    rg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    rg.setAttribute("uv", new THREE.Float32BufferAttribute(tuv, 2));
    rg.computeVertexNormals();
    g.add(new THREE.Mesh(rg, roofRed()), bx(0.9, 2.2, 0.9, scan("stone", 3), w * 0.22, h + 2.6, 1.6));
  } else g.add(bx(w + 0.4, 1, 0.3, trim, 0, h + 1.2, d / 2), bx(w + 0.4, 1, 0.3, trim, 0, h + 1.2, -d / 2), bx(3, 2.4, 3, scan("concrete", 4), 1, h + 1.2));
  return g;
}

// ------------------------------------------------------------------ placement
interface Landmark {
  build: () => THREE.Object3D;
  /** Fraction of the lap where it stands. */
  at: number;
  /** Footprint radius, used for clearance. */
  r: number;
  /** +1 inside the loop (left of travel), -1 outside. */
  side?: 1 | -1;
  scale?: number;
}

const SETS: Record<TrackScenery, { landmarks: Landmark[]; tree: TreeKind; bridge: "chain" | "stone" | null; waterColor: number }> = {
  belgrade: {
    landmarks: [
      { build: templeOfSaintSava, at: 0.12, r: 24, side: -1 },
      { build: kalemegdan, at: 0.45, r: 34, side: -1 },
      { build: waterfrontTower, at: 0.72, r: 12, side: -1 },
      { build: waterfrontTower, at: 0.3, r: 12, side: 1, scale: 0.6 },
    ],
    tree: "chestnut",
    waterColor: 0x3d86b8,
    bridge: null,
  },
  budapest: {
    landmarks: [
      { build: parliament, at: 0.08, r: 44, side: -1 },
      { build: fishermansBastion, at: 0.4, r: 28, side: -1 },
      { build: churchSpire, at: 0.46, r: 12, side: -1 },
      { build: churchSpire, at: 0.7, r: 12, side: 1, scale: 0.7 },
    ],
    tree: "autumn",
    waterColor: 0x4a7fa0,
    bridge: "chain",
  },
  nis: {
    landmarks: [
      { build: nisFortress, at: 0.18, r: 42, side: -1 },
      { build: bubanjMemorial, at: 0.52, r: 24, side: -1 },
      { build: celeKula, at: 0.8, r: 12, side: -1 },
    ],
    tree: "chestnut",
    waterColor: 0x4a8a9a,
    bridge: null,
  },
  skopje: {
    landmarks: [
      { build: warriorOnHorse, at: 0.1, r: 20, side: -1 },
      { build: portaMacedonia, at: 0.5, r: 24, side: -1 },
      { build: millenniumCross, at: 0.8, r: 70, side: -1 },
    ],
    tree: "cypress",
    waterColor: 0x1f3f66,
    bridge: "stone",
  },
};

export interface Scenery {
  group: THREE.Group;
  forest: Forest;
}

export function* buildScenery(track: Track, scenery: TrackScenery, night: boolean): Steps<Scenery> {
  nightCity = night;
  const set = SETS[scenery];
  const g = new THREE.Group();
  const n = track.points.length;
  const hw = track.halfWidth;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of track.points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  // river south of the loop, between stone embankments
  const riverNear = minZ - hw - 40;
  const riverWidth = 70;
  const riverFar = riverNear - riverWidth;
  const midX = (minX + maxX) / 2;
  const river = new THREE.Mesh(new THREE.PlaneGeometry(3000, riverWidth), waterMaterial(set.waterColor));
  river.rotation.x = -Math.PI / 2;
  river.position.set(midX, 0.06, (riverNear + riverFar) / 2);
  river.receiveShadow = true;
  g.add(river, bake(group(bx(3000, 1.3, 2.4, rubble(), midX, 0, riverNear), bx(3000, 1.3, 2.4, rubble(), midX, 0, riverFar))));
  if (set.bridge) g.add(bake(buildBridge(set.bridge, midX + 40, riverNear, riverFar, night)));

  const clear = (x: number, z: number, r: number) => {
    if (z - r < riverNear + 6 && z + r > riverFar - 6) return false;
    const lim = hw + r + 4;
    for (const p of track.points) if ((p.x - x) ** 2 + (p.z - z) ** 2 < lim * lim) return false;
    return true;
  };

  const spots: { x: number; z: number; r: number }[] = [];
  const free = (x: number, z: number, r: number) => clear(x, z, r) && spots.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > (s.r + r) ** 2);
  // keep the trackside furniture (see props.ts) clear
  for (const [i, lat, r] of [[6, -(hw + 19), 16], [n - 6, hw + 19, 16], [18, -(hw + 17), 14], [n - 18, hw + 17, 14]] as const) spots.push({ ...trackPoint(track, i, lat), r });

  for (const lm of set.landmarks) {
    yield;
    const side = lm.side ?? -1;
    const sc = lm.scale ?? 1;
    const r = lm.r * sc;
    for (let k = 0; k < 40; k++) {
      // walk outward from the road, then along the lap, until the footprint fits
      const s = lm.at * n + Math.floor(k / 8) * 3 * (k % 2 ? 1 : -1);
      const d = hw + r + 10 + (k % 8) * 10;
      const p = trackPoint(track, s, side * d);
      if (!free(p.x, p.z, r)) continue;
      const c = trackPoint(track, s, 0);
      const obj = bake(lm.build());
      if (night)
        for (const m of obj.children as THREE.Mesh[]) {
          // floodlit monuments
          const mat = (m.material as THREE.MeshStandardMaterial).clone();
          if (mat.map && mat.emissiveIntensity <= 1 && lm.build !== millenniumCross) Object.assign(mat, { emissiveMap: mat.map, emissive: new THREE.Color(0xffc98a), emissiveIntensity: 0.5 });
          m.material = mat;
        }
      obj.position.set(p.x, 0, p.z);
      obj.rotation.y = Math.atan2(c.x - p.x, c.z - p.z);
      obj.scale.setScalar(sc);
      g.add(obj);
      spots.push({ x: p.x, z: p.z, r });
      break;
    }
  }

  // streets of town houses set back from the circuit, merged per neighbourhood
  const quarters = new Map<string, THREE.Group>();
  for (let i = 0, id = 0; i < n; i += 5)
    for (const side of [1, -1]) {
      id++;
      if (hash(id * 1.7) < 0.3) continue;
      const p = trackPoint(track, i, side * (hw + 40 + hash(id + 50) * 45));
      if (!free(p.x, p.z, 13)) continue;
      const c = trackPoint(track, i, 0);
      yield;
      const house = townhouse(id);
      house.position.set(p.x, 0, p.z);
      house.rotation.y = Math.atan2(c.x - p.x, c.z - p.z);
      const key = `${Math.floor(p.x / 160)},${Math.floor(p.z / 160)}`;
      const q = quarters.get(key) ?? new THREE.Group();
      q.add(house);
      quarters.set(key, q);
      spots.push({ x: p.x, z: p.z, r: 12 });
    }
  for (const q of quarters.values()) {
    yield;
    g.add(bake(q));
  }

  // trees: an avenue along the road, copses between the houses, and a treeline all round the horizon
  const near: TreeSpot[] = [];
  const put = (x: number, z: number, scale: number) => {
    if (!free(x, z, 3)) return;
    near.push({ x, z, scale });
    spots.push({ x, z, r: 2.2 * scale });
  };
  for (let i = 0; i < n; i += 3)
    for (const side of [1, -1]) {
      const h = hash(i * 2 + (side > 0 ? 0 : 1));
      if (h < 0.35) continue;
      const p = trackPoint(track, i, side * (hw + 9 + h * 22));
      put(p.x, p.z, 0.8 + hash(i + 17) * 0.6);
    }
  const far: TreeSpot[] = [];
  const cz = (minZ + maxZ) / 2;
  const rx = (maxX - minX) / 2;
  const rz = (maxZ - minZ) / 2;
  for (let i = 0; i < (quality() === "low" ? 350 : 900); i++) {
    if (i % 50 === 0) yield;
    const a = hash(i * 1.3) * Math.PI * 2;
    const d = 90 + 330 * hash(i * 2.9) ** 1.4;
    const x = midX + Math.cos(a) * (rx + d);
    const z = cz + Math.sin(a) * (rz + d);
    if (!free(x, z, 6)) continue; // the oval cuts across the outer corners of the circuit; this also keeps the river clear
    far.push({ x, z, scale: 1 + hash(i + 4) * 0.8 });
  }
  yield;
  const forest = new Forest(set.tree, near, far);
  g.add(forest.group);
  return { group: g, forest };
}

/** River: rippling normal map scrolled in two directions, mirroring the sky. */
function waterMaterial(color: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.35), roughness: 0.07, metalness: 0.1, normalMap: tex("/textures/plaster_n.webp") });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = groundUniforms.uTime;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;uniform float uTime;").replace(
      "#include <normal_fragment_maps>",
      `{vec2 p=vW.xz;vec2 g=vec2(0.);float t=uTime;
        for(int i=0;i<6;i++){float f=float(i);float a=f*1.9+.4;vec2 d=vec2(cos(a),sin(a));float k=.35*pow(1.65,f);float w=dot(p,d)*k+t*(1.+f*.35)+sin(dot(p,d.yx)*k*.37+f);g+=d*cos(w)*.045;}
        float fade=1./(1.+length(vViewPosition)*.006);
        normal=normalize((viewMatrix*vec4(normalize(vec3(-g.x*fade,1.,-g.y*fade)),0.)).xyz);}`,
    );
  };
  m.normalMap = null;
  return m;
}

function buildBridge(kind: "chain" | "stone", x: number, zNear: number, zFar: number, night: boolean) {
  const len = zNear - zFar + 30;
  const zc = (zNear + zFar) / 2;
  const st = lime();
  const deck = scan("asphalt", 4, 0xffffff);
  const g = group(bx(16, 1.6, len, st, x, 7.6, zc), bx(14, 0.2, len, deck, x, 9.2, zc), bx(0.6, 1.4, len, st, x - 7.5, 9.2, zc), bx(0.6, 1.4, len, st, x + 7.5, 9.2, zc));
  const lamp = plain(0xfff0d0, 0.5, 0, { emissive: 0xffd080, emissiveIntensity: night ? 4 : 0.2 });
  if (kind === "chain") {
    // Chain Bridge: two stone gates and swept iron chains
    const iron = plain(0x3a4a44, 0.5, 0.7);
    for (const z of [zNear - 12, zFar + 12]) {
      for (const sx of [-9, 9]) g.add(bx(5, 34, 6, st, x + sx, 0, z), bx(5.8, 0.8, 6.8, paleStone(), x + sx, 33, z), bx(6.4, 5, 8, st, x + sx, 0, z));
      g.add(bx(24, 5, 6, st, x, 34, z), bx(25, 0.9, 7, paleStone(), x, 39, z));
    }
    const span = Math.abs(zNear - zFar) - 24;
    for (const sx of [-8.5, 8.5]) {
      const pts = Array.from({ length: 25 }, (_, i) => new THREE.Vector3(x + sx, 36 - Math.sin((i / 24) * Math.PI) * 24, zNear - 12 - (i / 24) * span));
      g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.32, 8), iron));
      for (const p of pts) g.add(cyl(0.07, 0.07, Math.max(0.3, p.y - 10), iron, p.x, 10, p.z, 6));
    }
  } else {
    // Stone Bridge: a row of round arches on cutwater piers
    const count = 7;
    const bay = len / count;
    const sh = new THREE.Shape();
    sh.moveTo(-bay / 2, 0).lineTo(-bay / 2, 7.7).lineTo(bay / 2, 7.7).lineTo(bay / 2, 0).lineTo(bay / 2 - 1.6, 0).lineTo(bay / 2 - 1.6, 1);
    sh.absellipse(0, 1, bay / 2 - 1.6, 5.4, 0, Math.PI, false, 0);
    sh.lineTo(-bay / 2 + 1.6, 0);
    const ag = new THREE.ExtrudeGeometry(sh, { depth: 15, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -7.5).rotateY(Math.PI / 2);
    const uv = ag.attributes.uv!;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 5, uv.getY(i) / 5);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(ag, st);
      m.position.set(x, 0, zc - len / 2 + (i + 0.5) * bay);
      g.add(m);
    }
  }
  for (let i = 0; i < 10; i++)
    for (const s of [-7.5, 7.5]) {
      const z = zc - len / 2 + (i + 0.5) * (len / 10);
      g.add(cyl(0.09, 0.14, 3.4, plain(0x22252a, 0.5, 0.7), x + s, 10.6, z, 8));
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 8), lamp);
      b.position.set(x + s, 14.2, z);
      g.add(b);
    }
  return g;
}
