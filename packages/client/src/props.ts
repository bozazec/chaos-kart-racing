import * as THREE from "three";
import type { Steps } from "./loading";
import { trackPoint, type Track } from "@kart/shared";
import { quality } from "./gfx";
import { bake, bx, canvasTex, cyl, DARK_STEEL, group, hash, plain, scan, STEEL } from "./materials";

/**
 * Trackside furniture: start gantry, grandstands with a crowd, pit garages, billboards, flags, light masts.
 * Visual only. Placement derives from the track's own points, so every peer sees the same thing with no extra data.
 * Each piece is modelled with its base centred on the origin and its front facing +z.
 */
const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material) => {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 6), m);
  o.position.copy(a).add(b).multiplyScalar(0.5);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return o;
};
/** Square lattice truss of side `s` from a to b. */
function truss(a: THREE.Vector3, b: THREE.Vector3, s: number, m: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const len = a.distanceTo(b);
  const n = Math.max(2, Math.round(len / (s * 1.3)));
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => [(x! * s) / 2, (z! * s) / 2] as const);
  c.forEach(([x, z], i) => {
    const [x2, z2] = c[(i + 1) % 4]!;
    g.add(bar(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, len, z), s * 0.06, m));
    for (let k = 0; k < n; k++) {
      const [y0, y1] = [(k / n) * len, ((k + 1) / n) * len];
      g.add(bar(new THREE.Vector3(k % 2 ? x : x2, y0, k % 2 ? z : z2), new THREE.Vector3(k % 2 ? x2 : x, y1, k % 2 ? z2 : z), s * 0.035, m));
    }
  });
  g.position.copy(a);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return g;
}

const lampGlow = (night: boolean) => plain(0xffffff, 0.4, 0, { emissive: 0xfff0d8, emissiveIntensity: night ? 9 : 0.4 });

function signTexture(text: string, w: number, h: number, bg: string, fg: string, border?: string) {
  return canvasTex(w, h, (c) => {
    const gr = c.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, bg);
    gr.addColorStop(1, bg + "d8");
    c.fillStyle = "#0a0a0c";
    c.fillRect(0, 0, w, h);
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    if (border) {
      c.strokeStyle = border;
      c.lineWidth = h * 0.06;
      c.strokeRect(h * 0.04, h * 0.04, w - h * 0.08, h - h * 0.08);
    }
    c.fillStyle = fg;
    c.textAlign = "center";
    c.textBaseline = "middle";
    let size = h * 0.72;
    do c.font = `italic 900 ${(size -= 3)}px system-ui, "Segoe UI", sans-serif`;
    while (c.measureText(text).width > w * 0.9 && size > 20);
    c.fillText(text, w / 2, h * 0.54);
  });
}
const signMat = (t: THREE.Texture, night: boolean) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, ...(night ? { emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.55 } : {}) });
const sign = (w: number, h: number, m: THREE.Material, x: number, y: number, z: number, ry = 0) => {
  const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  o.position.set(x, y, z);
  o.rotation.y = ry;
  return o;
};

function gantry(hw: number, text: string, night: boolean): THREE.Group {
  const W = hw + 5;
  const m = STEEL();
  const g = new THREE.Group();
  for (const s of [-1, 1]) g.add(truss(new THREE.Vector3(s * W, 0.5, 0), new THREE.Vector3(s * W, 9.4, 0), 0.9, m), bx(2, 0.5, 2, scan("concrete", 3), s * W));
  g.add(truss(new THREE.Vector3(-W, 8.9, 0), new THREE.Vector3(W, 8.9, 0), 0.9, m));
  const mat = signMat(signTexture(text, 2048, 224, "#a3161f", "#ffffff", "#e8c03a"), night);
  const w = Math.min(hw * 2, 15);
  g.add(sign(w, w * (224 / 2048), mat, 0, 8.9, 0.56), sign(w, w * (224 / 2048), mat, 0, 8.9, -0.56, Math.PI), bx(w + 0.2, w * 0.115, 0.9, DARK_STEEL(), 0, 8.9 - w * 0.0575));
  // start lights, facing the grid
  g.add(bx(4.4, 0.9, 0.3, plain(0x101114, 0.6), 0, 7.2, -0.4));
  for (let i = 0; i < 5; i++) g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.1, 20).rotateX(Math.PI / 2).translate((i - 2) * 0.8, 7.65, -0.58), plain(0x20ff60, 0.4, 0, { emissive: 0x18ff50, emissiveIntensity: 2.4 })));
  return g;
}

