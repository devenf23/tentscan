import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScene, scanOf, shoot, rng } from './scene.js';
import { buildTerrain, groundPhoto } from '../site/js/terrain.js';
import { makeLocator, wrap } from '../site/js/locate.js';

const scene = makeScene(3), mesh = scanOf(scene), terrain = buildTerrain(mesh), locator = makeLocator(groundPhoto(mesh, terrain), terrain, rng(9));
const F = 480 / Math.tan((33.5 * Math.PI) / 180);
const cams = [{ x: 0.5, z: 1.2, eye: 1.5, heading: 250, down: 45, roll: 3, alpha0: 130 }, { x: -1.4, z: 0.3, eye: 1.3, heading: 10, down: 50, roll: -4, alpha0: 300 }, { x: 1, z: 1, eye: 1.55, heading: 200, down: 40, alpha0: 20 }, { x: -0.6, z: -1.3, eye: 1.4, heading: 95, down: 55, alpha0: 200 }];
const close = (f, t, pos, turn) => f && Math.hypot(f.x - t.x, f.z - t.z) < pos && Math.abs(f.y - t.y) < 0.2 && Math.abs(wrap(f.yaw - t.yaw)) < turn;

test('finds the camera from one picture, whatever the phone thinks north is', () => {
  const hits = cams.filter((c, i) => { const s = shoot(scene, c, { gain: 0.8 + i * 0.15, fov: 63 + i * 2, tiltError: 0.6 }); s.view.f = F; return close(locator.find(s.view), s.truth, 0.2, 0.05); });
  assert.ok(hits.length >= 3, `${hits.length} of 4`);
});
test('follows a step from a rough position', () => {
  for (const c of cams) { const s = shoot(scene, c); s.view.f = F; assert.ok(close(locator.track(s.view, { ...s.truth, x: s.truth.x + 0.3, z: s.truth.z - 0.2, yaw: s.truth.yaw + 0.05 }), s.truth, 0.15, 0.03)); }
});
test('does not recognise somewhere else', () => {
  const other = makeScene(8);
  for (const c of cams) { const s = shoot(other, c); s.view.f = F; assert.equal(locator.find(s.view), null); assert.equal(locator.track(s.view, s.truth), null); }
});
test('a scan without colours has no photo to match', () => assert.equal(groundPhoto(mesh, { ...terrain, color: null }), null));
