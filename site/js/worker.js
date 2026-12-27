import { parseFile } from './parse.js';
import { buildTerrain, groundPhoto } from './terrain.js';
import { findSpots } from './solve.js';
import { demoMesh } from './demo.js';

let mesh = null, terrain = null;

async function decodeImages(m) {
  if (!m.uv) return;
  m.pixels = [];
  for (const im of m.images) {
    let px = null;
    try {
      if (im) {
        const bmp = await createImageBitmap(im), k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
        const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
        const g = c.getContext('2d');
        g.drawImage(bmp, 0, 0, c.width, c.height);
        px = g.getImageData(0, 0, c.width, c.height);
        bmp.close();
      }
    } catch { /* The scan is still usable without its photo colours. */ }
    m.pixels.push(px);
  }
  m.images = [];
  if (!m.pixels.some(Boolean)) m.uv = null;
}

async function run(d) {
  if (d.file || d.demo) {
    mesh = terrain = null;
    postMessage({ id: d.id, progress: 'Reading the scan…' });
    const m = d.demo ? demoMesh() : await parseFile(d.file.name, await d.file.arrayBuffer());
    await decodeImages(m);
    mesh = m;
  }
  if (!mesh) throw new Error('Open a scan first.');
  if (d.file || d.demo || d.rebuild) {
    postMessage({ id: d.id, progress: 'Mapping the ground…' });
    terrain = null;
    terrain = buildTerrain(mesh, d.opts);
    const { w, d: deep, h, known, blocked, color, cell, x0, z0, up } = terrain;
    postMessage({ id: d.id, terrain: { w, d: deep, h, known, blocked, color, cell, x0, z0, up, photo: groundPhoto(mesh, terrain) } });
  }
  postMessage({ id: d.id, progress: 'Trying your tent everywhere…' });
  postMessage({ id: d.id, result: findSpots(terrain, d.L, d.W) });
}

let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(() => run(data)).catch((e) => postMessage({ id: data.id, error: e instanceof RangeError ? 'This scan is too big or damaged for the app to open. Try exporting a lower-detail version.' : e.message }));
};
