import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { hash, scan, tex } from "./materials";
import { groundUniforms } from "./circuit";
import { quality } from "./gfx";

/**
 * Trees: a bark trunk with branches carrying leaf cards cut from a scanned tree. Far away a whole cell of trees is
 * swapped for billboards of that same scan.
 */
export type TreeKind = "chestnut" | "autumn" | "cypress";
export interface TreeSpot {
  x: number;
  z: number;
  scale: number;
}

function rnd(seed: number) {
  let i = seed * 100;
  return () => hash(i++);
}

function buildTree(kind: TreeKind, seed: number): { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const r = rnd(seed + 3);
  const wood: THREE.BufferGeometry[] = [];
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg: number) => {
    const g = new THREE.CylinderGeometry(r1, r0, a.distanceTo(b), seg, 1, true);
    const u = g.attributes.uv!;
    for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * Math.max(1, Math.round(r0 * 5)), (u.getY(i) * a.distanceTo(b)) / 1.6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    wood.push(g);
  };
  const crown = kind === "cypress" ? new THREE.Vector3(0, 5.6, 0) : new THREE.Vector3(0, 6, 0);
  const ext = kind === "cypress" ? new THREE.Vector3(1.25, 5.4, 1.25) : new THREE.Vector3(3.4, 2.9, 3.4);
  const card = (p: THREE.Vector3, size: number) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - 0.5) * 1.6, r() * Math.PI * 2, (r() - 0.5) * 1.2));
    const k = Math.floor(r() * 4);
    const [u0, v0] = [(k % 2) * 0.5, (k >> 1) * 0.5];
    const rel = p.clone().sub(crown).divide(ext);
    const shade = (0.45 + 0.6 * Math.min(1, rel.length()) * (0.75 + 0.25 * rel.y)) * (0.72 + 0.56 * r());
    // every spray faces its own way: clumps of light and shade instead of a smooth ball
    const own = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.7);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      const v = new THREE.Vector3((x * size) / 2, (y * size) / 2, 0).applyQuaternion(q).add(p);
      pos.push(v.x, v.y, v.z);
      const n = v.clone().sub(crown).divide(ext).add(new THREE.Vector3(0, 0.35, 0)).add(own).normalize();
      nor.push(n.x, n.y, n.z);
      uv.push(u0 + (x * 0.485 + 0.5) * 0.5, v0 + (y * 0.485 + 0.5) * 0.5);
      col.push(shade, shade, shade);
    }
  };
  if (kind === "cypress") {
    limb(new THREE.Vector3(), new THREE.Vector3(0, 8, 0), 0.22, 0.06, 7);
    for (let i = 0; i < 130; i++) {
      const t = i / 130;
      const w = 1.15 * Math.pow(Math.sin(Math.min(1, t * 0.93 + 0.07) * Math.PI), 0.55) * (1 - t * 0.45);
      const a = r() * 6.28;
      card(new THREE.Vector3(Math.cos(a) * w * 0.72, 0.7 + t * 9.6, Math.sin(a) * w * 0.72), 1.25 - t * 0.45);
    }
  } else {
    let a = new THREE.Vector3();
    const top = new THREE.Vector3((r() - 0.5) * 0.7, 3.1, (r() - 0.5) * 0.7);
    const mid = top.clone().multiplyScalar(0.5).add(new THREE.Vector3((r() - 0.5) * 0.25, 0, (r() - 0.5) * 0.25));
    limb(a, mid, 0.36, 0.27, 10);
    limb(mid, top, 0.27, 0.22, 10);
    a = top;
    const B = 7;
    for (let i = 0; i < B; i++) {
      const an = (i / B) * 6.28 + r();
      const end = crown.clone().add(new THREE.Vector3(Math.cos(an) * ext.x * 0.62, (r() - 0.25) * ext.y * 1.0, Math.sin(an) * ext.z * 0.62));
      const m = a.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.35, 0));
      limb(a, m, 0.15, 0.1, 6);
      limb(m, end, 0.1, 0.035, 5);
    }
    // a few overlapping lobes give an irregular outline instead of a ball
    const lobes = Array.from({ length: 9 }, (_, i) => {
      const an = i * 2.4 + r();
      const e = i === 0 ? 0 : 0.6;
      return new THREE.Vector3(Math.cos(an) * ext.x * e, (r() - 0.3) * ext.y * 0.95, Math.sin(an) * ext.z * e).add(crown);
    });
    for (let i = 0; i < 190; i++) {
      const l = lobes[i % lobes.length]!;
      const d = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(1.45 * Math.cbrt(0.25 + 0.75 * r()));
      card(l.clone().add(d), 1.9 + r() * 1.0);
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  leaves.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  leaves.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  leaves.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return { wood: mergeGeometries(wood), leaves };
}

