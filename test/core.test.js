import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { parseFile } from '../site/js/parse.js';
import { buildTerrain, heightAt } from '../site/js/terrain.js';
import { findSpots } from '../site/js/solve.js';
import { demoMesh, DEMO_FLAT } from '../site/js/demo.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} ± ${tol}, got ${a}`);
const enc = (s) => new TextEncoder().encode(s).buffer;
// Regular mesh of a height function; order maps [x, height, z] to file axes.
function sheet(fn, S = 5, step = 0.1, order = (x, y, z) => [x, y, z]) {
  const n = Math.round(S / step) + 1, v = [], f = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * step - S / 2, z = j * step - S / 2;
    v.push(order(x, fn(x, z), z));
    if (i && j) { const c = j * n + i; f.push([c, c - n, c - 1], [c - 1, c - n, c - n - 1]); }
  }
  return { v, f };
}
const asMesh = ({ v, f }) => ({ pos: Float32Array.from(v.flat()), idx: Uint32Array.from(f.flat()), col: null, up: 'y' });
const obj = ({ v, f }) => v.map((p) => `v ${p.join(' ')}`).join('\n') + '\n' + f.map((t) => `f ${t.map((i) => `${i + 1}//1`).join(' ')}`).join('\n');
const plyHead = ({ v, f }, fmt) => `ply\nformat ${fmt} 1.0\nelement vertex ${v.length}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${f.length}\nproperty list uchar int vertex_indices\nend_header\n`;
function plyBin(s, le = true) {
  const h = new TextEncoder().encode(plyHead(s, le ? 'binary_little_endian' : 'binary_big_endian'));
  const b = new Uint8Array(h.length + s.v.length * 15 + s.f.length * 13), dv = new DataView(b.buffer);
  b.set(h); let p = h.length;
  for (const q of s.v) { for (const c of q) { dv.setFloat32(p, c, le); p += 4; } b.set([10, 200, 30], p); p += 3; }
  for (const t of s.f) { b[p++] = 3; for (const i of t) { dv.setInt32(p, i, le); p += 4; } }
  return b.buffer;
}
function zip(name, data) {
  const n = new TextEncoder().encode(name), z = deflateRawSync(new Uint8Array(data)), b = new Uint8Array(30 + n.length + z.length + 46 + n.length + 22), dv = new DataView(b.buffer);
  dv.setUint32(0, 0x04034b50, true); dv.setUint16(26, n.length, true); b.set(n, 30); b.set(z, 30 + n.length);
  const c = 30 + n.length + z.length;
  dv.setUint32(c, 0x02014b50, true); dv.setUint16(c + 10, 8, true); dv.setUint32(c + 20, z.length, true); dv.setUint16(c + 28, n.length, true); b.set(n, c + 46);
  const e = c + 46 + n.length;
  dv.setUint32(e, 0x06054b50, true); dv.setUint16(e + 10, 1, true); dv.setUint32(e + 16, c, true);
  return b.buffer;
}
function glb(s) {
  const pos = Float32Array.from(s.v.flat()), idx = Uint32Array.from(s.f.flat());
  const j = { asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ translation: [0, 5, 0], children: [1] }, { mesh: 0, scale: [2, 2, 2] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: s.v.length, type: 'VEC3' }, { bufferView: 1, componentType: 5125, count: idx.length, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength }, { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength }], buffers: [{ byteLength: pos.byteLength + idx.byteLength }] };
  let t = JSON.stringify(j); while (t.length % 4) t += ' ';
  const b = new Uint8Array(28 + t.length + pos.byteLength + idx.byteLength), dv = new DataView(b.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, b.length, true); dv.setUint32(12, t.length, true); dv.setUint32(16, 0x4e4f534a, true);
  b.set(new TextEncoder().encode(t), 20); dv.setUint32(20 + t.length, pos.byteLength + idx.byteLength, true); dv.setUint32(24 + t.length, 0x4e4942, true);
  b.set(new Uint8Array(pos.buffer), 28 + t.length); b.set(new Uint8Array(idx.buffer), 28 + t.length + pos.byteLength);
  return b.buffer;
}

