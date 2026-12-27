// Camera overlay. The sensors give the direction the phone faces but not its position. Position comes from
// matching the camera picture to the scan's photo (locate.js), or failing that from two marks on the map.
import { $ } from './units.js';
import { rotation, lockOn, toCamera, clipNear, viewMatrix, lookDir } from './orient.js';
import { agree, wrap } from './locate.js';
import { heightAt } from './terrain.js';

const LONG_SIDE_FOV = (65 * Math.PI) / 180; // iPhone main camera in video, long side
const EYES = [1.45, 1.15, 1.7]; // heights people hold a phone at, tried in turn
let live = null, finder = null, finderFor = null;

export async function askMotion() {
  if (typeof DeviceOrientationEvent === 'undefined') throw new Error('This device has no motion sensors. Open TentScan on your iPhone.');
  if (DeviceOrientationEvent.requestPermission && (await DeviceOrientationEvent.requestPermission()) !== 'granted') {
    throw new Error('Motion access is off. Close and reopen this page, then choose Allow when asked.');
  }
}

function getFinder(terrain) {
  if (finderFor !== terrain) {
    finder?.terminate();
    finderFor = terrain;
    finder = new Worker(new URL('./locate-worker.js', import.meta.url), { type: 'module' });
    const { h, known, w, d, cell, x0, z0 } = terrain;
    finder.postMessage({ photo: terrain.photo, terrain: { h, known, w, d, cell, x0, z0 } });
  }
  return finder;
}
const screenAngle = () => screen.orientation?.angle ?? window.orientation ?? 0;

/** Keeps matching camera frames to the scan. Calls back with the pose whenever it is sure. */
function autoLocate(s, terrain, say) {
  const worker = getFinder(terrain), canvas = document.createElement('canvas'), began = performance.now();
  let tries = 0, last = null, misses = 0, id = 0, zoom = 1, lastFix = 0, broken = false;
  const later = (ms) => setTimeout(grab, ms);
  function grab() {
    if (live !== s || s.manual || broken) return;
    const cam = $('cam');
    // A moving picture is blurred and lags the sensors, so wait for a steadier moment.
    const old = s.trail.find((t) => performance.now() - t.t < 200), a = old && lookDir(old.R), b = s.R && lookDir(s.R);
    if (!s.R || !cam.videoWidth || (a && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.08)) return later(60);
    const k = Math.min(1, 960 / Math.max(cam.videoWidth, cam.videoHeight)), w = Math.round(cam.videoWidth * k), h = Math.round(cam.videoHeight * k);
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(cam, 0, 0, w, h);
    const M = viewMatrix(s.R, screenAngle()), px = g.getImageData(0, 0, w, h).data, gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 151 + px[i * 4 + 2] * 28) >> 8;
    const f = (Math.max(w, h) / 2 / Math.tan(LONG_SIDE_FOV / 2)) * zoom;
    // Once lost for a while, alternate between nearby and whole-scan searches.
    const guess = s.target && (misses < 2 || misses % 2) ? s.target : null;
    worker.postMessage({ id: ++id, view: { gray, w, h, f, M }, guess, eye: EYES[tries++ % EYES.length] }, [gray.buffer]);
  }
  worker.onerror = () => { broken = true; if (live === s) say('failed'); };
  worker.onmessage = ({ data }) => {
    if (live !== s || s.manual || data.ready || data.id !== id) return;
    if (data.error) { broken = true; return say('failed'); }
    const { fix, tracked } = data;
    let sure = false;
    if (fix) { sure = tracked || fix.inliers >= 30 || (last && agree(last, fix)); last = fix; } else if (!tracked) last = null;
    if (sure) {
      misses = 0; lastFix = performance.now(); last = null;
      zoom = Math.min(1.18, Math.max(0.85, zoom * (1 + (fix.zoom - 1) * (s.target ? 0.3 : 1)))); s.zoom = zoom;
      s.target = { x: fix.x, y: fix.y, z: fix.z, yaw: fix.yaw };
      s.pose ||= { ...s.target };
      say('found');
    } else {
      misses++;
      if (!s.target) say(performance.now() - began > 12000 ? 'slow' : 'looking');
      else if (performance.now() - lastFix > 4000) say('stale');
    }
    later(s.target ? 350 : 150);
  };
  grab();
}

