import { makeLocator } from './locate.js';
let locator = null;
onmessage = ({ data }) => {
  try {
    if (data.photo) { locator = makeLocator(data.photo, data.terrain); postMessage({ ready: true, points: locator.points }); return; }
    const t = performance.now();
    const fix = data.guess ? locator.track(data.view, data.guess) : locator.find(data.view, data.eye);
    postMessage({ id: data.id, fix, tracked: !!data.guess, ms: performance.now() - t });
  } catch (e) { postMessage({ id: data.id, error: e.message }); }
};
