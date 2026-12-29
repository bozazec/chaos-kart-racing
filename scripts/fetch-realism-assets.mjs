// Downloads the CC0 scanned materials and HDR skies the renderer uses (https://polyhaven.com, licence CC0) and shrinks
// them for the web. The results are committed, so this only has to run again to change the selection.
//   npm i --no-save sharp && node scripts/fetch-realism-assets.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
const sharp = createRequire(join(process.env.SHARP_DIR ?? process.cwd(), "x.js"))("sharp");
const OUT = new URL("../packages/client/public/", import.meta.url).pathname;
const UA = { headers: { "User-Agent": "asset-fetch/1.0" } };

const MATERIALS = {
  asphalt: "asphalt_track",
  grass: "sparse_grass",
  meadow: "leafy_grass",
  gravel: "gravel_floor",
  concrete: "concrete_wall_008",
  stone: "old_stone_wall",
  ashlar: "white_sandstone_bricks",
  plaster: "white_plaster_02",
  tiles: "clay_roof_tiles_02",
  bark: "bark_brown_02",
};
const SKIES = {
  belgrade: "kloofendal_48d_partly_cloudy_puresky",
  budapest: "qwantani_sunset_puresky",
  skopje: "qwantani_night_puresky",
  nis: "kloofendal_43d_clear_puresky",
};

const files = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`, UA)).json();
const get = async (url) => {
  const r = await fetch(url, UA);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
};

await mkdir(OUT + "textures", { recursive: true });
await mkdir(OUT + "sky", { recursive: true });
await Promise.all([
  ...Object.entries(MATERIALS).map(async ([name, id]) => {
    const f = await files(id);
    // d = colour, n = normal (OpenGL), a = occlusion / roughness / metalness
    for (const [key, map, quality] of [["d", "Diffuse", 82], ["n", "nor_gl", 86], ["a", "arm", 78]])
      await writeFile(`${OUT}textures/${name}_${key}.webp`, await sharp(await get(f[map]["1k"].jpg.url)).webp({ quality }).toBuffer());
  }),
  ...Object.entries(SKIES).map(async ([name, id]) => {
    const f = await files(id);
    await writeFile(`${OUT}sky/${name}.hdr`, await get(f.hdri["1k"].hdr.url));
    // the visible sky: only the upper half (the ground hides the rest) plus a little below the horizon
    const jpg = await sharp(await get(f.tonemapped.url), { limitInputPixels: false }).resize(4096, 2048).toBuffer();
    await writeFile(`${OUT}sky/${name}.webp`, await sharp(jpg).webp({ quality: 84 }).toBuffer());
  }),
]);
console.log("done");
