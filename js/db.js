'use strict';
/* Tiny IndexedDB wrapper. Everything stays on this device. */
const DB = (() => {
  const STORES = ['patients', 'samples', 'paints', 'materials', 'mixes', 'kv'];
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('eye-palate', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        STORES.forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }

  async function run(store, mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const tx = d.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req ? req.result : undefined);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error);
    });
  }

  const all = s => run(s, 'readonly', st => st.getAll());
  const get = (s, id) => run(s, 'readonly', st => st.get(id));
  const put = (s, obj) => run(s, 'readwrite', st => st.put(obj));
  const del = (s, id) => run(s, 'readwrite', st => st.delete(id));
  const clear = s => run(s, 'readwrite', st => st.clear());
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  async function exportAll() {
    const out = { app: 'eye-palate', version: 1, exported: new Date().toISOString() };
    for (const s of STORES) out[s] = await all(s);
    return out;
  }

  async function importAll(data) {
    if (!data || data.app !== 'eye-palate') throw new Error('Not an Eye Palette backup file');
    for (const s of STORES) {
      if (!Array.isArray(data[s])) continue;
      await clear(s);
      for (const o of data[s]) await put(s, o);
    }
  }

  async function wipe() { for (const s of STORES) await clear(s); }

  return { all, get, put, del, uid, exportAll, importAll, wipe };
})();
