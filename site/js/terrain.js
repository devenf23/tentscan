// Turns a scan into a top-down grid of ground heights (metres).
// Map axes: x to the right, z down the screen, seen from above. Never mirrored.

/** Which file axis points at the sky. Ground scans mostly face up, so compare surface area per axis. */
export function guessUp(mesh) {
  if (mesh.up) return mesh.up;
  const { pos, idx } = mesh;
  if (idx) {
    let ay = 0, az = 0;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      ay += Math.abs(uz * vx - ux * vz); az += Math.abs(ux * vy - uy * vx);
    }
    return az > ay * 1.15 ? 'z' : 'y';
  }
  const [, y, z] = bounds(pos);
  return z[1] - z[0] < (y[1] - y[0]) * 0.85 ? 'z' : 'y';
}

// Bounds that ignore the few stray points scanners leave far away.
function bounds(pos) {
  const n = pos.length / 3, step = Math.max(1, Math.floor(n / 50000));
  return [0, 1, 2].map((k) => {
    const s = [];
    for (let i = 0; i < n; i += step) s.push(pos[i * 3 + k]);
    s.sort((a, b) => a - b);
    const cut = Math.floor(s.length * 0.002);
    return [s[cut], s[s.length - 1 - cut]];
  });
}

export function buildTerrain(mesh, { up = 'auto', scale = 1 } = {}) {
  const axis = up === 'auto' ? guessUp(mesh) : up;
  const n = mesh.pos.length / 3;
  const P = new Float32Array(n * 3); // x, height, z in metres
  for (let i = 0; i < n; i++) {
    const x = mesh.pos[i * 3] * scale, y = mesh.pos[i * 3 + 1] * scale, z = mesh.pos[i * 3 + 2] * scale;
    P[i * 3] = x;
    P[i * 3 + 1] = axis === 'y' ? y : z;
    P[i * 3 + 2] = axis === 'y' ? z : -y;
  }
  const [bx, , bz] = bounds(P), pad = 0.1;
  const x0 = bx[0] - pad, z0 = bz[0] - pad, wide = bx[1] - bx[0] + 2 * pad, deep = bz[1] - bz[0] + 2 * pad;
  if (wide > 500 || deep > 500) throw new Error(`This scan measures ${Math.round(wide)} × ${Math.round(deep)} m, which can’t be right. Change “File units” under Scan settings.`);
  let cell = Math.max(0.05, Math.sqrt((wide * deep) / 1.2e6));
  let g = raster(mesh, P, x0, z0, wide, deep, cell);
  // Sparse point clouds need bigger cells to form a continuous surface.
  while (!mesh.idx && cell < 0.12 && g.samples / Math.max(1, g.count) < 3) {
    cell *= 1.4;
    g = raster(mesh, P, x0, z0, wide, deep, cell);
  }
  fillHoles(g);
  return { ...g, x0, z0, cell, up: axis };
}

function eachSample(mesh, P, cell, emit) {
  const { idx, col, uv, uvIdx, triMat, pixels = [] } = mesh;
  if (!idx) {
    for (let i = 0; i < P.length / 3; i++) emit(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], col ? col[i * 3] : -1, col ? col[i * 3 + 1] : 0, col ? col[i * 3 + 2] : 0);
    return;
  }
  for (let t = 0; t * 3 + 2 < idx.length; t++) {
    const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2], a = i0 * 3, b = i1 * 3, c = i2 * 3;
    const span = Math.max(Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]), Math.hypot(P[b] - P[c], P[b + 1] - P[c + 1], P[b + 2] - P[c + 2]), Math.hypot(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]));
    const n = Math.min(400, Math.max(1, Math.ceil(span / (cell * 0.6))));
    const tex = uv ? pixels[triMat[t]] : null;
    const k = tex && [uvIdx[t * 3] * 2, uvIdx[t * 3 + 1] * 2, uvIdx[t * 3 + 2] * 2];
    for (let u = 0; u < n; u++) {
      for (let v = 0; v < n - u; v++) {
        const wb = (u + 1 / 3) / n, wc = (v + 1 / 3) / n, wa = 1 - wb - wc;
        let r = -1, g = 0, bl = 0;
        if (tex) {
          const s = wa * uv[k[0]] + wb * uv[k[1]] + wc * uv[k[2]], q = wa * uv[k[0] + 1] + wb * uv[k[1] + 1] + wc * uv[k[2] + 1];
          const px = Math.min(tex.width - 1, Math.floor((s - Math.floor(s)) * tex.width)), py = Math.min(tex.height - 1, Math.floor((q - Math.floor(q)) * tex.height));
          const o = (py * tex.width + px) * 4;
          r = tex.data[o]; g = tex.data[o + 1]; bl = tex.data[o + 2];
        } else if (col) {
          r = wa * col[a] + wb * col[b] + wc * col[c]; g = wa * col[a + 1] + wb * col[b + 1] + wc * col[c + 1]; bl = wa * col[a + 2] + wb * col[b + 2] + wc * col[c + 2];
        }
        emit(wa * P[a] + wb * P[b] + wc * P[c], wa * P[a + 1] + wb * P[b + 1] + wc * P[c + 1], wa * P[a + 2] + wb * P[b + 2] + wc * P[c + 2], r, g, bl);
      }
    }
  }
}

