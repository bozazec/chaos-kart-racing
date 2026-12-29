import * as THREE from "three";
import { buildTrackById, characterById, cleanCharacter, cleanTrackId, Cosmetic, nearestOnTrack, Phase, SPECIAL_CD, trackDef, type Track } from "@kart/shared";
import { buildItemBox, buildKartMesh, loadHeadArt, buildDrone, buildMissile, buildOil, makeNameplate, makeXpPop, setKartEffects } from "./scene";
import { Graphics, quality } from "./gfx";
import { buildCircuit, buildGround, buildHills, Grass, groundUniforms } from "./circuit";
import { animateKart, kartSpeed, kartSteer } from "./kartmodel";
import { Particles } from "./particles";
import { buildScenery } from "./scenery";
import { buildProps } from "./props";
import { Cancelled, compileSteps, drawSteps, runSteps, shadersReady, textureSteps, uniformSteps, type Steps } from "./loading";
import { texturesLoaded } from "./materials";
import type { Forest } from "./vegetation";
import { Minimap } from "./minimap";
import type { RenderKart, Session } from "./session";
import { HostSession } from "./net/host";
import { ClientSession } from "./net/client";
import { requestReset } from "./input";
import { isTouchDevice, setTouchControlsVisible, setTouchItem, setTouchSpecial } from "./touch";
import { getCustomHead } from "./customhead";
import { initMusic } from "./music";
import { addXp as addXpLater, adminClearItems, adminGrant, getProgress, initProgress } from "./progress";
import { initProgressHud } from "./hudprogress";
import { CosmeticsFx, renderCosmeticThumb } from "./cosmeticsfx";
import { activeCosmetics, initStore } from "./store";
import { RewardTracker } from "./rewards";
import { playXpSound } from "./sfx";
import { askName, createHome, createRoomUI, injectStyles, ITEM_INFO, safeGet, safeSet } from "./ui";

let track: Track = buildTrackById(0);

injectStyles();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.3, 2600);
const gfx = new Graphics(scene, camera);
const renderer = gfx.renderer;
// Lower pixel-ratio cap on phones. Frame time is also watched below; resolution, then quality, drop if needed.
const maxRatio = isTouchDevice ? 1.5 : 2;
let pixelRatio = Math.min(devicePixelRatio, maxRatio);
gfx.resize(innerWidth, innerHeight, pixelRatio);
document.body.appendChild(renderer.domElement);
const particles = new Particles(scene);

// ---- track scene: rebuilt whenever the room's track changes ----
const minimap = new Minimap();
if (isTouchDevice) minimap.compact(true);
let trackGroup: THREE.Group | null = null;
let grass: Grass | null = null;
let forest: Forest | null = null;
let night = false;
let boxMeshes: THREE.Group[] = []; // item boxes live on the track; the session says which are available
let shownTrack = -1;
let loading = false; // the 3D view is behind the loading cover and isn't drawn
let loadRun = 0;
const uploaded = new Set<THREE.Texture>(); // pictures already on the graphics card
let startWhenReady: (() => void) | null = null; // "Start race" pressed while the track was still loading

const cover = document.createElement("div");
cover.style.cssText = "position:fixed;inset:0;pointer-events:none;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:10px;padding-bottom:max(28px,env(safe-area-inset-bottom));box-sizing:border-box;background:radial-gradient(circle at 50% 35%,#24406b,#0b1222 75%);color:#fff;font:700 20px system-ui,sans-serif;text-shadow:0 1px 3px #000;transition:opacity .35s";
const coverText = document.createElement("div");
const coverBar = document.createElement("div");
coverBar.style.cssText = "width:min(320px,60vw);height:8px;border-radius:4px;background:rgba(255,255,255,.2);overflow:hidden";
const coverFill = document.createElement("div");
coverFill.style.cssText = "width:100%;height:100%;border-radius:4px;background:#ffd23f;transform-origin:left;transform:scaleX(0);transition:transform .25s";
coverBar.append(coverFill);
cover.append(coverText, coverBar);
document.body.appendChild(cover);
const progress = (f: number) => (coverFill.style.transform = `scaleX(${f})`);

