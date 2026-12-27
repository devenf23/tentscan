import test from 'node:test';
import assert from 'node:assert/strict';
import { uphill, slopeOf, bearingOf, rotation, lookDir, lockOn, toCamera, clipNear } from '../site/js/orient.js';
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `expected ${b}, got ${a}`);

test('uphill arrow', () => {
  near(slopeOf(uphill(5, 0)), 5); near(bearingOf(uphill(5, 0)), 0); // top edge raised
  near(bearingOf(uphill(0, 5)), 270); // right edge dips, so uphill is left
  near(bearingOf(uphill(-3, 0)), 180);
});
test('uphill agrees with the full rotation', () => {
  const R = rotation(40, 12, -8), [x, y] = uphill(12, -8); near(R[6], x); near(R[7], y);
});
test('locking on puts the landmark at the cross and other points where they belong', () => {
  const from = { x: 1, z: 2, h: 0.3 }, to = { x: 4, z: -2, h: 0.5 }, eye = 1.5;
  // Aim: 5 m away horizontally, 1.3 m down. Portrait phone, upright = beta 90.
  const beta = 90 - (Math.atan2(eye + 0.3 - 0.5, 5) * 180) / Math.PI;
  for (const alpha of [0, 77, 200, 340]) {
    const R = rotation(alpha, beta, 0), lock = lockOn(R, from, to);
    near(lock.eye, eye, 1e-6);
    const c = toCamera(R, lock, from, to); near(c[0], 0); near(c[1], 0); assert.ok(c[2] > 5);
    // A point clockwise (seen from above) of the landmark is on the right, and stays put as the phone turns.
    const right = { x: from.x + 4, z: from.z + 3, h: 0.3 };
    assert.ok(toCamera(R, lock, from, right)[0] > 0);
    const R2 = rotation(alpha - 90, beta, 0), c2 = toCamera(R2, lock, from, right);
    near(c2[0], 0, 1e-6); assert.ok(c2[2] > 0);
    assert.ok(lookDir(R)[2] < 0);
  }
});
test('landscape swaps screen axes', () => {
  const R = rotation(0, 90, 0), lock = { yaw: 0, eye: 0 }, o = { x: 0, z: 0, h: 0 }, p = { x: 1, z: -5, h: 0 };
  near(toCamera(R, lock, o, p, 0)[0], 1); near(toCamera(R, lock, o, p, 90)[1], 1);
});
test('near clipping', () => {
  assert.equal(clipNear([[0, 0, -1], [1, 0, -1], [0, 1, -2]]).length, 0);
  for (const p of clipNear([[-1, 0, 2], [1, 0, 2], [0, 0, -3]])) assert.ok(p[2] >= 0.1);
});
