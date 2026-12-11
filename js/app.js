'use strict';
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const view = $('#view');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const DEFAULTS = { id: 'settings', lang: 'en', radiusPct: 1.5, maxPaints: 3, maxDabs: 10, paperRefl: 0.88, approxStrength: 0.03, baseUnit: '', autoLock: 15, seeded: false };
  let S = { ...DEFAULTS };

  const PROSTHESIS = ['prEye', 'prFacial'];
  const REF_AREAS = ['refAdjacent', 'refOtherEye', 'refCheek', 'refOther'];
  const LIGHTING = ['lightWindow', 'lightFluor', 'lightWarmLed', 'lightDaylightLamp', 'lightFlash', 'lightOther'];
  const LAYERS = ['layerBase', 'layerRed', 'layerBlue', 'layerFreckles', 'layerVeins', 'layerSclera', 'layerCustom'];
  const CAL_DABS = [0, 1, 2, 4];

  /* ---------- helpers ---------- */
  const sw = (lin, cls = '') => `<span class="sw ${cls}" style="background:${lin ? Color.linToHex(lin) : 'transparent'}"></span>`;
  const fmtDate = ts => new Date(ts).toLocaleDateString(LANG === 'ar' ? 'ar' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric' });
  const quality = d => d < 1 ? 'qPerfect' : d < 2.5 ? 'qExcellent' : d < 5 ? 'qGood' : d < 8 ? 'qFair' : 'qFar';
  const qBadge = d => `<span class="badge ${quality(d)}">ΔE ${d.toFixed(1)} · ${t(quality(d))}</span>`;
  const layerName = s => s.layer === 'layerCustom' ? (s.name || t('layerCustom')) : t(s.layer);
  const dabWord = n => t(n === 1 ? 'dab' : 'dabs');
  const empty = key => `<div class="empty">${t(key)}</div>`;
  const samplerOpts = o => ({ radiusPct: S.radiusPct, paperRefl: S.paperRefl, ...o });

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }
  const setTitle = s => { $('#title').textContent = s; };

  function describeLab(lab) {
    const [L, a, b] = lab;
    const depth = L > 75 ? 'depthVeryLight' : L > 65 ? 'depthLight' : L > 55 ? 'depthMedium' : L > 45 ? 'depthTan' : L > 35 ? 'depthBrown' : 'depthDeep';
    const h = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
    const under = h < 50 ? 'underPink' : h < 62 ? 'underNeutral' : 'underYellow';
    return `${t(depth)} · ${t(under)}`;
  }

  function adviceLines(mixLab, skinLab) {
    const dL = mixLab[0] - skinLab[0], da = mixLab[1] - skinLab[1], db = mixLab[2] - skinLab[2];
    const th = 1.2, out = [];
    if (dL > th) out.push(t('advDarker'));
    if (dL < -th) out.push(t('advLighter'));
    if (da > th) out.push(t('advLessRed'));
    if (da < -th) out.push(t('advMoreRed'));
    if (db > th) out.push(t('advLessYellow'));
    if (db < -th) out.push(t('advMoreYellow'));
    if (!out.length) out.push(t('advGood'));
    return out;
  }

  function cureRatio(mixes) {
    const pairs = mixes.filter(m => m.wetLin && m.curedLin);
    if (!pairs.length) return null;
    const r = [0, 0, 0];
    pairs.forEach(m => m.wetLin.forEach((v, i) => { r[i] += Math.log(m.curedLin[i] / Math.max(v, 1e-4)); }));
    return { ratio: r.map(v => Math.exp(v / pairs.length)), n: pairs.length };
  }
  const applyCure = (lin, cr) => cr ? lin.map((v, i) => v * cr.ratio[i]) : lin;

  function mixColor(m, cr) {
    if (m.curedLin) return { lin: m.curedLin, src: 'srcCured' };
    if (m.wetLin) return { lin: applyCure(m.wetLin, cr), src: cr ? 'srcWetShifted' : 'srcWet' };
    if (m.predictedLin) return { lin: m.predictedLin, src: 'srcPredicted' };
    return null;
  }

  function mixCard(m, patients, cr) {
    const c = mixColor(m, cr);
    const p = patients && patients.find(x => x.id === m.patientId);
    return `<button class="card link" data-mix="${m.id}">${sw(c && c.lin, 'lg')}
      <div class="card-main"><strong>${esc(m.name)}</strong>
      <span class="muted">${esc(m.recipeText || '—')}</span>
      <span class="muted small">${p ? '<bdi>#' + esc(p.record) + '</bdi>' + ' · ' : ''}${fmtDate(m.created)}${c ? ' · ' + t(c.src) : ''}</span></div></button>`;
  }
  const bindMixCards = () => $$('[data-mix]').forEach(b => b.onclick = () => go('mix', { id: b.dataset.mix }));

  const materialsList = async () => (await DB.all('materials')).sort((a, b) => (a.created || 0) - (b.created || 0));
  async function paintSet() {
    const own = await DB.all('paints');
    return own.length ? { paints: own, starter: false } : { paints: Mixer.STARTER, starter: true };
  }
  const mixOpt = () => ({ ...S, fallbackBase: Mixer.DEFAULT_BASE });
  const recipeText = items => items.map(it => `${it.paint.name} ×${it.dabs}`).join(' + ');

  async function touchPatient(id) {
    const p = await DB.get('patients', id);
    if (p) { p.updated = Date.now(); await DB.put('patients', p); }
  }

  /* ---------- navigation ---------- */
  const stack = [];
  function go(name, params = {}) { stack.push({ name, params }); history.pushState({ d: stack.length }, ''); render(); }
  function replace(name, params = {}) { stack[stack.length - 1] = { name, params }; render(); }
  const back = () => { if (stack.length > 1) history.back(); };
  window.addEventListener('popstate', () => { if (stack.length > 1) { stack.pop(); render(); } });
  function tab(name) { stack.length = 0; stack.push({ name, params: {} }); render(); }

  async function render() {
    const cur = stack[stack.length - 1];
    $('#backBtn').hidden = stack.length <= 1;
    $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === stack[0].name));
    view.innerHTML = '<div class="loading"></div>';
    window.scrollTo(0, 0);
    try { await Screens[cur.name](cur.params); }
    catch (e) { console.error(e); view.innerHTML = `<p class="warn">${esc(e.message)}</p>`; }
  }

  /* ---------- screens ---------- */
  const Screens = {
    async patients() {
      setTitle(t('patients'));
      const [list, samples] = await Promise.all([DB.all('patients'), DB.all('samples')]);
      list.sort((a, b) => b.updated - a.updated);
      view.innerHTML = `
        <div class="toolbar"><input id="q" type="search" placeholder="${t('searchRecord')}">
        <button class="btn primary" id="add">+ ${t('newPatient')}</button></div>
        <div id="list" class="cards"></div>`;
      const draw = () => {
        const q = $('#q').value.trim().toLowerCase();
        const items = list.filter(p => !q || String(p.record).toLowerCase().includes(q));
        $('#list').innerHTML = items.length ? items.map(p => {
          const ss = samples.filter(s => s.patientId === p.id);
          return `<button class="card link" data-id="${p.id}"><div class="card-main"><strong><bdi>#${esc(p.record)}</bdi></strong>
            <span class="muted">${t(p.prosthesis || 'prFacial')} · ${fmtDate(p.updated)}</span></div>
            <div class="sw-row">${ss.slice(0, 6).map(s => sw(s.lin)).join('')}</div></button>`;
        }).join('') : empty(list.length ? 'noMatch' : 'noPatients');
        $$('#list .card').forEach(c => c.onclick = () => go('patient', { id: c.dataset.id }));
      };
      $('#q').oninput = draw;
      $('#add').onclick = () => go('patientForm', {});
      draw();
    },

    async patientForm({ id }) {
      const p = id ? await DB.get('patients', id) : { record: '', prosthesis: 'prFacial', refAreas: [], lighting: [], lightingOther: '', notes: '' };
      const materials = await materialsList();
      setTitle(id ? t('editPatient') : t('newPatient'));
      const checks = (name, opts, sel) => opts.map(o =>
        `<label class="check"><input type="checkbox" name="${name}" value="${o}" ${sel.includes(o) ? 'checked' : ''}> ${t(o)}</label>`).join('');
      view.innerHTML = `<form id="f" class="form">
        <label>${t('recordNumber')}<input name="record" required value="${esc(p.record)}" autocomplete="off"></label>
        <fieldset><legend>${t('prosthesisType')}</legend>${PROSTHESIS.map(o =>
          `<label class="check"><input type="radio" name="prosthesis" value="${o}" ${p.prosthesis === o ? 'checked' : ''}> ${t(o)}</label>`).join('')}</fieldset>
        <fieldset><legend>${t('referenceArea')}</legend>${checks('refAreas', REF_AREAS, p.refAreas || [])}</fieldset>
        <fieldset><legend>${t('lighting')}</legend><p class="hint">${t('lightingHint')}</p>
          ${checks('lighting', LIGHTING, p.lighting || [])}
          <input name="lightingOther" placeholder="${t('lightingOtherPh')}" value="${esc(p.lightingOther)}"></fieldset>
        <label>${t('material')}<select name="materialId">${materials.map(m =>
          `<option value="${m.id}" ${p.materialId === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
        <label>${t('notes')}<textarea name="notes" rows="3">${esc(p.notes)}</textarea></label>
        <div class="row gap"><button class="btn primary" type="submit">${t('save')}</button>
        <button class="btn" type="button" id="cancel">${t('cancel')}</button></div></form>`;
      $('#cancel').onclick = back;
      $('#f').onsubmit = async e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const rec = {
          ...p, id: p.id || DB.uid(), record: fd.get('record').trim(), prosthesis: fd.get('prosthesis') || 'prFacial',
          refAreas: fd.getAll('refAreas'), lighting: fd.getAll('lighting'), lightingOther: fd.get('lightingOther').trim(),
          materialId: fd.get('materialId'), notes: fd.get('notes').trim(), created: p.created || Date.now(), updated: Date.now(),
        };
        if (!rec.record) return;
        await DB.put('patients', rec);
        toast(t('saved'));
        if (id) back(); else replace('patient', { id: rec.id });
      };
    },

    async patient({ id }) {
      const p = await DB.get('patients', id);
      if (!p) return back();
      const samples = (await DB.all('samples')).filter(s => s.patientId === id).sort((a, b) => a.created - b.created);
      const allMixes = await DB.all('mixes');
      const mixes = allMixes.filter(m => m.patientId === id).sort((a, b) => b.created - a.created);
      const mat = (await materialsList()).find(m => m.id === p.materialId);
      const cr = cureRatio(allMixes);
      setTitle('\u2068#' + p.record + '\u2069');
      const tags = arr => (arr || []).map(x => `<span class="tag">${t(x)}</span>`).join('');
      view.innerHTML = `
        <section class="panel">
          <div class="kv"><span>${t('prosthesisType')}</span><b>${t(p.prosthesis)}</b></div>
          <div class="kv"><span>${t('material')}</span><b>${esc(mat ? mat.name : '—')}</b></div>
          <div class="kv"><span>${t('referenceArea')}</span><div>${tags(p.refAreas) || '—'}</div></div>
          <div class="kv"><span>${t('lighting')}</span><div>${tags(p.lighting)}${p.lightingOther ? `<span class="tag">${esc(p.lightingOther)}</span>` : ''}${!(p.lighting || []).length && !p.lightingOther ? '—' : ''}</div></div>
          ${p.notes ? `<p class="notes">${esc(p.notes)}</p>` : ''}
          <div class="row gap"><button class="btn small" id="edit">${t('edit')}</button>
          <button class="btn small danger" id="del">${t('delete')}</button></div>
        </section>
        <h2>${t('colorSamples')}</h2>
        <p class="hint">${t('samplesHint')}</p>
        <div class="cards">${samples.map(s => `<button class="card link" data-s="${s.id}">${sw(s.lin, 'lg')}
          <div class="card-main"><strong>${esc(layerName(s))}</strong><span class="muted mono">${Color.linToHex(s.lin)}</span></div></button>`).join('') || empty('noSamples')}</div>
        <button class="btn primary block" id="addS">+ ${t('addSample')}</button>
        <h2>${t('mixesForPatient')}</h2>
        <div class="cards">${mixes.map(m => mixCard(m, null, cr)).join('') || empty('noMixes')}</div>`;
      $('#edit').onclick = () => go('patientForm', { id });
      $('#addS').onclick = () => go('addSample', { patientId: id });
      $$('[data-s]').forEach(b => b.onclick = () => go('sample', { id: b.dataset.s }));
      bindMixCards();
      $('#del').onclick = async () => {
        if (!confirm(t('confirmDeletePatient'))) return;
        for (const s of samples) await DB.del('samples', s.id);
        for (const m of mixes) await DB.del('mixes', m.id);
        await DB.del('patients', id);
        toast(t('deleted')); back();
      };
    },

    async addSample({ patientId, sampleId }) {
      const existing = sampleId ? await DB.get('samples', sampleId) : null;
      setTitle(existing ? t('retakeSample') : t('addSample'));
      const start = (layer, name) => Sampler.open(view, samplerOpts({
        intro: t('sampleIntro'),
        steps: [{ label: t('stepSkin') }],
        onCancel: back,
        onDone: async ({ results, thumb }) => {
          const s = existing
            ? { ...existing, lin: results[0], origLin: undefined, thumb, updated: Date.now() }
            : { id: DB.uid(), patientId, layer, name, lin: results[0], thumb, created: Date.now() };
          await DB.put('samples', s);
          await touchPatient(s.patientId);
          toast(t('saved'));
          replace('mixing', { sampleId: s.id });
        },
      }));
      if (existing) return start();
      view.innerHTML = `<div class="form">
        <label>${t('layer')}<select id="layer">${LAYERS.map(l => `<option value="${l}">${t(l)}</option>`).join('')}</select></label>
        <label id="nameWrap" hidden>${t('customName')}<input id="cname"></label>
        <p class="hint">${t('layerHint')}</p>
        <button class="btn primary block" id="go">${t('continue')}</button></div>`;
      $('#layer').onchange = () => { $('#nameWrap').hidden = $('#layer').value !== 'layerCustom'; };
      $('#go').onclick = () => start($('#layer').value, $('#cname').value.trim());
    },

    async sample({ id, open }) {
      const s = await DB.get('samples', id);
      if (!s) return back();
      const p = await DB.get('patients', s.patientId);
      const materials = await materialsList();
      setTitle(layerName(s));
      const lab = Color.linToLab(s.lin), rgb = Color.linToRgb(s.lin), hex = Color.linToHex(s.lin);
      view.innerHTML = `
        <section class="panel target">
          <div class="big-sw" style="background:${hex}"></div>
          <div class="codes">
            <div class="kv"><span class="mono">HEX</span><b class="mono">${hex}</b></div>
            <div class="kv"><span class="mono">RGB</span><b class="mono">${rgb.join(', ')}</b></div>
            <div class="kv"><span class="mono">L*a*b*</span><b class="mono">${lab.map(v => v.toFixed(1)).join(', ')}</b></div>
            <div class="kv"><span>${t('patient')}</span><b><bdi>#${esc(p ? p.record : '')}</bdi></b></div>
            <div class="kv"><span>${t('date')}</span><b>${fmtDate(s.updated || s.created)}</b></div>
            <p class="hint">${describeLab(lab)}</p>
          </div>
        </section>
        ${s.thumb ? `<details class="panel"><summary>${t('showPhoto')}</summary><img class="thumb" src="${s.thumb}" alt=""></details>` : ''}
        <h2>${t('whatDoYouNeed')}</h2>
        <div class="options">
          <button class="opt" data-o="recipe"><b>${t('optRecipe')}</b><span>${t('optRecipeD')}</span></button>
          <button class="opt" data-o="closest"><b>${t('optClosest')}</b><span>${t('optClosestD')}</span></button>
          <button class="opt" data-o="compare"><b>${t('optCompare')}</b><span>${t('optCompareD')}</span></button>
          <button class="opt" data-o="code"><b>${t('optCode')}</b><span>${t('optCodeD')}</span></button>
        </div>
        <div id="out"></div>
        <div class="row gap"><button class="btn small" id="resample">${t('retakeSample')}</button>
        <button class="btn small danger" id="del">${t('delete')}</button></div>`;

      const out = $('#out');
      const options = {
        code: () => {
          const text = `${layerName(s)} — HEX ${hex} · RGB ${rgb.join(',')} · Lab ${lab.map(v => v.toFixed(1)).join(',')}`;
          out.innerHTML = `<section class="panel"><p class="mono">${esc(text)}</p><button class="btn small" id="copy">${t('copy')}</button></section>`;
          $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(text); toast(t('copied')); } catch { toast(text); } };
        },
        closest: async () => {
          const mixes = await DB.all('mixes'), patients = await DB.all('patients');
          const cr = cureRatio(mixes);
          const ranked = mixes.map(m => ({ m, c: mixColor(m, cr) })).filter(x => x.c)
            .map(x => ({ ...x, d: Color.dE(x.c.lin, s.lin) })).sort((a, b) => a.d - b.d).slice(0, 6);
          out.innerHTML = `<section class="panel"><h3>${t('optClosest')}</h3>
            ${ranked.length ? ranked.map(x => `<div class="result">${mixCard(x.m, patients, cr)}${qBadge(x.d)}</div>`).join('') : `<p class="hint">${t('noMixesYet')}</p>`}</section>`;
          bindMixCards();
        },
        compare: () => go('compare', { sampleId: s.id }),
        recipe: () => go('mixing', { sampleId: s.id }),
        recipeList: () => {
          if (!materials.length) { out.innerHTML = `<p class="warn">${t('errNoMaterial')}</p>`; return; }
          const def = (p && p.materialId) || materials[0].id;
          out.innerHTML = `<section class="panel">
            <div class="row gap wrap end"><label class="grow">${t('material')}<select id="mat">${materials.map(m =>
              `<option value="${m.id}" ${m.id === def ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
            <button class="btn primary" id="run">${t('findRecipe')}</button></div><div id="res"></div></section>`;
          $('#run').onclick = async () => {
            const res = $('#res');
            res.innerHTML = '<div class="loading"></div>';
            await new Promise(r => setTimeout(r, 30));
            const paints = await DB.all('paints');
            const mat = materials.find(m => m.id === $('#mat').value);
            const r = Mixer.findRecipes(s.lin, mat, paints, mixOpt());
            if (r.error) {
              res.innerHTML = `<p class="warn">${t(r.error)}</p><button class="btn" id="toPaints">${t('goPaints')}</button>`;
              $('#toPaints').onclick = () => tab('paints');
              return;
            }
            const anyApprox = r.results.some(x => x.items.some(i => !i.calibrated));
            res.innerHTML = `<p class="hint">${t('recipeUnit')} ${S.baseUnit ? '<b>' + esc(S.baseUnit) + '</b>' : t('recipeUnitDefault')}</p>
              ${anyApprox ? `<p class="warn">${t('approxWarn')}</p>` : ''}
              ${r.results.map((x, i) => `<div class="recipe">
                <div class="pair">${sw(s.lin, 'lg')}<span class="vs"></span>${sw(x.lin, 'lg')}</div>
                <div class="grow"><ol class="ings"><li>${t('baseOf')} ${esc(mat.name)}${x.baseMult > 1 ? ` — <b>×${x.baseMult}</b> ${t('baseTimes')}` : ''}</li>
                ${x.items.map(it => `<li>${sw(it.paint.masstone)} ${esc(it.paint.name)} — <b>${it.dabs}</b> ${dabWord(it.dabs)}${it.calibrated ? '' : ` <span class="badge qFair">${t('approx')}</span>`}</li>`).join('')}
                </ol>${qBadge(x.dE)}</div>
                <button class="btn small" data-save="${i}">${t('saveToJournal')}</button></div>`).join('')}
              <p class="hint">${t('recipeLegend')}</p>`;
            $$('[data-save]').forEach(b => b.onclick = async () => {
              const x = r.results[+b.dataset.save];
              const m = {
                id: DB.uid(), name: `${layerName(s)} · #${p ? p.record : ''}`, patientId: s.patientId, sampleId: s.id, materialId: mat.id,
                recipe: x.items.map(it => ({ paintId: it.paint.id, dabs: it.dabs })), baseMult: x.baseMult, recipeText: (x.baseMult > 1 ? `${t('baseOf')} ×${x.baseMult} + ` : '') + recipeText(x.items),
                targetLin: s.lin, predictedLin: x.lin, notes: '', created: Date.now(),
              };
              await DB.put('mixes', m);
              toast(t('saved'));
              go('mix', { id: m.id });
            });
          };
        },
      };
      $$('[data-o]').forEach(b => b.onclick = () => {
        $$('[data-o]').forEach(x => x.classList.toggle('active', x === b));
        options[b.dataset.o]();
        out.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      if (open && options[open]) $(`[data-o="${open}"]`).click();
      $('#resample').onclick = () => go('addSample', { patientId: s.patientId, sampleId: s.id });
      $('#del').onclick = async () => {
        if (!confirm(t('confirmDelete'))) return;
        await DB.del('samples', s.id); toast(t('deleted')); back();
      };
    },

    async mixing({ sampleId, matId, pick = 0, tuneOpen = false }) {
      const s = await DB.get('samples', sampleId);
      if (!s) return back();
      const p = await DB.get('patients', s.patientId);
      const materials = await materialsList();
      setTitle(t('mixingGuide'));
      if (!materials.length) { view.innerHTML = `<p class="warn">${t('errNoMaterial')}</p>`; return; }
      const mat = materials.find(m => m.id === matId) || materials.find(m => p && m.id === p.materialId) || materials[0];
      const { paints, starter } = await paintSet();
      const r = Mixer.findRecipes(s.lin, mat, paints, mixOpt());
      if (r.error) { view.innerHTML = `<p class="warn">${t(r.error)}</p>`; return; }
      const x = r.results[Math.min(pick, r.results.length - 1)];
      const amount = S.baseUnit ? esc(S.baseUnit) : t('stdAmount');
            const stepRow = (html, lin) => `<li><label class="check step"><input type="checkbox"><span class="grow">${html}</span>${lin ? sw(lin, 'lg') : ''}</label></li>`;
      const base = r.mode === 'base';
      const calRows = x.items.map(it => {
        const cp = Mixer.calibPreview(it.paint, mat, paints);
        if (!cp) return `<li>${sw(it.paint.masstone)} <b>${esc(it.paint.name)}</b> — <span class="muted">${t('notCalibratedHere', { mat: esc(mat.name) })}</span></li>`;
        return `<li><div>${sw(it.paint.masstone)} <b>${esc(it.paint.name)}</b> <span class="muted small">(${t('fitErr')} ΔE ${cp.fitError.toFixed(1)})</span></div>
          <div class="calrow">${cp.rows.map(e => `<div class="calcell"><span class="small">${e.dabs} ${dabWord(e.dabs)}</span>${sw(e.photo, 'lg')}${e.dabs ? sw(e.model) : ''}</div>`).join('')}</div></li>`;
      }).join('');
      view.innerHTML = `
        <section class="panel">
          <div class="pair big"><div>${sw(s.lin, 'xl')}<span>${esc(layerName(s))}</span></div>
          <div>${sw(x.lin, 'xl')}<span>${t(base ? 'inMaterial' : 'paintMixLook', { mat: esc(mat.name) })}</span></div></div>
          <div class="center">${qBadge(x.dE)}</div>
          <p class="hint center">${describeLab(Color.linToLab(s.lin))} · <span class="mono">${Color.linToHex(s.lin)}</span></p>
          <details id="tuneBox" ${tuneOpen ? 'open' : ''}><summary>${t('tuneTitle')}</summary>
            <p class="hint">${t('tuneHint')}</p>
            <div class="tune">
              <button class="btn small" data-tune="0,2,0,0">${t('tuneLighter')}</button><button class="btn small" data-tune="0,-2,0,0">${t('tuneDarker')}</button>
              <button class="btn small" data-tune="0,0,1.5,0">${t('tuneRedder')}</button><button class="btn small" data-tune="0,0,-1.5,0">${t('tuneLessRed')}</button>
              <button class="btn small" data-tune="0,0,0,1.5">${t('tuneYellower')}</button><button class="btn small" data-tune="0,0,0,-1.5">${t('tuneLessYellow')}</button>
            </div>
            ${s.origLin ? `<button class="btn small ghost" id="tuneReset">${t('tuneReset')}</button>` : ''}
            <button class="btn small ghost" id="retake">${t('retakeSample')}</button>
          </details>
        </section>
        ${starter ? `<div class="warn">${t('starterBanner')} <button class="btn small" id="toPaints">${t('addMyPaints')}</button></div>` : ''}
        ${base && r.usedFallbackBase ? `<div class="warn">${t('baseEstimateBanner', { mat: esc(mat.name) })} <button class="btn small" id="toBase">${t('photographBase')}</button></div>` : ''}
        ${!starter && !base ? `<div class="warn">${t('paintModeWarn', { mat: esc(mat.name) })}</div>` : ''}
        <div class="row gap wrap end">
          <label class="grow">${t('material')}<select id="mat">${materials.map(m => `<option value="${m.id}" ${m.id === mat.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
        </div>
        <div class="chips">${r.results.slice(0, 3).map((y, i) => `<button class="chip ${y === x ? 'active' : ''}" data-pick="${i}">${t('option')} ${i + 1} · ΔE ${y.dE.toFixed(1)}</button>`).join('')}</div>
        <h2>${t('mixingSteps')}</h2>
        <p class="hint">${t('lightFirstHint')}</p>
        <ol class="steps">
          ${base ? stepRow(t(x.baseMult > 1 ? 'stepPrepBaseMult' : 'stepPrepBase', { mult: x.baseMult, amount, mat: esc(mat.name) }), r.base) : stepRow(t('stepPalette'))}
          ${x.items.map(it => stepRow(`${t('stepAddPaint', { n: `<b>${it.dabs}</b>`, unit: dabWord(it.dabs), paint: `<b>${esc(it.paint.name)}</b>` })} ${sw(it.paint.masstone)}
            <span class="hint block">${t('oneAtATime')}</span>`, it.afterLin)).join('')}
          ${stepRow(t('stepMixWell'), x.lin)}
          ${base ? '' : stepRow(t('stepIntoMaterial', { mat: esc(mat.name) }))}
          ${stepRow(t('stepCompareDab'))}
        </ol>
        <section class="panel">
          <h2>${t('previewTitle')}</h2>
          <p class="hint">${t('previewHint')}</p>
          <div class="pair"><div>${sw(s.lin, 'xl')}<span>${esc(layerName(s))}</span></div>
            <div>${sw(x.paintLin, 'xl')}<span>${t('paintMixLook')}</span></div>
            ${base ? `<div>${sw(x.lin, 'xl')}<span>${t('inMaterial', { mat: esc(mat.name) })}</span></div>` : ''}</div>
          <h3>${t('calibCompare')}</h3>
          <p class="hint">${t('calibCompareHint')}</p>
          <ul class="calib-list">${calRows}</ul>
        </section>
        <button class="btn primary block" id="cmp">${t('optCompare')}</button>
        <div class="row gap wrap" style="margin-top:10px">
          <button class="btn grow" id="save">${t('saveToJournal')}</button>
          <button class="btn grow" id="tryMixer">${t('tryInMixer')}</button>
        </div>
        <p class="hint">${t('recipeLegend')}</p>
        <button class="btn small ghost" id="details">${t('sampleDetails')}</button>`;
      $('#mat').onchange = () => replace('mixing', { sampleId, matId: $('#mat').value });
      const reTune = async lin => {
        const ns = { ...s, origLin: s.origLin || s.lin, lin, updated: Date.now() };
        await DB.put('samples', ns);
        replace('mixing', { sampleId, matId: mat.id, pick, tuneOpen: true });
      };
      $$('[data-tune]').forEach(b => b.onclick = () => {
        const [, dL, da, db] = b.dataset.tune.split(',').map(Number);
        const lab = Color.linToLab(s.lin);
        reTune(Color.labToLin([lab[0] + dL, lab[1] + da, lab[2] + db]));
      });
      if ($('#tuneReset')) $('#tuneReset').onclick = async () => { const ns = { ...s, lin: s.origLin }; delete ns.origLin; await DB.put('samples', ns); replace('mixing', { sampleId, matId: mat.id, pick, tuneOpen: true }); };
      $('#retake').onclick = () => go('addSample', { sampleId: s.id });
      $$('[data-pick]').forEach(b => b.onclick = () => replace('mixing', { sampleId, matId: mat.id, pick: +b.dataset.pick }));
      if ($('#toPaints')) $('#toPaints').onclick = () => tab('paints');
      if ($('#toBase')) $('#toBase').onclick = () => go('material', { id: mat.id });
      $('#details').onclick = () => go('sample', { id: s.id });
      $('#tryMixer').onclick = () => {
        const dabs = {}; x.items.forEach(it => { dabs[it.paint.id] = it.dabs; });
        go('mixer', { sampleId: s.id, matId: mat.id, preset: { dabs, baseMult: x.baseMult } });
      };
      let saved = null;
      const save = async () => {
        if (saved) return saved;
        saved = {
          id: DB.uid(), name: `${layerName(s)} · #${p ? p.record : ''}`, patientId: s.patientId, sampleId: s.id, materialId: mat.id,
          recipe: x.items.map(it => ({ paintId: it.paint.id, name: it.paint.name, masstone: it.paint.masstone, dabs: it.dabs })), baseMult: x.baseMult,
          recipeText: (x.baseMult > 1 ? `${t('baseOf')} ×${x.baseMult} + ` : '') + recipeText(x.items),
          targetLin: s.lin, predictedLin: x.lin, notes: '', created: Date.now(),
        };
        await DB.put('mixes', saved);
        return saved;
      };
      $('#save').onclick = async () => { const m = await save(); toast(t('saved')); go('mix', { id: m.id }); };
      $('#cmp').onclick = async () => { const m = await save(); go('compare', { sampleId: s.id, mixId: m.id }); };
    },

    async mixer({ sampleId, matId, preset }) {
      setTitle(t('mixer'));
      const [materials, samples, patients] = await Promise.all([materialsList(), DB.all('samples'), DB.all('patients')]);
      if (!materials.length) { view.innerHTML = `<p class="warn">${t('errNoMaterial')}</p>`; return; }
      const { paints, starter } = await paintSet();
      samples.sort((a, b) => (b.updated || b.created) - (a.updated || a.created));
      const pOf = smp => smp && patients.find(p => p.id === smp.patientId);
      const sLabel = smp => `${pOf(smp) ? '#' + pOf(smp).record + ' · ' : ''}${layerName(smp)}`;
      let target = samples.find(x => x.id === sampleId) || null;
      let mat = materials.find(m => m.id === matId) || (pOf(target) && materials.find(m => m.id === pOf(target).materialId)) || materials[0];
      const st = { dabs: { ...((preset && preset.dabs) || {}) }, mult: (preset && preset.baseMult) || 1 };
      const hist = [];
      const amount = S.baseUnit ? esc(S.baseUnit) : t('stdAmount');
      let cur = null;

      view.innerHTML = `
        <section class="panel mixer-top">
          <div class="split">
            <div class="half" id="tHalf"><span class="lbl">${t('target')}</span><span class="lbl sub" id="tName"></span></div>
            <div class="half" id="mHalf"><span class="lbl">${t('yourMix')}</span><span class="lbl sub mono" id="mHex"></span></div>
          </div>
          <div class="center" id="score"></div>
          <ul class="advice" id="adv"></ul>
        </section>
        ${starter ? `<div class="warn">${t('starterBanner')} <button class="btn small" id="toPaints">${t('addMyPaints')}</button></div>` : ''}
        <div id="banners"></div>
        <div class="row gap wrap end">
          <label class="grow">${t('target')}<select id="tSel"><option value="">${t('noTarget')}</option>${samples.map(x =>
            `<option value="${x.id}" ${target && x.id === target.id ? 'selected' : ''}>${esc(sLabel(x))}</option>`).join('')}</select></label>
          <label class="grow">${t('material')}<select id="mat">${materials.map(m =>
            `<option value="${m.id}" ${m.id === mat.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
        </div>
        <div class="row gap center-y wrap base-row"><span>${t('baseAmount')}</span>
          <button class="btn small" id="mMinus" aria-label="less base">−</button><b id="mult"></b>
          <button class="btn small" id="mPlus" aria-label="more base">+</button><span class="muted small">× ${amount}</span></div>
        <h2>${t('tapToAdd')}</h2>
        <div class="palette" id="pal"></div>
        <section class="panel" id="used"></section>
        <div class="row gap wrap">
          <button class="btn" id="undo">${t('undoLast')}</button>
          <button class="btn" id="reset">${t('reset')}</button>
          <button class="btn" id="auto">${t('getMix')}</button>
        </div>
        <div class="row gap wrap" style="margin-top:10px">
          <button class="btn" id="save">${t('saveToJournal')}</button>
          <button class="btn primary grow" id="cmp">${t('optCompare')}</button>
        </div>`;

      const snapshot = () => hist.push(JSON.stringify(st));
      const change = fn => { snapshot(); fn(); draw(); };

      function draw() {
        cur = Mixer.mixColor(mat, paints, st.dabs, st.mult, mixOpt());
        $('#mult').textContent = '×' + st.mult;
        $('#mMinus').disabled = st.mult <= 1;
        $('#undo').disabled = !hist.length;
        $('#auto').disabled = !target;
        $('#cmp').disabled = !target;
        $('#tHalf').style.background = target ? Color.linToHex(target.lin) : '';
        $('#tHalf').classList.toggle('none', !target);
        $('#tName').textContent = target ? sLabel(target) : t('noTarget');
        if (cur.error) {
          $('#banners').innerHTML = `<p class="warn">${t(cur.error)}</p>`;
          return;
        }
        const total = Object.values(st.dabs).reduce((a, b) => a + b, 0);
        $('#mHalf').style.background = cur.lin ? Color.linToHex(cur.lin) : '';
        $('#mHex').textContent = cur.lin ? Color.linToHex(cur.lin) : '';
        const baseMode = cur.mode === 'base';
        $('.base-row').hidden = !baseMode;
        $('#mHalf .lbl').textContent = t(baseMode ? 'inMaterial' : 'paintMixLook', { mat: mat.name });
        $('#banners').innerHTML = !starter && !baseMode ? `<div class="warn">${t('paintModeWarn', { mat: esc(mat.name) })}</div>` : '';
        if (target && cur.lin) {
          const d = Color.dE(cur.lin, target.lin);
          $('#score').innerHTML = `<span class="match">${t('match')} ${Math.max(0, Math.round(100 - 3 * d))}%</span> ${qBadge(d)}`;
          $('#adv').innerHTML = total ? adviceLines(Color.linToLab(cur.lin), Color.linToLab(target.lin)).map(a => `<li>${a}</li>`).join('') : `<li>${t('emptyMix')}</li>`;
        } else {
          $('#score').innerHTML = '';
          $('#adv').innerHTML = `<li>${t(total ? 'pickTargetHint' : 'emptyMix')}</li>`;
        }
        $('#pal').innerHTML = paints.map(pt => {
          const n = st.dabs[pt.id] || 0;
          return `<div class="paint ${n ? 'on' : ''}">
            <button class="pbtn" data-add="${pt.id}" style="background:${Color.linToHex(pt.masstone)}" aria-label="${esc(pt.name)} +1">${n ? `<span class="cnt">${n}</span>` : ''}</button>
            <span class="pname">${esc(pt.name)}</span>
            ${n ? `<button class="minus" data-rm="${pt.id}" aria-label="${esc(pt.name)} −1">−</button>` : '<span class="minus-ph"></span>'}</div>`;
        }).join('');
        const used = paints.filter(pt => st.dabs[pt.id]);
        $('#used').innerHTML = `<h3>${t('usedPaints')}</h3>${used.length ? `<ol class="ings">${baseMode ? `<li>${t('baseOf')} ${esc(mat.name)} — <b>×${st.mult}</b> ${amount}</li>` : ''}
          ${used.map(pt => `<li>${sw(pt.masstone)} ${esc(pt.name)} — <b>${st.dabs[pt.id]}</b> ${dabWord(st.dabs[pt.id])} <span class="muted">(${Math.round(100 * st.dabs[pt.id] / total)}%)</span></li>`).join('')}</ol>
          <p class="muted small">${t('totalDabs')}: ${total}</p>` : `<p class="hint">${t('emptyMix')}</p>`}`;
        $$('[data-add]').forEach(b => b.onclick = () => change(() => { st.dabs[b.dataset.add] = (st.dabs[b.dataset.add] || 0) + 1; }));
        $$('[data-rm]').forEach(b => b.onclick = () => change(() => {
          const id = b.dataset.rm; st.dabs[id] = Math.max(0, (st.dabs[id] || 0) - 1); if (!st.dabs[id]) delete st.dabs[id];
        }));
      }

      $('#tSel').onchange = () => { target = samples.find(x => x.id === $('#tSel').value) || null; draw(); };
      $('#mat').onchange = () => { mat = materials.find(m => m.id === $('#mat').value); draw(); };
      $('#mPlus').onclick = () => change(() => { st.mult = Math.min(10, st.mult + 1); });
      $('#mMinus').onclick = () => change(() => { st.mult = Math.max(1, st.mult - 1); });
      $('#reset').onclick = () => change(() => { st.dabs = {}; st.mult = 1; });
      $('#undo').onclick = () => { if (!hist.length) return; Object.assign(st, JSON.parse(hist.pop())); draw(); };
      $('#auto').onclick = () => {
        if (!target) return;
        const r = Mixer.findRecipes(target.lin, mat, paints, mixOpt());
        if (r.error || !r.results.length) return toast(t(r.error || 'noCorrections'));
        const best = r.results[0];
        change(() => { st.dabs = {}; best.items.forEach(it => { st.dabs[it.paint.id] = it.dabs; }); st.mult = best.baseMult || 1; });
        toast(t('getMixDone'));
      };
      if ($('#toPaints')) $('#toPaints').onclick = () => tab('paints');
      const saveMix = async () => {
        const used = paints.filter(pt => st.dabs[pt.id]);
        const items = used.map(pt => ({ paint: pt, dabs: st.dabs[pt.id] }));
        const p = pOf(target);
        const m = {
          id: DB.uid(), name: target ? `${layerName(target)} · #${p ? p.record : ''}` : t('mixer'),
          patientId: target ? target.patientId : null, sampleId: target ? target.id : null, materialId: mat.id,
          recipe: items.map(it => ({ paintId: it.paint.id, name: it.paint.name, masstone: it.paint.masstone, dabs: it.dabs })), baseMult: st.mult,
          recipeText: (st.mult > 1 ? `${t('baseOf')} ×${st.mult} + ` : '') + recipeText(items),
          targetLin: target ? target.lin : null, predictedLin: cur && !cur.error ? cur.lin : null, notes: '', created: Date.now(),
        };
        await DB.put('mixes', m);
        return m;
      };
      $('#save').onclick = async () => {
        if (!Object.keys(st.dabs).length) return toast(t('emptyMix'));
        const m = await saveMix(); toast(t('saved')); go('mix', { id: m.id });
      };
      $('#cmp').onclick = async () => {
        if (!target) return;
        const m = Object.keys(st.dabs).length ? await saveMix() : null;
        go('compare', { sampleId: target.id, mixId: m && m.id });
      };
      draw();
    },

    async compare({ sampleId, mixId: preMix }) {
      const s = await DB.get('samples', sampleId);
      if (!s) return back();
      const p = await DB.get('patients', s.patientId);
      const materials = await materialsList();
      const allMixes = await DB.all('mixes');
      const linked = allMixes.filter(m => m.sampleId === s.id).sort((a, b) => b.created - a.created);
      const pm = linked.find(m => m.id === preMix);
      const preMaterial = (pm && pm.materialId) || (p && p.materialId);
      setTitle(t('optCompare'));
      view.innerHTML = `<div class="form">
        <p class="hint">${t('compareIntro')}</p>
        <label class="check"><input type="checkbox" id="wet" checked> ${t('dabIsWet')}</label>
        <label>${t('material')}<select id="mat">${materials.map(m =>
          `<option value="${m.id}" ${m.id === preMaterial ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
        <label>${t('linkMix')}<select id="mixSel"><option value="">${t('newMix')}</option>${linked.map(m =>
          `<option value="${m.id}" ${m.id === preMix ? 'selected' : ''}>${esc(m.name)} — ${esc(m.recipeText || '')}</option>`).join('')}</select></label>
        <button class="btn primary block" id="go">${t('continue')}</button></div>`;
      $('#go').onclick = () => {
        const wet = $('#wet').checked, mat = materials.find(m => m.id === $('#mat').value), mixId = $('#mixSel').value;
        Sampler.open(view, samplerOpts({
          intro: t('compareIntro'),
          steps: [{ label: t('stepSkinNear') }, { label: t('stepDab') }],
          onCancel: back,
          onDone: async ({ results }) => {
            const { paints } = await paintSet();
            const cr = cureRatio(allMixes);
            const skin = results[0], rawDab = results[1];
            const dab = wet ? applyCure(rawDab, cr) : rawDab;
            const d = Color.dE(dab, skin), dStored = Color.dE(dab, s.lin);
            const adv = adviceLines(Color.linToLab(dab), Color.linToLab(skin));
            const corr = mat ? Mixer.correct(skin, dab, mat, paints, mixOpt()) : { error: 'errNoMaterial' };
            const baseWords = b => b === 0.5 ? t('addHalfBase') : t('addSameBase');
            view.innerHTML = `
              <section class="panel">
                <div class="pair big"><div>${sw(skin, 'xl')}<span>${t('skin')}</span></div><div>${sw(dab, 'xl')}<span>${t('yourMix')}</span></div></div>
                <div class="center">${qBadge(d)}</div>
                <p class="hint center">${t('vsStored')}: ΔE ${dStored.toFixed(1)}</p>
                ${wet ? `<p class="hint">${cr ? t('cureApplied', { n: cr.n }) : t('noCureData')}</p>` : ''}
              </section>
              <section class="panel"><h3>${t('advice')}</h3><ul class="advice">${adv.map(a => `<li>${a}</li>`).join('')}</ul></section>
              <section class="panel"><h3>${t('corrections')}</h3>
                ${corr.error ? `<p class="hint">${t(corr.error)}</p>` : corr.suggestions.length ? corr.suggestions.map(x => `<div class="recipe">
                  <div class="pair">${sw(dab, 'lg')}<span class="vs"></span>${sw(x.lin, 'lg')}</div>
                  <div class="grow"><ul class="ings">${x.addBase ? `<li>${baseWords(x.addBase)}</li>` : ''}
                  ${x.items.map(it => `<li>${t('add')} ${sw(it.paint.masstone)} ${esc(it.paint.name)} — <b>${it.dabs}</b> ${dabWord(it.dabs)}</li>`).join('')}</ul>
                  ${qBadge(x.dE)}</div></div>`).join('') + `<p class="hint">${t('correctionsHint')}</p>` : `<p class="hint">${t('noCorrections')}</p>`}
              </section>
              <div class="row gap wrap"><button class="btn primary" id="saveMix">${mixId ? t('saveToLinked') : t('saveToJournal')}</button>
              <button class="btn" id="again">${t('compareAgain')}</button></div>`;
            $('#again').onclick = () => replace('compare', { sampleId });
            $('#saveMix').onclick = async () => {
              let m = mixId ? await DB.get('mixes', mixId) : null;
              if (!m) m = { id: DB.uid(), name: `${layerName(s)} · #${p ? p.record : ''}`, patientId: s.patientId, sampleId: s.id, materialId: mat && mat.id, recipeText: '', notes: '', targetLin: s.lin, created: Date.now() };
              if (wet) m.wetLin = rawDab; else m.curedLin = rawDab;
              m.updated = Date.now();
              await DB.put('mixes', m);
              toast(t('saved'));
              replace('mix', { id: m.id });
            };
          },
        }));
      };
    },

    async journal() {
      setTitle(t('journal'));
      const [mixes, patients] = await Promise.all([DB.all('mixes'), DB.all('patients')]);
      const cr = cureRatio(mixes);
      mixes.sort((a, b) => (b.updated || b.created) - (a.updated || a.created));
      view.innerHTML = `<p class="hint">${t('journalHint')}</p>
        <div class="toolbar"><input id="q" type="search" placeholder="${t('searchMix')}"></div><div id="list" class="cards"></div>`;
      const draw = () => {
        const q = $('#q').value.trim().toLowerCase();
        const items = mixes.filter(m => {
          const p = patients.find(x => x.id === m.patientId);
          return !q || (m.name + ' ' + (m.recipeText || '') + ' ' + (p ? p.record : '')).toLowerCase().includes(q);
        });
        $('#list').innerHTML = items.map(m => mixCard(m, patients, cr)).join('') || empty('noMixes');
        bindMixCards();
      };
      $('#q').oninput = draw; draw();
    },

    async mix({ id }) {
      const m = await DB.get('mixes', id);
      if (!m) return back();
      const [patients, materials, paints, allMixes] = await Promise.all([DB.all('patients'), materialsList(), DB.all('paints'), DB.all('mixes')]);
      const p = patients.find(x => x.id === m.patientId), mat = materials.find(x => x.id === m.materialId);
      const cr = cureRatio(allMixes);
      setTitle(t('mix'));
      const row = (label, lin, extra = '') => `<div class="swrow">${sw(lin, 'lg')}<div><b>${label}</b>
        <span class="muted mono">${lin ? Color.linToHex(lin) : t('notRecorded')}</span>
        ${lin && m.targetLin && lin !== m.targetLin ? `<span>${qBadge(Color.dE(lin, m.targetLin))}</span>` : ''}${extra}</div></div>`;
      view.innerHTML = `<form id="f" class="form">
        <label>${t('mixName')}<input name="name" value="${esc(m.name)}"></label>
        <div class="kv"><span>${t('patient')}</span><b>${p ? '<bdi>#' + esc(p.record) + '</bdi>' : '—'}</b></div>
        <div class="kv"><span>${t('material')}</span><b>${esc(mat ? mat.name : '—')}</b></div>
        ${m.recipe && m.recipe.length ? `<div class="panel"><b>${t('suggestedRecipe')}</b><ol class="ings"><li>${t('baseOf')} ${esc(mat ? mat.name : '')}${m.baseMult > 1 ? ` — <b>×${m.baseMult}</b> ${t('baseTimes')}` : ''}</li>
          ${m.recipe.map(r => { const pt = paints.find(x => x.id === r.paintId) || r; return `<li>${sw(pt.masstone)} ${esc(pt.name || '?')} — <b>${r.dabs}</b> ${dabWord(r.dabs)}</li>`; }).join('')}</ol></div>` : ''}
        <label>${t('whatIMixed')}<textarea name="recipeText" rows="2" placeholder="${t('whatIMixedPh')}">${esc(m.recipeText)}</textarea></label>
        <label>${t('notes')}<textarea name="notes" rows="2">${esc(m.notes)}</textarea></label>
        <div class="panel colors">
          ${row(t('target'), m.targetLin)}
          ${m.predictedLin ? row(t('predicted'), m.predictedLin) : ''}
          ${row(t('wetColor'), m.wetLin, m.wetLin && cr ? `<span class="muted small">${t('afterCure')}: ${Color.linToHex(applyCure(m.wetLin, cr))}</span>` : '')}
          ${row(t('curedColor'), m.curedLin)}
          <div class="row gap wrap"><button class="btn small" type="button" id="recWet">${t('recordWet')}</button>
          <button class="btn small" type="button" id="recCured">${t('recordCured')}</button></div>
          <p class="hint">${t('cureLearnHint')}</p>
        </div>
        <div class="row gap wrap"><button class="btn primary" type="submit">${t('save')}</button>
        ${m.recipe && m.recipe.length ? `<button class="btn" type="button" id="openMixer">${t('openInMixer')}</button>` : ''}
        <button class="btn danger" type="button" id="del">${t('delete')}</button></div></form>`;
      if ($('#openMixer')) $('#openMixer').onclick = () => {
        const dabs = {}; m.recipe.forEach(r => { dabs[r.paintId] = r.dabs; });
        go('mixer', { sampleId: m.sampleId, matId: m.materialId, preset: { dabs, baseMult: m.baseMult || 1 } });
      };
      $('#f').onsubmit = async e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        Object.assign(m, { name: fd.get('name').trim() || m.name, recipeText: fd.get('recipeText').trim(), notes: fd.get('notes').trim(), updated: Date.now() });
        await DB.put('mixes', m); toast(t('saved'));
      };
      const record = key => Sampler.open(view, samplerOpts({
        steps: [{ label: t('stepMixSwatch') }],
        onCancel: () => replace('mix', { id }),
        onDone: async ({ results }) => { m[key] = results[0]; m.updated = Date.now(); await DB.put('mixes', m); toast(t('saved')); replace('mix', { id }); },
      }));
      $('#recWet').onclick = () => record('wetLin');
      $('#recCured').onclick = () => record('curedLin');
      $('#del').onclick = async () => { if (!confirm(t('confirmDelete'))) return; await DB.del('mixes', id); toast(t('deleted')); back(); };
    },

    async paints() {
      setTitle(t('paints'));
      const [materials, paints] = await Promise.all([materialsList(), DB.all('paints')]);
      paints.sort((a, b) => a.name.localeCompare(b.name));
      const status = p => {
        const n = materials.filter(m => p.calib && p.calib[m.id]).map(m => m.name);
        return n.length ? `<span class="badge qExcellent">${t('calibratedIn')} ${esc(n.join(', '))}</span>` : `<span class="badge qFair">${t('approx')}</span>`;
      };
      view.innerHTML = `
        <h2>${t('materials')}</h2><p class="hint">${t('materialsHint')}</p>
        <div class="cards">${materials.map(m => `<button class="card link" data-mat="${m.id}">${sw(Mixer.materialBase(m, paints), 'lg')}
          <div class="card-main"><strong>${esc(m.name)}</strong><span class="muted">${m.base ? t('baseCalibrated') : t('baseMissing')}</span></div></button>`).join('')}</div>
        <button class="btn small" id="addMat">+ ${t('addMaterial')}</button>
        <h2>${t('myPaints')}</h2><p class="hint">${t('paintsHint')}</p>
        <div class="row gap wrap"><button class="btn primary" id="batch">${t('addFromPhoto')}</button>
        <button class="btn" id="addOne">${t('addOnePaint')}</button></div>
        <div class="cards">${paints.map(p => `<button class="card link" data-paint="${p.id}">${sw(p.masstone, 'lg')}
          <div class="card-main"><strong>${esc(p.name)}</strong><span class="muted">${esc(p.brand || '')}</span>${status(p)}</div></button>`).join('') || empty('noPaints')}</div>
        <details class="panel"><summary>${t('calibGuideTitle')}</summary>${t('calibGuide')}</details>`;
      $$('[data-mat]').forEach(b => b.onclick = () => go('material', { id: b.dataset.mat }));
      $$('[data-paint]').forEach(b => b.onclick = () => go('paint', { id: b.dataset.paint }));
      $('#addMat').onclick = async () => {
        const name = (prompt(t('materialName')) || '').trim();
        if (!name) return;
        await DB.put('materials', { id: DB.uid(), name, created: Date.now() });
        render();
      };
      $('#batch').onclick = () => go('batchPaints');
      $('#addOne').onclick = () => go('paintNew');
    },

    async batchPaints() {
      setTitle(t('addFromPhoto'));
      Sampler.open(view, samplerOpts({
        intro: t('batchIntro'),
        steps: [{ label: t('stepEachPaint'), separate: true }],
        onCancel: back,
        onDone: ({ results }) => {
          const list = results[0];
          view.innerHTML = `<form id="f" class="form"><p class="hint">${t('nameThem')}</p>
            <label>${t('brand')}<input name="brand" value="Pebeo"></label>
            ${list.map((lin, i) => `<div class="row gap center-y">${sw(lin, 'lg')}<input class="grow" name="n${i}" required placeholder="${t('paintName')} ${i + 1}"></div>`).join('')}
            <button class="btn primary" type="submit">${t('save')}</button></form>`;
          $('#f').onsubmit = async e => {
            e.preventDefault();
            const fd = new FormData(e.target);
            for (let i = 0; i < list.length; i++) {
              await DB.put('paints', { id: DB.uid(), name: fd.get('n' + i).trim(), brand: fd.get('brand').trim(), masstone: list[i], calib: {}, created: Date.now() });
            }
            toast(t('saved')); back();
          };
        },
      }));
    },

    async paintNew() {
      setTitle(t('addOnePaint'));
      view.innerHTML = `<form id="f" class="form">
        <label>${t('paintName')}<input name="name" required placeholder="Titanium White"></label>
        <label>${t('brand')}<input name="brand" value="Pebeo"></label>
        <p class="hint">${t('paintPhotoHint')}</p>
        <button class="btn primary" type="submit">${t('continue')}</button></form>`;
      $('#f').onsubmit = e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const name = fd.get('name').trim(), brand = fd.get('brand').trim();
        Sampler.open(view, samplerOpts({
          steps: [{ label: t('stepPaint') }],
          onCancel: back,
          onDone: async ({ results }) => {
            const pnt = { id: DB.uid(), name, brand, masstone: results[0], calib: {}, created: Date.now() };
            await DB.put('paints', pnt); toast(t('saved')); replace('paint', { id: pnt.id });
          },
        }));
      };
    },

    async paint({ id }) {
      const pnt = await DB.get('paints', id);
      if (!pnt) return back();
      const materials = await materialsList();
      setTitle(pnt.name);
      view.innerHTML = `<form id="f" class="form">
        <div class="row gap center-y">${sw(pnt.masstone, 'xl')}<button class="btn small" type="button" id="rephoto">${t('rephotoPaint')}</button></div>
        <label>${t('paintName')}<input name="name" required value="${esc(pnt.name)}"></label>
        <label>${t('brand')}<input name="brand" value="${esc(pnt.brand)}"></label>
        <button class="btn primary" type="submit">${t('save')}</button></form>
        <h2>${t('calibration')}</h2><p class="hint">${t('calibHint')}</p>
        ${materials.map(m => {
          const c = pnt.calib && pnt.calib[m.id];
          return `<section class="panel"><div class="row gap center-y between"><b>${esc(m.name)}</b>
            <button class="btn small ${c ? '' : 'primary'}" data-cal="${m.id}">${c ? t('recalibrate') : t('calibrate')}</button></div>
            ${c ? `<div class="sw-row labels">${c.map(e => `<div>${sw(e.lin, 'lg')}<span>${e.dabs}</span></div>`).join('')}</div>` : `<p class="muted">${t('notCalibrated')}</p>`}</section>`;
        }).join('')}
        <button class="btn danger" id="del">${t('delete')}</button>`;
      $('#f').onsubmit = async e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        pnt.name = fd.get('name').trim() || pnt.name; pnt.brand = fd.get('brand').trim();
        await DB.put('paints', pnt); toast(t('saved')); setTitle(pnt.name);
      };
      $('#rephoto').onclick = () => Sampler.open(view, samplerOpts({
        steps: [{ label: t('stepPaint') }], onCancel: () => replace('paint', { id }),
        onDone: async ({ results }) => { pnt.masstone = results[0]; await DB.put('paints', pnt); replace('paint', { id }); },
      }));
      $$('[data-cal]').forEach(b => b.onclick = () => {
        const mat = materials.find(m => m.id === b.dataset.cal);
        Sampler.open(view, samplerOpts({
          intro: t('calibIntro', { paint: esc(pnt.name), mat: esc(mat.name) }),
          steps: CAL_DABS.map(d => ({ label: d === 0 ? t('stepCalBase') : t('stepCal', { n: d }) })),
          onCancel: () => replace('paint', { id }),
          onDone: async ({ results }) => {
            pnt.calib = pnt.calib || {};
            pnt.calib[mat.id] = CAL_DABS.map((d, i) => ({ dabs: d, lin: results[i] }));
            await DB.put('paints', pnt);
            if (!mat.base) { mat.base = results[0]; await DB.put('materials', mat); }
            toast(t('saved')); replace('paint', { id });
          },
        }));
      });
      $('#del').onclick = async () => { if (!confirm(t('confirmDelete'))) return; await DB.del('paints', id); toast(t('deleted')); back(); };
    },

    async material({ id }) {
      const mat = await DB.get('materials', id);
      if (!mat) return back();
      setTitle(mat.name);
      view.innerHTML = `<form id="f" class="form">
        <label>${t('materialName')}<input name="name" required value="${esc(mat.name)}"></label>
        <button class="btn primary" type="submit">${t('save')}</button></form>
        <section class="panel"><h3>${t('baseColor')}</h3><p class="hint">${t('baseHint')}</p>
        <div class="row gap center-y">${sw(mat.base, 'xl')}<button class="btn small" id="cal">${mat.base ? t('recalibrate') : t('photographBase')}</button></div></section>
        <button class="btn danger" id="del">${t('delete')}</button>`;
      $('#f').onsubmit = async e => {
        e.preventDefault();
        mat.name = new FormData(e.target).get('name').trim() || mat.name;
        await DB.put('materials', mat); toast(t('saved')); setTitle(mat.name);
      };
      $('#cal').onclick = () => Sampler.open(view, samplerOpts({
        steps: [{ label: t('stepBase') }], onCancel: () => replace('material', { id }),
        onDone: async ({ results }) => { mat.base = results[0]; await DB.put('materials', mat); toast(t('saved')); replace('material', { id }); },
      }));
      $('#del').onclick = async () => { if (!confirm(t('confirmDelete'))) return; await DB.del('materials', id); toast(t('deleted')); back(); };
    },

    async settings() {
      setTitle(t('settings'));
      const mixes = await DB.all('mixes');
      const cr = cureRatio(mixes);
      const num = (name, label, min, max, step, hint) => `<label>${label}<input type="number" name="${name}" min="${min}" max="${max}" step="${step}" value="${S[name]}">${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
      let cureText = t('noCureData');
      if (cr) {
        const lab = Color.linToLab([0.5, 0.4, 0.3]), lab2 = Color.linToLab(applyCure([0.5, 0.4, 0.3], cr));
        cureText = t('cureSummary', { n: cr.n, dL: (lab2[0] - lab[0]).toFixed(1), da: (lab2[1] - lab[1]).toFixed(1), db: (lab2[2] - lab[2]).toFixed(1) });
      }
      view.innerHTML = `<form id="f" class="form">
        <label>${t('language')}<select name="lang"><option value="en" ${S.lang === 'en' ? 'selected' : ''}>English</option><option value="ar" ${S.lang === 'ar' ? 'selected' : ''}>العربية</option></select></label>
        <label>${t('baseUnit')}<input name="baseUnit" value="${esc(S.baseUnit)}" placeholder="${t('baseUnitPh')}"><span class="hint">${t('baseUnitHint')}</span></label>
        ${num('maxPaints', t('maxPaints'), 1, 4, 1)}
        ${num('maxDabs', t('maxDabs'), 2, 20, 1)}
        ${num('radiusPct', t('sampleSize'), 0.3, 5, 0.1, t('sampleSizeHint'))}
        ${num('paperRefl', t('paperWhite'), 0.6, 0.98, 0.01, t('paperWhiteHint'))}
        ${num('approxStrength', t('approxStrength'), 0.02, 0.6, 0.01, t('approxStrengthHint'))}
        <button class="btn primary" type="submit">${t('save')}</button></form>
        <section class="panel"><h3>${t('account')}</h3>
          <p>${t('signedInAs')} <b>${esc(await Auth.username())}</b></p>
          <label>${t('autoLock')}<select id="autoLock">${[5, 15, 30, 60, 0].map(v => `<option value="${v}" ${+S.autoLock === v ? 'selected' : ''}>${v ? v + ' ' + t('minutes') : t('never')}</option>`).join('')}</select>
          <span class="hint">${t('autoLockHint')}</span></label>
          <details><summary>${t('changePassword')}</summary>
            <form id="pw" class="form" style="margin-top:10px">
              <label>${t('currentPassword')}<input name="c" type="password" required autocomplete="current-password"></label>
              <label>${t('newPassword')}<input name="n" type="password" required minlength="6" autocomplete="new-password"></label>
              <label>${t('confirmPassword')}<input name="n2" type="password" required minlength="6" autocomplete="new-password"></label>
              <button class="btn primary" type="submit">${t('changePassword')}</button></form></details>
          <button class="btn" id="signOut" style="margin-top:12px">${t('signOut')}</button>
        </section>
        <section class="panel"><h3>${t('cureShift')}</h3><p>${cureText}</p><p class="hint">${t('cureLearnHint')}</p></section>
        <section class="panel"><h3>${t('backup')}</h3><p class="hint">${t('backupHint')}</p>
          <div class="row gap wrap"><button class="btn" id="exp">${t('exportData')}</button>
          <label class="btn">${t('importData')}<input type="file" accept="application/json,.json" hidden id="imp"></label>
          <button class="btn danger" id="wipe">${t('eraseAll')}</button></div></section>
        <details class="panel"><summary>${t('howToUse')}</summary>${t('guide')}</details>
        <p class="hint">${t('disclaimer')}</p>
        <p class="muted small center">Eye Palette v1.4</p>`;
      $('#f').onsubmit = async e => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const n = (k, lo, hi) => Math.min(hi, Math.max(lo, parseFloat(fd.get(k)) || DEFAULTS[k]));
        Object.assign(S, {
          lang: fd.get('lang'), baseUnit: fd.get('baseUnit').trim(), maxPaints: Math.round(n('maxPaints', 1, 4)), maxDabs: Math.round(n('maxDabs', 2, 20)),
          radiusPct: n('radiusPct', 0.3, 5), paperRefl: n('paperRefl', 0.6, 0.98), approxStrength: n('approxStrength', 0.02, 0.6),
        });
        await DB.put('kv', S); setLang(S.lang); toast(t('saved')); render();
      };
      $('#autoLock').onchange = async () => { S.autoLock = +$('#autoLock').value; await DB.put('kv', S); Auth.autoLock(S.autoLock); toast(t('saved')); };
      $('#signOut').onclick = () => Auth.signOut();
      $('#pw').onsubmit = async e => {
        e.preventDefault();
        const f = e.target;
        if (f.n.value !== f.n2.value) return toast(t('errPasswordMatch'));
        const err = await Auth.changePassword(f.c.value, f.n.value);
        if (err) return toast(t(err));
        f.reset(); toast(t('passwordChanged'));
      };
      $('#exp').onclick = async () => {
        const data = await DB.exportAll();
        const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `eye-palette-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      };
      $('#imp').onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        if (!confirm(t('confirmImport'))) return;
        try { await DB.importAll(JSON.parse(await f.text())); await loadSettings(); toast(t('imported')); render(); }
        catch (err) { alert(t('importFailed') + ' ' + err.message); }
      };
      $('#wipe').onclick = async () => {
        if (!confirm(t('confirmWipe'))) return;
        await DB.wipe(); Auth.signOut();
      };
    },
  };

  /* ---------- startup ---------- */
  function setLang(l) {
    LANG = l === 'ar' ? 'ar' : 'en';
    document.documentElement.lang = LANG;
    document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
    $('#langBtn').textContent = LANG === 'ar' ? 'English' : 'العربية';
    $$('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  }

  async function loadSettings() {
    const saved = await DB.get('kv', 'settings');
    S = { ...DEFAULTS, ...(saved || {}) };
    setLang(S.lang);
  }

  async function seed() {
    if (S.seeded) return;
    const mats = await materialsList();
    if (!mats.length) {
      await DB.put('materials', { id: 'mat-silicone', name: 'Silicone', created: Date.now() });
      await DB.put('materials', { id: 'mat-acrylic', name: 'Acrylic (PMMA)', created: Date.now() + 1 });
    }
    S.seeded = true;
    await DB.put('kv', S);
  }

  async function init() {
    await loadSettings();
    await seed();
    $$('.tabbar button').forEach(b => b.onclick = () => tab(b.dataset.tab));
    $('#backBtn').onclick = back;
    const toggleLang = async () => { S.lang = LANG === 'ar' ? 'en' : 'ar'; await DB.put('kv', S); setLang(S.lang); };
    $('#langBtn').onclick = async () => { await toggleLang(); render(); };
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
    }
    await Auth.gate(toggleLang);
    Auth.autoLock(S.autoLock);
    tab('patients');
  }

  init();
})();
