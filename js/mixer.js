'use strict';
/* Recipe engine based on single-constant Kubelka-Munk mixing.
   Every paint gets a "unit strength" k (absorption/scattering change per toothpick
   dab in one standard amount of base material), per RGB channel.
   - Calibrated paints: k is fitted from cured swatches at 0, 1, 2 and 4 dabs.
   - Uncalibrated paints: k is estimated from the paint's own colour (approximate). */
const Mixer = (() => {
  const ks = R => { R = Math.min(Math.max(R, 0.003), 0.997); return (1 - R) * (1 - R) / (2 * R); };
  const refl = K => { K = Math.max(K, 1e-5); return 1 + K - Math.sqrt(K * K + 2 * K); };

  function materialBase(material, paints) {
    if (!material) return null;
    if (material.base) return material.base;
    const zeros = [];
    paints.forEach(p => {
      const c = p.calib && p.calib[material.id];
      const z = c && c.find(e => e.dabs === 0);
      if (z) zeros.push(z.lin);
    });
    return zeros.length ? Color.avg(zeros) : null;
  }

  function unitOf(paint, material, base, strength) {
    const c = paint.calib && paint.calib[material.id];
    if (c && c.some(e => e.dabs > 0)) {
      const z = c.find(e => e.dabs === 0);
      const kb = (z ? z.lin : base).map(ks);
      const k = [0, 0, 0];
      let den = 0;
      c.filter(e => e.dabs > 0).forEach(e => {
        den += e.dabs * e.dabs;
        for (let ch = 0; ch < 3; ch++) k[ch] += e.dabs * (ks(e.lin[ch]) - kb[ch]);
      });
      return { k: k.map(v => v / den), calibrated: true };
    }
    if (paint.masstone) {
      const kb = base.map(ks);
      return { k: paint.masstone.map((v, ch) => (ks(v) - kb[ch]) * strength), calibrated: false };
    }
    return null;
  }

  // Starter palette (typical artist oil colours, approximate) used until the user adds their own paints.
  const lin8 = rgb => rgb.map(v => Color.LUT[v]);
  const STARTER = [
    ['Titanium White', [245, 244, 238]], ['Lemon Yellow', [246, 214, 40]], ['Yellow Ochre', [200, 145, 58]],
    ['Burnt Sienna', [140, 66, 38]], ['Raw Umber', [96, 76, 56]], ['Burnt Umber', [86, 52, 36]],
    ['Cadmium Red Hue', [208, 52, 42]], ['Alizarin Crimson Hue', [148, 28, 46]], ['Ultramarine Blue', [42, 46, 148]],
  ].map(([name, rgb], i) => ({ id: 'starter-' + i, name, brand: 'starter', masstone: lin8(rgb), calib: {}, starter: true }));
  // Base estimate used until the cured base material is photographed (light, slightly warm translucent base).
  const DEFAULT_BASE = lin8([228, 224, 214]);

  function prepare(material, paints, opt) {
    let base = materialBase(material, paints), usedFallbackBase = false;
    if (!base && opt.fallbackBase) { base = opt.fallbackBase; usedFallbackBase = true; }
    if (!base) return { error: 'errNoBase' };
    const cands = paints
      .map(p => ({ paint: p, u: unitOf(p, material, base, opt.approxStrength || 0.12) }))
      .filter(c => c.u);
    if (!cands.length) return { error: 'errNoPaints' };
    return { base, bK: base.map(ks), cands, usedFallbackBase };
  }

  function predict(material, paints, recipe, opt) {
    const prep = prepare(material, paints, opt);
    if (prep.error) return null;
    const K = prep.bK.slice();
    recipe.forEach(r => {
      const c = prep.cands.find(x => x.paint.id === r.paintId);
      if (c) for (let ch = 0; ch < 3; ch++) K[ch] += r.dabs * c.u.k[ch];
    });
    return K.map(refl);
  }

  // Live colour of a mix: dabs = { paintId: count }, mult = amount of base (x standard amount).
  function mixColor(material, paints, dabs, mult, opt) {
    const prep = prepare(material, paints, opt);
    if (prep.error) return prep;
    const K = prep.bK.slice();
    let approx = false;
    prep.cands.forEach(c => {
      const d = dabs[c.paint.id] || 0;
      if (!d) return;
      if (!c.u.calibrated) approx = true;
      for (let ch = 0; ch < 3; ch++) K[ch] += d * c.u.k[ch] / mult;
    });
    return { lin: K.map(refl), base: prep.base, usedFallbackBase: prep.usedFallbackBase, approx };
  }

  function findRecipes(targetLin, material, paints, opt) {
    const prep = prepare(material, paints, opt);
    if (prep.error) return prep;
    const { bK, cands, base, usedFallbackBase } = prep;
    const tLab = Color.linToLab(targetLin);
    const n = cands.length;
    const maxP = Math.max(1, Math.min(opt.maxPaints || 3, 4));
    let maxD = Math.max(1, Math.min(opt.maxDabs || 10, 20));
    // keep the search fast on phones
    const MULTS = [1, 2, 3]; // amount of base: 1x, 2x or 3x the standard amount (finer ratios)
    while (maxD > 4 && MULTS.length * combos(n, maxP) * Math.pow(maxD, maxP) > 4e6) maxD--;

    const KEEP = 400;
    let top = [], worst = Infinity;
    let mult = 1;
    const consider = (idxs, dabs, K) => {
      const lin = [refl(K[0]), refl(K[1]), refl(K[2])];
      const d = Color.dE76(Color.linToLab(lin), tLab);
      if (top.length < KEEP || d < worst) {
        top.push({ idxs: idxs.slice(), dabs: dabs.slice(), lin, d, mult });
        if (top.length >= KEEP * 2) {
          top.sort((a, b) => a.d - b.d);
          top.length = KEEP;
          worst = top[KEEP - 1].d;
        }
      }
    };
    consider([], [], bK);
    const idxs = [], dabs = [];
    for (mult of MULTS) (function rec(start, K) {
      for (let i = start; i < n; i++) {
        const k = cands[i].u.k.map(v => v / mult);
        for (let d = 1; d <= maxD; d++) {
          const K2 = [K[0] + d * k[0], K[1] + d * k[1], K[2] + d * k[2]];
          idxs.push(i); dabs.push(d);
          consider(idxs, dabs, K2);
          if (idxs.length < maxP) rec(i + 1, K2);
          idxs.pop(); dabs.pop();
        }
      }
    })(0, bK);

    // re-rank with CIEDE2000, prefer simpler recipes when nearly equal, one result per paint set
    top.forEach(r => { r.dE = Color.dE2000(Color.linToLab(r.lin), tLab); r.score = r.dE + 0.25 * r.idxs.length + 0.02 * r.dabs.reduce((a, b) => a + b, 0) + 0.2 * (r.mult - 1); });
    top.sort((a, b) => a.score - b.score);
    const seen = new Set(), results = [];
    for (const r of top) {
      const key = r.idxs.join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const items = r.idxs.map((ix, j) => ({ paint: cands[ix].paint, dabs: r.dabs[j], calibrated: cands[ix].u.calibrated, k: cands[ix].u.k }));
      // mixing order: lightest / weakest paints first, dark and strong paints last
      const lum = l => 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
      items.sort((a, b) => lum(b.paint.masstone || [0, 0, 0]) - lum(a.paint.masstone || [0, 0, 0]));
      const K = bK.slice();
      items.forEach(it => { for (let ch = 0; ch < 3; ch++) K[ch] += it.dabs * it.k[ch] / r.mult; it.afterLin = K.map(refl); });
      results.push({ lin: r.lin, dE: r.dE, baseMult: r.mult, items });
      if (results.length >= 5) break;
    }
    return { results, maxDabsUsed: maxD, base, usedFallbackBase };
  }

  // Suggest small additions to a mix that was measured (e.g. a dab on the cheek).
  function correct(targetLin, currentLin, material, paints, opt) {
    const prep = prepare(material, paints, opt);
    if (prep.error) return prep;
    const { bK, cands } = prep;
    const tLab = Color.linToLab(targetLin);
    const cK = currentLin.map(ks);
    const now = Color.dE2000(Color.linToLab(currentLin), tLab);
    const out = [];
    const push = (addBase, items, K) => {
      const lin = K.map(refl);
      const d = Color.dE2000(Color.linToLab(lin), tLab);
      if (d < now - 0.3) out.push({ addBase, items, lin, dE: d, score: d + 0.3 * items.length + (addBase ? 0.3 : 0) });
    };
    for (const b of [0, 0.5, 1]) {
      const s = 1 / (1 + b);
      const K0 = cK.map((v, ch) => (v + b * bK[ch]) * s);
      if (b) push(b, [], K0);
      for (let i = 0; i < cands.length; i++) {
        const ki = cands[i].u.k;
        for (let d = 1; d <= 4; d++) {
          const K1 = K0.map((v, ch) => v + d * ki[ch] * s);
          push(b, [{ paint: cands[i].paint, dabs: d }], K1);
          for (let j = i + 1; j < cands.length; j++) {
            const kj = cands[j].u.k;
            for (let e = 1; e <= 3; e++) {
              push(b, [{ paint: cands[i].paint, dabs: d }, { paint: cands[j].paint, dabs: e }], K1.map((v, ch) => v + e * kj[ch] * s));
            }
          }
        }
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
    return { now, suggestions: res };
  }

  function combos(n, k) {
    let total = 0;
    for (let j = 1; j <= k; j++) { let c = 1; for (let i = 0; i < j; i++) c = c * (n - i) / (i + 1); total += c; }
    return total;
  }

  return { findRecipes, correct, predict, mixColor, materialBase, STARTER, DEFAULT_BASE };
})();
