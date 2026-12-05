import * as db from './db.mjs';
import {SAMPLE_RATE, CHUNK_SECONDS, Downsampler, pcm16, floats, wavHeader, clock, trimOverlap} from './core.mjs';
import {LocalInference} from './inference-client.mjs';
import {downloadResources} from './downloads.mjs';
import {CloudInference, gatewayURL} from './cloud-client.mjs';
import {prepareSpeech} from './audio-preprocess.mjs';
import {WorkspaceLibrary} from './workspace-library.mjs';

const $ = id => document.getElementById(id);
const SHELL = 'lecture-v13-shell', MODELS = 'lecture-v1-models';
let resources, runtime, offlineReady = false, modelBusy = false;
let downloadController;
let current = null, recording = false, starting = false, stopping = false, processing = false, view = 'all';
let stream, context, capture, source, mute, resampler, wakeLock;
let pending = new Float32Array(SAMPLE_RATE * CHUNK_SECONDS), offset = 0, writtenSamples = 0, sequence = 0;
let writes = Promise.resolve(), unsaved = [], flushResolver, queueRequested = false;
let playbackURL, activeAudio, totalProcessingSeconds = 0, totalProcessedAudio = 0;
let library, cloudVerified = false;
let connectionCheck;
const localInference = new LocalInference({onProgress: state => { $('inference-state').textContent = state.text; }});

function error(message) { $('error').hidden = false; $('error').textContent = message; }
function clearError() { $('error').hidden = true; }
function fail(e) { error(e.message || String(e)); }
function cloudSelected() { return $('engine').value === 'cloud'; }
function cloudClient() {
  if (!$('cloud-consent').checked) throw new Error('联网处理前请勾选录音与文字上传说明');
  if (!navigator.onLine) throw new Error('当前没有网络，原声保留，请联网后重试');
  return new CloudInference({url:$('cloud-url').value, accessCode:$('cloud-code').value});
}
function cloudConfigured() {
  if (!$('cloud-consent').checked) return false;
  try { new CloudInference({url:$('cloud-url').value, accessCode:$('cloud-code').value}); return true; } catch { return false; }
}
function selectedReady() { return cloudSelected() ? cloudConfigured() : offlineReady; }
function sessionReady() { return current?.engine === 'cloud' ? cloudConfigured() : offlineReady; }
function engineDisplay() {
  $('cloud-settings').hidden = !cloudSelected();
  $('setup-panel').hidden = cloudSelected();
  $('offline-options').hidden = cloudSelected();
  $('queue-state').textContent = cloudSelected() ? '联网模式：配置服务后可录音，无需下载模型' : (offlineReady ? '离线资源已就绪' : '等待离线资源就绪');
  controls();
}
function controls() {
  $('start').disabled = !selectedReady() || starting || recording || stopping || processing || modelBusy || unsaved.length > 0;
  $('stop').disabled = !recording || stopping;
  $('prepare').disabled = !resources || starting || recording || stopping || processing || modelBusy;
  $('benchmark').disabled = !offlineReady || starting || recording || stopping || processing || modelBusy;
  $('download-source').disabled = starting || recording || stopping || processing || modelBusy;
  $('cancel-download').hidden = !downloadController;
  library?.setLocked(starting || recording || stopping || processing || modelBusy || unsaved.length > 0);
  $('title').disabled = starting || recording || stopping;
  $('mode').disabled = starting || recording || stopping;
  for (const id of ['speech-language', 'execution']) $(id).disabled = starting || recording || stopping || processing || modelBusy;
  for (const id of ['export-text', 'export-audio']) $(id).disabled = !current || recording || stopping;
  for (const id of ['delete', 'retry', 'retranscribe']) $(id).disabled = !current || starting || recording || stopping || processing || modelBusy || unsaved.length > 0;
  $('retry').disabled ||= !sessionReady();
  $('retranscribe').disabled ||= !selectedReady();
  for (const id of ['engine', 'cloud-url', 'cloud-code', 'cloud-consent', 'cloud-check']) $(id).disabled = starting || recording || stopping || processing || modelBusy;
  $('start').hidden = recording || stopping; $('stop').hidden = !recording && !stopping;
  $('connection-label').textContent = cloudSelected() ? (cloudVerified ? '联网 · 已连接' : '联网 · 设置连接') : (offlineReady ? '离线 · 已就绪' : '离线 · 待准备');
  $('connection-settings').classList.toggle('ready', cloudSelected() ? cloudVerified : offlineReady);
}

