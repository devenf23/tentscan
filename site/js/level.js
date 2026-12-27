// Phone-level mode: compare spots by laying the phone on the ground a few times.
import { $, settings, save, deg } from './units.js';
import { uphill, slopeOf, bearingOf } from './orient.js';
import { askMotion } from './ar.js';
import { score, verdict } from './score.js';

const PLACES = ['the middle', 'one head corner', 'the other head corner', 'one foot corner', 'the other foot corner'];
let spots = [[]], recent = [], busy = false, firstZero = null;
const mean = (l) => [0, 1].map((k) => l.reduce((s, v) => s + v[k], 0) / l.length);

/** Which way heads should go relative to the phone's top edge, in plain words. */
export function headWords(bearing) {
  const b = Math.round(bearing / 15) * 15 % 360;
  if (b === 0) return 'Heads go where the phone’s top points';
  if (b === 180) return 'Heads go where the phone’s bottom points';
  return b < 180 ? `Heads go ${b}° clockwise from where the phone’s top points` : `Heads go ${360 - b}° anticlockwise from where the phone’s top points`;
}

export function rateSpot(readings) {
  const m = mean(readings), slope = slopeOf(m);
  const spread = Math.sqrt(readings.reduce((s, r) => s + (r[0] - m[0]) ** 2 + (r[1] - m[1]) ** 2, 0) / readings.length) * (180 / Math.PI);
  // Tent gets turned to face uphill, so side tilt is zero by choice.
  const s = score({ flatX: spread / 3, slope, roll: 0 });
  return { slope, spread, bearing: bearingOf(m), total: s.total, verdict: verdict(s.total, slope, spread > 6) };
}

function capture(done) {
  if (busy) return;
  busy = true; $('take').disabled = $('zero-btn').disabled = true;
  $('dial-msg').textContent = 'Hands off. Reading in a moment…';
  setTimeout(() => { recent = []; }, 1200);
  setTimeout(() => {
    busy = false; $('take').disabled = $('zero-btn').disabled = false;
    const l = recent.slice();
    if (l.length < 5) { $('dial-msg').textContent = 'No sensor data came through. Try again.'; return; }
    const m = mean(l);
    if (Math.max(...l.map((v) => Math.hypot(v[0] - m[0], v[1] - m[1]))) > 0.02) { $('dial-msg').textContent = 'The phone moved. Set it down and try again.'; return; }
    if (slopeOf(m) > 35) { $('dial-msg').textContent = 'Lay the phone flat on its back, then try again.'; return; }
    $('dial-msg').textContent = 'Got it.';
    done(m);
  }, 3000);
}

function render() {
  const cur = spots.at(-1), n = cur.length;
  $('spot-name').textContent = `Spot ${String.fromCharCode(64 + spots.length)}`;
  $('reading-msg').textContent = n >= PLACES.length ? 'All five readings taken. Start another spot to compare, or pitch here.'
    : `Reading ${n + 1} of 5: lay the phone at ${PLACES[n]}. Keep its top edge pointing the same way each time.`;
  $('take').hidden = n >= PLACES.length;
  $('next-spot').disabled = n < 3 || spots.length >= 26;
  $('zero-msg').textContent = firstZero ? 'Now turn the board and phone half a turn together in the same place, then take the second reading.'
    : settings.zero ? 'Zeroed. Do it again if you change boards or phone case.' : 'Not zeroed yet. Readings may be off by a degree or two.';
  $('zero-btn').textContent = firstZero ? 'Take second zero reading' : 'Take first zero reading';
  const rated = spots.map((r, i) => ({ i, n: r.length, ...(r.length >= 3 ? rateSpot(r) : {}) })).filter((r) => r.verdict).sort((a, b) => b.total - a.total);
  $('ranking').replaceChildren(...rated.map((r, k) => {
    const li = document.createElement('li'), b = document.createElement('b');
    b.textContent = `Spot ${String.fromCharCode(65 + r.i)}: ${r.verdict.word}${k === 0 && rated.length > 1 ? ' (best so far)' : ''}`;
    li.append(b, `Slope ${deg(r.slope)}, varies by ${deg(r.spread)}. ${r.slope < 0.7 ? 'Level enough for heads at either end.' : headWords(r.bearing) + '.'}`);
    return li;
  }));
}

export function initLevel() {
  $('sensor').onclick = async () => {
    try { await askMotion(); } catch (e) { $('dial-msg').textContent = e.message; return; }
    $('sensor').hidden = true;
    $('dial-msg').textContent = 'Waiting for the sensors…';
    let got = false;
    setTimeout(() => { if (!got) { $('dial-msg').textContent = 'No motion data on this device. Open TentScan on your iPhone.'; $('sensor').hidden = false; } }, 2500);
    addEventListener('deviceorientation', (e) => {
      if (e.beta === null || $('tab-level').hidden) return;
      if (!got) { got = true; $('sensor').hidden = true; $('level-on').hidden = false; $('dial-msg').textContent = 'The arrow points uphill.'; render(); }
      const raw = uphill(e.beta, e.gamma);
      recent.push(raw); if (recent.length > 240) recent.shift();
      const z = settings.zero || [0, 0], v = mean(recent.slice(-10)).map((x, k) => x - z[k]), s = slopeOf(v);
      $('deg').textContent = deg(s);
      $('needle').toggleAttribute('hidden', s < 0.3);
      $('needle').setAttribute('transform', `rotate(${bearingOf(v).toFixed(1)})`);
    });
  };
  $('take').onclick = () => capture((m) => { const z = settings.zero || [0, 0]; spots.at(-1).push([m[0] - z[0], m[1] - z[1]]); render(); });
  $('next-spot').onclick = () => { if (!busy) { spots.push([]); render(); } };
  $('clear-spots').onclick = () => { if (!busy) { spots = [[]]; render(); } };
  $('zero-btn').onclick = () => capture((m) => {
    if (!firstZero) firstZero = m;
    // Half a turn flips the real slope but not the phone's own bias, so the average is the bias.
    else {
      const bias = mean([firstZero, m]);
      firstZero = null;
      if (slopeOf(bias) > 6) { $('dial-msg').textContent = 'Those two readings don’t match up. Start the zero again.'; }
      else { settings.zero = bias; save(); spots = [[]]; $('dial-msg').textContent = 'Zeroed.'; }
    }
    render();
  });
}
