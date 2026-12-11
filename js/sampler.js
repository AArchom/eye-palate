'use strict';
/* Photo sampler: the user takes / chooses a photo that contains a sheet of plain
   white paper, taps the paper first, then taps the areas asked for in each step.
   Every sample is normalised against the paper, which cancels exposure and the
   colour of the room light. */
const Sampler = (() => {
  const STEP_COLORS = ['#ffffff', '#ff3b6b', '#2f9bff', '#ffd23f', '#3ddc84', '#c77dff', '#ff8c42'];

  function open(root, opts) {
    const steps = [{ label: t('stepWhite'), white: true }, ...opts.steps];
    const radiusPct = opts.radiusPct || 1.5;
    const paperRefl = opts.paperRefl || 0.88;
    let im = null, data = null, W = 0, H = 0, R = 6, cur = 0, zoom = 1;
    const pts = steps.map(() => []);

    root.innerHTML = `
      <div class="sampler">
        ${opts.intro ? `<p class="hint">${opts.intro}</p>` : ''}
        <div class="tip">${t('photoTips')}</div>
        <div class="row gap wrap">
          <label class="btn primary">${t('takePhoto')}<input type="file" accept="image/*" capture="environment" hidden id="sCam"></label>
          <label class="btn">${t('choosePhoto')}<input type="file" accept="image/*" hidden id="sFile"></label>
          <button class="btn ghost" id="sCancel" type="button">${t('cancel')}</button>
        </div>
        <div id="sWork" hidden>
          <div class="step-bar" id="sStep"></div>
          <div class="canvas-wrap" id="sWrap"><canvas id="sCanvas"></canvas></div>
          <div class="row gap wrap tools">
            <button class="btn small" id="zOut" type="button" aria-label="zoom out">−</button>
            <button class="btn small" id="zIn" type="button" aria-label="zoom in">+</button>
            <button class="btn small" id="sUndo" type="button">${t('undo')}</button>
            <span class="sw lg" id="sPrev"></span>
            <span id="sInfo" class="muted"></span>
          </div>
          <p id="sWarn" class="warn" hidden></p>
          <div class="row gap">
            <button class="btn" id="sBack" type="button">${t('prevStep')}</button>
            <button class="btn primary grow" id="sNext" type="button"></button>
          </div>
        </div>
      </div>`;

    const q = s => root.querySelector(s);
    const canvas = q('#sCanvas'), ctx = canvas.getContext('2d');

    q('#sCancel').onclick = () => opts.onCancel && opts.onCancel();
    q('#sCam').onchange = e => e.target.files[0] && load(e.target.files[0]);
    q('#sFile').onchange = e => e.target.files[0] && load(e.target.files[0]);
    q('#zIn').onclick = () => setZoom(zoom * 1.5);
    q('#zOut').onclick = () => setZoom(zoom / 1.5);
    q('#sUndo').onclick = () => { pts[cur].pop(); update(); };
    q('#sBack').onclick = () => { if (cur > 0) { cur--; update(); } };
    q('#sNext').onclick = () => {
      if (!pts[cur].length) return;
      if (cur < steps.length - 1) { cur++; update(); } else finish();
    };

    function load(file) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const max = 2400;
        const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        W = Math.round(img.naturalWidth * s); H = Math.round(img.naturalHeight * s);
        canvas.width = W; canvas.height = H;
        ctx.drawImage(img, 0, 0, W, H);
        data = ctx.getImageData(0, 0, W, H).data;
        im = img;
        R = Math.max(3, Math.round(radiusPct / 100 * Math.min(W, H)));
        pts.forEach(p => p.length = 0); cur = 0;
        q('#sWork').hidden = false;
        setZoom(1);
        update();
        q('#sWork').scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      img.onerror = () => alert(t('errPhoto'));
      img.src = url;
    }

    function setZoom(z) {
      zoom = Math.min(8, Math.max(1, z));
      canvas.style.width = (zoom * 100) + '%';
    }

    canvas.addEventListener('click', e => {
      if (!data) return;
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
      if (steps[cur].single) pts[cur].length = 0;
      pts[cur].push({ x, y });
      update();
    });

    function sampleAt(p) {
      const arr = [];
      let clipped = 0;
      const cx = Math.round(p.x), cy = Math.round(p.y), r2 = R * R;
      for (let dy = -R; dy <= R; dy++) {
        const yy = cy + dy; if (yy < 0 || yy >= H) continue;
        for (let dx = -R; dx <= R; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          const xx = cx + dx; if (xx < 0 || xx >= W) continue;
          const i = (yy * W + xx) * 4;
          if (data[i] >= 250 || data[i + 1] >= 250 || data[i + 2] >= 250) clipped++;
          arr.push([Color.LUT[data[i]], Color.LUT[data[i + 1]], Color.LUT[data[i + 2]]]);
        }
      }
      // trimmed mean: drop the darkest and brightest 10% (pores, hairs, shine)
      arr.sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
      const lo = Math.floor(arr.length * 0.1), hi = Math.max(lo + 1, Math.ceil(arr.length * 0.9));
      return { lin: Color.avg(arr.slice(lo, hi)), clip: clipped / Math.max(1, arr.length) };
    }

    const stepRaw = i => pts[i].length ? Color.avg(pts[i].map(p => sampleAt(p).lin)) : null;
    const correct = (lin, white) => lin.map((v, i) => v * paperRefl / Math.max(white[i], 1e-4));

    function draw() {
      ctx.drawImage(im, 0, 0, W, H);
      const lw = Math.max(2, Math.round(Math.min(W, H) / 400));
      steps.forEach((st, i) => {
        const M = Math.max(R, Math.round(Math.min(W, H) / 28)); // visible marker size
        pts[i].forEach((p, j) => {
          ctx.lineWidth = lw * 2; ctx.strokeStyle = '#000';
          ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, Math.PI * 2); ctx.stroke();
          ctx.beginPath(); ctx.arc(p.x, p.y, M, 0, Math.PI * 2); ctx.stroke();
          ctx.lineWidth = lw; ctx.strokeStyle = STEP_COLORS[i % STEP_COLORS.length];
          ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, Math.PI * 2); ctx.stroke();
          ctx.beginPath(); ctx.arc(p.x, p.y, M, 0, Math.PI * 2); ctx.stroke();
          ctx.font = `bold ${Math.round(M * 0.9)}px sans-serif`;
          ctx.fillStyle = STEP_COLORS[i % STEP_COLORS.length];
          ctx.strokeStyle = '#000'; ctx.lineWidth = lw;
          const label = st.separate ? String(j + 1) : (i === 0 ? 'W' : String(i));
          ctx.strokeText(label, p.x + M + 4, p.y - M * 0.4);
          ctx.fillText(label, p.x + M + 4, p.y - M * 0.4);
        });
      });
    }

    function update() {
      if (!im) return;
      draw();
      const st = steps[cur];
      q('#sStep').innerHTML = `<span class="dot" style="background:${STEP_COLORS[cur % STEP_COLORS.length]}"></span>
        <b>${t('step')} ${cur + 1}/${steps.length}</b><span class="grow">${st.label}</span>`;
      q('#sNext').textContent = cur === steps.length - 1 ? t('done') : t('nextStep');
      q('#sNext').disabled = !pts[cur].length;
      q('#sBack').disabled = cur === 0;
      const warns = [];
      let prev = null;
      const white = stepRaw(0);
      if (white) {
        const mx = Math.max(...white), mn = Math.min(...white);
        if (pts[0].some(p => sampleAt(p).clip > 0.2) || mx > 0.97) warns.push(t('warnWhiteClip'));
        else if (mx < 0.08) warns.push(t('warnWhiteDark'));
        if (mn / Math.max(mx, 1e-4) < 0.45) warns.push(t('warnWhiteTint'));
      }
      if (cur === 0) prev = white;
      else if (pts[cur].length && white) {
        const raws = pts[cur].map(sampleAt);
        if (raws.some(r => r.clip > 0.2)) warns.push(t('warnShine'));
        prev = correct(st.separate ? raws[raws.length - 1].lin : Color.avg(raws.map(r => r.lin)), white);
        if (Math.max(...prev) > paperRefl * 1.02) warns.push(t('warnBrighterThanPaper'));
      }
      q('#sPrev').style.background = prev ? Color.linToHex(prev) : 'transparent';
      q('#sInfo').textContent = pts[cur].length ? `${pts[cur].length} ${t(st.separate ? 'tapsSeparate' : 'tapsAveraged')}` : t('tapPhoto');
      q('#sWarn').hidden = !warns.length;
      q('#sWarn').innerHTML = warns.join('<br>');
    }

    function finish() {
      const white = stepRaw(0);
      const results = steps.slice(1).map((st, i) => st.separate
        ? pts[i + 1].map(p => correct(sampleAt(p).lin, white))
        : correct(stepRaw(i + 1), white));
      // small preview image with markers, kept with the record
      const s = Math.min(1, 900 / Math.max(W, H));
      const c2 = document.createElement('canvas');
      c2.width = Math.round(W * s); c2.height = Math.round(H * s);
      c2.getContext('2d').drawImage(canvas, 0, 0, c2.width, c2.height);
      const thumb = c2.toDataURL('image/jpeg', 0.8);
      opts.onDone({ results, thumb, whiteLin: white });
    }
  }

  return { open };
})();