export async function openAR(terrain, spot, marks) {
  const auto = !!terrain.photo, [from, to] = marks;
  const s = (live = { stream: null, R: null, lock: null, base: null, trail: [], pose: null, target: null, zoom: 1, manual: !auto });
  $('ar').hidden = false;
  $('ar-lock').hidden = true; $('ar-lock').disabled = true; $('ar-adjust').hidden = true; $('ar-marks').hidden = true;
  $('ar-msg').textContent = 'Starting the camera…';
  const onMove = (e) => { if (e.beta !== null) { s.R = rotation(e.alpha || 0, e.beta, e.gamma); s.trail.push({ t: performance.now(), R: s.R }); if (s.trail.length > 40) s.trail.shift(); } };
  s.stop = () => { removeEventListener('deviceorientation', onMove); s.stream?.getTracks().forEach((t) => t.stop()); $('cam').srcObject = null; $('ar').hidden = true; if (live === s) live = null; };
  try {
    // Both prompts must start from the same tap, so don't wait for one before asking for the other.
    const motion = askMotion();
    const camera = navigator.mediaDevices
      ? navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } })
      : Promise.reject(new Error('This browser can’t open the camera.'));
    const [m, c] = await Promise.allSettled([motion, camera]);
    if (c.value) s.stream = c.value;
    if (live !== s) return s.stop();
    if (m.reason) throw m.reason;
    if (c.reason) throw c.reason.name === 'NotAllowedError' ? new Error('Camera access is off. Allow it for this site in Safari’s settings, then try again.') : c.reason;
    addEventListener('deviceorientation', onMove);
    $('cam').srcObject = s.stream;
    await $('cam').play();
  } catch (e) {
    if (live === s) { $('ar-msg').textContent = e.message; }
    s.stream?.getTracks().forEach((t) => t.stop());
    return;
  }
  const aimText = 'Stand at mark 1. Put the cross on the ground at mark 2, then lock on.';
  const useMarks = () => {
    s.manual = true; s.pose = s.target = null; s.zoom = 1;
    $('ar-marks').hidden = true; $('ar-lock').hidden = false; $('ar-lock').textContent = 'Lock on'; $('ar-msg').textContent = aimText;
  };
  if (auto) {
    const words = {
      looking: 'Point at the ground you scanned. Aim for rocks, roots or patches that stand out, and hold steady.',
      slow: 'Still looking. Step back so more ground is in view, or aim at something that stands out.',
      failed: 'This phone couldn’t match the scan.',
      found: 'Found you. Walk slowly and keep the scanned ground in view.',
      stale: 'Lost track. Point at the scanned ground and hold steady.',
    };
    const say = (k) => { if ($('ar-msg').textContent !== words[k]) $('ar-msg').textContent = words[k]; $('ar-marks').hidden = !(k === 'slow' || k === 'failed'); };
    say('looking');
    $('ar-marks').onclick = () => { if (from && to) return useMarks(); closeAR(); dispatchEvent(new Event('need-marks')); };
    autoLocate(s, terrain, say);
  } else useMarks();
  $('ar-lock').onclick = () => {
    if (s.lock) { s.lock = null; $('ar-adjust').hidden = true; $('ar-lock').textContent = 'Lock on'; $('ar-msg').textContent = aimText; return; }
    s.base = lockOn(s.R, from, to);
    s.lock = { ...s.base };
    $('ar-yaw').value = 0; $('ar-eye').value = 0;
    $('ar-adjust').hidden = false;
    $('ar-lock').textContent = 'Line up again';
    $('ar-msg').textContent = s.base.plausible ? 'Locked. Stay here and turn to find your tent.' : 'Locked, but the aim looks off. Check both marks, or line up again on the ground at mark 2.';
  };
  const nudge = () => { if (s.base) s.lock = { yaw: s.base.yaw + ($('ar-yaw').value * Math.PI) / 180, eye: s.base.eye + +$('ar-eye').value }; };
  $('ar-yaw').oninput = nudge; $('ar-eye').oninput = nudge;

  // Drape the outline over the scanned ground so it follows the slope.
  const ground = (x, z) => ({ x, z, h: heightAt(terrain, x, z) ?? heightAt(terrain, spot.x, spot.z) ?? 0 });
  const edge = (a, b) => Array.from({ length: 10 }, (_, k) => ground(a[0] + ((b[0] - a[0]) * k) / 10, a[1] + ((b[1] - a[1]) * k) / 10));
  const [A, B, C, D] = spot.corners, mid = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const E = mid(B, C, 0.24), F = mid(A, D, 0.24);
  const outline = [...edge(A, B), ...edge(B, C), ...edge(C, D), ...edge(D, A)];
  const heads = [...edge(A, B), ...edge(B, E), ...edge(E, F), ...edge(F, A)];
  const headMid = ground(...mid(mid(A, B, 0.5), mid(D, C, 0.5), 0.12)), centre = ground(spot.x, spot.z);

  const frame = () => {
    if (live !== s) return;
    requestAnimationFrame(frame);
    const cv = $('overlay'), w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    $('ar-lock').disabled = !s.R;
    if (s.pose) {
      // Ease towards each new fix instead of jumping.
      for (const k of ['x', 'y', 'z']) s.pose[k] += (s.target[k] - s.pose[k]) * 0.15;
      s.pose.yaw += wrap(s.target.yaw - s.pose.yaw) * 0.15;
    }
    const lock = s.pose ? { yaw: s.pose.yaw, eye: s.pose.y } : s.lock, origin = s.pose ? { x: s.pose.x, z: s.pose.z, h: 0 } : from;
    if (!lock) {
      if (!s.manual) return;
      for (const [lw, color] of [[7, '#000a'], [3, '#fff']]) { g.lineWidth = lw; g.strokeStyle = color; g.beginPath(); g.moveTo(w / 2 - 26, h / 2); g.lineTo(w / 2 + 26, h / 2); g.moveTo(w / 2, h / 2 - 26); g.lineTo(w / 2, h / 2 + 26); g.stroke(); }
      return;
    }
    const vw = $('cam').videoWidth || w, vh = $('cam').videoHeight || h;
    const f = (Math.max(vw, vh) / 2 / Math.tan(LONG_SIDE_FOV / 2)) * Math.max(w / vw, h / vh) * s.zoom;
    const angle = screenAngle();
    const cam = (p) => toCamera(s.R, lock, origin, p, angle), px = ([x, y, z]) => [w / 2 + (f * x) / z, h / 2 - (f * y) / z];
    const shape = (pts) => {
      const q = clipNear(pts.map(cam)).map(px);
      if (q.length < 3) return false;
      g.beginPath(); q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
      return true;
    };
    if (shape(outline)) { g.fillStyle = '#ff6a2a66'; g.fill(); g.lineJoin = 'round'; g.lineWidth = 7; g.strokeStyle = '#fff'; g.stroke(); g.lineWidth = 4; g.strokeStyle = '#d9440e'; g.stroke(); }
    if (shape(heads)) { g.fillStyle = '#d9440ed9'; g.fill(); }
    const text = (t, x, y) => { g.font = '700 22px "Avenir Next Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 5; g.strokeStyle = '#000b'; g.strokeText(t, x, y); g.fillStyle = '#fff'; g.fillText(t, x, y); };
    const hm = cam(headMid);
    if (hm[2] > 0.3) text('HEADS', ...px(hm));
    // Off screen: point the way.
    const c = cam(centre), [cx, cy] = c[2] > 0.1 ? px(c) : [NaN, NaN];
    if (!(cx > 0 && cx < w && cy > 0 && cy < h)) {
      const wayX = c[0], wayY = c[1];
      text(Math.abs(wayX) > Math.abs(wayY) || c[2] <= 0 ? (wayX > 0 ? 'Turn right →' : '← Turn left') : wayY > 0 ? '↑ Tilt up' : '↓ Tilt down', w / 2, h * 0.3);
    }
  };
  frame();
}

export function closeAR() { live?.stop(); }
