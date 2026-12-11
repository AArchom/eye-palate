# Eye Palette

Skin and sclera color matching for ocularists: artificial eyes, scleral shells and facial/orbital prostheses.
It works offline, stores data only on the device, and has English and Arabic (right-to-left) interfaces.

## Run it on this laptop
Double-click **Start Eye Palette.bat** (needs Python). The app opens at http://localhost:8765.
Keep the black window open while you use the app.

## Use it on a phone or tablet
A phone needs the app on an HTTPS web address. Upload this whole folder to any static host
(Netlify Drop, GitHub Pages, Cloudflare Pages: all free). Then open the address on the phone and choose
**Add to Home Screen**. After the first visit it also works offline.

## How it works
1. **White paper reference:** every photo contains a sheet of plain white printer paper. The app divides every
   color by the paper's color, which removes the effect of the room light and the exposure.
2. **Paints:** photograph a dab of each paint on white paper. Each tap on a dab adds one paint.
3. **Calibration (once):** for each paint, cured swatches at 0, 1, 2 and 4 toothpick dabs in the standard amount of base.
   The recipe engine (Kubelka-Munk mixing model) learns how strong each paint is in each material.
4. **Patient color samples:** one per layer (base skin tone, red or blue tint, freckles, veins, sclera).
5. **Results:** a paint recipe in toothpick dabs, the closest past mixes, a mix comparison with ΔE2000 score
   and corrections, or the raw color codes.
6. **Curing:** record the same mix wet and cured. The app learns how the color shifts and adjusts wet comparisons.

## Files
- `index.html`, `css/styles.css`: page and styles
- `js/color.js`: color conversions and ΔE2000
- `js/mixer.js`: recipe and correction engine
- `js/sampler.js`: photo tapping and white-paper correction
- `js/db.js`: on-device storage (IndexedDB) and backup
- `js/i18n.js`: English and Arabic text
- `js/app.js`: screens
- `sw.js`, `manifest.webmanifest`, `icons/`: offline support and installation

After changing any file, change `CACHE` in `sw.js` (for example `eye-palette-v2`) so installed copies update.
