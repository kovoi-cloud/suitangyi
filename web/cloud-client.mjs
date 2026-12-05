// Only a personal gateway access code enters this client, never a provider API key.
export function gatewayURL(value) {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('请填写不含账号、参数的 HTTPS 服务地址');
  return url.href.replace(/\/$/, '');
}
export class CloudInference {
  // Safari requires the native Window.fetch receiver even when stored on a client.
  constructor({url, accessCode, fetchImpl = globalThis.fetch.bind(globalThis), checkTimeoutMs = 15000, requestTimeoutMs = 60000}) {
    this.url = gatewayURL(url); this.accessCode = accessCode; this.fetch = fetchImpl;
    this.checkTimeoutMs = checkTimeoutMs; this.requestTimeoutMs = requestTimeoutMs;
    if (!accessCode || accessCode.length < 16) throw new Error('请输入至少 16 位的个人服务访问口令');
  }
  async request(path, body, contentType, language = 'mixed', {signal} = {}) {
    const controller = new AbortController();
    const timeoutMs = path === 'check' ? this.checkTimeoutMs : this.requestTimeoutMs;
    const failure = (code, message) => Object.assign(new Error(message), {code});
    if (signal?.aborted) throw failure('cancelled','已取消连接检查，可重新检查');
    let timer, cancel;
    const deadline = new Promise((_,reject) => {
      cancel = () => {reject(failure('cancelled','已取消连接检查，可重新检查')); controller.abort();};
      signal?.addEventListener('abort', cancel, {once:true});
      timer = setTimeout(() => {
        reject(failure('timeout',path === 'check' ? '连接检查超时（15 秒）。请打开后台状态页确认手机能访问，再手动重试。' : '云端处理超时，原声和已有文字保留，可稍后手动重试。'));
        controller.abort();
      }, timeoutMs);
    });
    const work = async () => {
      const response = await this.fetch(`${this.url}/${path}`, {method: 'POST', redirect: 'error', cache: 'no-store',
        headers: {'Authorization': `Bearer ${this.accessCode}`, 'Content-Type': contentType, 'X-Speech-Language': language},
        body, signal: controller.signal});
      if (!response.ok) {
        const reasons = {401:'服务访问口令不正确',403:'服务未允许此网页访问',429:'云服务额度或速率已到上限，请稍后手动重试；未自动开启付费',503:'联网服务尚未配置完成'};
        throw new Error(reasons[response.status] || `云端处理失败（${response.status}），原声保留，可手动重试`);
      }
      const data = await response.json();
      if (path === 'check' && data.ready !== true) throw new Error('此地址没有返回半拍服务的有效配置，请检查服务地址');
      if (path === 'transcribe' && typeof data.original !== 'string') throw new Error('云端没有返回有效原文');
      if (path === 'translate' && (typeof data.zh !== 'string' || typeof data.en !== 'string' || !data.zh.trim() || !data.en.trim())) throw new Error('云端译文不完整，原文已保留');
      return data;
    };
    try { return await Promise.race([work(), deadline]); }
    catch (e) {
      if (e.code === 'cancelled' || e.code === 'timeout') throw e;
      if (e.name === 'AbortError' || e.name === 'TimeoutError' || /fetch is aborted/i.test(e.message || '')) throw failure('interrupted','连接被浏览器中断。请保持页面在前台、屏幕亮起，再手动重试。');
      if (e instanceof TypeError) throw failure('network','无法连接个人服务。请打开后台状态页检查手机网络和服务地址。');
      if (e instanceof SyntaxError) throw new Error('服务返回的内容格式不正确，请检查服务地址');
      throw e;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }
  transcribe(wav, language) { return this.request('transcribe', wav, 'audio/wav', language); }
  translate(text) { return this.request('translate', JSON.stringify({text}), 'application/json'); }
  check(options) { return this.request('check', '{}', 'application/json', 'mixed', options); }
}
