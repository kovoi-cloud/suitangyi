import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadResources} from '../web/downloads.mjs';
const baseURL='https://example.com/translator/';
function cacheStore() {
  const saved=new Map();
  return {saved, async match(url){return saved.get(url)?.clone();}, async delete(url){return saved.delete(url);},
    async put(url,response){const bytes=await response.arrayBuffer();saved.set(url,new Response(bytes,{headers:response.headers}));}};
}
function file(cache,name,size=4){return {path:`./models/${name}`,url:`https://origin.invalid/${name}`,size,cache};}
const options={baseURL,stallMs:1000};
function stored(cache,entry){cache.saved.set(new URL(entry.path,baseURL).href,new Response(new Uint8Array(entry.size),{headers:{'X-Offline-Size':String(entry.size)}}));}

test('skip already complete downloads, preserve their keys and limit simultaneous transfers to two',async()=>{
  const cache=cacheStore(), entries=['old','one','two','three'].map(n=>file(cache,n));stored(cache,entries[0]);
  let inFlight=0,max=0;const calls=[],states=[];
  await downloadResources(entries,{...options,onProgress:s=>states.push(s),fetcher:async(url,{headers})=>{
    calls.push(url);assert.equal(headers['X-Offline-Install'],'yes');inFlight++;max=Math.max(max,inFlight);
    return new Response(new ReadableStream({start(c){setTimeout(()=>{c.enqueue(new Uint8Array(4));c.close();inFlight--;},10);}}));
  }});
  assert.equal(calls.length,3);assert.equal(max,2);assert.equal(cache.saved.size,4);
  assert.equal(states.at(-1).received,16);assert.equal(states.at(-1).completed,4);
  assert.equal(states[0].received,4);assert.ok(states.at(-1).bytesPerSecond>=0);
});
test('an unavailable site mirror falls back to the pinned original and keeps the same cache URL',async()=>{
  const cache=cacheStore(),entry=file(cache,'model');const urls=[];
  await downloadResources([entry],{...options,fetcher:async(url)=>{urls.push(url);return url.includes('origin.invalid')?new Response(new Uint8Array(4)):new Response('missing',{status:404});}});
  assert.deepEqual(urls,[new URL(entry.path,baseURL).href,entry.url]);
  assert.ok(await cache.match(new URL(entry.path,baseURL).href));
});
test('short files are rejected and do not remove unrelated completed downloads',async()=>{
  const cache=cacheStore(),old=file(cache,'old'),bad=file(cache,'bad');stored(cache,old);
  await assert.rejects(downloadResources([old,bad],{...options,fetcher:async()=>new Response(new Uint8Array(3))}),/下载失败/);
  assert.equal(cache.saved.size,1);assert.ok(await cache.match(new URL(old.path,baseURL).href));
});
test('stopping a transfer leaves complete files intact and clears incomplete files',async()=>{
  const cache=cacheStore(),old=file(cache,'old'),next=file(cache,'next'),stop=new AbortController();stored(cache,old);
  const task=downloadResources([old,next],{...options,signal:stop.signal,fetcher:async(url,{signal})=>new Response(new ReadableStream({start(c){
    signal.addEventListener('abort',()=>c.error(new DOMException('aborted','AbortError')),{once:true});
    setTimeout(()=>stop.abort(),10);
  }}))});
  await assert.rejects(task,e=>e.name==='AbortError');assert.equal(cache.saved.size,1);
});
test('a stalled connection times out rather than hanging forever',async()=>{
  const cache=cacheStore();
  await assert.rejects(downloadResources([file(cache,'stalled')],{...options,stallMs:10,fetcher:async(url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true});
  })}),/长时间没有数据/);
  assert.equal(cache.saved.size,0);
});
