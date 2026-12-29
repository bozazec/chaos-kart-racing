import * as THREE from "three";

/** Soft sprites for smoke, dust, flames and sparks. Two pools: normal blending (smoke) and additive (fire). */
interface P {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number; life: number;
  s0: number; s1: number;
  r: number; g: number; b: number; a: number;
}
const MAX = 700;

class Pool {
  points: THREE.Points;
  private list: P[] = [];
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private size = new Float32Array(MAX);
  constructor(additive: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("aCol", new THREE.BufferAttribute(this.col, 4));
    g.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uAdd: { value: additive ? 1 : 0 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec4 aCol;attribute float aSize;varying vec4 vC;varying float vS;void main(){vC=aCol;vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;vS=fract(position.x*.37+aSize);
        vC.a*=smoothstep(1.5,5.,-p.z);gl_PointSize=min(700.,aSize*projectionMatrix[1][1]*HEIGHT/-p.z);}`.replace("HEIGHT", "uH").replace("attribute vec4", "uniform float uH;attribute vec4"),
      fragmentShader: `uniform float uAdd;varying vec4 vC;varying float vS;
        float h(vec2 p){return fract(sin(dot(p,vec2(12.99,78.23)))*43758.5);}
        float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
        void main(){vec2 q=gl_PointCoord-.5;float d=length(q)*2.;float k=.55*n(gl_PointCoord*3.+vS*40.)+.45*n(gl_PointCoord*7.+vS*90.);
        float a=smoothstep(1.,.15,d+(k-.5)*.9)*vC.a;gl_FragColor=vec4(vC.rgb*mix(.75+.5*k,1.,uAdd),a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    m.uniforms.uH = { value: 400 };
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
  }
  add(p: P) {
    if (this.list.length >= MAX) this.list.shift();
    this.list.push(p);
  }
  step(dt: number, height: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uH!.value = height / 2;
    this.list = this.list.filter((p) => (p.age += dt) < p.life);
    const drag = Math.exp(-1.8 * dt);
    this.list.forEach((p, i) => {
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vx *= drag; p.vy *= drag; p.vz *= drag;
      const t = p.age / p.life;
      this.pos.set([p.x, p.y, p.z], i * 3);
      this.col.set([p.r, p.g, p.b, p.a * Math.min(1, t * 8) * (1 - t) ** 1.3], i * 4);
      this.size[i] = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
    });
    const g = this.points.geometry;
    g.setDrawRange(0, this.list.length);
    for (const k of ["position", "aCol", "aSize"]) g.attributes[k]!.needsUpdate = true;
  }
}

const R = (a: number) => (Math.random() - 0.5) * 2 * a;
export class Particles {
  private smoke = new Pool(false);
  private fire = new Pool(true);
  private acc = new Map<string, number>();
  constructor(scene: THREE.Scene) {
    scene.add(this.smoke.points, this.fire.points);
  }
  /** How many to emit this frame for a steady rate, per source. */
  private due(key: string, rate: number, dt: number) {
    const v = (this.acc.get(key) ?? 0) + rate * dt;
    this.acc.set(key, v % 1);
    return Math.min(8, Math.floor(v));
  }
  tyreSmoke(key: string, x: number, z: number, dt: number, dirt: boolean, light: number) {
    for (let i = this.due(key, dirt ? 45 : 38, dt); i > 0; i--) {
      const c = dirt ? [0.33 * light, 0.27 * light, 0.18 * light] : [0.62 * light, 0.62 * light, 0.64 * light];
      this.smoke.add({ x: x + R(0.2), y: 0.25, z: z + R(0.2), vx: R(1), vy: 0.7 + Math.random(), vz: R(1), age: 0, life: 0.7 + Math.random() * 0.6, s0: 0.5, s1: 2.6, r: c[0]!, g: c[1]!, b: c[2]!, a: dirt ? 0.4 : 0.26 });
    }
  }
  exhaust(key: string, x: number, y: number, z: number, vx: number, vz: number, dt: number, trail = false) {
    for (let i = this.due(key, 130, dt); i > 0; i--)
      this.fire.add({ x: x + R(0.06), y: y + R(0.06), z: z + R(0.06), vx: vx + R(0.8), vy: R(0.5), vz: vz + R(0.8), age: 0, life: 0.1 + Math.random() * 0.14, s0: 0.5, s1: 0.12, r: 5, g: 1.7, b: 0.4, a: 0.7 });
    if (trail)
      for (let i = this.due(key + "s", 60, dt); i > 0; i--) this.smoke.add({ x, y, z, vx: R(0.4), vy: 0.3, vz: R(0.4), age: 0, life: 1.1, s0: 0.3, s1: 1.7, r: 0.6, g: 0.6, b: 0.6, a: 0.35 });
  }
  explosion(x: number, y: number, z: number) {
    for (let i = 0; i < 46; i++) this.fire.add({ x: x + R(0.5), y: y + R(0.4), z: z + R(0.5), vx: R(9), vy: Math.random() * 9, vz: R(9), age: 0, life: 0.3 + Math.random() * 0.45, s0: 1.2, s1: 3.6, r: 6, g: 2.1 + Math.random(), b: 0.5, a: 0.6 });
    for (let i = 0; i < 34; i++) this.fire.add({ x, y, z, vx: R(26), vy: Math.random() * 18, vz: R(26), age: 0, life: 0.5 + Math.random() * 0.5, s0: 0.16, s1: 0.05, r: 12, g: 6, b: 2, a: 1 });
    for (let i = 0; i < 34; i++) this.smoke.add({ x: x + R(0.8), y: y + Math.random(), z: z + R(0.8), vx: R(5), vy: 2 + Math.random() * 5, vz: R(5), age: 0, life: 1.4 + Math.random() * 1.4, s0: 1.4, s1: 6, r: 0.07, g: 0.065, b: 0.06, a: 0.65 });
  }
  /** Sprite sizes depend on the height in pixels of the picture being drawn. */
  viewHeight(h: number) {
    for (const p of [this.smoke, this.fire]) (p.points.material as THREE.ShaderMaterial).uniforms.uH!.value = h / 2;
  }
  update(dt: number, height: number) {
    this.smoke.step(dt, height);
    this.fire.step(dt, height);
  }
}
