// A made-up patch of ground with a photo-like texture, and a camera that can look at it from anywhere.
import { rotation, viewMatrix } from '../site/js/orient.js';
export function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

export function makeScene(seed, S = 6, T = 600) {
  const rand = rng(seed), g = new Float32Array(T * T).fill(105), rgb = new Uint8Array(T * T * 4);
  // Fine litter, clumps, leaves, stones.
  for (const [n, r0, r1, amp] of [[9000, 1, 2.2, 45], [1500, 2.5, 6, 35], [260, 7, 18, 30], [50, 25, 60, 16]]) for (let k = 0; k < n; k++) {
    const cx = rand() * T, cy = rand() * T, a = r0 + rand() * (r1 - r0), b = a * (0.4 + 0.6 * rand()), t = rand() * 3.14, v = (rand() * 2 - 1) * amp, c = Math.cos(t), s = Math.sin(t);
    for (let y = Math.max(0, Math.floor(cy - a)); y < Math.min(T, cy + a); y++) for (let x = Math.max(0, Math.floor(cx - a)); x < Math.min(T, cx + a); x++) {
      const u = ((x - cx) * c + (y - cy) * s) / a, w = (-(x - cx) * s + (y - cy) * c) / b;
      if (u * u + w * w < 1) g[y * T + x] += v;
    }
  }
  for (let i = 0; i < T * T; i++) { const v = Math.max(5, Math.min(250, g[i])); g[i] = v; rgb.set([v * 0.95, v, v * 0.8, 255], i * 4); }
  const height = (x, z) => 0.07 * x - 0.05 * z + 0.05 * Math.sin(x * 1.3 + seed) * Math.cos(z * 1.1) + 0.25 * Math.exp(-((x - 1) ** 2 + (z + 1) ** 2) / 0.09);
  const tex = (x, z) => { const u = ((x + S / 2) / S) * T, v = ((z + S / 2) / S) * T; if (u < 0 || v < 0 || u >= T - 1 || v >= T - 1) return null; const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * T + i; return (g[o] * (1 - a) + g[o + 1] * a) * (1 - b) + (g[o + T] * (1 - a) + g[o + T + 1] * a) * b; };
  return { S, T, g, rgb, height, tex };
}

/** What a scanner would export: a coarse, slightly wobbly mesh with a soft texture. */
export function scanOf(sc, seed = 1, soften = 2) {
  const { S, T, height } = sc, rand = rng(seed), step = 0.08, n = Math.floor(S / step) + 1, pos = [], uv = [], idx = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * step - S / 2, z = j * step - S / 2;
    pos.push(x, height(x, z) + (rand() - 0.5) * 0.012, z); uv.push((x + S / 2) / S, (z + S / 2) / S);
    if (i && j) { const c = j * n + i; idx.push(c, c - n, c - 1, c - 1, c - n, c - n - 1); }
  }
  const data = new Uint8Array(T * T * 4), r = soften;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { let s = 0, k = 0; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const u = x + i, v = y + j; if (u >= 0 && v >= 0 && u < T && v < T) { s += sc.rgb[(v * T + u) * 4 + 1]; k++; } } const v = s / k; data.set([v * 0.95, v, v * 0.8, 255], (y * T + x) * 4); }
  const ix = Uint32Array.from(idx);
  return { pos: Float32Array.from(pos), idx: ix, uv: Float32Array.from(uv), uvIdx: ix, triMat: new Uint16Array(idx.length / 3), pixels: [{ width: T, height: T, data }], col: null, images: [], up: 'y' };
}

/** Render a phone photo. cam: {x, z, eye, heading (map degrees, 0 = +x, clockwise), down, roll, alpha0}. */
export function shoot(sc, cam, { w = 540, h = 960, fov = 65, gain = 1, bias = 0, noise = 4, tiltError = 0, seed = 5 } = {}) {
  const rand = rng(seed), y = sc.height(cam.x, cam.z) + cam.eye, f = h / 2 / Math.tan((fov / 2) * Math.PI / 180);
  // Sensor world is the map turned by a hidden amount, as on a real phone.
  const alpha = -90 - cam.heading - (cam.alpha0 || 0), yaw = ((cam.alpha0 || 0) * Math.PI) / 180;
  const R = rotation(alpha, 90 - cam.down, cam.roll || 0), M = viewMatrix(R), c = Math.cos(yaw), s = Math.sin(yaw);
  const seen = viewMatrix(rotation(alpha, 90 - cam.down + tiltError, cam.roll || 0));
  const gray = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const u = (i + 0.5 - w / 2) / f, v = (h / 2 - j - 0.5) / f, e = M[0] * u + M[3] * v + M[6], n = M[1] * u + M[4] * v + M[7], up = M[2] * u + M[5] * v + M[8];
    const dx = e * c - n * s, dz = -(e * s + n * c);
    let val = 170, t = 0.3, last = 0.3;
    for (; t < 9; last = t, t += 0.05) if (y + up * t < sc.height(cam.x + dx * t, cam.z + dz * t)) {
      let a = last, b = t;
      for (let k = 0; k < 7; k++) { const m = (a + b) / 2; if (y + up * m < sc.height(cam.x + dx * m, cam.z + dz * m)) b = m; else a = m; }
      val = sc.tex(cam.x + dx * b, cam.z + dz * b) ?? 90; break;
    }
    gray[j * w + i] = Math.max(0, Math.min(255, val * gain * (1 + 0.25 * u) + bias + (rand() + rand() - 1) * noise * 2));
  }
  return { view: { gray, w, h, f, M: seen }, truth: { x: cam.x, z: cam.z, y, yaw }, angles: { alpha, beta: 90 - cam.down, gamma: cam.roll || 0 } };
}
