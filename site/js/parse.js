// Reads LiDAR exports into one mesh shape:
// { pos: Float32Array xyz, idx: Uint32Array|null, col: Uint8Array rgb|null,
//   uv: Float32Array|null, uvIdx: Uint32Array|null, triMat: Uint16Array|null,
//   images: (Blob|null)[], up: 'y'|null }

class Grow {
  constructor(T, n = 1 << 16) { this.a = new T(n); this.n = 0; }
  push(v) {
    if (this.n === this.a.length) { const b = new this.a.constructor(this.n * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = v;
  }
  done() { return this.a.slice(0, this.n); }
}

export async function parseFile(name, buffer) {
  const b = new Uint8Array(buffer);
  const ext = name.toLowerCase().split('.').pop();
  const magic = String.fromCharCode(...b.subarray(0, 4));
  let m;
  if (magic.startsWith('PK')) {
    if (ext === 'usdz') throw new Error('USDZ files can’t be read here. Export the scan again as PLY, OBJ or GLB.');
    m = await parseZip(b);
  } else if (magic === 'glTF') m = parseGLB(buffer);
  else if (magic.startsWith('ply')) m = parsePLY(buffer);
  else if (ext === 'obj') m = parseOBJ(b);
  else if (ext === 'stl') m = parseSTL(buffer);
  else throw new Error(`Can’t read “${name}”. Export the scan as PLY, OBJ, GLB or STL (a zip of one is fine).`);
  if (m.pos.length < 9) throw new Error('That file has no ground surface in it. Try exporting the scan again as a mesh.');
  for (const v of m.pos) if (!Number.isFinite(v)) throw new Error('That file is damaged: some points have no position. Try exporting it again.');
  if (m.idx) {
    const n = m.pos.length / 3;
    for (const i of m.idx) if (i >= n) throw new Error('That file is damaged: its surface refers to missing points. Try exporting it again.');
  }
  return { col: null, uv: null, uvIdx: null, triMat: null, images: [], up: null, ...m };
}

async function parseZip(b) {
  const files = readZip(b);
  const names = [...files.keys()].filter((n) => !n.includes('__MACOSX') && !n.split('/').pop().startsWith('.'));
  const pick = ['glb', 'obj', 'ply', 'stl'].map((e) => names.find((n) => n.toLowerCase().endsWith('.' + e))).find(Boolean);
  if (!pick) throw new Error('That zip has no PLY, OBJ, GLB or STL file inside.');
  const data = await files.get(pick)();
  if (!pick.toLowerCase().endsWith('.obj')) return parseFile(pick, data.buffer);
  const mesh = parseOBJ(data);
  // Follow the material file to its colour images; without it the scan still works uncoloured.
  const find = (n) => names.find((x) => x.split('/').pop().toLowerCase() === n.split(/[\\/]/).pop().toLowerCase());
  const maps = new Map();
  for (const lib of mesh.libs) {
    const f = find(lib);
    if (!f) continue;
    let cur = null;
    for (const line of new TextDecoder().decode(await files.get(f)()).split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith('newmtl ')) cur = t.slice(7).trim();
      else if (/^map_Kd\s/i.test(t)) maps.set(cur, t.replace(/^map_Kd\s+/i, '').trim());
    }
  }
  mesh.images = await Promise.all(mesh.mats.map(async (m) => {
    const f = maps.has(m) && (find(maps.get(m)) || find(maps.get(m).split(/\s+/).pop()));
    return f ? new Blob([await files.get(f)()]) : null;
  }));
  return mesh;
}

export function readZip(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('That zip file is incomplete. Try exporting it again.');
  let p = dv.getUint32(e + 16, true);
  const files = new Map();
  for (let i = dv.getUint16(e + 10, true); i > 0; i--) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const at = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    files.set(name, async () => {
      const s = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true);
      const raw = b.slice(s, s + size);
      if (method === 0) return raw;
      if (method !== 8) throw new Error('That zip uses an unusual compression. Unzip it in the Files app and open the scan inside.');
      return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    });
    p += 46 + nl + xl + cl;
  }
  return files;
}