async function startServiceWorker() {
  if (!isSecureContext) throw new Error('手机录音需要 HTTPS 安全网址。不能在手机上通过普通 HTTP 或直接打开 HTML 使用。');
  if (!navigator.serviceWorker || !window.AudioWorkletNode || !window.WebAssembly) throw new Error('当前浏览器不支持离线录音，请更新 iOS / iPadOS 并使用 Safari。');
  await navigator.serviceWorker.register('./sw.js', {scope: './'});
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, {once: true}));
}

async function checked(cache, entry) {
  const response = await cache.match(new URL(entry.path, location.href));
  if (!response?.ok) return false;
  return !entry.size || Number(response.headers.get('X-Offline-Size')) === entry.size;
}
async function checkResources() {
  const shell = await caches.open(SHELL), models = await caches.open(MODELS);
  const all = [...runtime.files.map(e => ({...e, cache: shell})), ...resources.files.map(e => ({...e, cache: models}))];
  for (const entry of all) if (!await checked(entry.cache, entry)) return false;
  return true;
}
async function prepare() {
  clearError(); modelBusy = true; downloadController = new AbortController(); controls();
  $('download-progress').hidden = false;
  try {
    if (!navigator.onLine) throw new Error('首次准备需要 Wi-Fi，请联网后点击下载。');
    if (navigator.connection?.type === 'cellular') throw new Error('检测到蜂窝网络，请切换到 Wi-Fi 后再下载。');
    await navigator.storage?.persist?.();
    const shell = await caches.open(SHELL), models = await caches.open(MODELS);
    const entries = [...runtime.files.map(e => ({...e, cache: shell})), ...resources.files.map(e => ({...e, cache: models}))];
    let lastPaint = -Infinity;
    await downloadResources(entries, {baseURL: location.href, source: $('download-source').value,
      signal: downloadController.signal, onProgress: state => {
        if (performance.now() - lastPaint < 200 && state.completed !== state.total) return;
        lastPaint = performance.now();
        $('download-progress').value = state.received / state.totalBytes;
        const speed = state.bytesPerSecond >= 1048576 ? `${(state.bytesPerSecond / 1048576).toFixed(1)} MB/s` : `${Math.round(state.bytesPerSecond / 1024)} KB/s`;
        const files = state.active.map(f => `文件 ${f.index}/${state.total} · ${(f.loaded / 1048576).toFixed(1)} / ${(f.size / 1048576).toFixed(1)} MB · ${f.route === 'site' ? '网站线路' : 'Hugging Face'} · ${f.name}`);
        $('download-status').textContent = `总进度 ${(state.received / 1048576).toFixed(1)} / ${(state.totalBytes / 1048576).toFixed(1)} MB · 已完成 ${state.completed}/${state.total} 个文件\n本次平均速度 ${speed}\n${files.join('\n')}`;
      }});
    offlineReady = await checkResources();
    if (!offlineReady) throw new Error('离线资源校验未通过，请再次下载。');
    $('setup-state').textContent = '离线资源已就绪';
    $('download-status').textContent = '资源已保存。请先测试速度，再开启飞行模式，重新打开应用验证离线录音。';
  } catch (e) {
    if (e.name === 'AbortError') $('download-status').textContent = '下载已停止。已完成的文件会保留；未完成的文件下次会重新下载。';
    else fail(e);
  }
  finally { downloadController = null; modelBusy = false; controls(); }
}
async function infer(action, data) {
  if (action !== 'translate') return localInference.run(action, data);
  // Warm mode retains the recognizer and the most recently used MT direction.
  const zh = await localInference.run('translate', {...data, target: 'zh'});
  const en = await localInference.run('translate', {...data, target: 'en'});
  return {zh, en};
}
async function benchmark() {
  modelBusy = true; controls(); clearError();
  localInference.setMode($('execution').value);
  $('download-status').textContent = '测试中：第一次加载模型可能需要几分钟，请保持前台…';
  try {
    const response = await fetch('./benchmark.wav');
    if (!response.ok) throw new Error('速度测试样本缺失，请重新准备离线资源');
    const audio = new AudioContext(); let decoded;
    try { decoded = await audio.decodeAudioData(await response.arrayBuffer()); }
    finally { await audio.close(); }
    const samples = decoded.sampleRate === SAMPLE_RATE ? decoded.getChannelData(0) : new Downsampler(decoded.sampleRate).process(decoded.getChannelData(0));
    const audioSeconds = samples.length / SAMPLE_RATE;
    const begin = performance.now();
    const text = await infer('transcribe', {samples: samples.slice(), language: 'en'});
    const recognitionSeconds = (performance.now() - begin) / 1000;
    const translated = await infer('translate', {text: `我们今天学习 neural networks. The input is 输入信号。 ${text}`});
    const totalSeconds = (performance.now() - begin) / 1000;
    localInference.release();
    $('download-status').textContent = `样本 ${audioSeconds.toFixed(1)} 秒；识别 ${recognitionSeconds.toFixed(1)} 秒；含模型加载和双向翻译共 ${totalSeconds.toFixed(1)} 秒。${totalSeconds > audioSeconds ? '完整流程慢于录音，课堂可能积压，可保留录音后继续处理。' : '样本速度通过，请再试录中英混合讲话。'}\n识别：${text}\n中文测试：${translated.zh}\nEnglish test: ${translated.en}`;
  } catch (e) { fail(e); }
  finally { localInference.release(); $('inference-state').textContent = '速度测试结束'; modelBusy = false; controls(); }
}

