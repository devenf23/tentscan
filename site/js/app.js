import { $, settings, save, toShown, fromShown, small, dist, deg } from './units.js';
import { verdict } from './score.js';
import { heightAt } from './terrain.js';
import { paintGround, drawMap } from './map.js';
import { openAR, closeAR } from './ar.js';
import { initLevel } from './level.js';

const state = { terrain: null, spots: [], partial: false, picked: 0, marks: [], mode: 'photo', ground: null, view: null, demo: false };
const press = (sel, key, val) => document.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-pressed', b.dataset[key] === val));

// --- Tent size ---
function showDims() {
  $('len').value = toShown(settings.L); $('wid').value = toShown(settings.W);
  document.querySelectorAll('[data-unit]').forEach((b) => { b.textContent = settings.units; });
  press('[data-units]', 'units', settings.units);
}
const TENT_HINT = $('tent-msg').textContent;
let timer;
function dimsChanged() {
  const L = fromShown($('len').value), W = fromShown($('wid').value);
  if (!(L >= 0.5 && L <= 12 && W >= 0.4 && W <= 12)) { $('tent-msg').textContent = `Enter a size between ${dist(0.5)} and ${dist(12)}.`; return; }
  $('tent-msg').textContent = TENT_HINT;
  if (L === settings.L && W === settings.W) return;
  settings.L = L; settings.W = W; save();
  clearTimeout(timer);
  if (state.terrain) timer = setTimeout(() => send({}), 500);
}
$('len').oninput = $('wid').oninput = dimsChanged;
$('len').onfocus = $('wid').onfocus = (e) => e.target.select();
document.querySelectorAll('[data-units]').forEach((b) => { b.onclick = () => { settings.units = b.dataset.units; save(); showDims(); $('tent-msg').textContent = TENT_HINT; if (state.terrain) render(); }; });

// --- Tabs ---
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { press('[data-tab]', 'tab', b.dataset.tab); $('tab-scan').hidden = b.dataset.tab !== 'scan'; $('tab-level').hidden = b.dataset.tab !== 'level'; if (state.terrain) draw(); }; });

// --- Worker ---
let worker, seq = 0;
function startWorker() {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.id !== seq) return;
    if (data.progress) status(data.progress);
    if (data.error) { fail(data.error); }
    if (data.terrain) {
      state.terrain = data.terrain; state.marks = []; state.ground = null;
      state.mode = data.terrain.color ? 'photo' : 'height';
      document.querySelector('[data-mode=photo]').hidden = !data.terrain.color;
    }
    if (data.result) {
      Object.assign(state, data.result, { picked: 0 });
      status(''); $('start').hidden = true; $('open-label').textContent = 'Open another scan'; $('open-label').classList.remove('primary'); $('demo').hidden = true;
      render();
    }
  };
  worker.onerror = (e) => { e.preventDefault?.(); fail('The scan couldn’t be processed. It may be too big: try exporting a lower-detail version.'); worker.terminate(); state.terrain = null; startWorker(); };
}
function fail(msg) { status(msg, true); }
function status(msg, err = false) { $('status').hidden = !msg; $('status').textContent = msg; $('status').classList.toggle('err', err); }
function send(d) {
  worker.postMessage({ id: ++seq, L: settings.L, W: settings.W, opts: { up: $('up').value, scale: +$('unit-scale').value }, ...d });
}
function load(d) {
  state.terrain = null; state.demo = !!d.demo; $('result').hidden = true;
  $('up').value = 'auto'; $('unit-scale').value = '1';
  status('Opening…'); send(d);
}
$('file').onchange = (e) => { const f = e.target.files[0]; if (f) load({ file: f }); e.target.value = ''; };
$('demo').onclick = () => load({ demo: true });
$('up').onchange = $('unit-scale').onchange = () => send({ rebuild: true });

