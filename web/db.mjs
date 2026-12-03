const ready = new Promise((resolve, reject) => {
  const req = indexedDB.open('lecture-translator', 2);
  req.onupgradeneeded = event => {
    if (event.oldVersion < 1) {
      req.result.createObjectStore('sessions', {keyPath: 'id'});
      const chunks = req.result.createObjectStore('chunks', {keyPath: 'id'});
      chunks.createIndex('session', 'session');
    }
    if (event.oldVersion < 2) {
      const summaries = req.result.createObjectStore('summaries', {keyPath: 'id'});
      summaries.createIndex('session', 'session');
      const cursor = req.transaction.objectStore('chunks').openCursor();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (c) { const {audio, ...meta} = c.value; summaries.put(meta); c.continue(); }
      };
    }
  };
  req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
});
async function transaction(store, mode, fn) {
  const db = await ready;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode); const request = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('本机存储失败'));
  });
}
export const saveSession = s => transaction('sessions', 'readwrite', st => st.put(s));
export const sessions = () => transaction('sessions', 'readonly', st => st.getAll());
export async function saveChunk(c) {
  const database = await ready;
  await new Promise((resolve, reject) => {
    const tx = database.transaction(['chunks','summaries'],'readwrite');
    const {audio, ...meta} = c;
    tx.objectStore('chunks').put(c); tx.objectStore('summaries').put(meta);
    tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error || new Error('录音保存失败'));
  });
}
export const getChunk = id => transaction('chunks', 'readonly', st => st.get(id));
// Lists never clone an entire lecture's audio into RAM. Load only the active audio chunk.
export const chunks = session => transaction('summaries', 'readonly', st => st.index('session').getAll(session));
export async function removeSession(id) {
  const db = await ready;
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['sessions', 'chunks', 'summaries'], 'readwrite');
    tx.objectStore('sessions').delete(id);
    for (const name of ['chunks','summaries']) {
      const req = tx.objectStore(name).index('session').openCursor(IDBKeyRange.only(id));
      req.onsuccess = () => { const c = req.result; if (c) {c.delete(); c.continue();} };
    }
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
}