function receive(input) {
  if (!recording && !stopping) return;
  const data = resampler.process(input); let at = 0;
  let energy = 0; for (const sample of data) energy += sample * sample;
  $('level').value = data.length ? Math.min(1, Math.sqrt(energy / data.length) * 6) : 0;
  while (at < data.length) {
    const n = Math.min(data.length - at, pending.length - offset);
    pending.set(data.subarray(at, at + n), offset); offset += n; at += n;
    if (offset === pending.length) enqueue();
  }
  $('timer').textContent = clock((writtenSamples + offset) / SAMPLE_RATE);
}
function enqueue() {
  if (!offset) return;
  const count = offset;
  const chunk = {id: `${current.id}:${String(sequence).padStart(7, '0')}`, session: current.id,
    sequence: sequence++, start: writtenSamples / SAMPLE_RATE, duration: count / SAMPLE_RATE,
    audio: pcm16(pending.subarray(0, count)), status: 'pending', original: null, zh: '', en: ''};
  writtenSamples += count; offset = 0;
  const session = {...current, duration: writtenSamples / SAMPLE_RATE}; current = session;
  writes = writes.then(async () => {
    try { await db.saveChunk(chunk); await db.saveSession(session); }
    catch (e) {
      // Keep this audio in memory for emergency WAV export if disk quota is exhausted.
      unsaved.push(chunk); error('本机存储失败，录音已停止。请立即导出录音以保留尚未写入的片段。' + e.message);
      if (recording) void stopRecording();
      return;
    }
    if (!stopping) void processQueue();
  });
}
async function startRecording() {
  if (starting || recording || stopping || processing || !selectedReady()) return;
  starting = true; controls(); clearError();
  try {
    if (cloudSelected()) { cloudClient(); }
    else if (!await checkResources()) { offlineReady = false; throw new Error('离线资源缺失。请连接 Wi-Fi 重新下载。'); }
    // Capture from a user gesture; processing only uses the explicitly selected engine.
    stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true}, video: false});
    if (document.hidden) throw new Error('请回到应用前台再开始录音。');
    context = new AudioContext(); await context.resume();
    await context.audioWorklet.addModule('./capture-worklet.js');
    resampler = new Downsampler(context.sampleRate);
    activeAudio?.pause();
    current = {id: crypto.randomUUID(), title: $('title').value.trim() || new Date().toLocaleString('zh-CN'), created: Date.now(), duration: 0, mode: $('mode').value,
      language: cloudSelected() ? 'mixed' : $('speech-language').value, execution: $('execution').value, engine: $('engine').value, projectId:library.draftProjectId};
    localInference.setMode(current.execution);
    await db.saveSession(current);
    sequence = 0; writtenSamples = 0; offset = 0; unsaved = []; writes = Promise.resolve();
    totalProcessingSeconds = 0; totalProcessedAudio = 0;
    capture = new AudioWorkletNode(context, 'lecture-capture');
    capture.port.onmessage = ({data}) => {
      if (data === 'flushed') { flushResolver?.(); flushResolver = null; }
      else receive(data);
    };
    source = context.createMediaStreamSource(stream); mute = context.createGain(); mute.gain.value = 0;
    source.connect(capture); capture.connect(mute); mute.connect(context.destination);
    recording = true;
    stream.getAudioTracks()[0].onended = () => { if (recording) {error('麦克风被系统中断，已停止录音。'); void stopRecording();} };
    context.onstatechange = () => {
      if (recording && context.state !== 'running') {error('音频被系统暂停，已停止并保存。'); void stopRecording();}
    };
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
    $('record-state').textContent = '正在录音 · 本机保存'; $('record-light').classList.add('active');
    await refreshHistory(); controls();
  } catch (e) { recording = false; stream?.getTracks().forEach(t => t.stop()); if (context) await context.close().catch(() => {}); fail(e); }
  finally { starting = false; controls(); }
}
async function stopRecording() {
  if (!recording || stopping) return;
  stopping = true; controls();
  $('record-state').textContent = '正在保存末尾录音…';
  // Receive worklet's final partial block before removing the tap.
  await Promise.race([new Promise(resolve => {flushResolver = resolve; capture.port.postMessage('flush');}), new Promise(resolve => setTimeout(resolve, 700))]);
  recording = false;
  source?.disconnect(); capture?.disconnect(); mute?.disconnect();
  stream?.getTracks().forEach(t => t.stop());
  if (context) await context.close().catch(() => {});
  enqueue(); await writes;
  await wakeLock?.release().catch(() => {}); wakeLock = null;
  stopping = false; $('level').value = 0; $('record-light').classList.remove('active');
  $('record-state').textContent = unsaved.length ? '存储失败，请立即导出录音' : '录音已保存 · 继续处理文字';
  await refreshHistory(); await render(); controls(); void processQueue();
}
async function processQueue() {
  if (processing) { queueRequested = true; return; }
  if (modelBusy || !current || !sessionReady() || document.hidden || (recording && current.mode === 'after')) return;
  queueRequested = false;
  processing = true; controls();
  const sessionId = current.id;
  try {
    localInference.setMode(current.execution || $('execution').value);
    while (true) {
      if (document.hidden || current?.id !== sessionId) break;
      const list = (await db.chunks(sessionId)).sort((a,b) => a.sequence - b.sequence);
      const next = list.find(c => c.status !== 'done');
      if (!next) { $('queue-state').textContent = '已保存的录音片段全部处理完成'; break; }
      const chunk = await db.getChunk(next.id);
      if (chunk.status === 'failed') {
        $('queue-state').textContent = '有失败片段。录音已保留，点击“继续处理 / 重试”后按顺序处理。'; break;
      }
      const remaining = list.filter(c => c.status !== 'done').reduce((s,c) => s + c.duration, 0);
      $('queue-state').textContent = `${current.engine === 'cloud' ? '联网处理中' : '本机处理中'} · 待处理录音 ${clock(remaining)} · 当前 ${clock(chunk.start)}，原声已保存`;
      const begin = performance.now();
      chunk.timings ||= {};
      try {
        if (current.engine === 'cloud') {
          const client = cloudClient();
          if (chunk.original === null) {
            $('inference-state').textContent = '正在上传已保存的片段并识别中英混合原文…';
            const prev = list.find(c => c.sequence === chunk.sequence - 1);
            let samples = floats(chunk.audio);
            if (prev) {
              const tail = floats((await db.getChunk(prev.id)).audio.slice(-SAMPLE_RATE));
              const combined = new Float32Array(tail.length + samples.length);
              combined.set(tail); combined.set(samples, tail.length); samples = combined;
            }
            const prepared = prepareSpeech(samples);
            const asrBegin = performance.now();
            const data = prepared.peak === 0 ? {original:''} : await client.transcribe(new Blob([wavHeader(samples.length), pcm16(prepared.samples)], {type:'audio/wav'}), current.language);
            chunk.timings.cloudAsr = {roundTripMs:performance.now()-asrBegin, modelMs:data.timing?.modelMs};
            chunk.original = trimOverlap(prev?.original || '', data.original); chunk.status = 'transcribed';
            await db.saveChunk(chunk); await render();
          }
          if (chunk.original && (!chunk.zh || !chunk.en)) {
            $('inference-state').textContent = '原文已保存，正在生成完整中文与英文译文…';
            const translationBegin = performance.now();
            const translated = await client.translate(chunk.original);
            chunk.zh = translated.zh; chunk.en = translated.en;
            chunk.timings.cloudTranslation = {roundTripMs:performance.now()-translationBegin, modelMs:translated.timing?.modelMs};
            await db.saveChunk(chunk); await render();
          }
          chunk.status = 'done'; chunk.error = null; chunk.processingSeconds = (performance.now() - begin) / 1000;
          totalProcessingSeconds += chunk.processingSeconds; totalProcessedAudio += chunk.duration;
          $('speed-state').textContent = `联网最近处理 ${clock(totalProcessedAudio)} 录音，用时 ${clock(totalProcessingSeconds)}；录音已先保存到本机。`;
          await db.saveChunk(chunk); await render();
          continue;
        }
        if (chunk.original === null) {
          const prev = list.find(c => c.sequence === chunk.sequence - 1);
          let samples = floats(chunk.audio);
          // Overlap is for recognition only. Exported recording contains every sample exactly once.
          if (prev) {
            const previousAudio = (await db.getChunk(prev.id)).audio;
            const tail = floats(previousAudio.slice(-SAMPLE_RATE)); // 0.5 seconds, signed 16-bit PCM
            const combined = new Float32Array(tail.length + samples.length);
            combined.set(tail); combined.set(samples, tail.length); samples = combined;
          }
          let energy = 0; for (const s of samples) energy += s * s;
          // Skip digital silence only; quiet speech must still be sent to the local recognizer.
          chunk.original = energy === 0 ? '' : await infer('transcribe', {samples, previous: prev?.original || '', language: current.language || 'mixed'});
          if (energy !== 0) chunk.timings.asr = localInference.lastMetrics;
          chunk.status = 'transcribed'; await db.saveChunk(chunk); await render();
        }
        if (chunk.original && !chunk.zh) {
          chunk.zh = await localInference.run('translate', {text: chunk.original, target: 'zh'});
          chunk.timings.zh = localInference.lastMetrics;
          await db.saveChunk(chunk); await render();
        }
        if (chunk.original && !chunk.en) {
          chunk.en = await localInference.run('translate', {text: chunk.original, target: 'en'});
          chunk.timings.en = localInference.lastMetrics;
          await db.saveChunk(chunk); await render();
        }
        chunk.status = 'done'; chunk.error = null; chunk.processingSeconds = (performance.now() - begin) / 1000;
        totalProcessingSeconds += chunk.processingSeconds; totalProcessedAudio += chunk.duration;
        $('speed-state').textContent = `最近处理 ${clock(totalProcessedAudio)} 录音，用时 ${clock(totalProcessingSeconds)}。${totalProcessingSeconds > totalProcessedAudio ? '处理慢于录音，原声仍会连续保存，文字按顺序补齐。' : '当前处理速度可跟上录音。'}`;
        await db.saveChunk(chunk); await render();
      } catch (e) {
        chunk.status = 'failed'; chunk.error = e.message;
        await db.saveChunk(chunk); await render();
        throw new Error('该片段处理失败；原始录音和已识别文字已保留。可点击重试。' + e.message);
      }
    }
  } catch (e) { fail(e); }
  finally {
    processing = false;
    if (document.hidden || localInference.mode === 'compact' || (!recording && !stopping)) localInference.release();
    $('inference-state').textContent = recording && localInference.worker ? '模型已保留，等待下一段录音' : '本轮处理结束';
    controls();
    // A saved tail can arrive while the final queue read is in progress.
    if (queueRequested) { queueRequested = false; queueMicrotask(() => void processQueue()); }
  }
}
async function refreshHistory() {
  await library.refresh();
  controls(); await render();
}
function textElement(tag, text, className) {const e = document.createElement(tag); e.textContent = text; if (className) e.className = className; return e;}
async function render() {
  $('welcome').hidden = !!current; $('notes-panel').hidden = !current;
  if (!current) { $('transcript').replaceChildren(); return; }
  const list = (await db.chunks(current.id)).sort((a,b) => a.sequence - b.sequence);
  const completed = list.filter(c => c.status === 'done').length;
  $('session-title').textContent = current.title;
  $('session-date').textContent = new Date(current.created).toLocaleString('zh-CN',{month:'long',day:'numeric',weekday:'long',hour:'2-digit',minute:'2-digit'});
  $('session-info').textContent = `${clock(current.duration)} · ${completed}/${list.length} 段完成 · ${current.engine === 'cloud' ? '联网翻译' : '离线翻译'}`;
  $('transcript').replaceChildren();
  if (!list.length) {$('transcript').append(textElement('p', '正在等待第一个录音片段，约 10 秒后保存。', 'muted')); return;}
  const labels = {original:'中英混合原文', zh:'完整中文', en:'Full English'};
  for (const c of list) {
    const article = document.createElement('article'); article.className = 'segment';
    const status = {pending:'等待识别',transcribed:'原文已保存，等待翻译',failed:'处理失败 · 可以重试',done:'已完成'}[c.status];
    article.append(textElement('div', `${clock(c.start)} – ${clock(c.start + c.duration)} · ${status}`, 'segment-top'));
    if (c.timings && current.engine === 'cloud') {
      const seconds = t => Number.isFinite(t?.roundTripMs) ? (t.roundTripMs/1000).toFixed(1) : '—';
      const asr = c.timings.cloudAsr, translation = c.timings.cloudTranslation;
      if (asr || translation) article.append(textElement('p', `识别 ${seconds(asr)} 秒 · 双语翻译 ${seconds(translation)} 秒（含上传与网络等待）`, 'muted'));
      if (Number.isFinite(translation?.modelMs)) article.append(textElement('p', `其中云端翻译用时 ${(translation.modelMs/1000).toFixed(1)} 秒`, 'muted'));
    }
    if (c.timings && current.engine !== 'cloud') {
      const seconds = t => t ? ((t.loadMs + t.inferenceMs) / 1000).toFixed(1) : '—';
      article.append(textElement('p', `识别 ${seconds(c.timings.asr)} 秒 · 中文 ${seconds(c.timings.zh)} 秒 · 英文 ${seconds(c.timings.en)} 秒（含首次载入）`, 'muted'));
      if (c.timings.asr?.segments > 1) article.append(textElement('p', `按停顿分为 ${c.timings.asr.segments} 段识别`, 'muted'));
      if (c.timings.asr?.inputPeak < 0.02) article.append(textElement('p', '录音信号偏弱，建议靠近说话者。原始录音已保留。', 'muted'));
    }
    const content = document.createElement('div'); content.className = 'segment-content' + (view !== 'all' ? ' single' : '');
    for (const key of view === 'all' ? ['original','zh','en'] : [view]) {
      const column = document.createElement('div'); column.append(textElement('h3', labels[key]));
      column.append(textElement('p', c[key] || (c.status === 'done' && !c.original ? '（静音片段，录音已保留）' : '等待处理…'))); content.append(column);
    }
    article.append(content); if (c.error) article.append(textElement('p', c.error, 'muted'));
    const replay = textElement('button', '回听这段', 'secondary playback');
    replay.disabled = recording || stopping;
    replay.onclick = async () => {
      try {
        activeAudio?.pause(); if (playbackURL) URL.revokeObjectURL(playbackURL);
        const audio = (await db.getChunk(c.id)).audio;
        playbackURL = URL.createObjectURL(new Blob([wavHeader(audio.byteLength / 2), audio], {type:'audio/wav'}));
        activeAudio = $('playback-audio'); activeAudio.hidden = false; activeAudio.src = playbackURL;
        $('playback-note').hidden = false; $('playback-note').textContent = `回听原声 ${clock(c.start)} – ${clock(c.start+c.duration)}`;
        await activeAudio.play();
      } catch (e) { fail(e); }
    };
    article.append(replay);
    $('transcript').append(article);
  }
}
async function exportFile(type) {
  await writes;
  const list = (await db.chunks(current.id)).sort((a,b) => a.sequence - b.sequence);
  for (const c of unsaved) if (c.session === current.id && !list.some(x => x.id === c.id)) list.push(c);
  list.sort((a,b) => a.sequence - b.sequence);
  let blob, extension;
  if (type === 'audio') {
    const parts = []; let samples = 0;
    for (const meta of list) {
      const audio = meta.audio || (await db.getChunk(meta.id)).audio;
      samples += audio.byteLength / 2; parts.push(new Blob([audio],{type:'application/octet-stream'}));
    }
    if (samples * 2 > 0xffffffff - 36) throw new Error('录音超过 WAV 大小限制，请拆分课堂录音。');
    blob = new Blob([wavHeader(samples), ...parts], {type:'audio/wav'}); extension = 'wav';
  } else {
    const lines = [`${current.title}\n${new Date(current.created).toLocaleString('zh-CN')}\n`];
    for (const c of list) lines.push(`[${clock(c.start)} – ${clock(c.start+c.duration)}] ${c.status === 'done' ? '' : '【尚未完成处理】'}\n原文：${c.original ?? '待识别'}\n中文：${c.zh || '待处理'}\nEnglish: ${c.en || 'Pending'}\n`);
    blob = new Blob(['\ufeff', lines.join('\n')], {type:'text/plain;charset=utf-8'}); extension = 'txt';
  }
  const file = new File([blob], `${current.title.replace(/[\\/:*?"<>|]/g,'_')}.${extension}`, {type:blob.type});
  // Safari's download link works without requiring transient activation after async DB reads.
  const url = URL.createObjectURL(file); const a = document.createElement('a'); a.href=url; a.download=file.name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 120000);
}

