'use strict';
/* Username / password lock for this device.
   The password is never stored: only a salted PBKDF2-SHA256 hash is kept on the device. */
const Auth = (() => {
  const enc = new TextEncoder();
  const ITER = 210000;
  const SKEY = 'ep-session';
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function derive(password, salt, iterations) {
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
  }
  const record = () => DB.get('kv', 'auth');

  async function create(username, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(password, salt, ITER);
    const old = await record();
    await DB.put('kv', { id: 'auth', username: username.trim(), salt: b64(salt), hash, iterations: ITER, created: (old && old.created) || Date.now(), updated: Date.now() });
  }

  async function verify(username, password) {
    const r = await record();
    if (!r) return false;
    const h = await derive(password, unb64(r.salt), r.iterations);
    return r.username.toLowerCase() === username.trim().toLowerCase() && h === r.hash;
  }

  function startSession(remember) {
    try {
      sessionStorage.setItem(SKEY, '1');
      if (remember) localStorage.setItem(SKEY, String(Date.now() + 30 * 864e5));
      else localStorage.removeItem(SKEY);
    } catch { /* storage unavailable */ }
  }
  function hasSession() {
    try { return !!sessionStorage.getItem(SKEY) || +localStorage.getItem(SKEY) > Date.now(); } catch { return false; }
  }
  const remembered = () => { try { return +localStorage.getItem(SKEY) > Date.now(); } catch { return false; } };
  function signOut() {
    try { sessionStorage.removeItem(SKEY); localStorage.removeItem(SKEY); } catch { /* ignore */ }
    location.reload();
  }

  // Shows the sign-in (or first-time setup) screen until the user gets in.
  async function gate(onLang) {
    const lock = document.getElementById('lock');
    if (!window.isSecureContext || !window.crypto || !crypto.subtle) {
      document.body.classList.add('locked');
      lock.hidden = false;
      lock.innerHTML = `<div class="lock-card"><h1>Eye Palette</h1><p class="warn">${t('needsHttps')}</p></div>`;
      return new Promise(() => {});
    }
    const rec = await record();
    if (rec && hasSession()) return;
    document.body.classList.add('locked');
    lock.hidden = false;
    return new Promise(resolve => {
      const done = remember => {
        startSession(remember);
        lock.hidden = true; lock.innerHTML = '';
        document.body.classList.remove('locked');
        resolve();
      };
      const head = `<img src="icons/icon.svg" alt="" class="lock-logo"><h1>Eye Palette</h1>
        <button type="button" class="btn small ghost lock-lang" id="lkLang">${LANG === 'ar' ? 'English' : 'العربية'}</button>`;
      const bindLang = () => { document.getElementById('lkLang').onclick = async () => { await onLang(); render(); }; };

      function render(mode) {
        if (!mode) mode = rec ? 'login' : 'setup';
        if (mode === 'setup') {
          lock.innerHTML = `<form class="lock-card form" id="lkF" autocomplete="on">${head}
            <h2>${t('createAccount')}</h2><p class="hint">${t('createAccountHint')}</p>
            <label>${t('username')}<input name="u" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>
            <label>${t('password')}<input name="p" type="password" required minlength="6" autocomplete="new-password"></label>
            <label>${t('confirmPassword')}<input name="p2" type="password" required minlength="6" autocomplete="new-password"></label>
            <p class="warn" id="lkErr" hidden></p>
            <button class="btn primary" type="submit">${t('createAccountBtn')}</button></form>`;
          bindLang();
          document.getElementById('lkF').onsubmit = async e => {
            e.preventDefault();
            const f = e.target, err = document.getElementById('lkErr');
            const u = f.u.value.trim(), p = f.p.value;
            err.hidden = true;
            if (u.length < 3) { err.textContent = t('errUsername'); err.hidden = false; return; }
            if (p.length < 6) { err.textContent = t('errPasswordShort'); err.hidden = false; return; }
            if (p !== f.p2.value) { err.textContent = t('errPasswordMatch'); err.hidden = false; return; }
            f.querySelector('button[type=submit]').disabled = true;
            await create(u, p);
            done(false);
          };
        } else if (mode === 'login') {
          lock.innerHTML = `<form class="lock-card form" id="lkF" autocomplete="on">${head}
            <h2>${t('signIn')}</h2>
            <label>${t('username')}<input name="u" required autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(rec.username)}"></label>
            <label>${t('password')}<input name="p" type="password" required autocomplete="current-password"></label>
            <label class="check"><input type="checkbox" name="r"> ${t('keepSignedIn')}</label>
            <p class="warn" id="lkErr" hidden></p>
            <button class="btn primary" type="submit">${t('signInBtn')}</button>
            <button class="btn ghost small" type="button" id="lkForgot">${t('forgotPassword')}</button></form>`;
          bindLang();
          const f = document.getElementById('lkF');
          setTimeout(() => f.p.focus(), 50);
          f.onsubmit = async e => {
            e.preventDefault();
            const btn = f.querySelector('button[type=submit]');
            btn.disabled = true;
            const ok = await verify(f.u.value, f.p.value);
            btn.disabled = false;
            if (ok) return done(f.r.checked);
            const err = document.getElementById('lkErr');
            err.textContent = t('errLogin'); err.hidden = false;
            f.p.value = ''; f.p.focus();
          };
          document.getElementById('lkForgot').onclick = () => render('forgot');
        } else {
          lock.innerHTML = `<form class="lock-card form" id="lkF">${head}
            <h2>${t('forgotPassword')}</h2><p class="warn">${t('forgotHint')}</p>
            <label>${t('typeErase')}<input name="c" autocomplete="off" autocapitalize="characters"></label>
            <button class="btn danger" type="submit">${t('eraseAndStart')}</button>
            <button class="btn ghost small" type="button" id="lkBack">${t('backToSignIn')}</button></form>`;
          bindLang();
          document.getElementById('lkBack').onclick = () => render('login');
          document.getElementById('lkF').onsubmit = async e => {
            e.preventDefault();
            if (e.target.c.value.trim().toUpperCase() !== 'ERASE') return;
            await DB.wipe();
            signOut();
          };
        }
      }
      render();
    });
  }

  // Locks the app after a period without touches or key presses (not when "keep me signed in" is on).
  let timer = null;
  function autoLock(minutes) {
    clearTimeout(timer);
    if (!minutes || remembered()) return;
    const reset = () => { clearTimeout(timer); timer = setTimeout(signOut, minutes * 60000); };
    if (!autoLock.bound) {
      ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(ev => window.addEventListener(ev, () => autoLock.reset && autoLock.reset(), { passive: true }));
      autoLock.bound = true;
    }
    autoLock.reset = reset;
    reset();
  }

  async function changePassword(current, next) {
    const r = await record();
    if (!r || !(await verify(r.username, current))) return 'errCurrentPassword';
    if (next.length < 6) return 'errPasswordShort';
    await create(r.username, next);
    return null;
  }

  const username = async () => { const r = await record(); return r ? r.username : ''; };

  return { gate, signOut, autoLock, changePassword, username };
})();
