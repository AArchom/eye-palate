'use strict';
/* Recipe engine (spectral Kubelka-Munk, see spectral.js).
   Two modes:
   - "paint": the recipe is parts of paints mixed together (what you dab on the cheek).
     Used until every paint is calibrated in the chosen material.
   - "base":  every paint is calibrated in the material, so the base (silicone / acrylic)
     is part of the prediction and the result shows how the mix looks in the material.
   Each paint has a tinting strength: how strongly one dab colours a mix. */
const Mixer = (() => {
  const lin8 = rgb => rgb.map(v => Color.LUT[v]);
  const STARTER = [
    ['Titanium White', [245, 244, 238]], ['Lemon Yellow', [246, 214, 40]], ['Yellow Ochre', [200, 145, 58]],
    ['Burnt Sienna', [140, 66, 38]], ['Raw Umber', [96, 76, 56]], ['Burnt Umber', [86, 52, 36]],
    ['Cadmium Red Hue', [208, 52, 42]], ['Alizarin Crimson Hue', [148, 28, 46]], ['Ultramarine Blue', [42, 46, 148]],
  ].map(([name, rgb], i) => ({ id: 'starter-' + i, name, brand: 'starter', masstone: lin8(rgb), calib: {}, starter: true }));
  const DEFAULT_BASE = lin8([228, 224, 214]);

  // typical tinting strength of artist oil colours, relative to titanium white = 1
  const STRENGTH_HINTS = [
    [/titanium|white|blanc|أبيض/i, 1], [/zinc/i, 0.5], [/phthalo|prussian|phtalo/i, 4], [/black|noir|أسود/i, 3],
    [/alizarin|crimson|quinacridone|magenta|carmine/i, 2], [/ultramarine|cobalt|blue|bleu|أزرق/i, 1.6],
    [/cadmium|vermilion|pyrrole|red|rouge|أحمر/i, 1.6], [/umber|ombre/i, 1.4], [/sienna|sienne/i, 1.3],
    [/ochre|ocre|أوكر/i, 0.9], [/lemon|hansa|yellow|jaune|أصفر/i, 0.9], [/orange/i, 1.2], [/green|vert|أخضر/i, 1.6],
  ];
  function defaultStrength(name) {
    for (const [re, v] of STRENGTH_HINTS) if (re.test(name || '')) return v;
    return 1;
  }
  const MAX_WHITE = 80;
  const isWhite = p => /titanium|white|blanc|أبيض/i.test(p.name || '');

  function materialBase(material, paints) {
    if (!material) return null;
    if (material.base) return material.base;
    const zeros = [];
    (paints || []).forEach(p => { const c = p.calib && p.calib[material.id]; const z = c && c.find(e => e.dabs === 0); if (z) zeros.push(z.lin); });
    return zeros.length ? Color.avg(zeros) : null;
  }

  // Strength of a paint in "standard base amounts" from its cured calibration swatches (0, 1, 2, 4 dabs).
  const fitCache = new Map();
  function fitStrength(paint, material, base) {
    const c = paint.calib && paint.calib[material.id];
    if (!c || !paint.masstone || !c.some(e => e.dabs > 0)) return null;
    const key = paint.id + '|' + material.id + '|' + JSON.stringify(c) + '|' + paint.masstone.join(',');
    if (fitCache.has(key)) return fitCache.get(key);
    const z = c.find(e => e.dabs === 0);
    const bKs = Spectral.fromLin(z ? z.lin : base).ks, pKs = Spectral.fromLin(paint.masstone).ks;
    const pts = c.filter(e => e.dabs > 0);
    const err = lt => {
      const t = Math.exp(lt);
      let s = 0;
      pts.forEach(e => { s += Color.dE(Spectral.mix([{ ks: bKs, w: 1 }, { ks: pKs, w: e.dabs * t }]), e.lin); });
      return s;
    };
    let a = Math.log(1e-4), b = Math.log(20);
    for (let i = 0; i < 60; i++) { // golden-section search
      const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618;
      if (err(m1) < err(m2)) b = m2; else a = m1;
    }
    const res = { t: Math.exp((a + b) / 2), fitError: err((a + b) / 2) / pts.length };
    fitCache.set(key, res);
    return res;
  }

  // Usable paints with spectra and strengths; picks the mode.
  function setup(material, paints, opt) {
    const real = materialBase(material, paints);
    const base = real || opt.fallbackBase || DEFAULT_BASE;
    const usable = paints.filter(p => p.masstone);
    if (!usable.length) return { error: 'errNoPaints' };
    const fits = usable.map(p => (real ? fitStrength(p, material, real) : null));
    const allCal = !!real && fits.every(Boolean);
    const whiteFit = usable.map((p, i) => (isWhite(p) ? fits[i] : null)).find(Boolean);
    const comps = usable.map((p, i) => {
      let t, calibrated = false;
      if (allCal) { t = fits[i].t; calibrated = true; }
      else if (p.strength > 0) t = p.strength;
      else if (fits[i] && whiteFit) { t = fits[i].t / whiteFit.t; calibrated = true; }
      else t = defaultStrength(p.name);
      return { paint: p, ks: Spectral.fromLin(p.masstone).ks, t, calibrated, lum: 0.2126 * p.masstone[0] + 0.7152 * p.masstone[1] + 0.0722 * p.masstone[2] };
    });
    return { mode: allCal ? 'base' : 'paint', base, baseKs: Spectral.fromLin(base).ks, usedFallbackBase: !real, comps };
  }

  function colorOf(st, list, mult) {
    const parts = list.map(x => ({ ks: x.c.ks, w: x.d * x.c.t }));
    if (st.mode === 'base') parts.push({ ks: st.baseKs, w: mult });
    return Spectral.mix(parts);
  }

  function nelderMead(f, x0, iters = 70, step = 0.6) {
    const n = x0.length;
    let pts = [x0.slice()];
    for (let i = 0; i < n; i++) { const p = x0.slice(); p[i] += step; pts.push(p); }
    let vals = pts.map(f);
    for (let k = 0; k < iters; k++) {
      const idx = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b]);
      pts = idx.map(i => pts[i]); vals = idx.map(i => vals[i]);
      const c = new Array(n).fill(0);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += pts[i][j] / n;
      const w = pts[n], at = a => c.map((v, j) => v + a * (w[j] - v));
      const r = at(-1), fr = f(r);
      if (fr < vals[0]) { const e = at(-2), fe = f(e); if (fe < fr) { pts[n] = e; vals[n] = fe; } else { pts[n] = r; vals[n] = fr; } }
      else if (fr < vals[n - 1]) { pts[n] = r; vals[n] = fr; }
      else {
        const ct = at(0.5), fc = f(ct);
        if (fc < vals[n]) { pts[n] = ct; vals[n] = fc; }
        else for (let i = 1; i <= n; i++) { pts[i] = pts[i].map((v, j) => pts[0][j] + 0.5 * (v - pts[0][j])); vals[i] = f(pts[i]); }
      }
    }
    let bi = 0; vals.forEach((v, i) => { if (v < vals[bi]) bi = i; });
    return { x: pts[bi], v: vals[bi] };
  }

  function subsets(n, k) {
    const out = [];
    (function rec(start, cur) {
      if (cur.length) out.push(cur.slice());
      if (cur.length === k) return;
      for (let i = start; i < n; i++) { cur.push(i); rec(i + 1, cur); cur.pop(); }
    })(0, []);
    return out;
  }

  function findRecipes(targetLin, material, paints, opt) {
    const st = setup(material, paints, opt);
    if (st.error) return st;
    const tLab = Color.linToLab(targetLin);
    const comps = st.comps, n = comps.length;
    let maxP = Math.max(1, Math.min(opt.maxPaints || 4, 5));
    if (n > 16 && maxP > 3) maxP = 3;
    const maxD = Math.max(2, Math.min(opt.maxDabs || 12, 30));
    const err = lin => Color.dE76(Color.linToLab(lin), tLab);

    // 1) best continuous amounts for every combination of paints
    const cont = [];
    for (const sub of subsets(n, maxP)) {
      const list = sub.map(i => ({ c: comps[i], d: 1 }));
      let f, x0;
      if (st.mode === 'base') {
        f = x => { x.forEach((v, j) => { list[j].d = Math.exp(Math.max(-8, Math.min(4, v))); }); return err(colorOf(st, list, 1)); };
        x0 = sub.map(() => 0);
      } else {
        f = x => { const e = [1, ...x.map(v => Math.exp(Math.max(-9, Math.min(9, v))))]; list.forEach((l, j) => { l.d = e[j]; }); return err(colorOf(st, list, 1)); };
        x0 = sub.slice(1).map(() => 0);
      }
      const r = x0.length ? nelderMead(f, x0) : { x: [], v: f([]) };
      f(r.x);
      cont.push({ sub, d: list.map(l => l.d), v: r.v });
    }
    cont.sort((a, b) => a.v - b.v);

    // 2) round the best ones to whole toothpick dabs
    const cands = [];
    const evalInt = (sub, dabs, mult) => {
      const keep = sub.map((i, j) => ({ c: comps[i], d: dabs[j] })).filter(x => x.d > 0);
      if (!keep.length) return;
      const lin = colorOf(st, keep, mult);
      const dE = Color.dE2000(Color.linToLab(lin), tLab);
      const total = keep.reduce((a, x) => a + x.d, 0);
      cands.push({ keep, lin, dE, mult, score: dE + 0.22 * keep.length + 0.008 * total + (mult > 1 ? 0.15 * (mult - 1) : 0) });
    };
    for (const c of cont.slice(0, 40)) {
      if (st.mode === 'base') {
        for (let mult = 1; mult <= 4; mult++) {
          const dabs = c.d.map(v => Math.round(v * mult));
          if (dabs.every(v => v <= maxD)) evalInt(c.sub, dabs, mult);
        }
      } else {
        // white may go far above the per-paint limit: light skin needs a lot of white and a touch of colour
        const sum = c.d.reduce((a, b) => a + b, 0), w = c.d.map(v => v / sum);
        const cap = c.sub.map(i => (isWhite(comps[i].paint) ? MAX_WHITE : maxD));
        for (let total = c.sub.length; total <= MAX_WHITE + maxD * 3; total++) {
          // whole dabs of white, half dabs ("a touch") allowed for colours
          const dabs = w.map((v, j) => (isWhite(comps[c.sub[j]].paint) ? Math.round(v * total) : Math.round(v * total * 2) / 2));
          if (dabs.some((v, j) => v > cap[j])) break;
          evalInt(c.sub, dabs, 1);
        }
      }
    }
    cands.sort((a, b) => a.score - b.score);
    const seen = new Set(), results = [];
    for (const r of cands) {
      const key = r.keep.map(x => x.c.paint.id).sort().join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const sorted = r.keep.slice().sort((a, b) => b.c.lum - a.c.lum);
      const items = [], acc = [];
      sorted.forEach(x => {
        acc.push(x);
        items.push({ paint: x.c.paint, dabs: x.d, calibrated: x.c.calibrated, strength: x.c.t, afterLin: colorOf(st, acc, r.mult) });
      });
      const paintLin = Spectral.mix(r.keep.map(x => ({ ks: x.c.ks, w: x.d * x.c.t })));
      results.push({ lin: r.lin, paintLin, dE: r.dE, baseMult: st.mode === 'base' ? r.mult : 0, items, approx: items.some(i => !i.calibrated) });
      if (results.length >= 5) break;
    }
    return { results, mode: st.mode, base: st.base, usedFallbackBase: st.usedFallbackBase };
  }

  // Live colour in the mixer. dabs = { paintId: count }, mult = base amount (base mode only)
  function mixColor(material, paints, dabs, mult, opt) {
    const st = setup(material, paints, opt);
    if (st.error) return st;
    const list = st.comps.filter(c => dabs[c.paint.id] > 0).map(c => ({ c, d: dabs[c.paint.id] }));
    const lin = list.length || st.mode === 'base' ? colorOf(st, list, mult || 1) : null;
    const paintLin = list.length ? Spectral.mix(list.map(x => ({ ks: x.c.ks, w: x.d * x.c.t }))) : null;
    return { lin, paintLin, mode: st.mode, base: st.base, usedFallbackBase: st.usedFallbackBase, approx: list.some(x => !x.c.calibrated) };
  }

  // Additions that bring a measured mix closer to the target.
  function correct(targetLin, currentLin, material, paints, opt) {
    const st = setup(material, paints, opt);
    if (st.error) return st;
    const tLab = Color.linToLab(targetLin);
    const curKs = Spectral.fromLin(currentLin).ks;
    const curW = st.mode === 'base' ? (opt.currentMult || 1) : (opt.currentParts || 10);
    const now = Color.dE2000(Color.linToLab(currentLin), tLab);
    const out = [];
    const push = (addBase, items) => {
      const parts = [{ ks: curKs, w: curW }, ...items.map(it => ({ ks: it.c.ks, w: it.d * it.c.t }))];
      if (addBase) parts.push({ ks: st.baseKs, w: addBase });
      const lin = Spectral.mix(parts);
      const d = Color.dE2000(Color.linToLab(lin), tLab);
      if (d < now - 0.3) out.push({ addBase, items: items.map(it => ({ paint: it.c.paint, dabs: it.d })), lin, dE: d, score: d + 0.3 * items.length + (addBase ? 0.3 : 0) });
    };
    const C = st.comps;
    for (const b of st.mode === 'base' ? [0, 0.5, 1] : [0]) {
      if (b) push(b, []);
      for (let i = 0; i < C.length; i++) for (let d = 1; d <= 4; d++) {
        push(b, [{ c: C[i], d }]);
        for (let j = i + 1; j < C.length; j++) for (let e = 1; e <= 3; e++) push(b, [{ c: C[i], d }, { c: C[j], d: e }]);
      }
    }
    out.sort((a, b) => a.score - b.score);
    const seen = new Set(), res = [];
    for (const r of out) {
      const key = r.addBase + '|' + r.items.map(i => i.paint.id).join(',');
      if (seen.has(key)) continue;
      seen.add(key); res.push(r);
      if (res.length >= 4) break;
    }
    return { now, suggestions: res, mode: st.mode };
  }

  // Model prediction for a paint's calibration swatches, to show next to the photographed ones.
  function calibPreview(paint, material, paints) {
    const c = paint.calib && material && paint.calib[material.id];
    if (!c) return null;
    const base = materialBase(material, paints);
    const fit = base && fitStrength(paint, material, base);
    if (!fit) return null;
    const z = c.find(e => e.dabs === 0);
    const bKs = Spectral.fromLin(z ? z.lin : base).ks, pKs = Spectral.fromLin(paint.masstone).ks;
    return { fitError: fit.fitError, rows: c.map(e => ({ dabs: e.dabs, photo: e.lin, model: e.dabs ? Spectral.mix([{ ks: bKs, w: 1 }, { ks: pKs, w: e.dabs * fit.t }]) : e.lin })) };
  }

  return { findRecipes, correct, mixColor, calibPreview, materialBase, fitStrength, defaultStrength, STARTER, DEFAULT_BASE };
})();
