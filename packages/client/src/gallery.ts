// Dev tool (not part of the production build): all character karts side by side, with nameplates.
// Open http://localhost:5173/gallery.html. Add ?t=2 to freeze the orbit at 2 s for screenshots.
// Karts turn slowly so you see front, side and back views.
import * as THREE from "three";
import { CHARACTERS } from "@kart/shared";
import { buildKartMesh, makeNameplate } from "./scene";
import { Graphics } from "./gfx";

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 400);
const gfx = new Graphics(scene, camera);
gfx.resize(innerWidth, innerHeight, Math.min(2, devicePixelRatio));
document.body.appendChild(gfx.renderer.domElement);
gfx.setSky("belgrade", false);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.6 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const zoom = Number(new URLSearchParams(location.search).get("zoom")); // ?zoom=<character id>: close-up
const cols = 4;
const karts = CHARACTERS.map((c, i) => {
  const k = buildKartMesh(c.id);
  k.position.set((i % cols - (cols - 1) / 2) * 7, 0, -Math.floor(i / cols) * 10 + 10);
  k.add(makeNameplate(c.name, c.id));
  scene.add(k);
  return k;
});
const fixed = new URLSearchParams(location.search).get("t");
gfx.renderer.setAnimationLoop((now) => {
  const t = fixed === null ? now / 1000 : Number(fixed);
  karts.forEach((k, i) => (k.rotation.y = t * 0.6 + i * 0.5));
  camera.position.set(0, 14, 26);
  camera.lookAt(0, 0.5, -2);
  const z = new URLSearchParams(location.search).has("zoom") ? karts[zoom] : undefined;
  if (z) {
    camera.position.set(z.position.x, 2.4, z.position.z + 4.6);
    camera.lookAt(z.position.x, 0.85, z.position.z);
  }
  gfx.follow(0, 0, 0);
  gfx.render(0.016);
});
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  gfx.resize(innerWidth, innerHeight, Math.min(2, devicePixelRatio));
});
