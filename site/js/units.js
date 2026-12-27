const FT = 0.3048;
export const $ = (id) => document.getElementById(id);

const saved = (() => { try { return JSON.parse(localStorage.getItem('tentscan')) || {}; } catch { return {}; } })();
export const settings = { units: 'ft', L: 7.5 * FT, W: 5 * FT, zero: null, ...saved };
export function save() { try { localStorage.setItem('tentscan', JSON.stringify(settings)); } catch { /* private browsing */ } }

const metric = () => settings.units === 'm';
export const toShown = (m) => String(+(metric() ? m : m / FT).toFixed(2));
export const fromShown = (s) => { const v = parseFloat(String(s).replace(',', '.')); return metric() ? v : v * FT; };
export const small = (m) => (metric() ? `${(m * 100).toFixed(m < 0.1 ? 1 : 0)} cm` : `${(m / 0.0254).toFixed(1)} in`);
export function dist(m) {
  if (metric()) return `${m.toFixed(1)} m`;
  const inches = Math.round(m / 0.0254);
  return `${Math.floor(inches / 12)} ft ${inches % 12} in`;
}
export const deg = (d) => `${d.toFixed(1)}°`;
