import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';

test('upgrading an existing v2 library retains recordings, text and summaries as uncategorized lectures',async()=>{
  const audio=new Int16Array([21,-4000,32700]).buffer;
  await new Promise((resolve,reject)=>{
    const req=indexedDB.open('lecture-translator',2);
    req.onupgradeneeded=()=>{
      const db=req.result;db.createObjectStore('sessions',{keyPath:'id'});
      for(const name of ['chunks','summaries'])db.createObjectStore(name,{keyPath:'id'}).createIndex('session','session');
    };
    req.onsuccess=()=>{
      const legacy=req.result,tx=legacy.transaction(['sessions','chunks','summaries'],'readwrite');
      tx.objectStore('sessions').put({id:'old',title:'过去的课堂',created:1,duration:1});
      const c={id:'old:0',session:'old',sequence:0,original:'旧录音 Good morning',zh:'早上好',en:'Good morning',status:'done'};
      tx.objectStore('chunks').put({...c,audio});tx.objectStore('summaries').put(c);
      tx.oncomplete=()=>{legacy.close();resolve();};tx.onerror=()=>reject(tx.error);
    };req.onerror=()=>reject(req.error);
  });
  const db=await import('../web/db.mjs');
  assert.equal((await db.projects()).length,0);
  assert.equal((await db.findSessions('',{projectId:''}))[0].title,'过去的课堂');
  assert.equal((await db.findSessions('GOOD MORNING'))[0].id,'old');
  assert.equal((await db.chunks('old'))[0].audio,undefined);
  assert.deepEqual(new Int16Array((await db.getChunk('old:0')).audio),new Int16Array(audio));
});
