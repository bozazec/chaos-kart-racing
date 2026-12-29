import * as THREE from "three";
import { characterById } from "@kart/shared";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildKartBody } from "./kartmodel";

const headTex = new Map<number, THREE.CanvasTexture>();
const HEAD_ZOOM = 0.9; // < 1 zooms the art in so the head outline reaches the edge of the ball
/**
 * One texture for the whole head ball: left half = face, right half = back of head (roster art), over a skin/hair
 * fill that shows at the sides. Vertex UVs project each half straight along z (see build3DKart).
 */
function headTexture(id: number, custom?: string | null): THREE.CanvasTexture {
  let t = custom ? undefined : headTex.get(id);
  if (t) return t;
  const { skin, hair } = characterById(id).kart;
  const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
  const cv = document.createElement("canvas");
  cv.width = 512;
  cv.height = 256;
  const ctx = cv.getContext("2d")!;
  const base = () => {
    ctx.fillStyle = css(skin);
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = css(hair);
    ctx.fillRect(0, 0, 512, 90);
  };
  base();
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (custom) {
    // player's own photo: same image on the front and the back half
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, 256, 256);
      ctx.drawImage(img, 256, 0, 256, 256);
      t!.needsUpdate = true;
    };
    img.src = custom;
    return t;
  }
  headTex.set(id, t);
  headArt.set(
    id,
    Promise.all(
      (["f", "b"] as const).map(
        (v, i) =>
          new Promise<void>((done) => {
            const img = new Image();
            img.onload = () => {
              ctx.drawImage(img, i * 256, 0, 256, 256);
              t!.needsUpdate = true;
              done();
            };
            img.onerror = () => done(); // plain skin/hair colours stay
            img.src = `/art/heads/h${id}${v}.png`;
          }),
      ),
    ).then(() => undefined),
  );
  return t;
}

const headArt = new Map<number, Promise<void>>();
/** Resolves once a character's head art is painted on its texture (for pictures taken outside the game loop). */
export function loadHeadArt(id: number): Promise<void> {
  headTexture(id);
  return headArt.get(id) ?? Promise.resolve();
}

function headBall(id: number, custom?: string | null): THREE.Mesh {
  const R = 0.46;
  const geo = new THREE.SphereGeometry(R, 48, 32);
  const pos = geo.attributes.position!;
  const uv = geo.attributes.uv!;
  for (let i = 0; i < pos.count; i++) {
    const front = pos.getZ(i) >= 0;
    const u = (front ? pos.getX(i) : -pos.getX(i)) / R;
    const v = pos.getY(i) / R;
    uv.setXY(i, ((u * HEAD_ZOOM * 0.5 + 0.5) * 0.5) + (front ? 0 : 0.5), v * HEAD_ZOOM * 0.5 + 0.5);
  }
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: headTexture(id, custom), roughness: 0.8, metalness: 0 }));
  m.position.y = 0.98;
  return m;
}

/** Soft dark patch under the kart: grounds it where the shadow map is too coarse. */
let blobMat: THREE.MeshBasicMaterial | null = null;
function contactShadow(): THREE.Mesh {
  if (!blobMat) {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 64;
    const c = cv.getContext("2d")!;
    const gr = c.createRadialGradient(32, 32, 4, 32, 32, 32);
    gr.addColorStop(0, "rgba(0,0,0,.8)");
    gr.addColorStop(0.55, "rgba(0,0,0,.5)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = gr;
    c.fillRect(0, 0, 64, 64);
    blobMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 3.9), blobMat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.07;
  return m;
}

/** A character's kart with its driver, facing +z. The body tilts on its own (see animateKart). */
export function buildKartMesh(characterId: number, customHead?: string | null, gold = false): THREE.Group {
  const g = new THREE.Group();
  const body = buildKartBody(characterId, gold);
  const head = headBall(characterId, customHead);
  head.position.set(0, 1.6, -0.25);
  head.castShadow = true;
  body.add(head);
  g.add(body, contactShadow());
  g.userData.body = body;

  // effects, toggled from snapshot state
  const shield = new THREE.Mesh(new THREE.SphereGeometry(2.3, 48, 32), shieldMaterial(0x59b8ff));
  shield.position.y = 1.0;
  shield.visible = false;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.045, 10, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xc040ff).multiplyScalar(2.5) }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 2.6;
  ring.visible = false;
  const ice = new THREE.Mesh(new THREE.IcosahedronGeometry(1.75, 1).scale(0.95, 0.62, 1.15), new THREE.MeshPhysicalMaterial({ color: 0xa8e0ff, transparent: true, opacity: 0.45, roughness: 0.08, clearcoat: 1, flatShading: true, depthWrite: false }));
  ice.position.y = 0.75;
  ice.visible = false;
  g.add(shield, ring, ice);
  g.userData.shield = shield;
  g.userData.ring = ring;
  g.userData.ice = ice;
  return g;
}