// --- Results ---
function render() {
  const { terrain: t, spots } = state, sp = spots[state.picked];
  $('result').hidden = false;
  const v = $('verdict'), strong = document.createElement('strong'), p = document.createElement('p');
  if (!sp) {
    v.className = 'bad'; strong.textContent = 'No room for your tent';
    p.textContent = 'No clear patch in this scan is big enough. Scan a wider area, and go over any gaps so the ground is fully covered.';
  } else {
    const r = verdict(sp.score.total, sp.slope, sp.peak > 0.12);
    v.className = r.tone; strong.textContent = r.word;
    const lines = [sp.slope < 0.7 ? 'Practically level, so either end works for heads.' : 'Put your heads at the solid orange end, which is uphill.'];
    if (r.tone === 'bad') lines.push(state.picked === 0 ? 'This is the best place in the scan, but it won’t be comfortable. Try another area.' : 'It won’t be comfortable.');
    if (state.partial) lines.push('Part of this patch wasn’t scanned. Check it by eye before you pitch.');
    p.textContent = lines.join(' ');
  }
  v.replaceChildren(strong, p);
  $('picks').hidden = spots.length < 2;
  $('picks').replaceChildren(...spots.map((s, i) => {
    const b = document.createElement('button'), n = document.createElement('b');
    n.textContent = `${Math.round(s.score.total)}/100`;
    b.append(n, i ? `Option ${i + 1}` : 'Best'); b.setAttribute('aria-pressed', i === state.picked);
    b.onclick = () => { state.picked = i; render(); };
    return b;
  }));
  $('stats').hidden = !sp;
  if (sp) {
    $('stats').replaceChildren(...[
      ['Biggest bump or dip', small(sp.peak)], ['Overall slope', deg(sp.slope)],
      ['Heads higher than feet by', small(Math.tan((sp.pitch * Math.PI) / 180) * sp.L)], ['Tilt to the side', deg(sp.roll)],
    ].map(([k, x]) => { const d = document.createElement('div'), a = document.createElement('dt'), c = document.createElement('dd'); a.textContent = k; c.textContent = x; d.append(a, c); return d; }));
  }
  $('scan-size').textContent = `This scan covers ${dist(t.w * t.cell)} × ${dist(t.d * t.cell)}.`;
  $('scale').textContent = `${dist(t.w * t.cell)} wide`;
  draw();
}

function draw() {
  if (!state.terrain || $('tab-scan').hidden || $('result').hidden) return;
  press('[data-mode]', 'mode', state.mode);
  $('key').hidden = state.mode !== 'height'; $('scale').hidden = !$('key').hidden;
  state.ground ||= paintGround(state.terrain, state.mode);
  state.view = drawMap($('map'), state.terrain, state.ground, state.spots, state.picked, state.marks);
  const sp = state.spots[state.picked], [a, b] = state.marks;
  $('mark-msg').textContent = !a ? 'Tap the map where you’re standing.' : !b ? 'Now tap a landmark you can see, such as the base of a tree or a rock.' : 'Measure from your two marks to the tent corners, or tap the map to start over.';
  const photo = !!state.terrain.photo;
  $('ar-open').disabled = !sp || state.demo || !(photo || (a && b));
  $('ar-hint').textContent = state.demo ? 'This works with your own scan, since the example isn’t around you.'
    : photo ? 'Do this soon after scanning, while the light is the same. The app recognises the ground, so it needs rocks, roots or patches that stand out.'
      : 'This scan has no colours, so the app can’t recognise the ground. Make the two marks below first, then stay at mark 1 while you look. A textured OBJ export avoids this.';
  $('distances').replaceChildren();
  if (!a || !sp) return;
  const tb = document.createElement('table');
  const row = (cells, tag = 'td') => { const tr = tb.insertRow(); cells.forEach((c, i) => { const el = document.createElement(i ? tag : 'th'); el.textContent = c; tr.append(el); }); };
  row(['Tent corner', 'From 1', ...(b ? ['From 2'] : [])], 'th');
  // Left and right as you lie on your back, looking towards your feet.
  ['Head, right side', 'Head, left side', 'Foot, left side', 'Foot, right side'].forEach((n, i) => row([n, ...state.marks.map((m) => dist(Math.hypot(sp.corners[i][0] - m.x, sp.corners[i][1] - m.z)))]));
  $('distances').append(tb);
}
document.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { state.mode = b.dataset.mode; state.ground = null; draw(); }; });
$('map').onclick = (e) => {
  if (!state.view) return;
  const [x, z] = state.view.from(e.offsetX, e.offsetY), h = heightAt(state.terrain, x, z);
  if (h === null) { $('mark-msg').textContent = 'That part wasn’t scanned. Tap somewhere on the ground you can see in the map.'; return; }
  if (state.marks.length === 2) state.marks = [];
  if (state.marks[0] && Math.hypot(state.marks[0].x - x, state.marks[0].z - z) < 1) { $('mark-msg').textContent = `Pick a landmark at least ${dist(1)} from where you’re standing.`; return; }
  state.marks.push({ x, z, h });
  draw();
};
$('ar-open').onclick = () => openAR(state.terrain, state.spots[state.picked], state.marks);
addEventListener('need-marks', () => { $('marks-h').scrollIntoView({ block: 'center' }); $('mark-msg').textContent = 'Tap the map where you’re standing, then on a landmark. Then open the camera again and choose “Use two marks instead”.'; });
$('ar-close').onclick = closeAR;
document.addEventListener('visibilitychange', () => { if (document.hidden) closeAR(); });
let lastW = innerWidth;
addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; draw(); } });

showDims(); startWorker(); initLevel();
if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) navigator.serviceWorker.register('sw.js');