function resetPlayback() {activeAudio?.pause();$('playback-audio').hidden=true;$('playback-note').hidden=true;}
library = new WorkspaceLibrary({db,getCurrent:()=>current,report:fail,
  onSelect:async id=>{resetPlayback();clearError();current=(await db.sessions()).find(s=>s.id===id);unsaved=[];$('timer').textContent=clock(current?.duration || 0);controls();await render();$('workspace-scroll').scrollTop=0;},
  onNew:()=>{resetPlayback();clearError();current=null;unsaved=[];$('title').value='';$('timer').textContent='00:00:00';$('record-state').textContent='准备开始一堂新课';controls();void render();$('workspace-scroll').scrollTop=0;},
  onMove:async projectId=>{if(!current)return;current={...current,projectId};await db.saveSession(current);await render();},
  onRename:async title=>{if(!current)return;current={...current,title};await db.saveSession(current);await render();}
});
for(const id of ['open-settings','connection-settings','welcome-settings','composer-settings'])$(id).onclick=()=>{library.toggleSidebar(false);$('settings-dialog').showModal();};
$('close-settings').onclick=()=>$('settings-dialog').close();
$('engine').onchange = () => {cloudVerified=false;try{localStorage.setItem('lecture-engine',$('engine').value);}catch{}engineDisplay();};
for (const id of ['cloud-url','cloud-code','cloud-consent']) $(id).addEventListener('input', ()=>{cloudVerified=false;controls();});
$('cloud-check').onclick = async () => {
  if (connectionCheck) return;
  const controller = new AbortController(); connectionCheck = controller;
  clearError(); modelBusy = true; controls();
  $('cloud-status').textContent = '正在检查连接（最多 15 秒），请保持页面在前台…';
  $('cloud-check').textContent = '正在检查…'; $('cloud-cancel').hidden = false;
  try {
    const client = cloudClient(); const configuration = await client.check({signal:controller.signal});
    cloudVerified = true;
    localStorage.setItem('lecture-cloud-url', client.url);
    $('cloud-status').textContent = configuration.directTranslation === true
      ? '服务已连接，提速版后台已启用。请先短录测试；每段会显示识别和翻译各自用时。'
      : '服务已连接，但后台仍是旧版。请更新 Cloudflare 部署代码以启用翻译提速，再短录测试。';
  } catch (e) { cloudVerified = false; $('cloud-status').textContent = e.code === 'cancelled' ? e.message : `配置检查未通过：${e.message || String(e)}`; if (e.code !== 'cancelled') fail(e); }
  finally { connectionCheck = null; modelBusy = false; $('cloud-check').textContent = '检查服务配置'; $('cloud-cancel').hidden = true; controls(); }
};
$('cloud-cancel').onclick = () => connectionCheck?.abort();
$('gateway-status').onclick = event => {
  try { event.currentTarget.href = gatewayURL($('cloud-url').value) + '/'; }
  catch {event.preventDefault();$('cloud-status').textContent='请先填写有效的 HTTPS 服务地址';}
};
$('prepare').onclick = prepare; $('benchmark').onclick = benchmark;
$('cancel-download').onclick = () => downloadController?.abort();
$('start').onclick = startRecording; $('stop').onclick = () => stopRecording().catch(fail);
$('refresh').onclick = () => refreshHistory().catch(fail);
$('export-text').onclick = () => exportFile('text').catch(fail);
$('export-audio').onclick = () => exportFile('audio').catch(fail);
$('retry').onclick = async () => {
  clearError();
  current.execution = $('execution').value;
  await db.saveSession(current);
  for (const meta of await db.chunks(current.id)) if (meta.status === 'failed') {
    const c = await db.getChunk(meta.id); c.status = c.original === null ? 'pending' : 'transcribed'; await db.saveChunk(c);
  }
  void processQueue();
};
$('retranscribe').onclick = async () => {
  if (cloudSelected()) { try { cloudClient(); } catch(e) { fail(e); return; } }
  else if (!offlineReady || !await checkResources()) { fail(new Error('离线资源未就绪，请先检查或补充下载。现有文字未修改。')); return; }
  if (!confirm(`${cloudSelected() ? '将这堂课的录音和原文发送到个人联网服务与 Cloudflare Workers AI，重新识别翻译。' : '使用本机模型重新识别翻译。'}现有文字将被替换，原始录音保留。建议先导出当前文字。`)) return;
  modelBusy = true; controls(); clearError();
  try {
    current.engine = $('engine').value; current.language = cloudSelected() ? 'mixed' : $('speech-language').value; current.execution = $('execution').value;
    await db.saveSession(current);
    for (const meta of await db.chunks(current.id)) {
      const chunk = await db.getChunk(meta.id);
      chunk.original = null; chunk.zh = ''; chunk.en = ''; chunk.status = 'pending'; chunk.error = null; chunk.timings = {};
      await db.saveChunk(chunk);
    }
    await render();
  } catch (e) { fail(e); }
  finally { modelBusy = false; controls(); }
  void processQueue();
};
$('delete').onclick = async () => {
  if (!confirm(`删除“${current.title}”的本机录音和文字？此操作无法撤销。`)) return;
  await db.removeSession(current.id); current = null; unsaved = []; $('transcript').replaceChildren(); await refreshHistory();
};
document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => {
  view = button.dataset.view;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-selected', String(b === button)));
  void render();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && recording) {error('应用进入后台，已停止并保存录音。回到前台后可以继续处理。'); void stopRecording();}
});
window.addEventListener('pagehide', () => {if (recording) {enqueue(); stream?.getTracks().forEach(t => t.stop());}});
window.addEventListener('unhandledrejection', e => fail(e.reason));

