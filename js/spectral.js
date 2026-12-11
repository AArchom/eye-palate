'use strict';
/* Spectral colour model for paint mixing.
   - Every colour is turned into a smooth reflectance curve (380–730 nm, 36 bands) with
     Scott Burns' least-hyperbolic-tangent-slope-squared method, so mixing behaves like pigments.
   - Paints mix with Kubelka-Munk theory band by band, weighted by amount × tinting strength.
   - Colour matching functions: analytic fit of CIE 1931 (Wyman, Sloan & Shirley 2013). */
const Spectral = (() => {
  const N = 36, L0 = 380, STEP = 10;
  const g = (x, mu, s1, s2) => { const s = x < mu ? s1 : s2; const t = (x - mu) / s; return Math.exp(-0.5 * t * t); };
  const xb = [], yb = [], zb = [];
  for (let i = 0; i < N; i++) {
    const l = L0 + i * STEP;
    xb.push(1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2));
    yb.push(0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1));
    zb.push(1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8));
  }
  const M = [[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]];
  // T: reflectance curve -> linear sRGB, scaled so a perfect white (all 1) gives (1,1,1)
  const T = M.map(row => xb.map((_, i) => row[0] * xb[i] + row[1] * yb[i] + row[2] * zb[i]));
  T.forEach(row => { const s = row.reduce((a, b) => a + b, 0); for (let i = 0; i < N; i++) row[i] /= s; });

  function toLin(rho) {
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) { let s = 0; const r = T[c]; for (let i = 0; i < N; i++) s += r[i] * rho[i]; out[c] = Math.max(0, s); }
    return out;
  }

  function solve(A, b) { // Gaussian elimination with partial pivoting (A is modified)
    const n = b.length;
    for (let k = 0; k < n; k++) {
      let p = k, mx = Math.abs(A[k][k]);
      for (let i = k + 1; i < n; i++) { const v = Math.abs(A[i][k]); if (v > mx) { mx = v; p = i; } }
      if (mx < 1e-14) return null;
      if (p !== k) { [A[k], A[p]] = [A[p], A[k]]; [b[k], b[p]] = [b[p], b[k]]; }
      for (let i = k + 1; i < n; i++) {
        const f = A[i][k] / A[k][k];
        if (!f) continue;
        for (let j = k; j < n; j++) A[i][j] -= f * A[k][j];
        b[i] -= f * b[k];
      }
    }
    const x = new Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    return x;
  }

  // LHTSS: smoothest reflectance curve in (0,1) that reproduces the given linear RGB exactly.
  function lhtss(rgb) {
    const z = new Array(N).fill(0), lam = [0, 0, 0];
    for (let it = 0; it < 60; it++) {
      const th = z.map(Math.tanh), sech2 = th.map(v => 1 - v * v);
      const d0 = th.map(v => (v + 1) / 2), d1 = sech2.map(v => v / 2), d2 = sech2.map((v, i) => -v * th[i]);
      const Tl = new Array(N);
      for (let i = 0; i < N; i++) Tl[i] = T[0][i] * lam[0] + T[1][i] * lam[1] + T[2][i] * lam[2];
      const F = new Array(N + 3);
      for (let i = 0; i < N; i++) {
        const Dz = (i === 0 || i === N - 1 ? 2 : 4) * z[i] - 2 * ((i > 0 ? z[i - 1] : 0) + (i < N - 1 ? z[i + 1] : 0));
        F[i] = Dz + d1[i] * Tl[i];
      }
      for (let c = 0; c < 3; c++) { let s = 0; for (let i = 0; i < N; i++) s += T[c][i] * d0[i]; F[N + c] = s - rgb[c]; }
      if (F.every(v => Math.abs(v) < 1e-9)) return d0;
      const J = Array.from({ length: N + 3 }, () => new Array(N + 3).fill(0));
      for (let i = 0; i < N; i++) {
        J[i][i] = (i === 0 || i === N - 1 ? 2 : 4) + d2[i] * Tl[i];
        if (i > 0) J[i][i - 1] = -2;
        if (i < N - 1) J[i][i + 1] = -2;
        for (let c = 0; c < 3; c++) { J[i][N + c] = d1[i] * T[c][i]; J[N + c][i] = T[c][i] * d1[i]; }
      }
      const delta = solve(J, F.map(v => -v));
      if (!delta || delta.some(v => !isFinite(v))) return null;
      for (let i = 0; i < N; i++) z[i] += delta[i];
      for (let c = 0; c < 3; c++) lam[c] += delta[N + c];
    }
    const out = z.map(v => (Math.tanh(v) + 1) / 2);
    const back = toLin(out);
    return back.every((v, c) => Math.abs(v - rgb[c]) < 2e-3) ? out : null;
  }

  const cache = new Map();
  function fromLin(lin) {
    const rgb = lin.map(v => Math.min(0.995, Math.max(0.002, v)));
    const key = rgb.map(v => v.toFixed(5)).join(',');
    if (cache.has(key)) return cache.get(key);
    let rho = null;
    if (Math.abs(rgb[0] - rgb[1]) < 1e-6 && Math.abs(rgb[1] - rgb[2]) < 1e-6) rho = new Array(N).fill(rgb[0]);
    // very saturated colours outside what a smooth curve can make: move slightly towards grey and retry
    for (let k = 0; !rho && k < 8; k++) {
      const grey = (rgb[0] + rgb[1] + rgb[2]) / 3, f = k * 0.06;
      rho = lhtss(rgb.map(v => v + (grey - v) * f));
    }
    if (!rho) rho = new Array(N).fill((rgb[0] + rgb[1] + rgb[2]) / 3);
    const ks = rho.map(r => { r = Math.min(Math.max(r, 1e-4), 1 - 1e-4); return (1 - r) * (1 - r) / (2 * r); });
    const res = { rho, ks };
    cache.set(key, res);
    return res;
  }

  // parts: [{ ks, w }] with w = amount × tinting strength
  function mix(parts) {
    let W = 0;
    const K = new Array(N).fill(0);
    for (const p of parts) {
      if (!(p.w > 0)) continue;
      W += p.w;
      for (let i = 0; i < N; i++) K[i] += p.w * p.ks[i];
    }
    if (!W) return [0, 0, 0];
    const rho = new Array(N);
    for (let i = 0; i < N; i++) { const k = K[i] / W; rho[i] = 1 + k - Math.sqrt(k * k + 2 * k); }
    return toLin(rho);
  }

  return { fromLin, mix, toLin, N };
})();