/** Everything standing on the track, built in small steps. */
function* buildTrackGroup(t: Track, def: ReturnType<typeof trackDef>): Steps<{ group: THREE.Group; grass: Grass; forest: Forest }> {
  const dark = !!def.theme.glow;
  const group = yield* buildCircuit(t, def.theme);
  const s = yield* buildScenery(t, def.scenery, dark);
  const lawn = new Grass();
  yield* lawn.grow(t, def.theme);
  const xs = t.points.map((p) => p.x);
  const zs = t.points.map((p) => p.z);
  group.add(buildGround(def.theme));
  yield;
  group.add(buildHills((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2, def.theme));
  yield;
  group.add(s.group, yield* buildProps(t, dark, def.startSign), lawn.group);
  return { group, grass: lawn, forest: s.forest };
}

/** One of everything that can turn up mid-race, so that nothing has to be prepared while driving. */
function raceExtras() {
  const g = new THREE.Group();
  const kart = buildKartMesh(0); // brings its shield, confusion ring and ice along
  kart.add(makeNameplate("", 0));
  g.add(buildMissile(), buildDrone(), buildOil(), buildItemBox(), kart);
  g.position.set(track.points[0]!.x, -40, track.points[0]!.z);
  return g;
}

/** Switches to a track. The rules (sim, minimap) switch at once; the 3D view follows when it has loaded. */
async function applyTrack(id: number): Promise<void> {
  const run = ++loadRun;
  const alive = () => run === loadRun;
  const def = trackDef(id);
  track = buildTrackById(id);
  shownTrack = id;
  night = !!def.theme.glow;
  loading = true;
  coverText.textContent = `Loading ${track.name}…`;
  cover.style.opacity = "1";
  progress(0.05);
  if (trackGroup) {
    scene.remove(trackGroup);
    // materials and textures are shared between tracks; the geometry is not
    trackGroup.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      (o as THREE.Mesh).geometry?.dispose();
    });
  }
  trackGroup = grass = forest = null;
  for (const m of boxMeshes) scene.remove(m);
  boxMeshes = track.itemBoxes.map((b) => {
    const m = buildItemBox();
    m.position.x = b.x;
    m.position.z = b.z;
    scene.add(m);
    return m;
  });
  minimap.setTrack(track);
  camInit = false; // don't swoop the camera across the map
  const extras = raceExtras();
  try {
    const sky = gfx.setSky(def.scenery, night);
    const built = await runSteps(buildTrackGroup(track, def), alive);
    progress(0.3);
    await sky; // its light is part of every shader
    if (!alive()) return;
    progress(0.4);
    const roots = [built.group, extras, scene];
    await runSteps(compileSteps(renderer, roots, scene, camera, gfx.targets()), alive);
    progress(0.5);
    await texturesLoaded();
    if (!alive()) return;
    progress(0.65);
    await runSteps(textureSteps(renderer, roots, uploaded), alive, renderer);
    progress(0.75);
    await shadersReady(renderer, alive);
    await runSteps(uniformSteps(renderer), alive);
    progress(0.85);
    scene.add(built.group, extras);
    trackGroup = built.group;
    gfx.follow(track.points[0]!.x, track.points[0]!.z, track.spawn.heading);
    await runSteps(drawSteps(scene, () => gfx.renderHidden()), alive, renderer);
    ({ grass, forest } = built);
    progress(1);
  } catch (e) {
    if (e instanceof Cancelled) return;
    console.error("track failed to load completely", e);
  } finally {
    scene.remove(extras);
    if (alive()) {
      loading = false;
      cover.style.opacity = "0";
      const go = startWhenReady;
      startWhenReady = null;
      go?.();
    }
  }
}
/** Runs `go` now, or as soon as the track is there: nobody should miss the start behind a loading screen. */
function whenLoaded(go: () => void) {
  if (!loading) return go();
  startWhenReady = go;
  coverText.textContent = `Loading ${track.name}… the race starts when it's ready`;
}
const objMeshes = new Map<number, THREE.Object3D>();
const objLast = new Map<number, { x: number; z: number; type: number; y: number }>();
const xpPops: THREE.Sprite[] = [];
const DRONE_Y = 6.5; // about 5 car heights above the track

const karts = new Map<number, THREE.Group>();
const kartChar = new Map<number, number>();
const kartHead = new Map<number, string | null>(); // custom head image each built kart uses (own kart only)
const kartGold = new Map<number, boolean>(); // "Gold Chrome" store item: the paint is part of the kart mesh
// store items (styling only): every player's active ones arrive in the room state and are drawn here
const cosFx = new CosmeticsFx(scene);
const finishSeen = new Set<number>(); // slots whose finish has had its confetti
let sentCos = 0; // my item mask as the room knows it
const plates = new Map<number, { key: string; sprite: THREE.Sprite }>();
function kartFor(slot: number) {
  let m = karts.get(slot);
  if (!m) {
    const head = slot === session?.mySlot ? getCustomHead() : null;
    kartHead.set(slot, head);
    m = buildKartMesh(kartChar.get(slot) ?? 0, head, kartGold.get(slot) ?? false);
    scene.add(m);
    karts.set(slot, m);
  }
  return m;
}

