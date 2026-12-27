// Works out where the camera is by matching what it sees against a top-down photo made from the scan.
// Gravity comes from the motion sensors, so only position, height, turn and zoom are unknown.
//
// Frames: map = {x right, h up, z down the map}. Sensor world = east, north, up with an unknown turn ("yaw")
// from the map. view.M is 3x3 row-major: camera right, up, forward in sensor-world coordinates.
const DEG = Math.PI / 180;
const SCALES = [1.6, 2.6]; // blob sizes to look for, in photo pixels
const REACH = 4.5; // metres of ground around the camera worth matching

// --- Images ---
function blur(src, w, h, sigma) {
  const r = Math.ceil(sigma * 2.5), k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += k[i + r] * src[y * w + Math.min(w - 1, Math.max(0, x + i))];
    tmp[y * w + x] = v;
  }
  for (let i = -r; i <= r; i++) {
    const f = k[i + r];
    for (let y = 0; y < h; y++) {
      const o = y * w, q = Math.min(h - 1, Math.max(0, y + i)) * w;
      for (let x = 0; x < w; x++) out[o + x] += f * tmp[q + x];
    }
  }
  return out;
}

// Spread known pixels into gaps so gap edges don't look like features.
function fillGaps(gray, mask, w, h) {
  const v = new Float32Array(w * h), m = new Float32Array(w * h);
  for (let i = 0; i < v.length; i++) if (mask[i]) { v[i] = gray[i]; m[i] = 1; }
  const bv = blur(v, w, h, 6), bm = blur(m, w, h, 6);
  let mean = 0, n = 0;
  for (let i = 0; i < v.length; i++) if (mask[i]) { mean += gray[i]; n++; }
  mean /= n || 1;
  for (let i = 0; i < v.length; i++) if (!mask[i]) v[i] = bm[i] > 0.02 ? bv[i] / bm[i] : mean;
  return v;
}

export function pyramid(gray, w, h) {
  const out = [{ g: gray, w, h }];
  while (out.length < 6 && out.at(-1).w > 40) {
    const p = out.at(-1), nw = p.w >> 1, nh = p.h >> 1, g = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) { const o = 2 * y * p.w + 2 * x; g[y * nw + x] = (p.g[o] + p.g[o + 1] + p.g[o + p.w] + p.g[o + p.w + 1]) / 4; }
    out.push({ g, w: nw, h: nh });
  }
  return out;
}
function sample(pyr, px, py, footprint) {
  const l = Math.min(pyr.length - 1, Math.max(0, Math.round(Math.log2(Math.max(1, footprint))))), p = pyr[l];
  const x = (px + 0.5) / (1 << l) - 0.5, y = (py + 0.5) / (1 << l) - 0.5;
  const i = Math.max(0, Math.min(p.w - 2, Math.floor(x))), j = Math.max(0, Math.min(p.h - 2, Math.floor(y)));
  const a = Math.min(1, Math.max(0, x - i)), b = Math.min(1, Math.max(0, y - j)), o = j * p.w + i;
  return (p.g[o] * (1 - a) + p.g[o + 1] * a) * (1 - b) + (p.g[o + p.w] * (1 - a) + p.g[o + p.w + 1] * a) * b;
}

// --- Features: blobs described by the pattern of edges around them ---
function detect(gray, mask, w, h, { bucket, perBucket }) {
  const img = fillGaps(gray, mask, w, h), out = [];
  // Distance check to the edge of known ground, done cheaply by blurring the mask.
  const solid = blur(Float32Array.from(mask, (m) => (m ? 1 : 0)), w, h, 5);
  SCALES.forEach((s, si) => {
    const A = blur(img, w, h, s), B = blur(img, w, h, s * 1.6), D = new Float32Array(w * h);
    for (let i = 0; i < D.length; i++) D[i] = A[i] - B[i];
    const cells = new Map(), m = 10;
    for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) {
      const o = y * w + x, v = Math.abs(D[o]);
      if (v < 0.6 || solid[o] < 0.93) continue;
      const sg = Math.sign(D[o]);
      let top = true;
      for (let j = -2; j <= 2 && top; j++) for (let i = -2; i <= 2; i++) if ((i || j) && D[o + j * w + i] * sg > v) { top = false; break; }
      if (!top) continue;
      // Skip points on straight edges: they slide along the edge.
      const dxx = D[o + 1] + D[o - 1] - 2 * D[o], dyy = D[o + w] + D[o - w] - 2 * D[o], dxy = (D[o + w + 1] - D[o + w - 1] - D[o - w + 1] + D[o - w - 1]) / 4;
      const det = dxx * dyy - dxy * dxy;
      if (det <= 0 || (dxx + dyy) ** 2 / det > 12) continue;
      const fx = (D[o - 1] - D[o + 1]) / (2 * dxx || 1), fy = (D[o - w] - D[o + w]) / (2 * dyy || 1);
      const key = Math.floor(y / bucket) * 4096 + Math.floor(x / bucket);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({ x: x + Math.max(-0.5, Math.min(0.5, fx)), y: y + Math.max(-0.5, Math.min(0.5, fy)), v, si });
    }
    const kept = [];
    for (const c of cells.values()) { c.sort((a, b) => b.v - a.v); kept.push(...c.slice(0, perBucket)); }
    out.push({ A, kept });
  });
  return out;
}