const hill = (x, z) => 0.1 * x - 0.05 * z; // uphill towards +x and -z
const s = sheet(hill);
for (const [name, data] of [['a.obj', enc(obj(s))], ['a.ply', plyBin(s)], ['be.ply', plyBin(s, false)],
  ['t.ply', enc(plyHead(s, 'ascii') + s.v.map((p) => p.join(' ') + ' 10 200 30').join('\n') + '\n' + s.f.map((t) => '3 ' + t.join(' ')).join('\n') + '\n')],
  ['a.zip', zip('scan/a.obj', enc(obj(s)))]]) {
  test(`reads ${name} to the right heights`, async () => {
    const t = buildTerrain(await parseFile(name, data));
    assert.equal(t.up, 'y');
    near(heightAt(t, 1, 1), hill(1, 1), 0.01); near(heightAt(t, -1.5, 0.5), hill(-1.5, 0.5), 0.01);
    if (name.endsWith('.ply')) assert.deepEqual([...t.color.slice((30 * t.w + 30) * 3, (30 * t.w + 30) * 3 + 3)].map((x) => Math.round(x / 10)), [1, 20, 3]);
  });
}
test('GLB applies nested node transforms', async () => {
  const t = buildTerrain(await parseFile('a.glb', glb(s)));
  near(heightAt(t, 2, 2), 5 + 2 * hill(1, 1), 0.02);
});
test('Z-up files are detected and not mirrored', async () => {
  const t = buildTerrain(await parseFile('z.obj', enc(obj(sheet(hill, 5, 0.1, (x, y, z) => [x, -z, y])))));
  assert.equal(t.up, 'z');
  near(heightAt(t, 1, 1), hill(1, 1), 0.01); near(heightAt(t, -1, 1), hill(-1, 1), 0.01);
});
test('bad files give a readable message', async () => {
  await assert.rejects(parseFile('x.usdz', enc('PK\x03\x04aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')), /USDZ/);
  await assert.rejects(parseFile('x.jpg', enc('hello')), /Export the scan/);
  await assert.rejects(parseFile('x.ply', plyBin(s).slice(0, 5000)), /cut short/);
  await assert.rejects(parseFile('x.obj', enc('v 0 0 0\nv 1 0 0\nv 0 0 1\nf 1 2 9')), /missing points/);
});

test('on an even slope the tent runs up it with heads uphill', () => {
  for (let a = 0; a < 360; a += 30) {
    const r = (a * Math.PI) / 180, g = Math.tan((4 * Math.PI) / 180);
    const { spots } = findSpots(buildTerrain(asMesh(sheet((x, z) => g * (x * Math.cos(r) + z * Math.sin(r))))), 2.2, 1.4);
    near(spots[0].slope, 4, 0.15, 'slope'); near(spots[0].roll, 0, 0.2, 'side tilt');
    near(Math.cos(spots[0].th - r), 1, 0.01, 'head direction');
    const [h1, h2, f1, f2] = spots[0].corners.map(([x, z]) => x * Math.cos(r) + z * Math.sin(r));
    assert.ok(Math.min(h1, h2) > Math.max(f1, f2));
  }
});
test('avoids a rock on otherwise level ground', () => {
  const { spots } = findSpots(buildTerrain(asMesh(sheet((x, z) => 0.2 * Math.exp(-(x * x + z * z) / 0.02), 6, 0.05))), 2.2, 1.4);
  assert.ok(spots[0].peak < 0.01, `peak ${spots[0].peak}`);
});
test('flat but sloping loses to level', () => {
  const { spots } = findSpots(buildTerrain(asMesh(sheet((x) => (x > 0 ? 0 : 0.2 * x), 7, 0.05))), 2.2, 1.4);
  assert.ok(spots[0].slope < 0.5 && spots[0].x > 0.5);
});
test('demo: finds the shelf, clear of the trunk, and respects tent size', () => {
  const t = buildTerrain(demoMesh()), { spots } = findSpots(t, 2.29, 1.52);
  assert.ok(Math.hypot(spots[0].x - DEMO_FLAT.x, spots[0].z - DEMO_FLAT.z) < 0.8, JSON.stringify(spots[0]));
  assert.ok(t.blocked.some(Boolean));
  assert.equal(findSpots(t, 9, 9).spots.length, 0);
});
test('point clouds and unscanned gaps', () => {
  const m = asMesh(sheet(hill, 6, 0.04)); m.idx = null;
  assert.ok(findSpots(buildTerrain(m), 2.2, 1.4).spots.length);
  const gap = sheet(() => 0, 6, 0.1); gap.f = gap.f.filter((t) => t.every((i) => gap.v[i][0] > -0.2));
  const { spots } = findSpots(buildTerrain(asMesh(gap)), 2.2, 1.4);
  for (const p of spots) for (const [x] of p.corners) assert.ok(x > -0.45);
});