const SHIRTS = [0xc0392b, 0xe8e8e8, 0x2d56c4, 0x1c1c22, 0xe0b030, 0x3a8f4a, 0x8a8f98, 0xd86a2a];
const SKIN = [0xe8b896, 0xc98f68, 0x8a5a3c, 0xf0c8a8];
/** Covered concrete stand; the crowd is returned as seat positions so all of it is one instanced draw. */
function grandstand(seed: number, crowd: { p: THREE.Vector3; c: number; s: number }[]): THREE.Group {
  const g = new THREE.Group();
  const c = scan("concrete", 4);
  const W = 26;
  const rows = 9;
  for (let r = 0; r < rows; r++) {
    const y = 1.6 + r * 0.62;
    const z = 4.6 - r * 1.05;
    g.add(bx(W, y, 1.05, c, 0, 0, z));
    for (let k = 0; k < 40; k++) {
      const x = -W / 2 + 0.6 + k * 0.635;
      if (Math.abs(x) < 0.7) continue; // stairs
      g.add(bx(0.46, 0.06, 0.42, plain(0xa8202a, 0.5), x, y + 0.36, z), bx(0.46, 0.42, 0.05, plain(0xa8202a, 0.5), x, y + 0.4, z - 0.22));
      const h = hash(seed * 999 + r * 53 + k);
      if (h > (quality() === "low" ? 0.65 : 0.3)) crowd.push({ p: new THREE.Vector3(x, y + 0.42, z), c: Math.floor(h * 1e4), s: 0.92 + 0.16 * hash(k * 3 + r) });
    }
  }
  g.add(bx(W, 1.1, 0.08, plain(0xd8dcde, 0.4, 0.3), 0, 1.6, 5.1), bx(W + 0.6, 9.5, 0.4, c, 0, 0, -5.4));
  const steel = plain(0xe4e6e8, 0.45, 0.5);
  for (let i = 0; i <= 4; i++) {
    const x = -W / 2 + (i * W) / 4;
    g.add(bx(0.35, 11.4, 0.5, steel, x, 0, -5.3), bar(new THREE.Vector3(x, 9.5, -5.2), new THREE.Vector3(x, 11.7, 5.6), 0.16, steel), bar(new THREE.Vector3(x, 7.4, -5.1), new THREE.Vector3(x, 10.6, 0.4), 0.1, steel));
  }
  const roof = bx(W + 1.4, 0.18, 12.4, plain(0xeef0f0, 0.5, 0.25), 0, 0, 0);
  roof.position.set(0, 10.95, 0.2);
  roof.rotation.x = -0.2;
  g.add(roof);
  return g;
}

function garages(night: boolean): THREE.Group {
  const wall = scan("plaster", 5, 0xf2f2ee);
  const g = group(bx(24, 4.4, 8, wall), bx(25, 0.35, 10, plain(0xdfe2e4, 0.5, 0.3), 0, 4.4, 0.6), bx(24, 3, 6, wall, 0, 4.7, -0.8), bx(24.6, 0.3, 7, plain(0x9a1720, 0.5), 0, 7.7, -0.6));
  for (let i = 0; i < 5; i++) {
    const x = -9.4 + i * 4.7;
    g.add(bx(3.8, 3.3, 0.1, plain(0x0f1114, 0.8), x, 0, 4.0), bx(3.8, 0.9, 0.16, plain(0xb8bcc0, 0.4, 0.7), x, 2.9, 4.05), bx(3.4, 1.5, 0.1, plain(0x1c2830, 0.08, 0.6, night ? { emissive: 0xffd9a0, emissiveIntensity: 0.6 } : {}), x, 5.4, 2.2), bx(0.5, 4.2, 0.3, plain(0x9a1720, 0.5), x + 2.35, 0, 4.1));
  }
  // tyre stacks in front
  const rubber = plain(0x121212, 0.85);
  for (const x of [-7, 2.4, 7.1]) for (let k = 0; k < 4; k++) g.add(new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.15, 10, 20).rotateX(Math.PI / 2).translate(x, 0.16 + k * 0.29, 5), rubber));
  return g;
}

// invented sponsors only
const ADS: [string, string, string][] = [["CHAOS OIL", "#101216", "#f2b01e"], ["TURBO COLA", "#a01520", "#ffffff"], ["BURNOUT TYRES", "#e8b71a", "#101216"], ["PIXEL MOTORS", "#17408f", "#ffffff"], ["DRIFT & CO", "#f0efe9", "#a01520"], ["NITRO BURGER", "#1f6b3a", "#ffe9a8"]];

