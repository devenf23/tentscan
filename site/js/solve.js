// Tries the tent everywhere on the grid at every angle and keeps the best few places.
import { score, bumpiness } from './score.js';
const DEG = 180 / Math.PI;

function footprint(L, W, th, cell) {
  const c = Math.cos(th), s = Math.sin(th), R = Math.ceil(Math.hypot(L, W) / 2 / cell);
  const out = [];
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
    const x = i * cell, z = j * cell;
    if (Math.abs(x * c + z * s) <= L / 2 && Math.abs(-x * s + z * c) <= W / 2) out.push(i, j);
  }
  return Int32Array.from(out);
}

/** Fit a plane under the footprint. Returns null if it is blocked or not scanned well enough. */
function evaluate(t, ci, cj, fp, th, minCover, beat = -1) {
  const { w, d, h, top, known, blocked, cell } = t, n0 = fp.length / 2;
  let miss = 0, guessed = 0, n = 0, sx = 0, sz = 0, sxx = 0, sxz = 0, szz = 0, sh = 0, sxh = 0, szh = 0, shh = 0;
  const allow = n0 * (1 - minCover), h0 = h[cj * w + ci];
  for (let k = 0; k < fp.length; k += 2) {
    const i = ci + fp[k], j = cj + fp[k + 1];
    const c = i < 0 || j < 0 || i >= w || j >= d ? -1 : j * w + i;
    if (c < 0 || !known[c]) { if (++miss > allow) return null; continue; }
    if (blocked[c]) return null;
    if (known[c] === 2) guessed++;
    const x = fp[k] * cell, z = fp[k + 1] * cell, v = h[c] - h0;
    n++; sx += x; sz += z; sxx += x * x; sxz += x * z; szz += z * z; sh += v; sxh += x * v; szh += z * v; shh += v * v;
  }
  if (n < 6) return null;
  const mx = sx / n, mz = sz / n, mh = sh / n;
  const a = sxx - n * mx * mx, b = sxz - n * mx * mz, c = szz - n * mz * mz, p = sxh - n * mx * mh, q = szh - n * mz * mh;
  const det = a * c - b * b;
  if (det < 1e-9) return null;
  const gx = (p * c - q * b) / det, gz = (q * a - p * b) / det; // uphill gradient
  const rms = Math.sqrt(Math.max(0, shh - n * mh * mh - gx * p - gz * q) / n);
  const along = gx * Math.cos(th) + gz * Math.sin(th), across = -gx * Math.sin(th) + gz * Math.cos(th);
  const slope = Math.atan(Math.hypot(gx, gz)) * DEG, roll = Math.atan(Math.abs(across)) * DEG;
  if (score({ flatX: bumpiness(rms, 0), slope, roll }).total <= beat) return null;
  let peak = 0;
  for (let k = 0; k < fp.length; k += 2) {
    const i = ci + fp[k], j = cj + fp[k + 1];
    if (i < 0 || j < 0 || i >= w || j >= d) continue;
    const cc = j * w + i;
    if (!known[cc]) continue;
    const r = Math.abs((top ? top[cc] : h[cc]) - h0 - (mh + gx * (fp[k] * cell - mx) + gz * (fp[k + 1] * cell - mz)));
    if (r > peak) peak = r;
  }
  return { ci, cj, th: along >= 0 ? th : th + Math.PI, s: score({ flatX: bumpiness(rms, peak), slope, roll }), slope, roll, pitch: Math.atan(Math.abs(along)) * DEG, rms, peak, cover: (n - guessed) / n0 };
}

// Coarse copy for the wide search. "top" keeps each block's highest point so rocks aren't averaged away.
function coarsen(t, f) {
  if (f === 1) return t;
  const w = Math.floor(t.w / f), d = Math.floor(t.d / f), N = w * d;
  const h = new Float32Array(N), top = new Float32Array(N), known = new Uint8Array(N), blocked = new Uint8Array(N);
  for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
    let n = 0, s = 0, m = -Infinity, bl = 0;
    for (let v = 0; v < f; v++) for (let u = 0; u < f; u++) {
      const c = (j * f + v) * t.w + i * f + u;
      if (t.known[c]) { n++; s += t.h[c]; m = Math.max(m, t.h[c]); bl |= t.blocked[c]; }
    }
    const o = j * w + i;
    if (n * 2 >= f * f) { known[o] = 1; h[o] = s / n; top[o] = m; blocked[o] = bl; }
  }
  return { w, d, h, top, known, blocked, cell: t.cell * f };
}