function orientations(A, w, h, p, s) {
  const H = new Float32Array(36), r = Math.round(s * 5), cx = Math.round(p.x), cy = Math.round(p.y);
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const x = cx + i, y = cy + j;
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
    const o = y * w + x, gx = A[o + 1] - A[o - 1], gy = A[o + w] - A[o - w];
    H[Math.floor(((Math.atan2(gy, gx) / (2 * Math.PI) + 1) % 1) * 36) % 36] += Math.hypot(gx, gy) * Math.exp(-(i * i + j * j) / (2 * (2.4 * s) ** 2));
  }
  let S = H;
  for (let k = 0; k < 2; k++) S = S.map((_, i) => (S[(i + 35) % 36] + 2 * S[i] + S[(i + 1) % 36]) / 4);
  const max = Math.max(...S), out = [];
  for (let i = 0; i < 36; i++) {
    const l = S[(i + 35) % 36], c = S[i], n = S[(i + 1) % 36];
    if (c >= l && c > n && c > 0.8 * max) out.push(((i + 0.5 + (l - n) / (2 * (l - 2 * c + n) || 1)) / 36) * 2 * Math.PI);
  }
  return out.slice(0, 2);
}

function describe(A, w, h, p, s, ang, out, at) {
  const bin = 2.6 * s, r = Math.ceil(bin * 3.2), c = Math.cos(ang), n = Math.sin(ang);
  out.fill(0, at, at + 128);
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const u = (i * c + j * n) / bin + 1.5, v = (-i * n + j * c) / bin + 1.5;
    if (u <= -1 || v <= -1 || u >= 4 || v >= 4) continue;
    const x = Math.round(p.x) + i, y = Math.round(p.y) + j;
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
    const o = y * w + x, gx = A[o + 1] - A[o - 1], gy = A[o + w] - A[o - w];
    const m = Math.hypot(gx, gy) * Math.exp(-((u - 1.5) ** 2 + (v - 1.5) ** 2) / 8);
    const t = ((((Math.atan2(gy, gx) - ang) / (2 * Math.PI)) % 1) + 1) % 1 * 8, t0 = Math.floor(t), ft = t - t0;
    const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const uu = u0 + a, vv = v0 + b;
      if (uu < 0 || vv < 0 || uu > 3 || vv > 3) continue;
      const k = m * (a ? fu : 1 - fu) * (b ? fv : 1 - fv), q = at + (vv * 4 + uu) * 8;
      out[q + (t0 % 8)] += k * (1 - ft); out[q + ((t0 + 1) % 8)] += k * ft;
    }
  }
  // Even out brightness and contrast, then damp dominant edges.
  for (let pass = 0; pass < 2; pass++) {
    let s2 = 1e-9;
    for (let k = at; k < at + 128; k++) s2 += out[k] * out[k];
    const f = 1 / Math.sqrt(s2);
    for (let k = at; k < at + 128; k++) out[k] = pass ? out[k] * f : Math.min(0.2, out[k] * f);
  }
}

function features(gray, mask, w, h, opts, upright) {
  return detect(gray, mask, w, h, opts).map(({ A, kept }, si) => {
    const pts = [];
    for (const p of kept) for (const a of upright ? [0] : orientations(A, w, h, p, SCALES[si])) pts.push({ x: p.x, y: p.y, a });
    const d = new Float32Array(pts.length * 128);
    pts.forEach((p, i) => describe(A, w, h, p, SCALES[si], p.a, d, i * 128));
    return { pts, d };
  });
}

function dot(a, i, b, j) {
  let s = 0;
  for (let k = 0; k < 128; k += 4) s += a[i + k] * b[j + k] + a[i + k + 1] * b[j + k + 1] + a[i + k + 2] * b[j + k + 2] + a[i + k + 3] * b[j + k + 3];
  return s;
}

