import * as THREE from "three";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type { TrackScenery } from "@kart/shared";
import { gpuIdle, loadInto } from "./loading";
import { isTouchDevice } from "./touch";

/**
 * Lighting and image pipeline: HDR sky (image based light + visible sky), a sun with shadows that follow the player,
 * filmic tone mapping, bloom. Three quality levels; the game drops a level by itself when it can't keep up.
 *   URL ?gfx=low|medium|high forces a level.
 */
export type Quality = "low" | "medium" | "high";
const LEVELS: Quality[] = ["low", "medium", "high"];
const forced = new URLSearchParams(location.search).get("gfx") as Quality | null;
let level = forced && LEVELS.includes(forced) ? LEVELS.indexOf(forced) : isTouchDevice ? 0 : 2;
export const quality = (): Quality => LEVELS[level]!;

interface Sky {
  /** direct sun / floodlight */
  sun: number;
  sunColor: number;
  env: number;
  background: number;
  exposure: number;
  fog: number;
  /** fog density */
  density: number;
}
const SKIES: Record<TrackScenery, Sky> = {
  belgrade: { sun: 4.6, sunColor: 0xfff0d8, env: 1.35, background: 1.15, exposure: 0.9, fog: 0xa9bfd6, density: 0.0011 },
  budapest: { sun: 4.4, sunColor: 0xffc188, env: 1.4, background: 1.1, exposure: 0.95, fog: 0xcdb39a, density: 0.0014 },
  skopje: { sun: 1.5, sunColor: 0xcfdcff, env: 0.55, background: 0.22, exposure: 1.0, fog: 0x141824, density: 0.0022 },
  nis: { sun: 4.4, sunColor: 0xfff4e2, env: 1.7, background: 1.1, exposure: 0.85, fog: 0xb4c8dc, density: 0.001 },
};

let env: THREE.Texture | null = null;
/** Current image based light, for pictures taken outside the main scene (store thumbnails, gallery). */
export const currentEnv = () => env;

const SHADOW_HALF = 75;