function raster(mesh, P, x0, z0, wide, deep, cell) {
  const w = Math.ceil(wide / cell), d = Math.ceil(deep / cell), N = w * d;
  const low = new Float32Array(N).fill(Infinity), sum = new Float64Array(N), cnt = new Uint32Array(N);
  const rgb = new Float32Array(N * 3), cc = new Uint32Array(N);
  const known = new Uint8Array(N), blocked = new Uint8Array(N), h = new Float32Array(N), color = new Uint8Array(N * 3);
  const at = (x, z) => {
    const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
    return i < 0 || j < 0 || i >= w || j >= d ? -1 : j * w + i;
  };
  let samples = 0, count = 0, colored = false;
  eachSample(mesh, P, cell, (x, y, z) => { const c = at(x, z); if (c >= 0) { samples++; if (y < low[c]) low[c] = y; } });
  eachSample(mesh, P, cell, (x, y, z, r, g, b) => {
    const c = at(x, z);
    if (c < 0) return;
    const above = y - low[c];
    if (above < 0.1) { sum[c] += y; cnt[c]++; }
    // Something standing on or hanging over this ground: trunk, wall, bush, low branch.
    else if (above > 0.35 && above < 2) blocked[c] = 1;
    if (r >= 0) { rgb[c * 3] += r; rgb[c * 3 + 1] += g; rgb[c * 3 + 2] += b; cc[c]++; colored = true; }
  });
  for (let c = 0; c < N; c++) {
    if (!cnt[c]) continue;
    known[c] = 1; count++; h[c] = sum[c] / cnt[c];
    if (cc[c]) for (let k = 0; k < 3; k++) color[c * 3 + k] = rgb[c * 3 + k] / cc[c];
  }
  return { w, d, h, known, blocked, color: colored ? color : null, samples, count };
}

// Bridge gaps up to about 20 cm from their neighbours; known = 2 marks a guess.
function fillHoles({ w, d, h, known, color }) {
  for (let pass = 0; pass < 2; pass++) {
    const add = [];
    for (let j = 1; j < d - 1; j++) for (let i = 1; i < w - 1; i++) {
      const c = j * w + i;
      if (known[c]) continue;
      let n = 0, s = 0; const rgb = [0, 0, 0];
      for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) {
        const q = c + v * w + u;
        if (known[q]) { n++; s += h[q]; if (color) for (let k = 0; k < 3; k++) rgb[k] += color[q * 3 + k]; }
      }
      if (n >= 5) add.push([c, s / n, rgb.map((x) => x / n)]);
    }
    for (const [c, v, rgb] of add) { known[c] = 2; h[c] = v; if (color) color.set(rgb, c * 3); }
  }
}

export function heightAt(t, x, z) {
  const i = Math.floor((x - t.x0) / t.cell), j = Math.floor((z - t.z0) / t.cell);
  if (i < 0 || j < 0 || i >= t.w || j >= t.d || !t.known[j * t.w + i]) return null;
  return t.h[j * t.w + i];
}