/** radius: only compare points this close together (photo pixels), when the rough position is known. */
function match(live, map, radius) {
  const out = [];
  live.forEach((L, si) => {
    const G = map[si];
    // Sort-free spatial index for the nearby-only search.
    let grid = null;
    if (radius) { grid = new Map(); G.pts.forEach((p, j) => { const k = Math.floor(p.y / radius) * 4096 + Math.floor(p.x / radius); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(j); }); }
    const all = grid ? null : G.pts.map((_, j) => j);
    L.pts.forEach((p, i) => {
      let near = all;
      if (grid) {
        near = [];
        const gx = Math.floor(p.x / radius), gy = Math.floor(p.y / radius);
        for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) for (const j of grid.get((gy + b) * 4096 + gx + a) || []) if (Math.hypot(G.pts[j].x - p.x, G.pts[j].y - p.y) <= radius) near.push(j);
      }
      let b1 = -1, s1 = -1, s2 = -1;
      for (const j of near) {
        const s = dot(L.d, i * 128, G.d, j * 128);
        if (s > s1) { if (b1 >= 0 && Math.hypot(G.pts[b1].x - G.pts[j].x, G.pts[b1].y - G.pts[j].y) > 5) s2 = s1; s1 = s; b1 = j; }
        else if (s > s2 && Math.hypot(G.pts[b1].x - G.pts[j].x, G.pts[b1].y - G.pts[j].y) > 5) s2 = s;
      }
      if (b1 < 0 || s1 < 0.7) return;
      const ratio = Math.sqrt((1 - Math.min(1, s1)) / Math.max(1e-6, 1 - Math.min(1, s2)));
      if (ratio < 0.92) out.push({ live: p, map: G.pts[b1], ratio });
    });
  });
  return out.sort((a, b) => a.ratio - b.ratio).slice(0, 350);
}

// --- Geometry ---
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Map point -> [right/forward, up/forward, forward] through a pose {x, y, z, yaw}. */
export function project(M, pose, X, H, Z) {
  const dx = X - pose.x, n = -(Z - pose.z), u = H - pose.y, c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  const e = dx * c + n * s, m = -dx * s + n * c;
  const f = M[6] * e + M[7] * m + M[8] * u;
  return [(M[0] * e + M[1] * m + M[2] * u) / f, (M[3] * e + M[4] * m + M[5] * u) / f, f];
}

// Exact camera pose from two matched points, given gravity. Up to two answers.
function fromTwo(a, b) {
  const D = Math.hypot(a.X - b.X, a.Z - b.Z), dh = a.H - b.H;
  if (D < 0.35 || Math.abs(a.r[2]) < 1e-3) return [];
  // depthA = (dh + depthB * bu) / au, then match the horizontal distance.
  const k = b.r[2] / a.r[2], q = dh / a.r[2];
  const ex = a.r[0] * k - b.r[0], ey = a.r[1] * k - b.r[1], cx = a.r[0] * q, cy = a.r[1] * q;
  const A = ex * ex + ey * ey, B = 2 * (ex * cx + ey * cy), C = cx * cx + cy * cy - D * D, disc = B * B - 4 * A * C;
  if (disc < 0 || A < 1e-9) return [];
  const out = [];
  for (const sg of [1, -1]) {
    const sb = (-B + sg * Math.sqrt(disc)) / (2 * A), sa = q + sb * k;
    if (sb < 0.3 || sa < 0.3 || sa > 12 || sb > 12) continue;
    const yaw = Math.atan2(-(a.Z - b.Z), a.X - b.X) - Math.atan2(sa * a.r[1] - sb * b.r[1], sa * a.r[0] - sb * b.r[0]);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    out.push({ x: a.X - sa * (a.r[0] * c - a.r[1] * s), z: a.Z + sa * (a.r[0] * s + a.r[1] * c), y: a.H - sa * a.r[2], yaw });
  }
  return out;
}

const residual = (M, pose, g, m) => {
  const p = project(M, pose, m.X, m.H, m.Z);
  return p[2] < 0.2 ? null : [p[0] - m.u * g, p[1] - m.v * g];
};

