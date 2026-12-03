import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as db from '../web/db.mjs';

test('lecture metadata is separate from audio; retry updates preserve PCM and deletion removes both',async()=>{
  const session={id:'test-lecture',title:'中英课堂',created:1,duration:1};
  const bytes=new Int16Array([-32000,123,32700]).buffer;
  const chunk={id:'test-lecture:0000000',session:session.id,sequence:0,start:0,duration:1,audio:bytes,status:'pending',original:null};
  await db.saveSession(session);await db.saveChunk(chunk);
  const summary=(await db.chunks(session.id))[0];
  assert.equal(summary.status,'pending');assert.equal(summary.audio,undefined);
  let loaded=await db.getChunk(chunk.id);
  assert.deepEqual(new Int16Array(loaded.audio),new Int16Array(bytes));
  loaded.original='今天讲 neural networks';loaded.status='failed';await db.saveChunk(loaded);
  loaded=await db.getChunk(chunk.id);loaded.status='transcribed';await db.saveChunk(loaded);
  assert.equal((await db.chunks(session.id))[0].original,'今天讲 neural networks');
  assert.equal((await db.chunks(session.id))[0].status,'transcribed');
  assert.deepEqual(new Int16Array((await db.getChunk(chunk.id)).audio),new Int16Array(bytes));
  assert.equal((await db.sessions()).length,1);
  await db.removeSession(session.id);
  assert.equal((await db.sessions()).length,0);assert.equal((await db.chunks(session.id)).length,0);
  assert.equal(await db.getChunk(chunk.id),undefined);
});
