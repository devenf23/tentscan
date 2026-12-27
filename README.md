# TentScan

A web app that finds the best place to pitch a tent from an iPhone LiDAR scan. It ranks every position and angle by flatness (40%), levelness (35%) and how squarely the tent points uphill (25%), with heads at the high end.

**Open it:** https://devenf23.github.io/tentscan/ (in Safari, Share > Add to Home Screen; it then works offline)

## Using it

1. Enter the tent size. "Head to foot" is the direction you lie down.
2. Scan the ground with a LiDAR app, export PLY, OBJ, GLB, STL or a zip of one, and open the file.
3. Tap the map where you're standing, then on a landmark. Measure to the tent corners, or tap **See it through the camera** and aim at the landmark to overlay the tent.

**Phone level** needs no scan: lay the phone on the ground in a few places and compare spots.

## Limits

- iPhone browsers don't expose LiDAR to web pages, so scanning happens in another app.
- They don't expose position tracking either. The camera overlay holds only while you stay where you marked yourself.
- The scan must keep gravity as its vertical axis. Don't rotate or straighten it in the scanning app, or slopes will be wrong.
- Scans can't show soft ground, drainage or dead branches overhead. Look for those yourself.

## Development

No build step or dependencies. `npm start` serves `site/` on port 8080 and `npm test` runs the tests. Pushing to `main` tests and deploys to GitHub Pages (Settings > Pages > Source must be **GitHub Actions**).
