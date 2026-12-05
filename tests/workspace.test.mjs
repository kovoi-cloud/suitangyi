import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {parseHTML} from 'linkedom';
import * as db from '../web/db.mjs';

const waitFor=async fn=>{const until=Date.now()+2500;while(!fn()){if(Date.now()>until)throw Error('Expected UI state not reached');await new Promise(resolve=>setTimeout(resolve,5));}};

test('workspace connects, records, searches and organizes a lecture through its UI without losing PCM',async()=>{
  const html=await fs.readFile(new URL('../web/index.html',import.meta.url),'utf8');
  const {document,window}=parseHTML(html);const $=id=>document.getElementById(id);
  globalThis.document=document;globalThis.window=window;
  // Linkedom parses DOM; these browser-only primitives are controlled test doubles.
  Object.defineProperty(document,'activeElement',{value:document.body,writable:true});
  window.HTMLElement.prototype.focus=function(){document.activeElement=this;};
  window.HTMLElement.prototype.showModal=function(){this.setAttribute('open','');};
  window.HTMLElement.prototype.close=function(){this.removeAttribute('open');};
  Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return [...this.options].find(o=>o.hasAttribute('selected'))?.value || this.options[0]?.value || '';},set(value){for(const o of this.options)o.toggleAttribute('selected',o.value===value);}});
  globalThis.Option=function(text,value){const o=document.createElement('option');o.textContent=text;o.value=value;return o;};
  window.matchMedia=query=>({matches:query.includes('900px'),addEventListener(){}});
  const preferences=new Map([['lecture-cloud-url','https://gateway.example']]);
  globalThis.localStorage={getItem:key=>preferences.get(key)||null,setItem:(key,value)=>preferences.set(key,value)};
  globalThis.isSecureContext=true;globalThis.location={href:'https://example.com/translator/'};
  const track={stop(){}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true,serviceWorker:{register:async()=>{},ready:Promise.resolve(),controller:{}},storage:{estimate:async()=>({})},mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}}});
  window.WebAssembly=WebAssembly;
  const node=()=>({connect(){},disconnect(){}});
  globalThis.AudioContext=class{constructor(){this.sampleRate=16000;this.state='running';this.audioWorklet={addModule:async()=>{}};}async resume(){}async close(){}createMediaStreamSource(){return node();}createGain(){return {...node(),gain:{value:0}};}};
  let capture;
  globalThis.AudioWorkletNode=window.AudioWorkletNode=class{constructor(){capture=this;this.port={postMessage:()=>this.port.onmessage({data:'flushed'})};}connect(){}disconnect(){}};
  globalThis.caches={open:async()=>({match:async()=>undefined})};
  globalThis.confirm=()=>true;
  let transcriptions=0,translations=0,checkBehavior='success';
  globalThis.fetch=async(url,options)=>{
    if(String(url).startsWith('./'))return Response.json(JSON.parse(await fs.readFile(new URL('../web/'+String(url).slice(2),import.meta.url))));
    assert.equal(options.headers.Authorization,'Bearer test-personal-code-1234');
    if(url.endsWith('/check')) {
      if(checkBehavior==='abort')throw new DOMException('Fetch is aborted','AbortError');
      if(checkBehavior==='stall')return new Promise(()=>{});
      return Response.json({ready:true,directTranslation:true});
    }
    if(url.endsWith('/transcribe')){transcriptions++;return Response.json({original:'你好，Good morning. We study robotics.',timing:{modelMs:1}});}
    if(url.endsWith('/translate')){translations++;return Response.json({zh:'你好，早上好。我们学习机器人。',en:'Hello, good morning. We study robotics.',timing:{modelMs:1}});}
    throw Error('Unexpected URL');
  };
  await import('../web/app.mjs');
  await waitFor(()=>$('storage-state').textContent.includes('115 MB'));
  assert.equal($('welcome').hidden,false);assert.equal($('start').disabled,true);
  $('sidebar-toggle').onclick();assert.equal($('sidebar-backdrop').hidden,false);assert.equal($('workspace').inert,true);
  $('open-settings').onclick();assert.equal($('settings-dialog').hasAttribute('open'),true);assert.equal($('workspace').inert,false);
  $('cloud-code').value='test-personal-code-1234';$('cloud-consent').checked=true;
  $('cloud-code').dispatchEvent(new window.Event('input'));await $('cloud-check').onclick();
  assert.match($('cloud-status').textContent,/提速版/);
  checkBehavior='abort';await $('cloud-check').onclick();
  assert.match($('cloud-status').textContent,/连接被浏览器中断/);assert.equal($('cloud-check').disabled,false);
  checkBehavior='stall';const pendingCheck=$('cloud-check').onclick();
  assert.equal($('cloud-check').disabled,true);assert.equal($('cloud-cancel').hidden,false);
  $('cloud-cancel').onclick();await pendingCheck;
  assert.match($('cloud-status').textContent,/已取消/);assert.equal($('cloud-check').disabled,false);assert.equal($('cloud-cancel').hidden,true);
  checkBehavior='success';await $('cloud-check').onclick();
  $('close-settings').onclick();
  $('new-project').onclick();$('editor-name').value='Robotics';$('editor-form').dispatchEvent(new window.Event('submit',{cancelable:true}));
  await waitFor(()=>$('project-list').textContent.includes('Robotics'));
  $('title').value='第一讲 · 机器人';await $('start').onclick();
  assert.equal($('stop').hidden,false);assert.equal($('new-session').disabled,true);
  const samples=Float32Array.from({length:160000},(_,i)=>0.1*Math.sin(i*0.1));capture.port.onmessage({data:samples});
  await waitFor(()=>$('session-info').textContent.includes('1/1'));
  await $('stop').onclick();
  assert.equal(transcriptions,1,$('error').textContent+' | '+$('transcript').textContent);assert.equal(translations,1);
  assert.match($('transcript').textContent,/We study robotics/);assert.match($('transcript').textContent,/双语翻译/);
  const record=(await db.sessions())[0];assert.ok(record.projectId);assert.equal(record.title,'第一讲 · 机器人');
  const initialAudio=(await db.getChunk(record.id+':0000000')).audio;
  assert.equal(initialAudio.byteLength,320000);
  $('library-search').value='早上好';$('library-search').dispatchEvent(new window.Event('input'));
  await waitFor(()=>$('history-heading').textContent==='搜索结果 · 1');
  assert.match($('history-list').textContent,/第一讲/);
  $('rename-session').onclick();$('editor-name').value='Introduction to Robotics';$('editor-form').dispatchEvent(new window.Event('submit',{cancelable:true}));
  await waitFor(()=>$('session-title').textContent==='Introduction to Robotics');
  $('session-project').value='';await $('session-project').onchange();
  assert.equal((await db.sessions())[0].projectId,null);
  assert.deepEqual(new Uint8Array((await db.getChunk(record.id+':0000000')).audio),new Uint8Array(initialAudio));
  $('new-session').onclick();assert.equal($('welcome').hidden,false);assert.equal($('notes-panel').hidden,true);
  assert.equal($('error').hidden,true,$('error').textContent);
});
