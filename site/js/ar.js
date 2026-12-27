// Camera overlay. The sensors give the direction the phone faces but not its position,
// so the overlay is right only from the spot marked on the map.
import { $ } from './units.js';
import { rotation, lockOn, toCamera, clipNear } from './orient.js';
import { heightAt } from './terrain.js';

const LONG_SIDE_FOV = (65 * Math.PI) / 180; // iPhone main camera in video, long side
let live = null;

export async function askMotion() {
  if (typeof DeviceOrientationEvent === 'undefined') throw new Error('This device has no motion sensors. Open TentScan on your iPhone.');
  if (DeviceOrientationEvent.requestPermission && (await DeviceOrientationEvent.requestPermission()) !== 'granted') {
    throw new Error('Motion access is off. Close and reopen this page, then choose Allow when asked.');
  }
}

export async function openAR(terrain, spot, from, to) {
  const s = (live = { stream: null, R: null, lock: null, base: null });
  $('ar').hidden = false;
  $('ar-lock').hidden = false; $('ar-lock').disabled = true; $('ar-adjust').hidden = true;
  $('ar-msg').textContent = 'Starting the camera…';
  const onMove = (e) => { if (e.beta !== null) { s.R = rotation(e.alpha || 0, e.beta, e.gamma); } };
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
    if (live === s) { $('ar-msg').textContent = e.message; $('ar-lock').hidden = true; }
    s.stream?.getTracks().forEach((t) => t.stop());
    return;
  }
  const aimText = 'Stand at mark 1. Put the cross on the ground at mark 2, then lock on.';
  $('ar-msg').textContent = aimText;
  $('ar-lock').textContent = 'Lock on';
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
  const ground = (x, z) => ({ x, z, h: heightAt(terrain, x, z) ?? heightAt(terrain, spot.x, spot.z) ?? from.h });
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
    if (!s.lock) {
      for (const [lw, color] of [[7, '#000a'], [3, '#fff']]) { g.lineWidth = lw; g.strokeStyle = color; g.beginPath(); g.moveTo(w / 2 - 26, h / 2); g.lineTo(w / 2 + 26, h / 2); g.moveTo(w / 2, h / 2 - 26); g.lineTo(w / 2, h / 2 + 26); g.stroke(); }
      return;
    }
    const vw = $('cam').videoWidth || w, vh = $('cam').videoHeight || h;
    const f = (Math.max(vw, vh) / 2 / Math.tan(LONG_SIDE_FOV / 2)) * Math.max(w / vw, h / vh);
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    const cam = (p) => toCamera(s.R, s.lock, from, p, angle), px = ([x, y, z]) => [w / 2 + (f * x) / z, h / 2 - (f * y) / z];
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