export function parseOBJ(bytes) {
  const pos = new Grow(Float32Array), idx = new Grow(Uint32Array), col = new Grow(Float32Array);
  const uv = new Grow(Float32Array), uvIdx = new Grow(Uint32Array), triMat = new Grow(Uint16Array);
  const mats = [], libs = [];
  let mat = 0, hasCol = true, hasUv = true, maxCol = 0;
  const line = (s) => {
    const c = s.charCodeAt(0), d = s.charCodeAt(1);
    if (c === 118 && (d === 32 || d === 9)) {
      const p = s.trim().split(/\s+/);
      pos.push(+p[1]); pos.push(+p[2]); pos.push(+p[3]);
      if (p.length >= 7) for (let i = 4; i < 7; i++) { col.push(+p[i]); maxCol = Math.max(maxCol, +p[i]); }
      else hasCol = false;
    } else if (c === 118 && d === 116) {
      const p = s.trim().split(/\s+/);
      uv.push(+p[1]); uv.push(1 - p[2]);
    } else if (c === 102 && (d === 32 || d === 9)) {
      const p = s.trim().split(/\s+/), n = pos.n / 3, nt = uv.n / 2;
      const at = (i) => { const v = parseInt(p[i], 10); return v < 0 ? n + v : v - 1; };
      const tex = (i) => {
        const v = parseInt(p[i].split('/')[1], 10);
        if (Number.isNaN(v)) { hasUv = false; return 0; }
        return v < 0 ? nt + v : v - 1;
      };
      for (let i = 2; i < p.length - 1; i++) {
        for (const k of [1, i, i + 1]) { idx.push(at(k)); uvIdx.push(tex(k)); }
        triMat.push(mat);
      }
    } else if (s.startsWith('usemtl')) {
      const m = s.slice(6).trim();
      mat = mats.indexOf(m);
      if (mat < 0) mat = mats.push(m) - 1;
    } else if (s.startsWith('mtllib')) libs.push(s.slice(6).trim());
  };
  const dec = new TextDecoder();
  let rest = '';
  for (let o = 0; o < bytes.length; o += 1 << 20) {
    const lines = (rest + dec.decode(bytes.subarray(o, o + (1 << 20)), { stream: true })).split('\n');
    rest = lines.pop();
    lines.forEach(line);
  }
  if (rest) line(rest);
  const withUv = hasUv && uv.n > 0 && idx.n > 0;
  const k = maxCol > 1 ? 1 : 255;
  return {
    pos: pos.done(), idx: idx.n ? idx.done() : null,
    col: hasCol && col.n ? Uint8Array.from(col.done(), (v) => v * k) : null,
    uv: withUv ? uv.done() : null, uvIdx: withUv ? uvIdx.done() : null, triMat: withUv ? triMat.done() : null,
    mats, libs,
  };
}

const PLY = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
const PLYGET = { char: 'getInt8', int8: 'getInt8', uchar: 'getUint8', uint8: 'getUint8', short: 'getInt16', int16: 'getInt16', ushort: 'getUint16', uint16: 'getUint16', int: 'getInt32', int32: 'getInt32', uint: 'getUint32', uint32: 'getUint32', float: 'getFloat32', float32: 'getFloat32', double: 'getFloat64', float64: 'getFloat64' };

export function parsePLY(buffer) {
  const b = new Uint8Array(buffer);
  const head = new TextDecoder('latin1').decode(b.subarray(0, 65536));
  const m = head.match(/end_header\r?\n/);
  if (!m) throw new Error('That PLY file has no readable header. Try exporting it again.');
  let fmt = '';
  const els = [];
  for (const l of head.slice(0, m.index).split(/\r?\n/)) {
    const t = l.trim().split(/\s+/);
    if (t[0] === 'format') fmt = t[1];
    else if (t[0] === 'element') els.push({ name: t[1], count: +t[2], props: [] });
    else if (t[0] === 'property') els.at(-1).props.push(t[1] === 'list' ? { name: t[4], list: t[2], type: t[3] } : { name: t[2], type: t[1] });
  }
  const start = m.index + m[0].length;
  let next;
  if (fmt === 'ascii') {
    let p = start;
    next = () => {
      while (p < b.length && b[p] <= 32) p++;
      const s = p;
      while (p < b.length && b[p] > 32) p++;
      if (s === p) throw new Error('That PLY file is cut short. Try exporting it again.');
      return +String.fromCharCode.apply(null, b.subarray(s, p));
    };
  } else {
    const dv = new DataView(buffer), le = fmt !== 'binary_big_endian';
    let p = start;
    next = (type) => {
      if (p + PLY[type] > b.length) throw new Error('That PLY file is cut short. Try exporting it again.');
      const v = dv[PLYGET[type]](p, le);
      p += PLY[type];
      return v;
    };
  }
  let pos = new Float32Array(0), col = null;
  const idx = new Grow(Uint32Array);
  for (const el of els) {
    const vert = el.name === 'vertex';
    const slot = el.props.map((p) => ['x', 'y', 'z'].indexOf(p.name));
    const cslot = el.props.map((p) => Math.max(['red', 'green', 'blue'].indexOf(p.name), ['r', 'g', 'b'].indexOf(p.name), ['diffuse_red', 'diffuse_green', 'diffuse_blue'].indexOf(p.name)));
    if (vert) {
      if (el.count * 3 > b.length * 3) throw new Error('That PLY file is damaged. Try exporting it again.');
      pos = new Float32Array(el.count * 3);
      if (cslot.includes(2)) col = new Uint8Array(el.count * 3);
    }
    for (let i = 0; i < el.count; i++) {
      for (let k = 0; k < el.props.length; k++) {
        const p = el.props[k];
        if (p.list) {
          const n = next(p.list), keep = el.name === 'face' && /^vertex_ind/.test(p.name);
          let a, c;
          for (let j = 0; j < n; j++) {
            const v = next(p.type);
            if (!keep) continue;
            if (j === 0) a = v;
            else { if (j > 1) { idx.push(a); idx.push(c); idx.push(v); } c = v; }
          }
        } else {
          const v = next(p.type);
          if (!vert) continue;
          if (slot[k] >= 0) pos[i * 3 + slot[k]] = v;
          else if (col && cslot[k] >= 0) col[i * 3 + cslot[k]] = /float|double/.test(p.type) ? v * 255 : v;
        }
      }
    }
  }
  return { pos, col, idx: idx.n ? idx.done() : null };
}