// Least squares over position, height, turn and zoom (g = correction to 1/focal length).
function refine(M, pose, g, pts, freeZoom) {
  let q = [pose.x, pose.y, pose.z, pose.yaw, g];
  const N = freeZoom ? 5 : 4, eps = 1e-4, as = (v) => ({ x: v[0], y: v[1], z: v[2], yaw: v[3] });
  for (let it = 0; it < 8; it++) {
    const A = Array.from({ length: N }, () => new Float64Array(N + 1));
    for (const m of pts) {
      const r = residual(M, as(q), q[4], m);
      if (!r) continue;
      const e = Math.hypot(...r), wt = e > 0.01 ? 0.01 / e : 1, J = [];
      for (let k = 0; k < N; k++) { const v = q.slice(); v[k] += eps; const s = residual(M, as(v), v[4], m) || r; J.push([(s[0] - r[0]) / eps, (s[1] - r[1]) / eps]); }
      for (let i = 0; i < N; i++) { for (let j = 0; j < N; j++) A[i][j] += wt * (J[i][0] * J[j][0] + J[i][1] * J[j][1]); A[i][N] -= wt * (J[i][0] * r[0] + J[i][1] * r[1]); }
    }
    if (freeZoom) { const w = 0.008 ** 2 / 0.05 ** 2; A[4][4] += w; A[4][5] -= w * (q[4] - 1); }
    for (let i = 0; i < N; i++) A[i][i] *= 1.0001;
    for (let i = 0; i < N; i++) {
      let p = i;
      for (let r = i + 1; r < N; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]];
      if (Math.abs(A[i][i]) < 1e-12) return { pose: as(q), g: q[4] };
      for (let r = 0; r < N; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c <= N; c++) A[r][c] -= f * A[i][c]; }
    }
    q = q.map((v, i) => (i < N ? v + A[i][N] / A[i][i] : v));
  }
  return { pose: as(q), g: q[4] };
}

