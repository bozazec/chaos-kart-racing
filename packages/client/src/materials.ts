import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { loadInto } from "./loading";

/**
 * Scanned PBR materials (CC0, see scripts/fetch-realism-assets.mjs) and geometry helpers.
 * Geometry built here carries UVs in metres; each material knows how many metres one texture tile covers.
 */
export type Scan = "asphalt" | "grass" | "meadow" | "gravel" | "concrete" | "stone" | "ashlar" | "plaster" | "tiles" | "bark";

const texCache = new Map<string, THREE.Texture>();
const texLoads = new Set<Promise<void>>();
/** Resolves when every picture asked for so far has arrived (or failed). */
export const texturesLoaded = () => Promise.all(texLoads);
export function tex(url: string, srgb = false, repeat = true): THREE.Texture {
  let t = texCache.get(url);
  if (!t) {
    t = new THREE.Texture();
    const p: Promise<void> = loadInto(t, url)
      .catch((e) => {
        console.warn("texture failed to load", e);
        texCache.delete(url); // try again with the next track
      })
      .finally(() => texLoads.delete(p));
    texLoads.add(p);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    texCache.set(url, t);
  }
  return t;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
/** Scanned surface; `size` = metres per texture tile, `color` tints it, `gain` brightens scans that are darker than wanted. */
export function scan(name: Scan, size: number, color = 0xffffff, o: THREE.MeshStandardMaterialParameters = {}, gain = 1): THREE.MeshStandardMaterial {
  const key = `${name}|${size}|${color}|${gain}|${JSON.stringify(o)}`;
  let m = matCache.get(key);
  if (!m) {
    const arm = tex(`/textures/${name}_a.webp`);
    m = new THREE.MeshStandardMaterial({
      map: tex(`/textures/${name}_d.webp`, true),
      normalMap: tex(`/textures/${name}_n.webp`),
      roughnessMap: arm,
      aoMap: arm,
      roughness: 1,
      metalness: 0,
      color,
      ...o,
    });
    m.color.multiplyScalar(gain);
    m.userData.size = size;
    matCache.set(key, m);
  }
  return m;
}

/** Plain (untextured) surface. */
export function plain(color: number, roughness = 0.6, metalness = 0, o: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const key = `plain|${color}|${roughness}|${metalness}|${JSON.stringify(o)}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness, metalness, ...o });
    matCache.set(key, m);
  }
  return m;
}
export const STEEL = () => plain(0xb4b8bc, 0.42, 0.9);
export const DARK_STEEL = () => plain(0x3a3d42, 0.5, 0.8);

const scaleUv = (g: THREE.BufferGeometry, su: number, sv: number) => {
  const uv = g.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return g;
};
const tile = (m: THREE.Material) => (m.userData.size as number | undefined) ?? 1;

/** Box standing on y, UVs projected per face in metres. */
export function bx(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const g = new THREE.BoxGeometry(w, h, d);
  const p = g.attributes.position!;
  const n = g.attributes.normal!;
  const uv = g.attributes.uv!;
  const s = tile(m);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    if (ay > 0.5) uv.setXY(i, (p.getX(i) + x) / s, (p.getZ(i) + z) / s);
    else uv.setXY(i, (ax > 0.5 ? p.getZ(i) + z : p.getX(i) + x) / s, (p.getY(i) + h / 2 + y) / s);
  }
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y + h / 2, z);
  return mesh;
}
export function cyl(rt: number, rb: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 24): THREE.Mesh {
  const s = tile(m);
  const mesh = new THREE.Mesh(scaleUv(new THREE.CylinderGeometry(rt, rb, h, seg), Math.max(1, Math.round((2 * Math.PI * Math.max(rt, rb)) / s)), h / s), m);
  mesh.position.set(x, y + h / 2, z);
  return mesh;
}
export const cone = (r: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 24) => cyl(0, r, h, m, x, y, z, seg);
export function dome(r: number, m: THREE.Material, x = 0, y = 0, z = 0, squash = 1): THREE.Mesh {
  const mesh = new THREE.Mesh(scaleUv(new THREE.SphereGeometry(r, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), (2 * Math.PI * r) / tile(m), r / tile(m)), m);
  mesh.position.set(x, y, z);
  mesh.scale.y = squash;
  return mesh;
}
export const group = (...c: THREE.Object3D[]) => {
  const g = new THREE.Group();
  g.add(...c);
  return g;
};

/** Collapses a static object into one mesh per material (few draw calls), ready to cast and receive shadows. */
export function bake(root: THREE.Object3D, cast = true): THREE.Group {
  root.updateMatrixWorld(true);
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const rest: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if ((o as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material)) {
      rest.push(o);
      return;
    }
    let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g = g.applyMatrix4(m.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") g.deleteAttribute(k);
    const list = by.get(m.material as THREE.Material) ?? [];
    list.push(g);
    by.set(m.material as THREE.Material, list);
  });
  const out = new THREE.Group();
  for (const [m, list] of by) {
    const mesh = new THREE.Mesh(mergeGeometries(list), m);
    mesh.castShadow = cast && !m.transparent;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  if (rest.length) out.add(...rest);
  return out;
}

export const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Shared GLSL value noise. */
export const NOISE = /* glsl */ `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){return .5*vnoise(p)+.3*vnoise(p*2.1+7.)+.2*vnoise(p*4.3+3.);}
`;

export function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
