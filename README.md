# TentScan

A web app that finds the best place to pitch a tent from an iPhone LiDAR scan. It ranks every position and angle by flatness (40%), levelness (35%) and how squarely the tent points uphill (25%), with heads at the high end.

**Open it:** https://devenf23.github.io/tentscan/ (in Safari, Share > Add to Home Screen; it then works offline)

## Using it

1. Enter the tent size. "Head to foot" is the direction you lie down.
2. Scan the ground with a LiDAR app, export textured OBJ (best), GLB, PLY, STL or a zip of one, and open the file.
3. Tap **See it through the camera** and point at the ground you scanned. The app recognises it and draws the tent in place. This needs a scan with colours (textured OBJ or GLB) and ground with things that stand out.
4. Or tap the map where you're standing and on a landmark, and measure to the tent corners.

**Phone level** needs no scan: lay the phone on the ground in a few places and compare spots.

## Limits

- iPhone browsers don't expose LiDAR to web pages, so scanning happens in another app.
- They don't expose position tracking either. The camera view works out your position by matching the picture to the scan about twice a second (`site/js/locate.js`), so it can lag or lose track while you walk, and plain grass or changed light may defeat it. The fallback, two marks on the map, holds only while you stand still.
- The scan must keep gravity as its vertical axis. Don't rotate or straighten it in the scanning app, or slopes will be wrong.
- Scans can't show soft ground, drainage or dead branches overhead. Look for those yourself.

## Development

No build step or dependencies. `npm start` serves `site/` on port 8080 and `npm test` runs the tests. Pushing to `main` tests and deploys to GitHub Pages (Settings > Pages > Source must be **GitHub Actions**).