export function parseSTL(buffer) {
  const dv = new DataView(buffer);
  const n = buffer.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  let pos;
  if (n && buffer.byteLength === 84 + n * 50) {
    pos = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
  } else {
    const g = new Grow(Float32Array);
    for (const m of new TextDecoder().decode(buffer).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) for (let k = 1; k < 4; k++) g.push(+m[k]);
    pos = g.done();
  }
  return { pos, idx: Uint32Array.from({ length: pos.length / 3 }, (_, i) => i) };
}

const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
function nodeMatrix(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1];
}

export function parseGLB(buffer) {
  const dv = new DataView(buffer);
  const jl = dv.getUint32(12, true);
  const g = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jl)));
  const bin = 28 + jl;
  const packed = (g.extensionsRequired || []).find((e) => /draco|meshopt/i.test(e));
  if (packed) throw new Error('That GLB is compressed in a way this app can’t read. Export it as PLY or OBJ instead.');
  const read = (i) => {
    const a = g.accessors[i], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const [get, size, max] = { 5120: ['getInt8', 1, 127], 5121: ['getUint8', 1, 255], 5122: ['getInt16', 2, 32767], 5123: ['getUint16', 2, 65535], 5125: ['getUint32', 4, 1], 5126: ['getFloat32', 4, 1] }[a.componentType];
    const out = a.componentType === 5125 ? new Uint32Array(a.count * n) : new Float32Array(a.count * n);
    if (a.bufferView === undefined) return { v: out, n };
    const bv = g.bufferViews[a.bufferView];
    const s = bin + (bv.byteOffset || 0) + (a.byteOffset || 0), st = bv.byteStride || n * size, q = a.normalized ? max : 1;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = dv[get](s + k * st + c * size, true) / q;
    return { v: out, n };
  };
  const pos = new Grow(Float32Array), idx = new Grow(Uint32Array), col = new Grow(Uint8Array), uv = new Grow(Float32Array), triMat = new Grow(Uint16Array);
  const images = [];
  let anyCol = false, anyUv = false;
  const texOf = (pr) => {
    const t = g.materials?.[pr.material]?.pbrMetallicRoughness?.baseColorTexture;
    const im = t && g.images?.[g.textures[t.index].source];
    if (!im || im.bufferView === undefined) return images.push(null) - 1;
    const bv = g.bufferViews[im.bufferView];
    return images.push(new Blob([new Uint8Array(buffer, bin + (bv.byteOffset || 0), bv.byteLength)], { type: im.mimeType })) - 1;
  };
  const visit = (ni, parent) => {
    const node = g.nodes[ni], M = mul(parent, nodeMatrix(node));
    for (const pr of node.mesh !== undefined ? g.meshes[node.mesh].primitives : []) {
      const mode = pr.mode ?? 4;
      if (mode !== 4 && mode !== 0) continue;
      const base = pos.n / 3, P = read(pr.attributes.POSITION).v, n = P.length / 3;
      const C = pr.attributes.COLOR_0 !== undefined && read(pr.attributes.COLOR_0);
      const T = pr.attributes.TEXCOORD_0 !== undefined && read(pr.attributes.TEXCOORD_0).v;
      for (let i = 0; i < n; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        for (let r = 0; r < 3; r++) {
          pos.push(M[r] * x + M[4 + r] * y + M[8 + r] * z + M[12 + r]);
          col.push(C ? C.v[i * C.n + r] * 255 : 128);
        }
        uv.push(T ? T[i * 2] : 0); uv.push(T ? T[i * 2 + 1] : 0);
      }
      anyCol ||= !!C;
      if (mode === 4) {
        const I = pr.indices !== undefined ? read(pr.indices).v : null, cnt = I ? I.length : n, tex = texOf(pr);
        if (T && images[tex]) anyUv = true;
        for (let i = 0; i + 2 < cnt; i += 3) {
          for (let k = 0; k < 3; k++) idx.push(base + (I ? I[i + k] : i + k));
          triMat.push(tex);
        }
      }
    }
    for (const c of node.children || []) visit(c, M);
  };
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scene = g.scenes?.[g.scene || 0];
  for (const n of scene ? scene.nodes || [] : (g.nodes || []).map((_, i) => i)) visit(n, I4);
  const ix = idx.n ? idx.done() : null;
  return { pos: pos.done(), idx: ix, col: anyCol ? col.done() : null, uv: anyUv ? uv.done() : null, uvIdx: anyUv ? ix : null, triMat: anyUv ? triMat.done() : null, images, up: 'y' };
}