export class Graphics {
  readonly renderer: THREE.WebGLRenderer;
  readonly sun = new THREE.DirectionalLight(0xffffff, 4);
  readonly headlight = new THREE.SpotLight(0xfff2d8, 0, 70, 0.5, 0.6, 1.2);
  private sunDir = new THREE.Vector3(0.4, 0.8, 0.3);
  private composer: EffectComposer | null = null;
  private pmrem: THREE.PMREMGenerator;
  private loads = new Map<TrackScenery, Promise<{ env: THREE.Texture; bg: THREE.Texture; dir: THREE.Vector3 }>>();
  private wanted: TrackScenery | null = null;
  private night = false;

  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    this.renderer = new THREE.WebGLRenderer({ antialias: quality() === "low" && !isTouchDevice, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -SHADOW_HALF;
    c.right = c.top = SHADOW_HALF;
    c.near = 1;
    c.far = 420;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    this.sun.castShadow = true;
    scene.add(this.sun, this.sun.target, this.headlight, this.headlight.target);
    this.apply();
  }

  private apply() {
    const q = quality();
    this.sun.shadow.mapSize.setScalar(q === "high" ? 3072 : q === "medium" ? 2048 : 1024);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.composer?.dispose();
    this.composer = null;
    if (q === "low") return;
    const size = this.renderer.getSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q === "high" ? 4 : 2 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.55, 1.0));
    this.composer.addPass(new OutputPass());
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(size.x, size.y);
  }

  /** One quality level down. False when already at the bottom, or when the level was forced by the URL. */
  lower(): boolean {
    if (forced || level === 0) return false;
    level--;
    this.apply();
    return true;
  }

  resize(w: number, h: number, ratio: number) {
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    this.composer?.setPixelRatio(ratio);
    this.composer?.setSize(w, h);
  }

  private async picture(url: string) {
    const t = new THREE.Texture();
    await loadInto(t, url);
    return t;
  }

  /** Sky picture to cube map, which is what gets drawn. The picture is large: it goes to the graphics card in strips. */
  private async toCube(bg: THREE.Texture) {
    const r = this.renderer;
    const img = bg.image as ImageBitmap;
    const { width, height } = img;
    const cube = new THREE.WebGLCubeRenderTarget(height);
    if (!(img instanceof ImageBitmap)) {
      bg.mapping = THREE.EquirectangularReflectionMapping;
      bg.colorSpace = THREE.SRGBColorSpace;
      cube.fromEquirectangularTexture(r, bg);
      bg.dispose();
      return cube;
    }
    const flat = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false, colorSpace: THREE.SRGBColorSpace });
    flat.texture.mapping = THREE.EquirectangularReflectionMapping;
    r.initRenderTarget(flat);
    const rows = Math.ceil(height / 16);
    for (let y = 0; y < height; y += rows) {
      const bmp = await createImageBitmap(img, 0, y, width, Math.min(rows, height - y), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      const strip = new THREE.Texture(bmp as unknown as HTMLImageElement);
      r.copyTextureToTexture(strip, flat.texture, null, new THREE.Vector2(0, y));
      await gpuIdle(r);
      bmp.close();
    }
    img.close();
    cube.fromEquirectangularTexture(r, flat.texture);
    flat.dispose();
    return cube;
  }

  private load(id: TrackScenery) {
    let p = this.loads.get(id);
    if (!p) {
      p = (async () => {
        const [hdr, bg] = await Promise.all([new RGBELoader().setDataType(THREE.FloatType).loadAsync(`/sky/${id}.hdr`), this.picture(`/sky/${id}.webp`)]);
        // The sun is the brightest pixel of the sky: shadows then agree with the picture. It is clamped afterwards,
        // because the directional light already stands in for it.
        const { data, width, height } = hdr.image as unknown as { data: Float32Array; width: number; height: number };
        let best = -1;
        let at = 0;
        for (let i = 0; i < (width * height) / 2; i++) {
          const v = data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!;
          if (v > best) {
            best = v;
            at = i;
          }
        }
        for (let i = 0; i < data.length; i++) data[i] = Math.min(data[i]!, 12);
        const phi = (((at % width) + 0.5) / width - 0.5) * Math.PI * 2;
        const el = Math.max(0.3, (0.5 - (Math.floor(at / width) + 0.5) / height) * Math.PI); // no lower than 17 degrees
        const dir = new THREE.Vector3(Math.cos(phi) * Math.cos(el), Math.sin(el), Math.sin(phi) * Math.cos(el));
        hdr.mapping = THREE.EquirectangularReflectionMapping;
        hdr.needsUpdate = true;
        // one thing at a time, so that no single frame has to wait for all of it
        await gpuIdle(this.renderer);
        const e = this.pmrem.fromEquirectangular(hdr).texture;
        hdr.dispose();
        await gpuIdle(this.renderer);
        const cube = await this.toCube(bg);
        await gpuIdle(this.renderer);
        return { env: e, bg: cube.texture, dir };
      })();
      this.loads.set(id, p);
      p.catch(() => this.loads.delete(id));
    }
    return p;
  }

  /** Resolves once the sky is in place (or has been given up on). */
  setSky(id: TrackScenery, night: boolean): Promise<void> {
    const s = SKIES[id];
    this.wanted = id;
    this.night = night;
    this.renderer.toneMappingExposure = s.exposure;
    this.sun.intensity = s.sun;
    this.sun.color.setHex(s.sunColor);
    this.scene.fog = new THREE.FogExp2(s.fog, s.density);
    this.scene.environmentIntensity = s.env;
    this.scene.backgroundIntensity = s.background;
    if (!this.scene.background) this.scene.background = new THREE.Color(s.fog);
    this.headlight.intensity = night ? 90 : 0;
    return this.load(id).then(
      (r) => {
        if (this.wanted !== id) return;
        env = r.env;
        this.scene.environment = r.env;
        this.scene.background = r.bg;
        this.sunDir.copy(night ? new THREE.Vector3(0.45, 0.85, 0.28) : r.dir).normalize();
      },
      (e) => {
        console.warn("sky failed to load, using a plain one", e);
        this.scene.background = new THREE.Color(s.fog);
        this.scene.add(new THREE.HemisphereLight(0xffffff, 0x556655, 1));
      },
    );
  }

  /** Keep the shadowed area around (and ahead of) the kart, moving in whole texels so edges don't shimmer. */
  follow(x: number, z: number, heading: number) {
    const cx = x + Math.sin(heading) * SHADOW_HALF * 0.6;
    const cz = z + Math.cos(heading) * SHADOW_HALF * 0.6;
    const step = (SHADOW_HALF * 2) / this.sun.shadow.mapSize.x;
    const right = new THREE.Vector3(0, 1, 0).cross(this.sunDir).normalize();
    const up = this.sunDir.clone().cross(right);
    const c = new THREE.Vector3(cx, 0, cz);
    const a = Math.round(c.dot(right) / step) * step;
    const b = Math.round(c.dot(up) / step) * step;
    const d = c.dot(this.sunDir);
    c.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(this.sunDir, d);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(this.sunDir, 220);
    if (this.night) {
      this.headlight.position.set(x + Math.sin(heading) * 1.2, 0.9, z + Math.cos(heading) * 1.2);
      this.headlight.target.position.set(x + Math.sin(heading) * 22, 0, z + Math.cos(heading) * 22);
    }
  }

  /** Where the scene gets drawn to: shaders differ between the composer's buffer and the screen itself. */
  targets(): (THREE.WebGLRenderTarget | null)[] {
    return this.composer ? [this.tiny, null] : [null];
  }
  private tiny = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType });

  /** Draws into a few pixels nobody sees, to get things onto the graphics card cheaply. */
  renderHidden() {
    this.renderer.shadowMap.autoUpdate = true;
    this.renderer.setRenderTarget(this.tiny);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.shadowMap.autoUpdate = false;
  }

  render(dt: number) {
    this.renderer.info.reset();
    this.renderer.shadowMap.autoUpdate = true;
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.renderer.shadowMap.autoUpdate = false; // the mirror reuses this frame's shadows
  }
}
