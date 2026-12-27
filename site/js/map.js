// Draws the scan from above with the tent, slope arrow and the user's two marks.
const RAMP = [[34, 80, 74], [126, 157, 91], [230, 208, 140], [247, 243, 228]];
const ramp = (t) => { const x = Math.min(0.9999, Math.max(0, t)) * 3, i = Math.floor(x), f = x - i; return RAMP[i].map((c, k) => c + (RAMP[i + 1][k] - c) * f); };

export function paintGround(t, mode) {
  const c = document.createElement('canvas');
  c.width = t.w; c.height = t.d;
  const g = c.getContext('2d'), im = g.createImageData(t.w, t.d);
  const seen = [];
  for (let i = 0; i < t.h.length; i += Math.ceil(t.h.length / 20000)) if (t.known[i]) seen.push(t.h[i]);
  seen.sort((a, b) => a - b);
  const lo = seen[Math.floor(seen.length * 0.02)], hi = seen[Math.floor(seen.length * 0.98)], range = Math.max(0.05, hi - lo);
  for (let j = 0; j < t.d; j++) for (let i = 0; i < t.w; i++) {
    const k = j * t.w + i;
    if (!t.known[k]) continue;
    const px = (a, b) => (a >= 0 && b >= 0 && a < t.w && b < t.d && t.known[b * t.w + a] ? t.h[b * t.w + a] : t.h[k]);
    const sx = (px(i + 1, j) - px(i - 1, j)) / (2 * t.cell), sz = (px(i, j + 1) - px(i, j - 1)) / (2 * t.cell);
    // Light from the top left, the usual convention for relief maps.
    const light = Math.max(0.45, Math.min(1.4, 1 + (sx + sz) * (mode === 'photo' ? 0.35 : 0.9)));
    const rgb = mode === 'photo' && t.color ? [t.color[k * 3], t.color[k * 3 + 1], t.color[k * 3 + 2]] : ramp((t.h[k] - lo) / range);
    for (let q = 0; q < 3; q++) im.data[k * 4 + q] = rgb[q] * light;
    im.data[k * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c;
}

export function drawMap(canvas, t, ground, spots, picked, marks) {
  const wide = canvas.clientWidth || 340, s = Math.min(wide / t.w, (window.innerHeight * 0.75) / t.d);
  const high = Math.max(160, t.d * s), dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.style.height = `${high}px`;
  canvas.width = wide * dpr; canvas.height = high * dpr;
  const ox = (wide - t.w * s) / 2, oy = (high - t.d * s) / 2;
  const view = {
    to: ([x, z]) => [ox + ((x - t.x0) / t.cell) * s, oy + ((z - t.z0) / t.cell) * s],
    from: (px, py) => [t.x0 + ((px - ox) / s) * t.cell, t.z0 + ((py - oy) / s) * t.cell],
    metre: s / t.cell,
  };
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.drawImage(ground, ox, oy, t.w * s, t.d * s);
  spots.forEach((sp, i) => { if (i !== picked) tent(g, sp, view, false); });
  if (spots[picked]) tent(g, spots[picked], view, true);
  marks.forEach((m, i) => {
    const [x, y] = view.to([m.x, m.z]);
    g.beginPath(); g.arc(x, y, 14, 0, 7); g.fillStyle = '#14261f'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
    label(g, String(i + 1), x, y, 16);
  });
  return view;
}

function label(g, text, x, y, size) {
  g.font = `700 ${size}px "Avenir Next Condensed", "Arial Narrow", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(text, x, y + 0.5);
}

function tent(g, sp, view, on) {
  const p = sp.corners.map(view.to), mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const path = (q) => { g.beginPath(); q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  path(p);
  g.lineJoin = 'round'; g.lineWidth = on ? 6 : 4; g.strokeStyle = '#fff'; g.stroke();
  if (on) { g.fillStyle = '#e8501a59'; g.fill(); }
  g.lineWidth = on ? 3 : 2; g.strokeStyle = on ? '#d9440e' : '#14261f'; g.stroke();
  if (!on) return;
  const f = 0.24;
  path([p[0], p[1], mix(p[1], p[2], f), mix(p[0], p[3], f)]);
  g.fillStyle = '#d9440e'; g.fill();
  const head = mix(mix(p[0], p[1], 0.5), mix(p[3], p[2], 0.5), f / 2);
  let a = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]);
  if (Math.cos(a) < 0) a += Math.PI;
  g.save(); g.translate(...head); g.rotate(a);
  label(g, 'HEADS', 0, 0, Math.max(9, Math.min(17, sp.W * view.metre * 0.26, sp.L * view.metre * 0.2)));
  g.restore();
}