// ---- HUD + overlays ----
const hud = document.createElement("div");
hud.style.cssText = "position:fixed;top:12px;left:12px;color:#fff;font:600 18px/1.4 system-ui,sans-serif;text-shadow:0 1px 3px #000;pointer-events:none;white-space:pre";
document.body.appendChild(hud);
const banner = document.createElement("div");
banner.style.cssText = "position:fixed;left:0;right:0;bottom:18%;display:none;justify-content:center;color:#fff;font:700 40px system-ui,sans-serif;text-shadow:0 2px 6px #000;text-align:center;white-space:pre;pointer-events:none";
document.body.appendChild(banner);
// rear-view mirror: second camera into a scissored strip at the top centre of the screen
const rearCam = new THREE.PerspectiveCamera(60, 3.4, 0.3, 1500);
const mirrorBox = document.createElement("div");
mirrorBox.style.cssText = "position:fixed;top:10px;display:none;box-sizing:border-box;border:3px solid rgba(255,255,255,.75);border-radius:14px;box-shadow:0 2px 10px rgba(0,0,0,.6);pointer-events:none;color:rgba(255,255,255,.8);font:700 10px system-ui,sans-serif;letter-spacing:1px;padding:2px 8px";
mirrorBox.textContent = "REAR";
document.body.appendChild(mirrorBox);
const mirrorRect = () => {
  const w = Math.round(Math.min(340, innerWidth * 0.46));
  return { w, h: Math.round(w * 0.29), x: Math.round((innerWidth - w) / 2), y: 10 };
};
const itemSlot = document.createElement("div");
itemSlot.style.cssText = "position:fixed;bottom:62px;left:50%;transform:translateX(-50%);min-width:84px;height:84px;padding:0 10px;box-sizing:border-box;border-radius:16px;background:rgba(10,16,34,.6);border:2px solid rgba(255,255,255,.4);color:#fff;font:700 13px system-ui,sans-serif;display:none;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;text-shadow:0 1px 3px #000";
document.body.appendChild(itemSlot);
let itemShown = -1;
const spSlot = document.createElement("div");
spSlot.style.cssText = "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);width:min(260px,60vw);height:38px;border-radius:12px;background:rgba(10,16,34,.6);border:2px solid rgba(160,230,255,.6);color:#fff;font:700 14px system-ui,sans-serif;display:none;align-items:center;justify-content:center;pointer-events:none;text-shadow:0 1px 3px #000;overflow:hidden";
const spFill = document.createElement("div");
spFill.style.cssText = "position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(120,220,255,.35)";
const spText = document.createElement("div");
spText.style.cssText = "position:relative";
spSlot.append(spFill, spText);
document.body.appendChild(spSlot);
let spShown = "";
initMusic();
const storeThumbs = new Map<string, string>();
const toastXp = initProgressHud(
  initStore(async (c) => {
    const character = cleanCharacter(Number(safeGet("kart.char")));
    const key = `${character}|${c.id}`;
    const have = storeThumbs.get(key);
    if (have) return have;
    await loadHeadArt(character);
    const url = renderCosmeticThumb(renderer, c.bit, character);
    if (url) storeThumbs.set(key, url);
    return url;
  }),
);
const progressLoaded = initProgress();
const rewards = new RewardTracker((xp, why) => {
  toastXp(xp, why);
  playXpSound(xp);
  const km = session ? karts.get(session.mySlot) : undefined;
  if (km) {
    const pop = makeXpPop(xp, why);
    pop.position.set(km.position.x, 2.2, km.position.z);
    pop.userData.age = 0;
    pop.userData.dx = (Math.random() - 0.5) * 1.2;
    scene.add(pop);
    xpPops.push(pop);
  }
  void addXpLater(xp);
});
const leaveBtn = document.createElement("button");
leaveBtn.textContent = "Leave (Esc)";
leaveBtn.style.cssText = "position:fixed;top:58px;right:12px;display:none;padding:8px 16px;font:600 15px system-ui,sans-serif;cursor:pointer;border-radius:8px;border:0;z-index:5";
document.body.appendChild(leaveBtn);
const restartBtn = document.createElement("button");
restartBtn.textContent = "Restart";
restartBtn.style.cssText = "position:fixed;top:58px;right:120px;display:none;padding:8px 16px;font:600 15px system-ui,sans-serif;cursor:pointer;border-radius:8px;border:0;z-index:5";
restartBtn.addEventListener("click", () => session?.restart?.());
document.body.appendChild(restartBtn);

const resetBtn = document.createElement("button");
resetBtn.textContent = "↺ Checkpoint (R)";
resetBtn.title = "Back to the last checkpoint";
resetBtn.style.cssText = "position:fixed;top:100px;right:12px;display:none;padding:8px 16px;font:600 15px system-ui,sans-serif;cursor:pointer;border-radius:8px;border:0;z-index:5";
resetBtn.addEventListener("click", requestReset);
document.body.appendChild(resetBtn);
const wrongWay = document.createElement("div");
wrongWay.textContent = "⚠ Wrong direction!";
wrongWay.style.cssText = "position:fixed;left:0;right:0;top:22%;display:none;justify-content:center;color:#ff5a4d;font:800 44px system-ui,sans-serif;text-shadow:0 2px 8px #000,0 0 18px rgba(255,60,40,.6);pointer-events:none;text-align:center";
document.body.appendChild(wrongWay);
let wrongT = 0;