function leafMaterial(url: string, wind: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: tex(url, true, false), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7, vertexColors: wind, alphaToCoverage: false });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = groundUniforms.uTime;
    if (wind)
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;").replace("#include <begin_vertex>", "#include <begin_vertex>\nfloat ph=instanceMatrix[3].x*.3+position.x;transformed.x+=.05*sin(uTime*1.3+ph)*position.y*.2;transformed.y+=.03*sin(uTime*2.7+ph*3.+position.z*2.);");
    s.fragmentShader = s.fragmentShader
      // mip levels average the leaf mask away: boost it so far trees stay full
      .replace("#include <map_fragment>", "#include <map_fragment>\n{vec2 px=vMapUv*1024.;float lod=max(0.,.5*log2(max(dot(dFdx(px),dFdx(px)),dot(dFdy(px),dFdy(px)))));diffuseColor.a*=1.+min(lod,4.)*.06;}")
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
      { // light shining through the leaves
        float back=pow(max(dot(normalize(vViewPosition),-directionalLights[0].direction),0.),2.);
        reflectedLight.directDiffuse+=diffuseColor.rgb*vec3(1.1,1.15,.5)*directionalLights[0].color*(.05+.16*back);
      }
      #endif`)
      .replace("#include <normal_fragment_begin>", "vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;");
  };
  m.customProgramCacheKey = () => `leaf${wind}`;
  return m;
}

const board = () => {
  const g = mergeGeometries([0, 1].map((i) => {
    const p = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateY((i * Math.PI) / 2);
    const uv = p.attributes.uv!;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 0.5 + i * 0.5, uv.getY(k) * 0.49 + (i ? 0.5 : 0.0));
    const n = p.attributes.normal!;
    const pp = p.attributes.position!;
    for (let k = 0; k < n.count; k++) {
      const v = new THREE.Vector3(pp.getX(k), 0.7, pp.getZ(k)).normalize();
      n.setXYZ(k, v.x, v.y, v.z);
    }
    return p;
  }));
  return g;
};

const TINTS: Record<TreeKind, number[]> = {
  chestnut: [0xe4f0b8, 0xd2e8a8, 0xf0f0b8, 0xc4dca0],
  autumn: [0xffa040, 0xe2783a, 0xf0c050, 0xb8c060],
  cypress: [0x6f8f62, 0x7a9a68],
};

export class Forest {
  group = new THREE.Group();
  private cells: { near: THREE.Group; far: THREE.Group; x: number; z: number }[] = [];

  constructor(kind: TreeKind, near: TreeSpot[], backdrop: TreeSpot[]) {
    const variants = (kind === "cypress" ? [0] : [0, 1, 2]).map((v) => buildTree(kind, v * 7 + 1));
    const bark = scan("bark", 1, 0xc8bcae);
    const leaf = leafMaterial("/textures/leafcard_d.webp", true);
    const far = leafMaterial("/textures/treeboard_d.webp", false);
    const boardGeo = board();
    const up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    const C = 80;
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, l: { t: THREE.Matrix4; c?: THREE.Color }[], shadow: boolean) => {
      const im = new THREE.InstancedMesh(g, m, l.length);
      l.forEach((e, i) => {
        im.setMatrixAt(i, e.t);
        if (e.c) im.setColorAt(i, e.c);
      });
      im.castShadow = im.receiveShadow = shadow;
      im.computeBoundingSphere();
      return im;
    };
    const tint = (i: number) => col.setHex(TINTS[kind][Math.floor(hash(i * 3.3) * TINTS[kind].length)]!).multiplyScalar(0.85 + 0.3 * hash(i + 90)).clone();
    const boardAt = (s: TreeSpot, i: number) => {
      const h = (kind === "cypress" ? 11 : 9.6) * s.scale;
      const w = kind === "cypress" ? 3.4 * s.scale : h * 1.06;
      return { t: new THREE.Matrix4().compose(new THREE.Vector3(s.x, -0.1, s.z), new THREE.Quaternion().setFromAxisAngle(up, hash(i) * 6), new THREE.Vector3(w, h, w)), c: tint(i) };
    };
    const cells = new Map<string, { s: TreeSpot; i: number }[]>();
    near.forEach((s, i) => {
      const k = `${Math.floor(s.x / C)},${Math.floor(s.z / C)}`;
      cells.set(k, [...(cells.get(k) ?? []), { s, i }]);
    });
    for (const list of cells.values()) {
      const n = new THREE.Group();
      variants.forEach((v, vi) => {
        const mine = list.filter((e) => e.i % variants.length === vi);
        if (!mine.length) return;
        const at = mine.map((e) => ({ t: new THREE.Matrix4().compose(new THREE.Vector3(e.s.x, 0, e.s.z), new THREE.Quaternion().setFromAxisAngle(up, hash(e.i) * 6.28), new THREE.Vector3().setScalar(e.s.scale)), c: tint(e.i) }));
        n.add(inst(v.wood, bark, at.map(({ t }) => ({ t })), true), inst(v.leaves, leaf, at, true));
      });
      const f = new THREE.Group();
      f.add(inst(boardGeo, far, list.map((e) => boardAt(e.s, e.i)), false));
      this.group.add(n, f);
      this.cells.push({ near: n, far: f, x: list.reduce((a, e) => a + e.s.x, 0) / list.length, z: list.reduce((a, e) => a + e.s.z, 0) / list.length });
    }
    if (backdrop.length) {
      const b = inst(boardGeo, far, backdrop.map((s, i) => boardAt(s, i + 999)), false);
      b.frustumCulled = false;
      this.group.add(b);
    }
  }

  update(cam: THREE.Vector3) {
    const lim = quality() === "high" ? 190 : quality() === "medium" ? 120 : 70;
    for (const c of this.cells) {
      const near = Math.hypot(c.x - cam.x, c.z - cam.z) < lim;
      c.near.visible = near;
      c.far.visible = !near;
    }
  }
}