/** L: head-to-foot, W: side-to-side, metres. */
export function findSpots(t, L, W, count = 3) {
  for (const cover of [0.99, 0.85]) {
    const spots = search(t, L, W, count, cover);
    if (spots.length) return { spots, partial: cover < 0.9 };
  }
  return { spots: [], partial: false };
}

function search(t, L, W, count, cover) {
  // Pick a search resolution that keeps the work bounded on a phone.
  let f = Math.max(1, Math.round(0.1 / t.cell));
  while ((t.count / (f * f)) * 12 * ((L * W) / (t.cell * f) ** 2) > 6e8) f++;
  f = Math.min(f, Math.max(1, Math.floor(Math.min(L, W) / 4 / t.cell)));
  const g = coarsen(t, f), found = [];
  const prints = Array.from({ length: 12 }, (_, k) => { const th = (k * Math.PI) / 12; return [th, footprint(L, W, th, g.cell)]; });
  for (let j = 0; j < g.d; j++) for (let i = 0; i < g.w; i++) {
    if (!g.known[j * g.w + i]) continue;
    let best = null;
    for (const [th, fp] of prints) {
      const e = evaluate(g, i, j, fp, th, cover - 0.02, best ? best.s.total : -1);
      if (e && (!best || e.s.total > best.s.total)) best = e;
    }
    if (best) found.push(best);
  }
  found.sort((a, b) => b.s.total - a.s.total);
  const apart = (list, c, min) => list.every((o) => Math.hypot(o.ci - c.ci, o.cj - c.cj) * min.cell >= min.d);
  const seeds = [];
  for (const c of found) { if (apart(seeds, c, { cell: g.cell, d: 0.35 * W })) seeds.push(c); if (seeds.length >= 30) break; }

  const fine = new Map();
  const fineFp = (deg) => { if (!fine.has(deg)) fine.set(deg, footprint(L, W, deg / DEG, t.cell)); return fine.get(deg); };
  const refined = [];
  const reach = Math.ceil(f / 2) + 1;
  for (const c of seeds) {
    const ci = Math.floor((c.ci + 0.5) * f), cj = Math.floor((c.cj + 0.5) * f), base = Math.round((c.th * DEG) / 5) * 5;
    let best = null;
    for (let a = -10; a <= 10; a += 5) {
      const deg = (base + a + 360) % 180;
      for (let v = -reach; v <= reach; v++) for (let u = -reach; u <= reach; u++) {
        const i = ci + u, j = cj + v;
        if (i < 0 || j < 0 || i >= t.w || j >= t.d || !t.known[j * t.w + i]) continue;
        const e = evaluate(t, i, j, fineFp(deg), deg / DEG, cover, best ? best.s.total : -1);
        if (e && (!best || e.s.total > best.s.total)) best = e;
      }
    }
    if (best) refined.push(best);
  }
  refined.sort((a, b) => b.s.total - a.s.total);
  const out = [];
  for (const c of refined) { if (apart(out, c, { cell: t.cell, d: W })) out.push(c); if (out.length === count) break; }
  return out.map((c) => {
    const x = t.x0 + (c.ci + 0.5) * t.cell, z = t.z0 + (c.cj + 0.5) * t.cell, co = Math.cos(c.th), si = Math.sin(c.th);
    const pt = (a, b) => [x + a * co - b * si, z + a * si + b * co];
    return { x, z, th: c.th, L, W, slope: c.slope, pitch: c.pitch, roll: c.roll, rms: c.rms, peak: c.peak, cover: c.cover, score: c.s,
      // Head end first: head corners, then foot corners.
      corners: [pt(L / 2, -W / 2), pt(L / 2, W / 2), pt(-L / 2, W / 2), pt(-L / 2, -W / 2)] };
  });
}
