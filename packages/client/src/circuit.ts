import * as THREE from "three";
import type { Steps } from "./loading";
import { DEFAULT_PARAMS, trackPoint, type Track, type TrackTheme } from "@kart/shared";
import { hash, NOISE, plain, scan, STEEL, canvasTex } from "./materials";
import { quality } from "./gfx";

/**
 * The circuit itself: asphalt with racing line and painted lines, kerbs, gravel, barriers, catch fence, grass.
 * Everything is swept along the track's own centreline, so what you see is exactly what the sim drives on.
 */
interface Frame {
  x: number;
  z: number;
  /** unit vector to the left of travel */
  lx: number;
  lz: number;
  arc: number;
  /** signed curvature, + = left turn, smoothed */
  k: number;
}
const SUB = 3;

export function frames(track: Track): Frame[] {
  const p = track.points;
  const n = p.length;
  const out: Frame[] = [];
  const at = (i: number) => p[((i % n) + n) % n]!;
  const cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  for (let i = 0; i < n; i++)
    for (let s = 0; s < SUB; s++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      out.push({ x: cr(a.x, b.x, c.x, d.x, s / SUB), z: cr(a.z, b.z, c.z, d.z, s / SUB), lx: 0, lz: 0, arc: 0, k: 0 });
    }
  const m = out.length;
  const head = out.map((_, i) => {
    const a = out[(i - 1 + m) % m]!;
    const b = out[(i + 1) % m]!;
    return Math.atan2(b.x - a.x, b.z - a.z);
  });
  const raw = out.map((f, i) => {
    f.lx = Math.cos(head[i]!);
    f.lz = -Math.sin(head[i]!);
    f.arc = (i / m) * track.spacing * n;
    const d = head[(i + 1) % m]! - head[(i - 1 + m) % m]!;
    return Math.atan2(Math.sin(d), Math.cos(d)) / ((2 * track.spacing) / SUB);
  });
  const W = 5;
  out.forEach((f, i) => {
    let s = 0;
    for (let j = -W; j <= W; j++) s += raw[(i + j + m) % m]!;
    f.k = s / (2 * W + 1);
  });
  out.push({ ...out[0]!, arc: track.spacing * n }); // closes the loop with continuous arc length
  return out;
}

