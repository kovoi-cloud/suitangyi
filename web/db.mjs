const ready = new Promise((resolve, reject) => {
  const req = indexedDB.open('lecture-translator', 3);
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
    if (event.oldVersion < 3) req.result.createObjectStore('projects', {keyPath:'id'});
  };
  req.onsuccess = () => {req.result.onversionchange = () => req.result.close(); resolve(req.result);};
  req.onerror = () => reject(req.error);
  req.onblocked = () => reject(new Error('请关闭其他已打开的半拍页面，再重新打开，以完成记录升级。无需清除网站数据。'));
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
export const projects = () => transaction('projects', 'readonly', st => st.getAll());
export async function saveProject(project) {
  const name = String(project.name || '').trim();
  if (!project.id || !name || name.length > 60) throw new Error('项目名称需为 1–60 个字符');
  await transaction('projects', 'readwrite', st => st.put({...project,name}));
}
// Removing a project only changes organization. It never touches audio or transcripts.
export async function removeProject(id) {
  const database = await ready;
  await new Promise((resolve,reject) => {
    const tx=database.transaction(['projects','sessions'],'readwrite');
    tx.objectStore('projects').delete(id);
    const req=tx.objectStore('sessions').openCursor();
    req.onsuccess=()=>{const cursor=req.result;if(cursor){if(cursor.value.projectId===id)cursor.update({...cursor.value,projectId:null});cursor.continue();}};
    tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error || new Error('项目更新失败'));
  });
}
const normalized = value => String(value || '').normalize('NFKC').toLocaleLowerCase();
// Full-text search visits metadata only, not the PCM store, even for long lectures.
export async function findSessions(query='', {projectId='all'}={}) {
  const needle=normalized(query.trim());
  const [all, folders]=await Promise.all([sessions(),projects()]);
  const names=new Map(folders.map(p=>[p.id,p.name]));
  const candidates=all.filter(s=>projectId==='all' || (s.projectId || '')===projectId).sort((a,b)=>b.created-a.created);
  if (!needle) return candidates;
  const eligible=new Set(candidates.map(s=>s.id)), matches=new Map();
  for (const s of candidates) if(normalized(s.title+' '+(names.get(s.projectId)||'未分类')).includes(needle)) matches.set(s.id,'');
  const database=await ready;
  await new Promise((resolve,reject)=>{
    const tx=database.transaction('summaries','readonly'); const req=tx.objectStore('summaries').openCursor();
    req.onsuccess=()=>{const cursor=req.result;if(!cursor)return;const c=cursor.value;
      if(eligible.has(c.session) && !matches.has(c.session)) {
        const text=[c.original,c.zh,c.en].filter(Boolean).join(' · ');const at=normalized(text).indexOf(needle);
        if(at>=0)matches.set(c.session,text.slice(Math.max(0,at-20),at+80));
      }cursor.continue();};
    tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);
  });
  return candidates.filter(s=>matches.has(s.id)).map(s=>({...s,matchText:matches.get(s.id)}));
}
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