function billboard(ad: number, low: boolean, night: boolean, mats: THREE.Material[]): THREE.Group {
  const y = low ? 0.5 : 4.2;
  const g = group(bx(9.4, 3.4, 0.25, DARK_STEEL(), 0, y));
  g.add(sign(9.1, 3.1, mats[ad % mats.length]!, 0, y + 1.7, 0.14), sign(9.1, 3.1, mats[(ad + 1) % mats.length]!, 0, y + 1.7, -0.14, Math.PI));
  for (const x of [-3.4, 3.4]) g.add(cyl(0.16, 0.2, y + 0.4, STEEL(), x, 0, 0, 12), bar(new THREE.Vector3(x, y + 2.6, -0.2), new THREE.Vector3(x, 0.1, -1.8), 0.07, STEEL()));
  if (!low) for (const x of [-3, 0, 3]) g.add(bar(new THREE.Vector3(x, y + 3.4, 0), new THREE.Vector3(x, y + 3.9, 1), 0.04, DARK_STEEL()), bx(0.7, 0.14, 0.3, lampGlow(night), x, y + 3.8, 1));
  return g;
}

function mast(night: boolean): THREE.Group {
  const g = group(cyl(0.11, 0.2, 10, STEEL(), 0, 0, 0, 12), bx(0.6, 0.35, 0.6, scan("concrete", 3)), bar(new THREE.Vector3(0, 9.8, 0), new THREE.Vector3(0, 10.4, 2.4), 0.07, STEEL()));
  const head = group(bx(0.75, 0.14, 1.1, DARK_STEEL(), 0, 0, 0), bx(0.6, 0.05, 0.9, lampGlow(night), 0, -0.05, 0));
  head.position.set(0, 10.35, 2.7);
  head.rotation.x = -0.15;
  g.add(head);
  return g;
}

let poolTex: THREE.CanvasTexture | null = null;