/** Sweeps a cross-section [lateral, height][] (listed left to right) along frames from..to. */
function sweep(fr: Frame[], profile: [number, number][], size: number, from = 0, to = fr.length - 1): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const lat: number[] = [];
  const idx: number[] = [];
  const v = [0];
  for (let j = 1; j < profile.length; j++) v.push(v[j - 1]! + Math.hypot(profile[j]![0] - profile[j - 1]![0], profile[j]![1] - profile[j - 1]![1]));
  const P = profile.length;
  const m = fr.length - 1;
  for (let i = from; i <= to; i++) {
    const f = fr[i <= m ? i : i - m]!;
    const arc = i <= m ? f.arc : f.arc + fr[m]!.arc;
    profile.forEach(([l, y], j) => {
      pos.push(f.x + f.lx * l, y, f.z + f.lz * l);
      uv.push(arc / size, v[j]! / size);
      lat.push(l, arc);
      if (i < to && j < P - 1) {
        const a = (i - from) * P + j;
        idx.push(a, a + 1, a + P, a + 1, a + P + 1, a + P);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aLat", new THREE.Float32BufferAttribute(lat, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Runs of frames where `test` holds, padded by `pad` frames; runs may pass the start line (to > length). */
function runs(fr: Frame[], pad: number, test: (f: Frame) => boolean): [number, number][] {
  const m = fr.length - 1;
  const on = new Array<boolean>(m).fill(false);
  for (let i = 0; i < m; i++) if (test(fr[i]!)) for (let j = -pad; j <= pad; j++) on[(i + j + m) % m] = true;
  if (on.every(Boolean)) return [[0, m]];
  const out: [number, number][] = [];
  const start = on.indexOf(false);
  for (let i = start; i < start + m; ) {
    if (!on[i % m]) {
      i++;
      continue;
    }
    let j = i;
    while (j < start + m && on[j % m]) j++;
    out.push([i % m, (i % m) + (j - i)]);
    i = j;
  }
  return out;
}

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = false) => {
  const o = new THREE.Mesh(g, m);
  o.receiveShadow = true;
  o.castShadow = cast;
  return o;
};

const CORNER = 1 / 75; // tighter than a 75 m radius counts as a corner

/** Adds GLSL to a standard material: `pars` before main, `color` once the base colour is known, `rough` after roughness. */
function patch(m: THREE.MeshStandardMaterial, key: string, uniforms: Record<string, THREE.IUniform>, pars: string, color: string, rough = "") {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 aLat;varying vec2 vLat;varying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLat=aLat;vW=(modelMatrix*vec4(position,1.)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vLat;varying vec3 vW;${NOISE}${pars}`)
      .replace("#include <map_fragment>", `#include <map_fragment>\n${color}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${rough}`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

function roadMaterial(track: Track, total: number, night: boolean) {
  const m = scan("asphalt", 3.2).clone();
  m.normalScale.setScalar(0.8);
  return patch(
    m,
    "road",
    { uHw: { value: track.halfWidth }, uTotal: { value: total }, uTint: { value: night ? 2.6 : 4.2 } },
    /* glsl */ `uniform float uHw,uTotal,uTint;float gPaint=0.,gRub=0.;
    float band(float d,float half_,float w){return 1.-smoothstep(half_-w,half_+w,abs(d));}`,
    /* glsl */ `{
      float lat=vLat.x,arc=vLat.y,back=uTotal-arc;float w=max(fwidth(lat),.004),wa=max(fwidth(arc),.004);
      float g=dot(diffuseColor.rgb,vec3(.33));
      diffuseColor.rgb=mix(vec3(g),diffuseColor.rgb,.35)*uTint;
      diffuseColor.rgb*=.8+.4*fbm(vW.xz*.09);
      diffuseColor.rgb*=.9+.2*vnoise(vec2(arc*.05,lat*2.2));
      // resurfaced patches and tar seams
      float seam=band(lat+.04*vnoise(vec2(arc*.6,1.))-.1,.015,w)*.28;
      seam=max(seam,band(mod(arc,61.)-30.+.1*vnoise(vec2(lat*2.,arc*.01)),.03,wa)*.4);
      diffuseColor.rgb*=1.-seam;
      // rubbered-in racing line
      float wob=(vnoise(vec2(arc*.018,4.))-.5)*uHw*.9;
      gRub=exp(-pow((lat-wob)/2.3,2.))*(.65+.35*vnoise(vec2(arc*.12,lat*5.)));
      gRub+=.5*exp(-pow((abs(lat-wob)-1.)/.28,2.))*smoothstep(.45,.8,vnoise(vec2(arc*.03,9.)));
      diffuseColor.rgb*=1.-.42*min(gRub,1.);
      // dust towards the edges
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.21,.18,.14),.4*smoothstep(uHw-1.6,uHw,abs(lat))*fbm(vW.xz*1.3));
      // paint: edge lines, chequered start line, grid slots
      gPaint=band(abs(lat)-(uHw-.42),.1,w);
      float s=min(arc,back);
      if(back<34.||arc<3.){
        float ck=step(.5,fract((floor(lat/.8)+floor((arc<3.?arc:-back)/.8))*.5+.01));
        float on=band(s,1.6,wa)*step(abs(lat),uHw-.6);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(ck>.5?.75:.02),on*.92);
        for(int i=0;i<4;i++){float b=back-(4.+float(i)*6.);float sx=abs(lat)-2.5;
          gPaint=max(gPaint,band(b,.07,wa)*step(abs(sx),1.3));
          gPaint=max(gPaint,band(abs(sx)-1.25,.06,w)*step(0.,b)*step(b,.9));}
      }
      float worn=smoothstep(.18,.5,fbm(vW.xz*3.)+.25-.25*gRub);
      gPaint*=worn;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.72,.71,.67),gPaint);
    }`,
    /* glsl */ `roughnessFactor=mix(clamp(roughnessFactor*.95,.55,1.),.62,.5*min(gRub,1.));roughnessFactor=mix(roughnessFactor,.55,gPaint);`,
  );
}

function kerbMaterial(color: number) {
  const m = scan("concrete", 2).clone();
  return patch(m, "kerb", { uC: { value: new THREE.Color(color) } }, "uniform vec3 uC;", /* glsl */ `{
    float a=vLat.y/1.6,w=fwidth(a);float f=abs(fract(a)-.5)*2.;float s=smoothstep(.5-w,.5+w,f);
    float g=dot(diffuseColor.rgb,vec3(.33))*3.;
    vec3 c=mix(uC,vec3(.74),s)*clamp(g,.6,1.15);
    float dirt=fbm(vW.xz*2.4)*.65+.35*vnoise(vec2(vLat.y*.4,vLat.x*6.));
    diffuseColor.rgb=mix(c,vec3(.07,.065,.06),smoothstep(.42,.85,dirt)*.6);}`, "roughnessFactor=.62;");
}

function wallMaterial(color: number) {
  const m = scan("concrete", 3, 0xffffff, { side: THREE.DoubleSide }).clone();
  return patch(m, "wall", { uC: { value: new THREE.Color(color) } }, "uniform vec3 uC;", /* glsl */ `{
    float a=vLat.y/4.,w=fwidth(a);float f=abs(fract(a)-.5)*2.;float s=smoothstep(.5-w,.5+w,f);
    float joint=1.-smoothstep(.0,.012,abs(fract(vLat.y/4.+.25)-.5));
    vec3 raw=diffuseColor.rgb*1.25;vec3 c=mix(uC*.9,vec3(.72),s);
    float chip=smoothstep(.66,.72,.55*fbm(vec2(vLat.y*5.,vW.y*9.))+.45*vnoise(vec2(vLat.y*.9,vW.y*2.)));
    vec3 col=mix(c*(.8+.35*fbm(vec2(vLat.y*.5,vW.y*2.))),raw,chip*.8);
    col*=mix(.45,1.,smoothstep(0.,.35,vW.y+.12*vnoise(vec2(vLat.y*1.3,2.))));
    diffuseColor.rgb=col*(1.-.6*joint);}`);
}

/** The theme colour, muted to what grass looks like outdoors. */
const lawn = (t: TrackTheme) => new THREE.Color(t.ground).lerp(new THREE.Color(0x6f6a3a), t.glow ? 0.1 : 0.27);

export const groundUniforms = { uTime: { value: 0 } };

export function buildGround(theme: TrackTheme): THREE.Mesh {
  const m = scan("meadow", 1).clone();
  const grass = lawn(theme);
  m.onBeforeCompile = (s) => {
    s.uniforms.uG = { value: grass };
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vW;uniform vec3 uG;${NOISE}`).replace(
      "#include <map_fragment>",
      /* glsl */ `{
      vec2 p=vW.xz;
      vec3 a=texture2D(map,p*.31).rgb,b=texture2D(map,mat2(.8,-.6,.6,.8)*p*.083).rgb;
      float blend=smoothstep(.35,.65,vnoise(p*.21));
      vec3 t=mix(a,b,.35+.3*blend);float l=dot(t,vec3(.3,.55,.15))*2.6;
      float big=fbm(p*.013),mid=fbm(p*.07+9.);
      vec3 lush=uG*1.05,dry=mix(uG,vec3(.33,.27,.1),.5);
      vec3 g=mix(lush,dry,smoothstep(.38,.7,big*.65+mid*.35));
      diffuseColor.rgb=mix(g*l,t*.8,.14)*(.72+.5*mid);
      }`,
    );
  };
  m.customProgramCacheKey = () => "ground";
  const g = new THREE.PlaneGeometry(5000, 5000);
  const uv = g.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1500, uv.getY(i) * 1500);
  m.normalScale.setScalar(0.9);
  const o = mesh(g, m);
  o.rotation.x = -Math.PI / 2;
  return o;
}

/** Hills on the horizon, faded by the haze. */
export function buildHills(cx: number, cz: number, theme: TrackTheme): THREE.Mesh {
  const N = 220;
  const R = 9;
  const pos: number[] = [];
  const idx: number[] = [];
  const noise = (a: number) => 0.5 + 0.22 * Math.sin(a * 3 + 1) + 0.16 * Math.sin(a * 7 + 2.3) + 0.08 * Math.sin(a * 17 + 0.7) + 0.04 * Math.sin(a * 41);
  for (let j = 0; j <= R; j++)
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const r = 1150 + j * 90;
      const t = j / R;
      const h = Math.pow(Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.5), 1.5) * (noise(a) * 190 + 14 * Math.sin(a * 53 + j * 1.9) * t) - 3;
      pos.push(cx + Math.cos(a) * r, h, cz + Math.sin(a) * r);
      if (i < N && j < R) {
        const k = j * (N + 1) + i;
        idx.push(k, k + N + 1, k + 1, k + 1, k + N + 1, k + N + 2);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: new THREE.Color(theme.ground).multiplyScalar(0.45), roughness: 1, side: THREE.DoubleSide }));
}

export function* buildCircuit(track: Track, theme: TrackTheme): Steps<THREE.Group> {
  const g = new THREE.Group();
  const fr = frames(track);
  const m = fr.length - 1;
  const hw = track.halfWidth;
  const total = fr[m]!.arc;
  const night = !!theme.glow;
  const red = 0xa3131a;

  const road: [number, number][] = [];
  for (let j = 0; j <= 8; j++) road.push([hw - (j / 8) * hw * 2, 0.05]);
  yield;
  g.add(mesh(sweep(fr, road, 3.2), roadMaterial(track, total, night)));
  yield;

  // worn earth where grass meets asphalt, gravel on the outside of corners
  const dirt = scan("gravel", 2.5, 0x8d8272, { polygonOffset: true, polygonOffsetFactor: -1 });
  for (const s of [1, -1]) {
    const strip = (a: number, b: number, y0: number, y1: number): [number, number][] => (s > 0 ? [[b, y1], [a, y0]] : [[-a, y0], [-b, y1]]);
    g.add(mesh(sweep(fr, strip(hw - 0.05, hw + 0.45, 0.045, 0.012), 2.5), dirt));
    const outer = runs(fr, 14, (f) => f.k * -s > CORNER);
    for (const [a, b] of outer) g.add(mesh(sweep(fr, strip(hw + 0.4, hw + 3.75, 0.035, 0.035), 2.5, a, b), scan("gravel", 2.5, 0xf4ead8)));
    // kerbs on both sides of every corner: a low ramp with a rounded back
    const kerb: [number, number][] = [[hw + 1.45, 0.03], [hw + 1.3, 0.1], [hw + 0.9, 0.115], [hw + 0.35, 0.075], [hw - 0.05, 0.052]];
    const kp = s > 0 ? kerb : kerb.map(([l, y]): [number, number] => [-l, y]).reverse();
    const km = kerbMaterial(night ? 0xc99a10 : red);
    for (const [a, b] of runs(fr, 7, (f) => Math.abs(f.k) > CORNER)) g.add(mesh(sweep(fr, kp, 2, a, b), km));
    yield;
  }

  // barriers just outside the wall the sim enforces: painted concrete outside corners, steel guard rail elsewhere
  const edge = hw + DEFAULT_PARAMS.wallMargin + 0.8;
  const wall = wallMaterial(night ? 0x1d3f8f : red);
  const steel = plain(0xaab0b4, 0.48, 0.85, { side: THREE.DoubleSide });
  const posts: THREE.Matrix4[] = [];
  const fencePosts: THREE.Matrix4[] = [];
  const fence = fenceMaterial();
  const up = new THREE.Vector3(0, 1, 0);
  const place = (list: THREE.Matrix4[], i: number, lat: number) => {
    const f = fr[i % m]!;
    list.push(new THREE.Matrix4().compose(new THREE.Vector3(f.x + f.lx * lat, 0, f.z + f.lz * lat), new THREE.Quaternion().setFromAxisAngle(up, Math.atan2(-f.lz, f.lx)), new THREE.Vector3(1, 1, 1)));
  };
  for (const s of [1, -1]) {
    const nearStart = (f: Frame) => f.arc < 90 || f.arc > total - 60;
    const isWall = (f: Frame) => f.k * -s > CORNER || nearStart(f);
    const jersey: [number, number][] = [[edge - 0.05, 0], [edge, 0.12], [edge + 0.2, 0.4], [edge + 0.26, 1.0], [edge + 0.46, 1.0], [edge + 0.52, 0.4], [edge + 0.75, 0]];
    const wRuns = runs(fr, 16, isWall);
    const covered = new Array<boolean>(m).fill(false);
    for (const [a, b] of wRuns) {
      g.add(mesh(sweep(fr, jersey.map(([l, y]) => [l * s, y]), 3, a, b), wall, true));
      const f0 = edge + 0.36;
      g.add(mesh(sweep(fr, [[f0 * s, 1.0], [(f0 + 0.02) * s, 3.4], [(f0 - 0.45) * s, 3.9]], 1, a, b), fence, true));
      for (let i = a; i < b; i++) covered[i % m] = true;
      for (let i = a; i < b; i += 3) place(fencePosts, i, f0 * s);
      for (const y of [1.05, 2.2, 3.4]) g.add(mesh(sweep(fr, [[(f0 + 0.03) * s, y], [(f0 + 0.03) * s, y + 0.035]], 1, a, b), steel));
      yield;
    }
    // W-beam guard rail, two high
    const beam = (y: number): [number, number][] => [[0.02, 0], [0.09, 0.05], [0.09, 0.1], [0, 0.155], [0.09, 0.21], [0.09, 0.26], [0.02, 0.31]].map(([l, h]): [number, number] => [(edge + 0.1 - l!) * s, y + h!]);
    let i = covered.indexOf(true);
    if (i < 0) i = 0;
    for (let k = i; k < i + m; ) {
      if (covered[k % m]) {
        k++;
        continue;
      }
      let j = k;
      while (j < i + m && !covered[j % m]) j++;
      for (const y of [0.18, 0.56]) g.add(mesh(sweep(fr, beam(y), 1, k % m, (k % m) + (j - k)), steel, true));
      for (let q = k; q < j; q += 2) place(posts, q, (edge + 0.2) * s);
      k = j;
    }
  }
  const inst = (geo: THREE.BufferGeometry, list: THREE.Matrix4[], mat: THREE.Material) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => im.setMatrixAt(i, t));
    im.castShadow = im.receiveShadow = true;
    im.frustumCulled = false;
    g.add(im);
  };
  inst(new THREE.BoxGeometry(0.12, 0.92, 0.08).translate(0, 0.46, 0), posts, STEEL());
  inst(new THREE.CylinderGeometry(0.04, 0.04, 2.6, 6).translate(0, 2.2, 0), fencePosts, STEEL());
  yield;
  g.add(tyreMarks(fr, hw, m));
  return g;
}

let fenceMat: THREE.MeshStandardMaterial | null = null;
function fenceMaterial() {
  if (fenceMat) return fenceMat;
  const t = canvasTex(256, 256, (c) => {
    c.clearRect(0, 0, 256, 256);
    c.strokeStyle = "#c3c8cc";
    c.lineWidth = 5;
    for (let i = -4; i <= 8; i++) {
      c.beginPath();
      c.moveTo(i * 64, 0);
      c.lineTo(i * 64 + 256, 256);
      c.moveTo(i * 64, 256);
      c.lineTo(i * 64 + 256, 0);
      c.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  fenceMat = new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6, alphaTest: 0.02 });
  return fenceMat;
}

/** Black braking marks into the corners. */
function tyreMarks(fr: Frame[], hw: number, m: number): THREE.Group {
  const g = new THREE.Group();
  const t = canvasTex(64, 256, (c) => {
    const im = c.createImageData(64, 256);
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 64; x++) {
        const e = Math.sin((x / 63) * Math.PI) ** 0.5 * Math.min(1, y / 50, (255 - y) / 90);
        im.data[(y * 64 + x) * 4 + 3] = 255 * e * (0.55 + 0.45 * hash(x * 7 + Math.floor(y / 9)));
      }
    c.putImageData(im, 0, 0);
  });
  const mat = new THREE.MeshStandardMaterial({ color: 0x050505, map: t, transparent: true, opacity: 0.6, roughness: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const [a] of runs(fr, 0, (f) => Math.abs(f.k) > CORNER))
    for (let q = 0; q < 3; q++) {
      const r = hash(a * 3 + q);
      const start = a - 6 - Math.floor(r * 9) + m;
      const len = 9 + Math.floor(hash(a + q * 11) * 10);
      const side = -Math.sign(fr[a % m]!.k);
      const l0 = side * hw * (0.1 + 0.55 * hash(a * 5 + q));
      for (const o of [-0.75, 0.75]) {
        const geo = sweep(fr, [[l0 + o + 0.16, 0.058], [l0 + o - 0.16, 0.058]], 1, start % m, (start % m) + len);
        const uv = geo.attributes.uv!;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, i % 2, Math.floor(i / 2) / len);
        g.add(mesh(geo, mat));
      }
    }
  return g;
}

/** Real 3D grass beside the road, in chunks that are only drawn close to the camera. */
export class Grass {
  group = new THREE.Group();
  private chunks: { m: THREE.InstancedMesh; x: number; z: number }[] = [];

  *grow(track: Track, theme: TrackTheme): Steps<void> {
    const q = quality();
    if (q === "low") return;
    const dens = q === "high" ? 1 : 0.45;
    const fr = frames(track);
    const n = track.points.length;
    const hw = track.halfWidth;
    const cell = new Map<string, number[]>(); // track points on a coarse grid: keeps tufts off every other bit of road
    const C = 24;
    track.points.forEach((p, i) => {
      const k = `${Math.floor(p.x / C)},${Math.floor(p.z / C)}`;
      cell.set(k, [...(cell.get(k) ?? []), i]);
    });
    const onRoad = (x: number, z: number, lim: number) => {
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const i of cell.get(`${Math.floor(x / C) + a},${Math.floor(z / C) + b}`) ?? []) {
            const p = track.points[i]!;
            if ((p.x - x) ** 2 + (p.z - z) ** 2 < lim * lim) return true;
          }
      return false;
    };
    const geo = tuft();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = groundUniforms.uTime;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;").replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec3 o=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
        float far=1.-smoothstep(45.,78.,distance(o,cameraPosition));transformed*=far;
        float b=position.y*position.y*2.2;transformed.x+=b*(.35*sin(uTime*1.9+o.x*.35+o.z*.2)+.12*sin(uTime*5.+o.x*2.));transformed.z+=b*.2*sin(uTime*1.4+o.z*.4);`,
      );
      // both faces of a blade are lit like the lawn below it
      s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;");
    };
    const base = lawn(theme);
    const step = 6;
    const M = new THREE.Matrix4();
    const Q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    for (let i = 0; i < n; i += step) {
      const list: THREE.Matrix4[] = [];
      const add = (count: number, lo: number, hi: number, size: number) => {
        for (let k = 0; k < count; k++) {
          const s = i + Math.random() * step;
          const lat = (lo + Math.random() * (hi - lo)) * (k % 2 ? 1 : -1);
          const f = fr[Math.floor(s * SUB) % (fr.length - 1)]!;
          if (Math.abs(lat) < hw + 3.8 && Math.abs(f.k) > CORNER * 0.5) continue; // kerbs and gravel
          const p = trackPoint(track, s, lat);
          if (Math.abs(lat) > hw + 4 && onRoad(p.x, p.z, hw + 4.6)) continue;
          const sc = size * (0.6 + Math.random() * 0.8);
          list.push(M.clone().compose(new THREE.Vector3(p.x, 0, p.z), Q.setFromAxisAngle(up, Math.random() * 6.3), new THREE.Vector3(sc, sc * (0.7 + Math.random() * 0.6), sc)));
        }
      };
      yield;
      add(900 * dens, hw + 0.5, hw + 3.6, 0.7);
      add(1500 * dens, hw + 4.4, hw + 15, 1.35);
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((t, k) => {
        im.setMatrixAt(k, t);
        im.setColorAt(k, col.copy(base).multiplyScalar(0.75 + Math.random() * 0.6).lerp(new THREE.Color(0x8a7a35), Math.random() ** 3 * 0.5));
      });
      im.receiveShadow = true;
      im.computeBoundingSphere();
      const c = track.points[(i + step / 2) % n]!;
      this.chunks.push({ m: im, x: c.x, z: c.z });
      this.group.add(im);
    }
  }

  update(cam: THREE.Vector3) {
    for (const c of this.chunks) c.m.visible = (c.x - cam.x) ** 2 + (c.z - cam.z) ** 2 < 95 * 95;
  }
}

function tuft(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const nor: number[] = [];
  for (let b = 0; b < 7; b++) {
    const a = b * 2.4 + 0.3;
    const r = 0.03 + 0.1 * hash(b);
    const h = 0.16 + 0.17 * hash(b + 20);
    const lean = 0.05 + 0.13 * hash(b + 40);
    const [cx, cz] = [Math.cos(a) * r, Math.sin(a) * r];
    const [px, pz] = [-Math.sin(a) * 0.012, Math.cos(a) * 0.012];
    const [mx, mz] = [cx + Math.cos(a) * lean * 0.35, cz + Math.sin(a) * lean * 0.35];
    const [tx, tz] = [cx + Math.cos(a) * lean, cz + Math.sin(a) * lean];
    const v = (x: number, y: number, z: number, c: number) => {
      pos.push(x, y, z);
      nor.push(Math.cos(a) * 0.25, 1, Math.sin(a) * 0.25);
      col.push(c, c, c);
    };
    const hm = h * 0.6;
    v(cx - px, 0, cz - pz, 0.4), v(cx + px, 0, cz + pz, 0.4), v(mx - px * 0.8, hm, mz - pz * 0.8, 1);
    v(cx + px, 0, cz + pz, 0.4), v(mx + px * 0.8, hm, mz + pz * 0.8, 1), v(mx - px * 0.8, hm, mz - pz * 0.8, 1);
    v(mx - px * 0.8, hm, mz - pz * 0.8, 1), v(mx + px * 0.8, hm, mz + pz * 0.8, 1), v(tx, h, tz, 1.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return g;
}
