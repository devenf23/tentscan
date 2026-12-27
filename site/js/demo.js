// A made-up campsite: a hillside with a gentle shelf, lumps, a boulder and a tree trunk.
export const DEMO_FLAT = { x: 1.6, z: 1.2 };
export function demoMesh() {
  const S = 8, step = 0.05, n = Math.round(S / step) + 1;
  const pos = [], col = [], idx = [];
  const bump = (x, z, cx, cz, r, h) => h * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * step - S / 2, z = j * step - S / 2;
    const shelf = 1 / (1 + Math.exp((Math.hypot((x - DEMO_FLAT.x) / 1.25, z - DEMO_FLAT.z) - 1.7) * 5));
    const hill = -0.13 * z + 0.05 * x, bench = -0.13 * DEMO_FLAT.z + 0.05 * DEMO_FLAT.x - 0.022 * (z - DEMO_FLAT.z);
    const lumps = 0.035 * Math.sin(x * 3.1 + 1) * Math.sin(z * 2.7) + 0.02 * Math.sin(x * 7 + z * 5);
    const rock = bump(x, z, -1.4, 1.5, 0.35, 0.4) + bump(x, z, -2.6, -0.6, 0.2, 0.18);
    const y = hill * (1 - shelf) + bench * shelf + lumps * (1 - shelf * 0.9) + rock;
    pos.push(x, y, z);
    const k = 0.5 + 0.5 * Math.sin(x * 23 + Math.sin(z * 17) * 2) * Math.sin(z * 29), r = Math.min(1, rock * 5);
    col.push((92 + 26 * k + 26 * shelf) * (1 - r) + 135 * r, (112 + 26 * k) * (1 - r) + 132 * r, (62 + 14 * k) * (1 - r) + 126 * r);
    if (i && j) { const c = j * n + i; idx.push(c, c - 1, c - n, c - 1, c - n - 1, c - n); }
  }
  const base = pos.length / 3, tx = -0.6, tz = -2.4, ty = 0.13 * 2.4 - 0.03, m = 20;
  for (let k = 0; k <= m; k++) for (const y of [ty - 0.1, ty + 1.8]) {
    const a = (k / m) * 2 * Math.PI;
    pos.push(tx + 0.22 * Math.cos(a), y, tz + 0.22 * Math.sin(a)); col.push(88, 62, 42);
    if (k && y > ty) { const c = pos.length / 3 - 1; idx.push(c, c - 1, c - 2, c - 1, c - 3, c - 2); }
  }
  return { pos: Float32Array.from(pos), idx: Uint32Array.from(idx), col: Uint8Array.from(col), uv: null, uvIdx: null, triMat: null, images: [], up: 'y', base };
}