export function* buildProps(track: Track, night: boolean, startSign?: string): Steps<THREE.Group> {
  const g = new THREE.Group();
  const n = track.points.length;
  const hw = track.halfWidth;
  const at = (i: number, lat: number) => trackPoint(track, ((i % n) + n) % n, lat);
  const heading = (i: number) => {
    const a = at(i, 0);
    const b = at(i + 1, 0);
    return Math.atan2(b.x - a.x, b.z - a.z); // direction of travel; local +z points along it
  };
  /** Another part of the lap may pass close by: only stand things where no road is. */
  const clear = (x: number, z: number, r: number) => track.points.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > (hw + r) ** 2);
  const put = (o: THREE.Object3D, i: number, lat: number, r: number, turn?: number) => {
    const p = at(i, lat);
    if (r && !clear(p.x, p.z, r)) return false;
    const c = at(i, 0);
    o.position.set(p.x, 0, p.z);
    o.rotation.y = turn ?? Math.atan2(c.x - p.x, c.z - p.z); // faces the road
    g.add(o);
    return true;
  };

  put(bake(gantry(hw, startSign ?? track.name.toUpperCase(), night)), 0, 0, 0, heading(0));

  // grandstands and garages by the start
  const people: { m: THREE.Matrix4; c: number }[] = [];
  for (const [s, i] of [[-1, 6], [1, n - 6]] as const) {
    const seats: { p: THREE.Vector3; c: number; s: number }[] = [];
    const st = bake(grandstand(s + 3, seats));
    if (put(st, i, s * (hw + 13), 7)) {
      st.updateMatrixWorld(true);
      for (const q of seats) people.push({ m: st.matrixWorld.clone().multiply(new THREE.Matrix4().compose(q.p, new THREE.Quaternion(), new THREE.Vector3(q.s, q.s, q.s))), c: q.c });
    }
    yield;
    put(bake(garages(night)), i + (s < 0 ? 12 : -12), s * (hw + 14), 7);
  }
  if (people.length) {
    const part = (geo: THREE.BufferGeometry, color: (c: number) => number) => {
      const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.85 }), people.length);
      const col = new THREE.Color();
      people.forEach((q, i) => {
        im.setMatrixAt(i, q.m);
        im.setColorAt(i, col.setHex(color(q.c)));
      });
      im.receiveShadow = true;
      im.computeBoundingSphere();
      g.add(im);
    };
    part(new THREE.CapsuleGeometry(0.17, 0.3, 2, 7).scale(1.15, 1, 0.8).translate(0, 0.33, 0), (c) => SHIRTS[c % SHIRTS.length]!);
    part(new THREE.SphereGeometry(0.115, 7, 5).translate(0, 0.74, 0), (c) => SKIN[c % SKIN.length]!);
    part(new THREE.SphereGeometry(0.124, 7, 3, 0, 6.3, 0, 1.5).translate(0, 0.76, -0.015), (c) => [0x1a1410, 0x4a3020, 0x9a1a20, 0xd8c080][c % 4]!);
    part(new THREE.CapsuleGeometry(0.1, 0.34, 1, 5).scale(1.6, 1, 1).rotateX(Math.PI / 2).translate(0, 0.08, 0.22), (c) => [0x26324a, 0x1c1c20, 0x6a6458][c % 3]!);
  }

  // billboards and flags along the lap
  const ads: THREE.Material[] = [];
  for (const [t, bg, fg] of ADS) {
    yield;
    ads.push(signMat(signTexture(t, 1024, 348, bg, fg), night));
  }
  for (let i = 24, k = 0; i < n - 16; i += 26, k++, yield) put(bake(billboard(k, k % 3 === 0, night, ads)), i, (k % 2 ? 1 : -1) * (hw + 10), 6);
  const cloth = [0xa3161f, 0xe8e6de, 0x17408f, 0xe8b71a].map((c) => plain(c, 0.8, 0, { side: THREE.DoubleSide }));
  for (let i = 10, k = 0; i < n - 8; i += 15, k++) {
    const f = new THREE.Group();
    for (let j = 0; j < 3; j++) {
      const geo = new THREE.PlaneGeometry(0.95, 3.6, 6, 10).translate(0.5, 4.2, 0);
      const p = geo.attributes.position!;
      for (let v = 0; v < p.count; v++) p.setZ(v, Math.sin(p.getX(v) * 5 + p.getY(v) * 1.3 + j) * 0.09 * p.getX(v));
      geo.computeVertexNormals();
      f.add(new THREE.Mesh(geo.translate(j * 2.6 - 2.6, 0, 0), cloth[(k + j) % 4]!), cyl(0.035, 0.05, 6.2, STEEL(), j * 2.6 - 2.6, 0, 0, 8));
    }
    const b = bake(f);
    put(b, i, (k % 2 ? 1 : -1) * (hw + 6.5), 4);
    yield;
  }

  // light masts: both sides at night, one side by day. At night each throws a pool of light on the road.
  const proto = bake(mast(night));
  const spots: THREE.Matrix4[] = [];
  const Y = new THREE.Vector3(0, 1, 0);
  for (let i = 3; i < n; i += night ? 6 : 14)
    for (const s of night ? [(i / 3) % 4 === 1 ? 1 : -1] : [-1]) {
      const p = at(i, s * (hw + 5.6));
      if (!clear(p.x, p.z, 3)) continue;
      const c = at(i, 0);
      spots.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0, p.z), new THREE.Quaternion().setFromAxisAngle(Y, Math.atan2(c.x - p.x, c.z - p.z)), new THREE.Vector3(1, 1, 1)));
    }
  for (const o of proto.children as THREE.Mesh[]) {
    const im = new THREE.InstancedMesh(o.geometry, o.material, spots.length);
    spots.forEach((t, i) => im.setMatrixAt(i, t));
    im.castShadow = true;
    im.frustumCulled = false;
    g.add(im);
  }
  if (night) {
    poolTex ??= canvasTex(128, 128, (c) => {
      const gr = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      for (let i = 0; i <= 10; i++) gr.addColorStop(i / 10, `rgba(255,214,160,${(1 - i / 10) ** 2.2})`);
      c.fillStyle = gr;
      c.fillRect(0, 0, 128, 128);
    });
    // multiplies what is underneath (dst + dst * pool), so the asphalt keeps its texture
    const m = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, color: new THREE.Color(5, 5, 5), polygonOffset: true, polygonOffsetFactor: -5 });
    m.onBeforeCompile = (s) => (s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", "outgoingLight*=diffuseColor.a;\n#include <opaque_fragment>"));
    const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(34, 34).rotateX(-Math.PI / 2).translate(0, 0.13, 7), m, spots.length);
    spots.forEach((t, i) => im.setMatrixAt(i, t));
    im.frustumCulled = false;
    im.renderOrder = 1;
    g.add(im);
  }
  return g;
}
