export const SAMPLE_RATE = 16000;
export const CHUNK_SECONDS = 10;

// Streaming box filter: no assumed hardware sample rate; state survives audio blocks.
export class Downsampler {
  constructor(inputRate, outputRate = SAMPLE_RATE) {
    if (inputRate < outputRate) throw new Error('麦克风采样率过低');
    this.inputRate = inputRate; this.outputRate = outputRate;
    this.phase = 0; this.sum = 0; this.count = 0;
  }
  process(input) {
    const output = [];
    for (const v of input) {
      this.sum += v; this.count++; this.phase += this.outputRate;
      if (this.phase >= this.inputRate) {
        output.push(this.sum / this.count);
        this.phase -= this.inputRate; this.sum = 0; this.count = 0;
      }
    }
    return Float32Array.from(output);
  }
}

export function wavHeader(samples, rate = SAMPLE_RATE) {
  const b = new ArrayBuffer(44); const v = new DataView(b);
  const str = (offset, text) => [...text].forEach((c, i) => v.setUint8(offset + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples * 2, true);
  return b;
}
export function pcm16(samples) {
  const b = new ArrayBuffer(samples.length * 2); const v = new DataView(b);
  samples.forEach((s, i) => v.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, s)) * (s < 0 ? 32768 : 32767)), true));
  return b;
}
export function floats(buffer) {
  const v = new DataView(buffer); const a = new Float32Array(buffer.byteLength / 2);
  for (let i = 0; i < a.length; i++) a[i] = v.getInt16(i * 2, true) / 32768;
  return a;
}
export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Do not ask a monolingual translator to interpret an entire code-switched sentence.
// Keep punctuation/numbers intact and translate each Chinese/Latin run in its own direction.
export function languageRuns(text) {
  const runs = []; let pending = '';
  for (const char of text) {
    const lang = /\p{Script=Han}/u.test(char) ? 'zh' : /\p{Script=Latin}/u.test(char) ? 'en' : null;
    if (!lang) { pending += char; continue; }
    const last = runs.at(-1);
    if (last?.lang === lang) last.text += pending + char;
    else {
      if (last) last.text += pending;
      else if (pending) runs.push({lang: null, text: pending});
      runs.push({lang, text: char});
    }
    pending = '';
  }
  if (runs.length) runs.at(-1).text += pending;
  else if (pending) runs.push({lang: null, text: pending});
  // Keep each translation request short so the generation limit cannot cut a lecture paragraph.
  return runs.flatMap(run => {
    const max = run.lang === 'zh' ? 64 : 220;
    const pieces = []; let rest = run.text;
    while (rest.length > max) {
      let at = max;
      const boundary = rest.slice(0, max).search(/[.!?。！？,，;；\s][^.!?。！？,，;；\s]*$/u);
      if (boundary > max / 2) at = boundary + 1;
      pieces.push({...run, text: rest.slice(0, at)}); rest = rest.slice(at);
    }
    if (rest) pieces.push({...run, text: rest});
    return pieces;
  });
}

export function trimOverlap(previous, current) {
  // Remove only a substantial exact overlap; a repeated short word might be intentional.
  const a = previous.trimEnd(); const b = current.trimStart();
  for (let n = Math.min(a.length, b.length, 180); n >= 8; n--) {
    if (a.endsWith(b.slice(0, n))) return b.slice(n).trimStart();
  }
  return current.trim();
}

export function formatTranslatedRun(original, translated, target) {
  let value = translated.trim();
  const ending = original.trimEnd().at(-1);
  const punctuation = target === 'zh' ? {'.':'。','!':'！','?':'？',',':'，',';':'；',':':'：','。':'。','！':'！','？':'？','，':'，','；':'；','：':'：'} : {'。':'.','！':'!','？':'?','，':',','；':';','：':':','.':'.','!':'!','?':'?',',':',',';':';',':':':'};
  if (punctuation[ending] && !/[.!?,;:。！？，；：]$/u.test(value)) value += punctuation[ending];
  if (target === 'zh') return (original.match(/^\s*/u)?.[0] || '') + value + (original.match(/\s*$/u)?.[0] || '');
  return value;
}