const camPos = new THREE.Vector3();
const camTarget = new THREE.Vector3();
let camHeading = 0;
let camInit = false;
let session: Session | null = null;
// test/debug hook
const debug: Record<string, unknown> = { get track() { return track; }, get session() { return session; }, get scene() { return scene; }, get loading() { return loading; }, camera, applyTrack, info: () => ({ ...renderer.info.render, quality: quality(), pixelRatio }) };
(window as unknown as Record<string, unknown>).__kart = debug;
// Admin tools for testing, in `pnpm dev` and in builds made with VITE_ADMIN=1 only (a normal build has none of this):
//   console:  __kart.admin.coins(500)   __kart.admin.xp(2000)   __kart.admin.clearItems()   (negative numbers take away)
//   URL:      ?coins=500 and/or ?xp=2000  (for phones; applied once, then removed from the address)
if (import.meta.env.DEV || import.meta.env.VITE_ADMIN === "1") {
  const report = () => {
    const p = getProgress();
    console.info(`[admin] ${p.coins} coins · ${p.xp} XP · items: ${Object.keys(p.items).join(", ") || "none"}`);
  };
  debug.admin = {
    coins: (n = 100) => adminGrant(n).then(report),
    xp: (n = 1000) => adminGrant(0, n).then(report),
    clearItems: () => adminClearItems().then(report),
  };
  void progressLoaded.then(async () => {
    const url = new URL(location.href);
    const coins = Number(url.searchParams.get("coins")) || 0;
    const xp = Number(url.searchParams.get("xp")) || 0;
    if (!coins && !xp) return;
    await adminGrant(coins, xp);
    report();
    url.searchParams.delete("coins");
    url.searchParams.delete("xp");
    history.replaceState(null, "", url);
  });
}
void applyTrack(cleanTrackId(Number(safeGet("kart.track"))));

const roomUI = createRoomUI({
  startRace: () => whenLoaded(() => session?.startRace?.()),
  toLobby: () => session?.toLobby?.(),
  restart: () => whenLoaded(() => session?.restart?.()),
  setCharacter: (id) => {
    session?.setCharacter?.(id);
    safeSet("kart.char", String(id));
  },
  setTrack: (id) => {
    session?.setTrack?.(id);
    safeSet("kart.track", String(id));
  },
});

const home = createHome({
  solo: (name, character) => void start("solo", { name, character }),
  create: (name, roomName, character) => void start("host", { name, roomName, character }),
  join: (code, name, character) => void start("join", { name, code, character }),
});
home.show();

async function start(kind: "solo" | "host" | "join", o: { name: string; character: number; roomName?: string; code?: string }) {
  home.error(kind === "solo" ? "" : "connecting…");
  const cosmetics = activeCosmetics();
  sentCos = cosmetics;
  try {
    if (kind === "join") {
      session = await ClientSession.join(o.code!, { name: o.name, character: o.character, cosmetics, forceRelay: new URLSearchParams(location.search).has("relay") });
    } else {
      const h = new HostSession(cleanTrackId(Number(safeGet("kart.track"))), o.name, o.character, cosmetics);
      session = h;
      if (kind === "host") await h.listen(o.roomName ?? "Kart room");
    }
    home.hide();
    leaveBtn.style.display = "block";
    resetBtn.style.display = "block";
    restartBtn.style.display = session.restart ? "block" : "none";
    document.title = kind === "host" ? "Hosting · Kart" : "Kart";
  } catch (e) {
    session?.dispose();
    session = null;
    home.error(e instanceof Error ? e.message : String(e));
  }
}

function leave() {
  if (!session) return;
  session.dispose();
  session = null;
  startWhenReady = null;
  for (const m of karts.values()) scene.remove(m);
  karts.clear();
  kartChar.clear();
  kartGold.clear();
  cosFx.clear();
  finishSeen.clear();
  plates.clear();
  minimap.show(false);
  for (const m of objMeshes.values()) scene.remove(m);
  objMeshes.clear();
  objLast.clear();
  itemSlot.style.display = "none";
  spSlot.style.display = "none";
  spShown = "";
  itemShown = -1;
  setTouchItem("");
  camInit = false;
  hud.textContent = "";
  banner.style.display = "none";
  leaveBtn.style.display = "none";
  resetBtn.style.display = "none";
  wrongWay.style.display = "none";
  wrongT = 0;
  restartBtn.style.display = "none";
  roomUI.hide();
  setTouchControlsVisible(false);
  document.title = "Kart";
  history.replaceState(null, "", location.pathname);
  home.error("");
  home.show();
}
leaveBtn.addEventListener("click", leave);
addEventListener("keydown", (e) => {
  if (e.code === "Escape") leave();
  if (e.code === "KeyL") session?.toLobby?.();
  if (e.code === "ArrowLeft") watchDelta = -1;
  if (e.code === "ArrowRight") watchDelta = 1;
});
// lobby / waiting-for-next-round: left/right arrows switch whose kart the camera follows
let watchSlot: number | null = null;
let watchDelta = 0;

