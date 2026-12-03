// Explicit installation only. Inference uses the service worker's local cache.
export async function downloadResources(entries, {baseURL, source = 'site', signal, onProgress = () => {},
  fetcher = fetch, concurrency = 2, stallMs = 45000, now = () => performance.now()} = {}) {
  const totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
  let completed = 0, cachedBytes = 0, networkBytes = 0, cursor = 0, failure;
  const active = new Map(), pending = [];
  const group = new AbortController();
  const cancel = () => group.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, {once: true});
  const begin = now();
  const emit = () => onProgress({totalBytes, completed, total: entries.length,
    received: cachedBytes + [...active.values()].reduce((n, e) => n + e.loaded, 0),
    bytesPerSecond: networkBytes / Math.max(1, (now() - begin) / 1000), active: [...active.values()]});
  const checkCancelled = () => {if (group.signal.aborted) throw new DOMException('下载已停止', 'AbortError');};

  async function attempt(entry, index, route) {
    checkCancelled();
    const local = new URL(entry.path, baseURL).href;
    const controller = new AbortController();
    let timer, loaded = 0, stalled = false;
    const abort = () => controller.abort();
    group.signal.addEventListener('abort', abort, {once: true});
    const arm = () => {clearTimeout(timer); timer = setTimeout(() => {stalled = true; controller.abort();}, stallMs);};
    active.set(index, {index: index + 1, name: entry.path.split('/').at(-1), size: entry.size, loaded, route});
    emit(); arm();
    try {
      const fromSite = route === 'site';
      const response = await fetcher(fromSite ? local : entry.url, {cache: 'no-store', signal: controller.signal,
        headers: fromSite ? {'X-Offline-Install': 'yes'} : {}});
      if (!response.ok || !response.body) throw new Error(`下载来源返回 ${response.status}`);
      const progress = new TransformStream({transform(chunk, sink) {
        arm(); loaded += chunk.byteLength; networkBytes += chunk.byteLength;
        if (loaded > entry.size) throw new Error('下载文件大小不符');
        active.get(index).loaded = loaded; emit(); sink.enqueue(chunk);
      }, flush() {if (loaded !== entry.size) throw new Error('文件下载不完整');}});
      const headers = new Headers(response.headers); headers.set('X-Offline-Size', String(entry.size));
      await entry.cache.put(local, new Response(response.body.pipeThrough(progress), {status: 200, headers}));
      if (loaded !== entry.size) throw new Error('文件下载不完整');
    } catch (error) {
      await entry.cache.delete(local);
      if (stalled) throw new Error('下载连接长时间没有数据');
      throw error;
    } finally {
      clearTimeout(timer); controller.abort(); group.signal.removeEventListener('abort', abort);
    }
  }
  async function download(entry, index) {
    const routes = entry.url ? (source === 'origin' ? ['origin', 'site'] : ['site', 'origin']) : ['site'];
    let last;
    for (const route of routes) {
      try {
        await attempt(entry, index, route);
        cachedBytes += entry.size; completed++; active.delete(index); emit(); return;
      } catch (error) {last = error; checkCancelled();}
    }
    throw new Error(`${entry.path.split('/').at(-1)} 下载失败：${last.message}。已完成的文件会保留，可稍后重试或切换来源。`);
  }
  try {
    for (let index = 0; index < entries.length; index++) {
      checkCancelled();
      const entry = entries[index], cached = await entry.cache.match(new URL(entry.path, baseURL).href);
      if (cached?.ok && Number(cached.headers.get('X-Offline-Size')) === entry.size) {cachedBytes += entry.size; completed++;}
      else pending.push({entry, index});
    }
    emit();
    async function next() {
      while (!group.signal.aborted && cursor < pending.length) {
        const {entry, index} = pending[cursor++];
        try {await download(entry, index);}
        catch (error) {failure ??= error; group.abort(); throw error;}
      }
    }
    await Promise.allSettled(Array.from({length: Math.min(concurrency, pending.length)}, next));
    if (failure) throw failure;
    checkCancelled();
    return {completed, totalBytes};
  } finally {signal?.removeEventListener('abort', cancel);}
}