async function init() {
  try { $('cloud-url').value = localStorage.getItem('lecture-cloud-url') || ''; const engine=localStorage.getItem('lecture-engine');$('engine').value=engine==='cloud'||(!engine&&$('cloud-url').value)?'cloud':'offline'; } catch {}
  engineDisplay();
  await refreshHistory();
  await startServiceWorker();
  [resources, runtime] = await Promise.all(['./models.json','./runtime.json'].map(path => fetch(path).then(r => {if (!r.ok) throw new Error('应用文件不完整'); return r.json();})));
  offlineReady = await checkResources();
  const mb = (resources.files.reduce((n,f) => n+f.size,0) + runtime.files.reduce((n,f) => n+f.size,0)) / 1048576;
  $('setup-state').textContent = offlineReady ? '离线资源已就绪' : `首次下载约 ${Math.ceil(mb)} MB`;
  $('download-status').textContent = offlineReady ? '本机缓存已通过检查。可开启飞行模式试用；已有课堂可点击继续处理。' : `需要约 ${Math.ceil(mb)} MB 下载，另外留出录音和运行空间。资源就绪前不会开始录音。`;
  $('queue-state').textContent = offlineReady ? '可以开始新录音，或继续处理已保存课堂' : '等待离线资源就绪';
  engineDisplay();
  const estimate = await navigator.storage?.estimate?.();
  const available = estimate?.quota ? Math.max(0, estimate.quota - estimate.usage) / 1073741824 : null;
  $('storage-state').textContent = `${window.matchMedia('(display-mode: standalone)').matches ? '已从主屏幕打开' : 'Safari 网页模式'} · ${navigator.onLine ? '当前在线，准备后可断网' : '当前离线'}${available === null ? '' : ` · 浏览器可用配额约 ${available.toFixed(1)} GB（不是手机实际剩余容量）`}。录音约占 115 MB / 小时。`;
}
init().catch(fail);