/** photo: {w, d, res, x0, z0, gray, mask}; terrain: the height grid it was made from. */
export function makeLocator(photo, terrain, random = Math.random) {
  const { w, d, res, x0, z0 } = photo;
  // Bigger scans keep fewer points per patch so a phone can still search them all.
  const bucket = Math.max(20, Math.round(Math.sqrt((w * d) / 900))), opts = { bucket, perBucket: 3 };
  const free = features(photo.gray, photo.mask, w, d, opts, false), upright = features(photo.gray, photo.mask, w, d, { bucket: 20, perBucket: 3 }, true);
  const height = (x, z) => {
    const fx = (x - terrain.x0) / terrain.cell - 0.5, fz = (z - terrain.z0) / terrain.cell - 0.5, i = Math.floor(fx), j = Math.floor(fz);
    let s = 0, n = 0;
    for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
      const u = i + a, v = j + b;
      if (u < 0 || v < 0 || u >= terrain.w || v >= terrain.d || !terrain.known[v * terrain.w + u]) continue;
      const k = (a ? fx - i : 1 - fx + i) * (b ? fz - j : 1 - fz + j) + 1e-6;
      s += k * terrain.h[v * terrain.w + u]; n += k;
    }
    return n ? s / n : null;
  };
  const inMap = (p) => { const X = x0 + (p.x + 0.5) * res, Z = z0 + (p.y + 0.5) * res; return { X, Z, H: height(X, Z) }; };

  // Redraw the camera picture as seen from straight above. ground(i, j) gives camera-ray coordinates for each output pixel.
  const topDown = (view, pyr, W, H, ground) => {
    const gray = new Float32Array(W * H), mask = new Uint8Array(W * H), hw = view.w / 2, hh = view.h / 2;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const p = ground(i, j);
      if (!p || p[2] < 0.3) continue;
      const px = hw + p[0] * view.f - 0.5, py = hh - p[1] * view.f - 0.5;
      if (px < 1 || py < 1 || px > view.w - 2 || py > view.h - 2) continue;
      const o = j * W + i;
      mask[o] = 1; gray[o] = sample(pyr, px, py, (res * view.f * 0.8) / p[2]);
    }
    return { gray, mask };
  };

  function solve(view, pairs, { guess, minInliers }) {
    const M = view.M, pts = [];
    for (const { live, map, turn } of pairs) {
      const m = inMap(map);
      if (m.H === null) continue;
      const [u, v] = live, r = [0, 1, 2].map((k) => M[k] * u + M[3 + k] * v + M[6 + k]);
      pts.push({ ...m, u, v, r, turn });
    }
    if (pts.length < minInliers) return null;
    const ok = (p) => p.y > -50 && inBounds(p) && (!guess || (Math.hypot(p.x - guess.x, p.z - guess.z) < 1.2 && Math.abs(wrap(p.yaw - guess.yaw)) < 0.5));
    const count = (pose, g, tol) => pts.filter((m) => { const r = residual(M, pose, g, m); return r && Math.hypot(...r) < tol && (m.turn === undefined || Math.abs(wrap(m.turn - pose.yaw)) < 0.6); });
    let best = null, bestN = 0;
    for (let k = 0; k < 2500; k++) {
      // Favour the clearest matches early on.
      const top = Math.min(pts.length, 20 + Math.floor((k / 1500) * pts.length));
      const a = pts[Math.floor(random() * top)], b = pts[Math.floor(random() * top)];
      if (a === b || (a.turn !== undefined && Math.abs(wrap(a.turn - b.turn)) > 0.6)) continue;
      for (const pose of fromTwo(a, b)) {
        if (!ok(pose)) continue;
        const n = count(pose, 1, 0.035).length;
        if (n > bestN) { bestN = n; best = pose; }
      }
    }
    if (!best || bestN < Math.min(8, minInliers)) return null;
    let fit = { pose: best, g: 1 }, set = count(best, 1, 0.035);
    for (const [tol, zoom] of [[0.03, false], [0.022, true], [0.016, true], [0.016, true]]) { fit = refine(M, fit.pose, fit.g, set, zoom); set = count(fit.pose, fit.g, tol); if (set.length < 5) return null; }
    // Points must be separate and spread out: a clump says little about direction.
    const seen = new Set(set.map((m) => `${Math.round(m.X * 8)},${Math.round(m.Z * 8)}`));
    const mx = set.reduce((s, m) => s + m.X, 0) / set.length, mz = set.reduce((s, m) => s + m.Z, 0) / set.length;
    const spread = Math.sqrt(set.reduce((s, m) => s + (m.X - mx) ** 2 + (m.Z - mz) ** 2, 0) / set.length);
    const under = height(fit.pose.x, fit.pose.z) ?? height(mx, mz), eye = fit.pose.y - (under ?? 0);
    if (!ok(fit.pose) || seen.size < minInliers || spread < 0.3 || fit.g < 0.85 || fit.g > 1.18 || eye < 0.4 || eye > 2.6) return null;
    return { ...fit.pose, zoom: 1 / fit.g, inliers: seen.size, matches: pts.length };
  }
  const inBounds = (p) => p.x > x0 - 3 && p.z > z0 - 3 && p.x < x0 + w * res + 3 && p.z < z0 + d * res + 3;

  return {
    points: free.reduce((s, f) => s + f.pts.length, 0),
    /** view: {gray, w, h, f (pixels), M}. eye: guess at the camera's height above ground. */
    find(view, eye = 1.45) {
      const n = Math.round((2 * REACH) / res), M = view.M, pyr = pyramid(view.gray, view.w, view.h);
      const at = (i, j) => [(i + 0.5 - n / 2) * res, -(j + 0.5 - n / 2) * res];
      const ray = (e, m) => { const f = M[6] * e + M[7] * m - M[8] * eye; return [(M[0] * e + M[1] * m - M[2] * eye) / f, (M[3] * e + M[4] * m - M[5] * eye) / f, f]; };
      const img = topDown(view, pyr, n, n, (i, j) => { const [e, m] = at(i, j); return e * e + m * m > REACH * REACH ? null : ray(e, m); });
      const live = features(img.gray, img.mask, n, n, { bucket: 20, perBucket: 3 }, false);
      const pairs = match(live, free, 0).map((q) => ({ live: ray(...at(q.live.x, q.live.y)), map: q.map, turn: q.live.a - q.map.a }));
      return solve(view, pairs, { minInliers: 12 });
    },
    /** Cheaper and steadier once the rough position is known. */
    track(view, guess) {
      const M = view.M, pyr = pyramid(view.gray, view.w, view.h), i0 = Math.round((guess.x - REACH - x0) / res), j0 = Math.round((guess.z - REACH - z0) / res), n = Math.round((2 * REACH) / res);
      const ray = (i, j) => { const X = x0 + (i + i0 + 0.5) * res, Z = z0 + (j + j0 + 0.5) * res; if (Math.hypot(X - guess.x, Z - guess.z) > REACH) return null; const H = height(X, Z); return H === null ? null : project(M, guess, X, H, Z); };
      const img = topDown(view, pyr, n, n, ray);
      const live = features(img.gray, img.mask, n, n, { bucket: 20, perBucket: 3 }, true);
      for (const f of live) for (const p of f.pts) { p.x += i0; p.y += j0; }
      const pairs = match(live, upright, 0.6 / res).map((q) => ({ live: ray(q.live.x - i0, q.live.y - j0), map: q.map })).filter((q) => q.live);
      return solve(view, pairs, { guess, minInliers: 10 });
    },
  };
}

/** Do two fixes describe the same place? Used so one lucky wrong match is never shown. */
export const agree = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) < 0.5 && Math.abs(a.y - b.y) < 0.4 && Math.abs(wrap(a.yaw - b.yaw)) < 8 * DEG;
export { wrap };
