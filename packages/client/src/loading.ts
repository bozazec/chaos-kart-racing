import * as THREE from "three";

/**
 * Loading without freezing the page. Building a track, sending it to the graphics card and compiling its shaders are
 * all done in short slices with a pause in between, so menus, clicks and the network keep working meanwhile.
 */

/** Work that can be paused: every `yield` is a point where the page may get a turn. */
export type Steps<T> = Generator<void, T, void>;

const SLICE_MS = 8;

/** Lets everything else that is waiting run first. Not a timer: those are slowed down in background tabs. */
const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => waiting.shift()?.();
export const breathe = () =>
  new Promise<void>((r) => {
    waiting.push(r);
    channel.port2.postMessage(0);
  });

export class Cancelled extends Error {}

/** Waits, without blocking, until the graphics card has dealt with everything sent so far. */
export async function gpuIdle(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return;
  gl.flush();
  const end = performance.now() + 5000;
  do await new Promise((r) => setTimeout(r, 4));
  while (gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED && !gl.isContextLost() && performance.now() < end);
  gl.deleteSync(sync);
}

/**
 * Runs the steps a slice at a time. Throws Cancelled as soon as `alive` says the result is no longer wanted.
 * With `gpu`, waits for the graphics card after every step: otherwise work piles up there and the page stalls on it later.
 */
export async function runSteps<T>(steps: Steps<T>, alive: () => boolean, gpu?: THREE.WebGLRenderer): Promise<T> {
  let until = performance.now() + SLICE_MS;
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (!gpu && performance.now() < until) continue;
    await (gpu ? gpuIdle(gpu) : breathe());
    if (!alive()) throw new Cancelled();
    until = performance.now() + SLICE_MS;
  }
}

/** Old browsers ignore the flip option of createImageBitmap; they get a normal image instead. */
let bitmapsWork: Promise<boolean> | null = null;
const canUseBitmaps = () =>
  (bitmapsWork ??= (async () => {
    try {
      const px = new ImageData(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]), 1, 2);
      const cv = document.createElement("canvas");
      cv.width = 1;
      cv.height = 2;
      const c = cv.getContext("2d")!;
      c.putImageData(px, 0, 0);
      const blob = await new Promise<Blob>((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error("no blob")))));
      c.drawImage(await createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" }), 0, 0);
      return c.getImageData(0, 0, 1, 1).data[2]! > 128;
    } catch {
      return false;
    }
  })());

/** Fills `t` with the picture at `url`, unpacked on another thread: a plain <img> is unpacked while drawing. */
export async function loadInto(t: THREE.Texture, url: string): Promise<void> {
  if (await canUseBitmaps()) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const bmp = await createImageBitmap(await res.blob(), { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
    t.image = bmp;
    t.flipY = false; // already done
    t.onUpdate = () => bmp.close(); // the graphics card has its own copy now
  } else t.image = await new THREE.ImageLoader().loadAsync(url);
  t.needsUpdate = true;
}

type Drawable = THREE.Mesh & { isInstancedMesh?: boolean };
const drawables = (roots: THREE.Object3D[]) => {
  const out: Drawable[] = [];
  for (const r of roots) r.traverse((o) => ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) && out.push(o as Drawable));
  return out;
};
const materialsOf = (o: Drawable) => (Array.isArray(o.material) ? o.material : [o.material]);

/** Hands every shader the objects need to the driver, which compiles them on its own threads. */
export function* compileSteps(renderer: THREE.WebGLRenderer, roots: THREE.Object3D[], scene: THREE.Scene, camera: THREE.Camera, targets: (THREE.WebGLRenderTarget | null)[]): Steps<void> {
  const seen = new Set<string>();
  for (const o of drawables(roots)) {
    const g = o.geometry as THREE.BufferGeometry | undefined;
    const kind = `${!!o.isInstancedMesh}${!!(o as unknown as THREE.InstancedMesh).instanceColor}${o.receiveShadow}${Object.keys(g?.attributes ?? {})}`;
    const key = materialsOf(o).map((m) => m.uuid).join() + kind;
    if (seen.has(key)) continue;
    seen.add(key);
    // an empty stand-in, because compile() walks children too
    for (const t of targets) {
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(t); // output encoding is part of the shader
      const kids = o.children;
      o.children = [];
      try {
        renderer.compile(o, camera, scene);
      } finally {
        o.children = kids;
        renderer.setRenderTarget(before);
      }
      yield;
    }
  }
}

/** Resolves when the driver has finished compiling. Asking for a shader earlier would block until it has. */
export async function shadersReady(renderer: THREE.WebGLRenderer, alive: () => boolean) {
  const end = performance.now() + 20000;
  const pending = () => (renderer.info.programs ?? []).some((p) => !(p as unknown as { isReady(): boolean }).isReady());
  while (pending() && performance.now() < end) {
    await new Promise((r) => setTimeout(r, 15));
    if (!alive()) throw new Cancelled();
  }
}

/** Reads the shaders' inputs back. Drawing would do it too, but then each one waits for the drawing before it. */
export function* uniformSteps(renderer: THREE.WebGLRenderer): Steps<void> {
  for (const p of [...(renderer.info.programs ?? [])]) {
    p.getUniforms();
    p.getAttributes();
    yield;
  }
}

/** Sends the pictures used by the objects to the graphics card, one per step. */
export function* textureSteps(renderer: THREE.WebGLRenderer, roots: THREE.Object3D[], done: Set<THREE.Texture>): Steps<void> {
  for (const o of drawables(roots))
    for (const m of materialsOf(o))
      for (const v of Object.values(m)) {
        const t = v as THREE.Texture | null;
        if (!t?.isTexture || done.has(t) || t.version === 0 || t.isRenderTargetTexture) continue;
        done.add(t);
        renderer.initTexture(t);
        yield;
      }
}

const BATCH_BYTES = 2.5e6;

/**
 * Draws all objects of the scene once, a few at a time, whether or not they are in view: that is what sends their shapes
 * to the graphics card. `draw` must render the scene. Everything is put back between steps.
 */
export function* drawSteps(scene: THREE.Scene, draw: () => void): Steps<void> {
  const list = drawables([scene]);
  const bytes = (o: Drawable) => {
    let n = 0;
    for (const a of Object.values(o.geometry?.attributes ?? {})) n += (a as THREE.BufferAttribute).array?.byteLength ?? 0;
    return n + ((o as unknown as THREE.InstancedMesh).instanceMatrix?.array.byteLength ?? 0);
  };
  for (let i = 0; i < list.length; ) {
    const batch = new Set<THREE.Object3D>();
    for (let sum = 0; i < list.length && sum < BATCH_BYTES && batch.size < 40; i++) {
      batch.add(list[i]!);
      sum += bytes(list[i]!);
    }
    const undo: (() => void)[] = [];
    // hidden through layers, not `visible`: that would hide the children as well
    scene.traverse((o) => {
      const { visible, frustumCulled } = o;
      const mask = o.layers.mask;
      if ((o as THREE.Light).isLight) return;
      undo.push(() => {
        o.visible = visible;
        o.frustumCulled = frustumCulled;
        o.layers.mask = mask;
      });
      o.visible = true;
      o.frustumCulled = false;
      if (!batch.has(o)) o.layers.mask = 0;
    });
    try {
      draw();
    } finally {
      undo.forEach((f) => f());
    }
    yield;
  }
}
