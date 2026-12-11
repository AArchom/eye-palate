'use strict';
/* Color science helpers.
   All colors inside the app are stored as "corrected linear RGB" triples (0..1),
   i.e. camera sRGB converted to linear light and normalised against the white
   paper reference in the same photo. */
const Color = (() => {
  const toLin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const LUT = new Float32Array(256);
  for (let i = 0; i < 256; i++) LUT[i] = toLin(i);

  function toSrgb8(l) {
    l = Math.max(0, Math.min(1, l));
    const c = l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    return Math.round(c * 255);
  }

  function linToRgb(lin) { return lin.map(toSrgb8); }
  function linToHex(lin) {
    if (!lin) return 'transparent';
    return '#' + linToRgb(lin).map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  const WN = [0.95047, 1, 1.08883];
  function linToLab([r, g, b]) {
    const x = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b;
    const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
    const z = 0.0193339 * r + 0.1191920 * g + 0.9503041 * b;
    const f = t => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
    const fx = f(x / WN[0]), fy = f(y / WN[1]), fz = f(z / WN[2]);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  function labToLin([L, a, b]) {
    const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
    const inv = f => (f * f * f > 216 / 24389 ? f * f * f : (116 * f - 16) / (24389 / 27));
    const x = inv(fx) * WN[0], y = inv(fy) * WN[1], z = inv(fz) * WN[2];
    const c = v => Math.min(1, Math.max(0, v));
    return [c(3.2404542 * x - 1.5371385 * y - 0.4985314 * z), c(-0.9692660 * x + 1.8760108 * y + 0.0415560 * z), c(0.0556434 * x - 0.2040259 * y + 1.0572252 * z)];
  }

  function dE76(a, b) {
    const d0 = a[0] - b[0], d1 = a[1] - b[1], d2 = a[2] - b[2];
    return Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
  }

  // CIEDE2000
  function dE2000(lab1, lab2) {
    const [L1, a1, b1] = lab1, [L2, a2, b2] = lab2;
    const rad = Math.PI / 180, deg = 180 / Math.PI;
    const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
    const Cb = (C1 + C2) / 2, Cb7 = Math.pow(Cb, 7);
    const G = 0.5 * (1 - Math.sqrt(Cb7 / (Cb7 + Math.pow(25, 7))));
    const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
    const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
    const h = (b, a) => { if (b === 0 && a === 0) return 0; const v = Math.atan2(b, a) * deg; return v < 0 ? v + 360 : v; };
    const h1p = h(b1, a1p), h2p = h(b2, a2p);
    const dLp = L2 - L1, dCp = C2p - C1p;
    let dhp = 0;
    if (C1p * C2p !== 0) {
      dhp = h2p - h1p;
      if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360;
    }
    const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(dhp * rad / 2);
    const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
    let hbp = h1p + h2p;
    if (C1p * C2p !== 0) {
      if (Math.abs(h1p - h2p) > 180) hbp = (h1p + h2p < 360) ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
      else hbp = (h1p + h2p) / 2;
    }
    const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad)
      + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.20 * Math.cos((4 * hbp - 63) * rad);
    const dTheta = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2));
    const Cbp7 = Math.pow(Cbp, 7);
    const Rc = 2 * Math.sqrt(Cbp7 / (Cbp7 + Math.pow(25, 7)));
    const Sl = 1 + (0.015 * Math.pow(Lbp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbp - 50, 2));
    const Sc = 1 + 0.045 * Cbp, Sh = 1 + 0.015 * Cbp * T;
    const Rt = -Math.sin(2 * dTheta * rad) * Rc;
    const l = dLp / Sl, c = dCp / Sc, hh = dHp / Sh;
    return Math.sqrt(l * l + c * c + hh * hh + Rt * c * hh);
  }

  const dE = (linA, linB) => dE2000(linToLab(linA), linToLab(linB));
  const avg = list => {
    const s = [0, 0, 0];
    list.forEach(v => { s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; });
    return s.map(x => x / list.length);
  };

  return { LUT, linToRgb, linToHex, linToLab, labToLin, dE76, dE2000, dE, avg };
})();