// host tab hidden => sim still runs (worker) but rendering/input stop: warn via title
document.addEventListener("visibilitychange", () => {
  if (session?.isHost && session.roomCode) document.title = document.hidden ? "⚠ Hosting: keep this tab visible" : "Hosting · Kart";
});

const urlJoin = new URLSearchParams(location.search).get("join");
if (urlJoin) {
  home.prefill(urlJoin);
  void (async () => {
    const n = safeGet("kart.name")?.trim() || (await askName());
    if (n) void start("join", { name: n, character: Number(safeGet("kart.char")) || 0, code: urlJoin.toUpperCase() });
  })();
}

// ---- render loop ----
let lastFrame = performance.now();
let slowFrames = 0;
let fastFrames = 0;
/** Adaptive resolution: ~120 slow frames in a row (<~35 fps) -> -20% pixel ratio; recover slowly when fast. */
function adaptResolution(dtMs: number) {
  if (dtMs > 28) {
    slowFrames++;
    fastFrames = 0;
  } else if (dtMs < 20) {
    fastFrames++;
    slowFrames = Math.max(0, slowFrames - 1);
  }
  const next = slowFrames > 120 ? Math.max(0.75, pixelRatio * 0.8) : fastFrames > 600 ? Math.min(Math.min(devicePixelRatio, maxRatio), pixelRatio * 1.15) : pixelRatio;
  if (next !== pixelRatio) {
    pixelRatio = next;
    gfx.resize(innerWidth, innerHeight, pixelRatio);
    slowFrames = fastFrames = 0;
  } else if (slowFrames > 120) {
    // already at the lowest resolution: take a quality level off instead
    slowFrames = 0;
    if (gfx.lower() && quality() === "low" && grass) grass.group.visible = false;
  }
}
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  if (session && !loading) adaptResolution(now - lastFrame);
  lastFrame = now;
  if (session?.closedReason) {
    const reason = session.closedReason;
    leave();
    home.error(`⚠ ${reason}`);
  }
  if (session) {
    session.update(now);
    if (session.trackId() !== shownTrack) void applyTrack(session.trackId());
    // bought something / an item ran out: tell the room
    const myCos = activeCosmetics();
    if (myCos !== sentCos) {
      sentCos = myCos;
      session.setCosmetics?.(myCos);
    }
    const rv = session.room();
    // character changed (lobby switch / new player) or gold paint bought/expired: rebuild that kart in the new style
    for (const p of rv.players) {
      const wantHead = p.slot === session.mySlot ? getCustomHead() : null;
      const gold = ((p.cos ?? 0) & Cosmetic.Gold) !== 0;
      if (kartChar.get(p.slot) !== p.character || (kartGold.get(p.slot) ?? false) !== gold || (karts.has(p.slot) && kartHead.get(p.slot) !== wantHead)) {
        kartChar.set(p.slot, p.character);
        kartGold.set(p.slot, gold);
        const km = karts.get(p.slot);
        if (km) {
          scene.remove(km);
          karts.delete(p.slot);
          plates.delete(p.slot);
        }
      }
    }
    const info = new Map(rv.players.map((p) => [p.slot, p]));
    const rendered = session.render(now);
    const present = new Set<number>();
    let focus = null as { x: number; z: number; heading: number; slot?: number } | null;
    let boosting = false;
    const t = now / 1000;
    const wv = session.world(now);
    boxMeshes.forEach((m, i) => {
      m.visible = ((wv.boxMask >>> i) & 1) === 1;
      m.rotation.y = t * 2;
      m.position.y = 1.4 + Math.sin(t * 3 + i) * 0.25;
    });
    const seen = new Set<number>();
    for (const o of wv.objects) {
      seen.add(o.id);
      let m = objMeshes.get(o.id);
      if (!m) {
        m = o.type === 3 ? buildMissile() : o.type === 5 ? buildDrone() : buildOil();
        scene.add(m);
        objMeshes.set(o.id, m);
      }
      m.position.x = o.x;
      m.position.z = o.z;
      const last = objLast.get(o.id);
      if ((o.type === 3 || o.type === 5) && last && (o.x !== last.x || o.z !== last.z)) m.rotation.y = Math.atan2(o.x - last.x, o.z - last.z);
      if (o.type === 5) {
        m.position.y = DRONE_Y;
        const prop = m.userData.prop as THREE.Object3D | undefined;
        if (prop) prop.rotation.z += 1.5;
      }
      if (o.type === 3) particles.exhaust(`o${o.id}`, o.x - Math.sin(m.rotation.y) * 1.3, 0.9, o.z - Math.cos(m.rotation.y) * 1.3, 0, 0, dt, true);
      objLast.set(o.id, { x: o.x, z: o.z, type: o.type, y: o.type === 5 ? DRONE_Y : 0.9 });
    }
    for (let i = xpPops.length - 1; i >= 0; i--) {
      const p = xpPops[i]!;
      const a = (p.userData.age += dt);
      const k = a / 1.4;
      p.position.y += dt * (3.2 - 1.6 * k);
      p.userData.ox = (p.userData.ox ?? 0) + dt * p.userData.dx;
      const owner = session ? karts.get(session.mySlot) : undefined;
      if (owner) {
        p.position.x = owner.position.x + p.userData.ox; // stays with the kart as it speeds on
        p.position.z = owner.position.z;
      }
      const grow = a < 0.15 ? 0.4 + (a / 0.15) * 0.8 : 1.2 - Math.min(0.2, (a - 0.15) * 0.3);
      p.scale.set(p.userData.w * grow, (p.userData.w / 4) * grow, 1);
      (p.material as THREE.SpriteMaterial).opacity = k < 0.6 ? 1 : Math.max(0, 1 - (k - 0.6) / 0.4);
      if (k >= 1) {
        scene.remove(p);
        (p.material as THREE.SpriteMaterial).map?.dispose();
        p.material.dispose();
        xpPops.splice(i, 1);
      }
    }
    for (const [id, m] of objMeshes) {
      if (!seen.has(id)) {
        scene.remove(m);
        objMeshes.delete(id);
        const gone = objLast.get(id);
        if (gone && (gone.type === 3 || gone.type === 5)) {
          // missile/drone is gone: it hit something
          particles.explosion(gone.x, gone.type === 5 ? 1.2 : gone.y, gone.z);
        }
        objLast.delete(id);
      }
    }
    for (const k of rendered) {
      const m = kartFor(k.slot);
      m.position.set(k.x, 0, k.z);
      m.rotation.y = k.heading;
      setKartEffects(m, k, t);
      animateKart(m, dt);
      kartParticles(k, m, dt);
      cosFx.update(k.slot, m, info.get(k.slot)?.cos ?? 0, rv.phase, t, dt);
      // floating portrait + name (hidden on your own kart: it would sit in your camera)
      const pi = info.get(k.slot);
      const plateKey = `${pi?.name ?? ""}|${pi?.character ?? 0}`;
      let pl = plates.get(k.slot);
      if (!pl || pl.key !== plateKey) {
        if (pl) m.remove(pl.sprite);
        pl = { key: plateKey, sprite: makeNameplate(pi?.name ?? "", pi?.character ?? 0) };
        m.add(pl.sprite);
        plates.set(k.slot, pl);
      }
      pl.sprite.visible = k.slot !== session.mySlot;
      present.add(k.slot);
      if (k.slot === session.mySlot) {
        focus = k;
        boosting = !!k.boosting;
      }
    }
    const canWatch = rv.phase === Phase.Lobby || rv.waiting;
    if (!canWatch) watchSlot = null;
    else {
      if (watchDelta && rendered.length > 1) {
        const slots = rendered.map((k) => k.slot).sort((a, b) => a - b);
        const i = slots.indexOf(watchSlot ?? session.mySlot);
        watchSlot = slots[(i + watchDelta + slots.length) % slots.length]!;
        camInit = false; // cut to the new kart
      }
      const w = watchSlot !== null ? rendered.find((k) => k.slot === watchSlot) : undefined;
      if (w) focus = w;
      else watchSlot = null;
    }
    watchDelta = 0;
    focus ??= rendered[0] ?? null; // spectate while waiting for next round
    for (const [slot, m] of karts) {
      if (!present.has(slot)) {
        scene.remove(m);
        karts.delete(slot);
        plates.delete(slot);
        cosFx.remove(slot);
      }
    }
    // "Victory Confetti": goes off once when its owner crosses the line (the last finisher only shows up in the results)
    if (rv.phase === Phase.Lobby || rv.phase === Phase.Countdown) finishSeen.clear();
    else
      for (const p of rv.players) {
        if (p.finishTime < 0 || finishSeen.has(p.slot)) continue;
        finishSeen.add(p.slot);
        const km = karts.get(p.slot);
        if (km && (p.cos ?? 0) & Cosmetic.Confetti) cosFx.burst(km.position.x, km.position.z);
      }
    cosFx.frame(dt);
    minimap.show(true);
    minimap.update(rendered.map((k) => ({ x: k.x, z: k.z, color: "#" + characterById(kartChar.get(k.slot) ?? 0).color.toString(16).padStart(6, "0"), me: k.slot === session!.mySlot })));
    if (focus) {
      // the camera swings round after the kart rather than with it: a key press turns the kart at full rate at once
      const swing = Math.atan2(Math.sin(focus.heading - camHeading), Math.cos(focus.heading - camHeading));
      camHeading = camInit ? camHeading + swing * (1 - Math.exp(-7 * dt)) : focus.heading;
      const fx = Math.sin(camHeading);
      const fz = Math.cos(camHeading);
      const target = new THREE.Vector3(focus.x - fx * 9, 4.5, focus.z - fz * 9);
      if (!camInit) {
        camPos.copy(target);
        camTarget.copy(target);
        camInit = true;
      }
      // Exact follow for a target moving steadily during the frame. A plain lerp trails by a different distance when
      // a frame takes longer, which shows as a bump at speed.
      if (dt > 0) {
        const k = 6;
        const lag = target.clone().sub(camTarget).divideScalar(k * dt);
        camPos.sub(camTarget).add(lag).multiplyScalar(Math.exp(-k * dt)).add(target).sub(lag);
        camTarget.copy(target);
      }
      camera.position.copy(camPos);
      camera.lookAt(focus.x + fx * 5, 1, focus.z + fz * 5);
      const fov = boosting ? 80 : 65;
      if (Math.abs(camera.fov - fov) > 0.05) {
        camera.fov += (fov - camera.fov) * (1 - Math.exp(-8 * dt));
        camera.updateProjectionMatrix();
      }
    }

    mirrorFocus = focus;
    roomUI.update(rv, { mySlot: session.mySlot, isHost: session.isHost, code: session.roomCode });
    const h = session.hud();
    const st = h.me;
    // joystick, item and special buttons: only while driving. They come up with the countdown, so thumbs are in place at GO.
    setTouchControlsVisible(!!st && !rv.waiting && (rv.phase === Phase.Countdown || rv.phase === Phase.Race));
    const heldItem = st && !rv.waiting && rv.phase === Phase.Race ? st.item : -1;
    if (heldItem !== itemShown) {
      itemShown = heldItem;
      const info = ITEM_INFO[heldItem];
      itemSlot.style.display = heldItem < 0 ? "none" : "flex";
      itemSlot.replaceChildren(
        ...(info
          ? [Object.assign(document.createElement("div"), { textContent: info.icon, style: "font-size:40px;line-height:1" }), Object.assign(document.createElement("div"), { textContent: isTouchDevice ? info.name : `${info.name} · Space` })]
          : [Object.assign(document.createElement("div"), { textContent: "ITEM", style: "opacity:.5" })]),
      );
      setTouchItem(info?.icon ?? "");
    }
    // character special: meter on desktop, ring on the touch button
    const me = rv.players.find((p) => p.slot === session!.mySlot);
    if (st && me && !rv.waiting && rv.phase === Phase.Race) {
      const sp = characterById(me.character).special;
      const charge = 1 - Math.min(1, st.spCd / SPECIAL_CD);
      const ready = st.spCd === 0;
      const key = `${me.character}|${Math.round(charge * 50)}|${ready}`;
      if (key !== spShown) {
        spShown = key;
        spFill.style.width = `${Math.round(charge * 100)}%`;
        spText.textContent = ready ? `${sp.icon} ${sp.name} · READY${isTouchDevice ? "" : " (E)"}` : `${sp.icon} ${sp.name} · ${Math.ceil(st.spCd / 60)} s`;
        setTouchSpecial(sp.icon, ready ? 1 : charge);
      }
      spSlot.style.display = isTouchDevice ? "none" : "flex";
    } else {
      spSlot.style.display = "none";
      spShown = "";
    }
    const mine = rv.players.find((p) => p.slot === session!.mySlot);
    rewards.frame({
      now,
      phase: rv.phase,
      waiting: !!rv.waiting,
      racers: rv.players.filter((p) => !p.waiting).length,
      mySlot: session.mySlot,
      pos: mine?.pos ?? 0,
      lap: st?.lap ?? 0,
      finished: !!st?.finished,
      karts: new Map(rendered.map((k) => [k.slot, { x: k.x, z: k.z, stunned: !!k.stunned }])),
      objects: wv.objects,
    });
    const keys = isTouchDevice ? "Joystick: drive · ITEM · ★ special · ↺ checkpoint" : "WASD/arrows · Space item · E special" + (session.isHost ? " · L lobby" : "") + " · R checkpoint";
    if (st && !rv.waiting) {
      const pos = rv.phase === Phase.Race || rv.phase === Phase.Results ? `Pos ${mine?.pos || "–"}/${rv.players.filter((p) => !p.waiting).length}\n` : "";
      hud.textContent = `${pos}Lap ${Math.min(st.lap + 1, track.laps)}/${track.laps}\n${(Math.abs(st.speed) * 3.6).toFixed(0)} km/h${st.offTrack ? "  (off track)" : ""}\n${h.raceTime.toFixed(2)} s${st.shield ? `\n🛡 Shield ${Math.ceil(st.shieldT / 60)} s` : ""}\n${h.info}\n${keys}`;
    } else hud.textContent = `${h.info}\n${keys}`;
    if (canWatch && rendered.length > 1) {
      const ws = watchSlot ?? session.mySlot;
      hud.textContent += `\n◀ ▶ watching: ${info.get(ws)?.name ?? "?"}${ws === session.mySlot ? " (you)" : ""}`;
    }
    // driving against the track for 2 s -> warning
    let backwards = false;
    if (st && !rv.waiting && rv.phase === Phase.Race && !st.finished && st.stunT === 0 && Math.abs(st.speed) > 3) {
      const a = track.points[st.segIdx]!;
      const b = track.points[(st.segIdx + 1) % track.points.length]!;
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const dir = Math.sign(st.speed);
      backwards = ((Math.sin(st.heading) * (b.x - a.x) + Math.cos(st.heading) * (b.z - a.z)) / l) * dir < -0.3;
    }
    wrongT = backwards ? wrongT + dt : 0;
    wrongWay.style.display = wrongT > 2 ? "flex" : "none";
    if (st?.finished && rv.phase === Phase.Race) {
      banner.style.display = "flex";
      banner.textContent = `Finished! ${h.raceTime.toFixed(2)} s`;
    } else banner.style.display = "none";
  }
  // home screen: a slow flight around the start of the circuit
  if (!session) {
    const p = track.points[0]!;
    const a = now / 14000;
    camera.position.set(p.x + Math.sin(a) * 34, 11, p.z + Math.cos(a) * 34);
    camera.lookAt(p.x, 3, p.z);
  }
  if (loading) {
    mirrorBox.style.display = "none";
    return;
  }
  const view = debug.view as number[] | undefined; // console: __kart.view = [camX, camY, camZ, lookX, lookY, lookZ]
  if (view) {
    camera.position.set(view[0]!, view[1]!, view[2]!);
    camera.lookAt(view[3]!, view[4]!, view[5]!);
  }
  const eye = mirrorFocus && session ? mirrorFocus : { x: track.points[0]!.x, z: track.points[0]!.z, heading: track.spawn.heading };
  gfx.follow(eye.x, eye.z, eye.heading);
  groundUniforms.uTime.value = now / 1000;
  grass?.update(camera.position);
  forest?.update(camera.position);
  particles.update(dt, innerHeight * pixelRatio);
  gfx.render(dt);
  renderMirror();
}
/** Smoke, dust and flames that follow from what a kart is doing. */
function kartParticles(k: RenderKart, m: THREE.Group, dt: number) {
  const v = Math.abs(kartSpeed(m));
  const [fx, fz] = [Math.sin(k.heading), Math.cos(k.heading)];
  const light = night ? 0.25 : 1;
  const hit = nearestOnTrack(track, k.x, k.z, trackHint.get(k.slot) ?? 0, trackHint.has(k.slot) ? 15 : track.points.length >> 1);
  trackHint.set(k.slot, hit.idx);
  if (hit.dist > track.halfWidth * 3) trackHint.delete(k.slot); // teleported: search the whole lap next time
  const dirt = hit.dist > track.halfWidth + 0.4 && v > 6;
  const slide = k.stunned ? v > 2 : Math.abs(kartSteer(m)) > 0.36 && v > 24;
  if (dirt || slide) for (const s of [-1, 1]) particles.tyreSmoke(`${k.slot}t${s}`, k.x - fx + fz * s * 0.95, k.z - fz - fx * s * 0.95, dt, dirt, light);
  if (k.boosting) for (const s of [-1, 1]) particles.exhaust(`${k.slot}e${s}`, k.x - fx * 1.65 + fz * s * 0.32, 0.6, k.z - fz * 1.65 - fx * s * 0.32, fx * v * 0.75, fz * v * 0.75, dt);
}
const trackHint = new Map<number, number>();
let mirrorFocus: { x: number; z: number; heading: number; slot?: number } | null = null;
function renderMirror() {
  const f = session ? mirrorFocus : null;
  const r = mirrorRect();
  if (!f) {
    mirrorBox.style.display = "none";
    return;
  }
  Object.assign(mirrorBox.style, { display: "block", left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  const fx = Math.sin(f.heading);
  const fz = Math.cos(f.heading);
  rearCam.position.set(f.x + fx * 0.8, 2.1, f.z + fz * 0.8);
  rearCam.lookAt(f.x - fx * 30, 1.4, f.z - fz * 30);
  rearCam.aspect = r.w / r.h;
  rearCam.updateProjectionMatrix();
  const own = karts.get(f.slot ?? session!.mySlot); // the kart the camera follows: don't film its insides
  if (own) own.visible = false;
  if (grass) grass.group.visible = false; // too small to see in the mirror
  particles.viewHeight(r.h * pixelRatio);
  renderer.autoClear = false;
  renderer.setScissorTest(true);
  renderer.setViewport(r.x, innerHeight - r.y - r.h, r.w, r.h);
  renderer.setScissor(r.x, innerHeight - r.y - r.h, r.w, r.h);
  renderer.clear();
  renderer.render(scene, rearCam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, innerWidth, innerHeight);
  renderer.autoClear = true;
  if (own) own.visible = true;
  if (grass) grass.group.visible = quality() !== "low";
}
requestAnimationFrame(frame);

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  gfx.resize(innerWidth, innerHeight, pixelRatio);
});
