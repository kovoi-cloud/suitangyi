// These transformations are for ASR only. Stored PCM and exported WAV stay intact.
export function prepareSpeech(input) {
  if (!input.length) return {samples: input, gain: 1, peak: 0, rms: 0};
  let sum = 0;
  for (const sample of input) {if (!Number.isFinite(sample)) throw new Error('录音样本无效'); sum += sample;}
  const mean = sum / input.length;
  let peak = 0, energy = 0;
  for (const sample of input) {const value = sample - mean; peak = Math.max(peak, Math.abs(value)); energy += value * value;}
  // Do not amplify normal-level audio or unboundedly boost an almost-zero signal.
  const gain = peak > 0 && peak < 0.1 ? Math.min(80, 0.25 / peak) : 1;
  const samples = Float32Array.from(input, sample => Math.max(-1, Math.min(1, (sample - mean) * gain)));
  return {samples, gain, peak, rms: Math.sqrt(energy / input.length)};
}

export function speechSegments(samples, rate = 16000, {maxSegments = 4, minPause = 0.32, padding = 0.16} = {}) {
  if (!samples.length) return [];
  const frame = Math.max(1, Math.round(rate * 0.02)), rms = [];
  for (let at = 0; at < samples.length; at += frame) {
    let energy = 0; const end = Math.min(samples.length, at + frame);
    for (let i = at; i < end; i++) energy += samples[i] * samples[i];
    rms.push(Math.sqrt(energy / (end - at)));
  }
  const ordered = [...rms].sort((a, b) => a - b), highest = ordered.at(-1);
  const floor = ordered[Math.floor(ordered.length * 0.2)];
  const threshold = Math.max(0.00001, highest * 0.06, Math.min(floor * 2.2, highest * 0.3));
  const active = rms.map(value => value >= threshold);
  // Brief background clicks must not split a pause or create a trailing phrase.
  const minimumRun = Math.max(1, Math.round(rate * 0.08 / frame));
  for (let i = 0; i < active.length;) {
    if (!active[i]) {i++; continue;}
    const begin = i; while (i < active.length && active[i]) i++;
    if (i - begin < minimumRun) active.fill(false, begin, i);
  }
  const first = active.indexOf(true);
  let last = active.lastIndexOf(true);
  // No reliable activity boundary: keep the entire input instead of dropping it.
  if (first < 0 || (last - first + 1) * frame < rate * 0.28) return [{start: 0, end: samples.length}];
  const start = Math.max(0, first * frame - Math.round(padding * rate));
  const end = Math.min(samples.length, (last + 1) * frame + Math.round(padding * rate));
  const pauses = [];
  let pause = null;
  for (let i = first; i <= last; i++) {
    if (!active[i]) {pause ??= i;}
    else if (pause !== null) {
      if ((i - pause) * frame >= minPause * rate) pauses.push({at: Math.round((i + pause) / 2) * frame, length: i - pause});
      pause = null;
    }
  }
  // Keep all speech between the first and last activity. Only cut at pauses;
  // cap the number of expensive encoder passes on a mobile device.
  const cuts = pauses.sort((a,b) => b.length - a.length).slice(0, Math.max(0, maxSegments - 1)).map(p => p.at).sort((a,b) => a - b);
  const bounds = [start, ...cuts, end];
  return bounds.slice(0,-1).map((at,i) => ({start: at, end: bounds[i+1]}));
}