/** Energy bubble: bright at the rim, almost clear in the middle. */
function shieldMaterial(color: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color(color) }, uT: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: "varying vec3 vN,vV,vP;void main(){vP=position;vec4 p=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-p.xyz);gl_Position=projectionMatrix*p;}",
    fragmentShader: `uniform vec3 uC;uniform float uT;varying vec3 vN,vV,vP;void main(){float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),2.6);
      float w=.5+.5*sin(vP.y*9.-uT*5.);gl_FragColor=vec4(uC*(f*1.7+.06+.05*w),1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
}

const avatarImgs = new Map<number, HTMLImageElement>();
function avatarImg(id: number): HTMLImageElement {
  let img = avatarImgs.get(id);
  if (!img) {
    img = new Image();
    img.src = `/art/characters/c${id}.jpg`;
    avatarImgs.set(id, img);
  }
  return img;
}

/** Floating "portrait + name" tag above a kart. Redraws itself once the portrait has loaded. */
export function makeNameplate(name: string, characterId: number): THREE.Sprite {
  const W = 360;
  const Hh = 100;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = Hh;
  const ctx = canvas.getContext("2d")!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const c = characterById(characterId);
  const draw = () => {
    ctx.clearRect(0, 0, W, Hh);
    ctx.fillStyle = "rgba(10,16,34,.78)";
    ctx.beginPath();
    ctx.roundRect(4, 8, W - 8, Hh - 16, 40);
    ctx.fill();
    const color = "#" + c.color.toString(16).padStart(6, "0");
    ctx.save();
    ctx.beginPath();
    ctx.arc(52, Hh / 2, 36, 0, Math.PI * 2);
    ctx.clip();
    const img = avatarImg(characterId);
    if (img.complete && img.naturalWidth) ctx.drawImage(img, 0, img.naturalHeight * 0.1, img.naturalWidth, img.naturalWidth, 16, Hh / 2 - 36, 72, 72);
    else {
      ctx.fillStyle = color;
      ctx.fillRect(16, 14, 72, 72);
    }
    ctx.restore();
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(52, Hh / 2, 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.font = "700 36px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(name.slice(0, 12), 100, Hh / 2 + 2, W - 116);
    tex.needsUpdate = true;
  };
  draw();
  const img = avatarImg(characterId);
  if (!img.complete) img.addEventListener("load", draw, { once: true });
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(4.0, 1.11, 1);
  sprite.position.y = 3.9;
  return sprite;
}

export function setKartEffects(kart: THREE.Group, fx: { shield?: boolean; confused?: boolean; slowed?: boolean }, t = 0) {
  const shield = kart.userData.shield as THREE.Mesh;
  shield.visible = !!fx.shield;
  (shield.material as THREE.ShaderMaterial).uniforms.uT!.value = t;
  const ring = kart.userData.ring as THREE.Mesh;
  ring.visible = !!fx.confused;
  ring.rotation.set(Math.PI / 2 + Math.sin(t * 5) * 0.25, Math.cos(t * 5) * 0.25, 0);
  (kart.userData.ice as THREE.Mesh).visible = !!fx.slowed;
}

/** Floating item box: a glass cube in a metal frame around a glowing core. The shapes are shared by all boxes. */
let boxParts: [THREE.BufferGeometry, THREE.Material][] | null = null;
export function buildItemBox(): THREE.Group {
  if (!boxParts) {
    const S = 1.5;
    const bars: THREE.BufferGeometry[] = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const r of [0, 1, 2]) {
      const g = new RoundedBoxGeometry(S + 0.1, 0.1, 0.1, 2, 0.03).translate(0, (a * S) / 2, (b * S) / 2);
      if (r === 1) g.rotateZ(Math.PI / 2);
      if (r === 2) g.rotateY(Math.PI / 2);
      bars.push(g);
    }
    boxParts = [
      [mergeGeometries(bars), new THREE.MeshStandardMaterial({ color: 0xdfe6ea, metalness: 1, roughness: 0.22 })],
      [new THREE.IcosahedronGeometry(0.42, 0), new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xff9a10, emissiveIntensity: 2.4, roughness: 0.3, flatShading: true })],
      [new THREE.BoxGeometry(S, S, S), new THREE.MeshPhysicalMaterial({ color: 0x39b8ff, transparent: true, opacity: 0.32, roughness: 0.05, clearcoat: 1, depthWrite: false })],
    ];
  }
  const g = new THREE.Group();
  for (const [geo, m] of boxParts) {
    const o = new THREE.Mesh(geo, m);
    o.castShadow = !m.transparent;
    g.add(o);
  }
  g.position.y = 1.4;
  return g;
}

const cast = <T extends THREE.Object3D>(g: T): T => {
  g.traverse((o) => (o.castShadow = true));
  return g;
};

export function buildMissile(): THREE.Group {
  const g = new THREE.Group();
  const shell = new THREE.MeshPhysicalMaterial({ color: 0xe9ebe8, roughness: 0.35, clearcoat: 0.6 });
  const red = new THREE.MeshPhysicalMaterial({ color: 0xb01414, roughness: 0.3, clearcoat: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.4, metalness: 0.9 });
  // body with an ogive nose, turned on a lathe
  const prof = (p: [number, number][]) => new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r, y)), 28).rotateX(Math.PI / 2);
  g.add(new THREE.Mesh(prof([[0.2, -0.95], [0.24, -0.85], [0.24, 0.7]]), shell), new THREE.Mesh(prof([[0.241, 0.68], [0.235, 0.9], [0.19, 1.15], [0.11, 1.38], [0, 1.52]]), red), new THREE.Mesh(prof([[0.242, 0.3], [0.246, 0.34], [0.246, 0.44], [0.242, 0.48]]), red), new THREE.Mesh(prof([[0.12, -0.9], [0.19, -1.12], [0.17, -1.12], [0.05, -0.92]]), dark));
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.34, 0.42).translate(0, 0.38, -0.72), red);
    fin.rotation.z = (i * Math.PI) / 2 + Math.PI / 4;
    g.add(fin);
  }
  g.position.y = 0.9;
  return cast(g);
}

/** Shahed-136 style loitering drone: slim fuselage, big delta wing with tip fins, pusher prop at the back. Faces +z. */
export function buildDrone(): THREE.Group {
  const g = new THREE.Group();
  const grey = new THREE.MeshStandardMaterial({ color: 0xcfd3c4, roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a3f36, roughness: 0.7 });
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 3.2, 10), grey);
  fus.rotation.x = Math.PI / 2;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.9, 10), grey);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 2.05;
  // delta wing: apex forward, wide at the back
  const wg = new THREE.BufferGeometry();
  wg.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 1.4, -1.7, 0, -1.5, 1.7, 0, -1.5], 3));
  wg.computeVertexNormals();
  const wing = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0xd9dccf, side: THREE.DoubleSide, roughness: 0.6 }));
  wing.position.y = 0.02;
  g.add(fus, nose, wing);
  for (const x of [-1.7, 1.7]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.7), dark);
    fin.position.set(x, 0.3, -1.4);
    g.add(fin);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.3, 8), dark);
  hub.rotation.x = Math.PI / 2;
  hub.position.z = -1.75;
  const prop = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.05, 0.1), dark);
  prop.position.z = -1.92;
  g.add(hub, prop);
  g.userData.prop = prop;
  return cast(g);
}

/** Oil slick: an irregular black puddle that mirrors the sky, with a faint rainbow film. */
let oil: [THREE.BufferGeometry, THREE.Material] | null = null;
export function buildOil(): THREE.Mesh {
  if (!oil) {
    const sh = new THREE.Shape();
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const r = 1.85 + 0.22 * Math.sin(a * 3 + 1) + 0.13 * Math.sin(a * 5) + 0.06 * Math.sin(a * 11);
      if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    oil = [new THREE.ShapeGeometry(sh), new THREE.MeshPhysicalMaterial({ color: 0x050507, roughness: 0.04, metalness: 0.1, iridescence: 1, iridescenceIOR: 1.6, iridescenceThicknessRange: [150, 520], clearcoat: 1, polygonOffset: true, polygonOffsetFactor: -4 })];
  }
  const m = new THREE.Mesh(...oil);
  m.receiveShadow = true;
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.075;
  return m;
}

/** Floating "+10 XP" label that rises out of the kart; bigger awards are gold and larger. */
export function makeXpPop(xp: number, why: string): THREE.Sprite {
  const cv = document.createElement("canvas");
  cv.width = 512;
  cv.height = 128;
  const ctx = cv.getContext("2d")!;
  const big = xp >= 40;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 12;
  ctx.strokeStyle = "rgba(20,10,40,.95)";
  ctx.font = `900 ${big ? 78 : 64}px system-ui, sans-serif`;
  ctx.strokeText(`+${xp} XP`, 256, 48);
  ctx.fillStyle = big ? "#ffd23f" : "#7dffb0";
  ctx.fillText(`+${xp} XP`, 256, 48);
  ctx.font = "800 34px system-ui, sans-serif";
  ctx.lineWidth = 8;
  ctx.strokeText(why, 256, 108);
  ctx.fillStyle = "#fff";
  ctx.fillText(why, 256, 108);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
  sp.renderOrder = 20;
  const w = big ? 6 : 4.4;
  sp.scale.set(w, w / 4, 1);
  sp.userData.w = w;
  return sp;
}
