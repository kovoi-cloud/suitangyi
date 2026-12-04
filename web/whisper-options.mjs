// Transformers.js 3.8.1 otherwise inserts an English language token even when
// language is omitted. Let Whisper choose zh/en from audio, then force the
// transcription task (never audio translation) and disable timestamp tokens.
export const cleanWhisperText = text => String(text || '').replace(/\[BLANK_AUDIO\]/gi, '').trim();
export function whisperOptions(config, LogitsProcessorList, language = 'mixed') {
  if (!['mixed', 'en', 'zh'].includes(language)) throw new Error('未知识别语言');
  const start = config.decoder_start_token_id;
  const languages = [config.lang_to_id?.['<|zh|>'], config.lang_to_id?.['<|en|>']];
  const task = config.task_to_id?.transcribe, noTime = config.no_timestamps_token_id;
  if (![start, ...languages, task, noTime].every(Number.isInteger)) throw new Error('语音模型的中英文配置不完整');
  const processors = new LogitsProcessorList();
  processors.push((inputIds, scores) => {
    for (let row = 0; row < inputIds.length; row++) {
      const position = inputIds[row].length;
      if (position > 3) continue;
      const data = scores[row].data;
      const token = position === 1 ? (language === 'en' ? languages[1] : language === 'zh' ? languages[0] : data[languages[0]] > data[languages[1]] ? languages[0] : languages[1]) : position === 2 ? task : noTime;
      data.fill(-Infinity); data[token] = 0;
    }
    return scores;
  });
  return {decoder_input_ids: [[start]], logits_processor: processors,
    forced_decoder_ids: null, task: 'transcribe', return_timestamps: false, chunk_length_s: 30};
}
