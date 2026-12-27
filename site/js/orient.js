// Maths for the motion sensors. Device axes: x right, y towards the phone's top edge, z out of the screen.
const RAD = Math.PI / 180;

/** Uphill direction and steepness of whatever the phone is lying on: length = sin(slope). */
export function uphill(beta, gamma) {
  return [-Math.cos(beta * RAD) * Math.sin(gamma * RAD), Math.sin(beta * RAD)];
}
export const slopeOf = ([x, y]) => Math.asin(Math.min(1, Math.hypot(x, y))) / RAD;
/** Clockwise degrees from the phone's top edge to uphill. */
export const bearingOf = ([x, y]) => (Math.atan2(x, y) / RAD + 360) % 360;

/** Device-to-world rotation (world: east, north, up), row-major. */
export function rotation(alpha, beta, gamma) {
  const ca = Math.cos(alpha * RAD), sa = Math.sin(alpha * RAD), cb = Math.cos(beta * RAD), sb = Math.sin(beta * RAD), cg = Math.cos(gamma * RAD), sg = Math.sin(gamma * RAD);
  return [
    ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg,
    sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg,
    -cb * sg, sb, cb * cg];
}

/** The rear camera looks along -z. */
export const lookDir = (R) => [-R[2], -R[5], -R[8]];

/** Work out turn (radians) and camera height from aiming at a known ground point.
 *  from/to: {x, z, h} on the map. */
export function lockOn(R, from, to) {
  const [e, n, u] = lookDir(R), dx = to.x - from.x, dn = -(to.z - from.z), dist = Math.hypot(dx, dn);
  const eye = to.h - from.h - dist * (u / Math.max(1e-6, Math.hypot(e, n)));
  return { yaw: Math.atan2(dn, dx) - Math.atan2(n, e), eye: Math.min(2.1, Math.max(0.6, eye)), plausible: eye > 0.5 && eye < 2.3 };
}

/** Map point -> camera space [right, up, forward] in metres. screenAngle: 0 in portrait. */
export function toCamera(R, lock, from, p, screenAngle = 0) {
  const x = p.x - from.x, n = -(p.z - from.z), u = p.h - from.h - lock.eye;
  const c = Math.cos(-lock.yaw), s = Math.sin(-lock.yaw), e = x * c - n * s, m = x * s + n * c;
  const dx = R[0] * e + R[3] * m + R[6] * u, dy = R[1] * e + R[4] * m + R[7] * u, dz = R[2] * e + R[5] * m + R[8] * u;
  const a = screenAngle * RAD;
  return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a), -dz];
}

/** Cut a camera-space polygon at the near plane so ground behind you doesn't wrap onto the screen. */
export function clipNear(poly, near = 0.1) {
  const out = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    if (a[2] >= near) out.push(a);
    if (a[2] >= near !== b[2] >= near) { const t = (near - a[2]) / (b[2] - a[2]); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), near]); }
  });
  return out;
}

/** Camera right, up and forward in sensor-world coordinates, row-major. */
export function viewMatrix(R, screenAngle = 0) {
  const c = Math.cos(screenAngle * RAD), s = Math.sin(screenAngle * RAD);
  return [R[0] * c - R[1] * s, R[3] * c - R[4] * s, R[6] * c - R[7] * s,
    R[0] * s + R[1] * c, R[3] * s + R[4] * c, R[6] * s + R[7] * c,
    -R[2], -R[5], -R[8]];
}
