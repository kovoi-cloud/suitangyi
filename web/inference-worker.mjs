import {pipeline, env, LogitsProcessorList} from './vendor/transformers.min.js';
import {languageRuns, trimOverlap, formatTranslatedRun} from './core.mjs';
import {whisperOptions, cleanWhisperText} from './whisper-options.mjs';
import {prepareSpeech, speechSegments} from './audio-preprocess.mjs';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL('./models/', import.meta.url).href;
env.useBrowserCache = false; // The service worker owns the explicit, versioned offline cache.
env.useFSCache = false;
env.backends.onnx.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href;
env.backends.onnx.wasm.numThreads = 1; // Safari does not require SharedArrayBuffer or cross-origin isolation.
env.backends.onnx.wasm.proxy = false;

let asr, translator, direction;
const translationCache = new Map();
const options = {device: 'wasm', dtype: 'q8', local_files_only: true};
async function transcribe(samples, previous = '', language = 'mixed', report = () => {}, metrics = {}) {
  if (!['mixed', 'mixed-fast', 'en', 'zh'].includes(language)) throw new Error('未知识别语言');
  const prepared = prepareSpeech(samples);
  metrics.inputPeak = prepared.peak; metrics.inputGain = prepared.gain;
  if (!prepared.peak) {metrics.loadMs = 0; metrics.inferenceMs = 0; metrics.segments = 0; return '';}
  const begin = performance.now();
  if (!asr) {
    report({stage: 'loading', text: '首次载入语音模型…'});
    asr = await pipeline('automatic-speech-recognition', 'Xenova/whisper-base', options);
  }
  metrics.loadMs = performance.now() - begin;
  report({stage: 'inference', text: `正在识别${language === 'en' ? '英语' : language === 'zh' ? '中文' : '中英混合语音'}…`});
  const inference = performance.now();
  const ranges = language === 'mixed' ? speechSegments(prepared.samples) : [{start: 0, end: samples.length}];
  metrics.segments = ranges.length;
  const texts = [];
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.length > 1) report({stage: 'inference', text: `按停顿识别中英混合语音 ${i+1}/${ranges.length}…`});
    const {start, end} = ranges[i];
    const result = await asr(prepared.samples.subarray(start, end), whisperOptions(asr.model.generation_config, LogitsProcessorList, language === 'mixed-fast' ? 'mixed' : language));
    const text = cleanWhisperText(result.text);
    if (text) texts.push(text);
  }
  metrics.inferenceMs = performance.now() - inference;
  return trimOverlap(previous, texts.join(' '));
}
async function translate(text, target, report = () => {}, metrics = {}) {
  if (!['zh', 'en'].includes(target)) throw new Error('请选择中文或英文');
  const runs = languageRuns(text);
    const source = target === 'zh' ? 'en' : 'zh';
    const needed = runs.filter(r => r.lang === source);
    const translated = new Map();
    for (const run of needed) if (translationCache.has(`${source}:${run.text}`)) translated.set(run, translationCache.get(`${source}:${run.text}`));
    metrics.loadMs = 0; const begin = performance.now();
    const missing = needed.filter(run => !translationCache.has(`${source}:${run.text}`));
    if (missing.length) {
      const next = `${source}-${target}`;
      if (direction !== next) {
        report({stage: 'loading', text: `正在载入${target === 'zh' ? '英译中' : '中译英'}模型…`});
        if (translator) await translator.dispose();
        translator = null; direction = null;
        translator = await pipeline('translation', `Xenova/opus-mt-${next}`, options);
        direction = next;
      }
      metrics.loadMs = performance.now() - begin;
      report({stage: 'inference', text: `正在生成${target === 'zh' ? '中文' : '英文'}译文…`});
      // Serial short requests cap memory and avoid silently truncating a long lecture.
      for (const run of missing) {
        if (translationCache.has(`${source}:${run.text}`)) {
          translated.set(run, translationCache.get(`${source}:${run.text}`)); continue;
        }
        // This OPUS English→Chinese checkpoint requires its target-language tag.
        const input = target === 'zh' ? `>>cmn_Hans<< ${run.text.trim()}` : run.text.trim();
        const result = await translator(input, {max_new_tokens: 256, num_beams: 1});
        const value = result[0]?.translation_text?.trim();
        if (!value) throw new Error(`翻译模型未返回“${run.text.trim().slice(0, 40)}”的译文，请重试`);
        const formatted = formatTranslatedRun(run.text, value, target);
        translated.set(run, formatted);
        translationCache.set(`${source}:${run.text}`, formatted);
        if (translationCache.size > 64) translationCache.delete(translationCache.keys().next().value);
      }
    }
    metrics.inferenceMs = performance.now() - begin - metrics.loadMs;
    return runs.map(r => translated.get(r) ?? r.text).join(target === 'en' ? ' ' : '');
}

// The caller sends one request at a time; never run multiple sessions concurrently.
self.onmessage = async ({data}) => {
  const {id, action} = data;
  try {
    let value; const metrics = {}, report = progress => {if (data.progressRequested) self.postMessage({id, progress});};
    if (action === 'transcribe') value = await transcribe(data.samples, data.previous, data.language || 'mixed', report, metrics);
    else if (action === 'translate') {
      // A previously open v1 tab may finish a request while its service worker updates.
      value = data.target ? await translate(data.text, data.target, report, metrics) : {zh: await translate(data.text, 'zh', report, metrics), en: await translate(data.text, 'en', report, metrics)};
    }
    else throw new Error('未知处理请求');
    self.postMessage({id, value, metrics});
  } catch (error) {
    self.postMessage({id, error: error.message || String(error)});
  }
};
