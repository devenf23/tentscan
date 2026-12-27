// Scoring shared by the scan and phone-level modes.
// Each part falls smoothly from 1 (ideal) towards 0, so bad spots still rank against each other.
const falloff = (x) => 1 / (1 + x * x);
export const WEIGHTS = { flat: 0.4, level: 0.35, heads: 0.25 };

/** flatX: unevenness where 1 = half marks. slope and roll in degrees. */
export function score({ flatX, slope, roll }) {
  const flat = falloff(flatX), level = falloff(slope / 4), heads = falloff(roll / 2);
  const total = 100 * (WEIGHTS.flat * flat + WEIGHTS.level * level + WEIGHTS.heads * heads);
  return { total, flat: flat * 100, level: level * 100, heads: heads * 100 };
}

/** rms and peak: metres of deviation from the best-fit plane under the tent. */
export const bumpiness = (rms, peak) => Math.hypot(rms / 0.02, peak / 0.06);

export function verdict(total, slope, tooBumpy = false) {
  if (slope > 7 || tooBumpy || total < 45) return { word: 'Keep looking', tone: 'bad' };
  // A smooth but steep pitch still means sliding down the mat all night.
  if (total >= 80 && slope < 3) return { word: 'Great spot', tone: 'great' };
  if (total >= 62 && slope < 5) return { word: 'Good spot', tone: 'good' };
  return { word: 'Usable, not comfy', tone: 'ok' };
}
