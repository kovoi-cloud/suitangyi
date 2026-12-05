// Only a personal gateway access code enters this client, never a provider API key.
export function gatewayURL(value) {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('请填写不含账号、参数的 HTTPS 服务地址');
  return url.href.replace(/\/$/, '');
}
export class CloudInference {
  // Safari requires the native Window.fetch receiver even when stored on a client.
  constructor({url, accessCode, fetchImpl = globalThis.fetch.bind(globalThis)}) {
    this.url = gatewayURL(url); this.accessCode = accessCode; this.fetch = fetchImpl;
    if (!accessCode || accessCode.length < 16) throw new Error('请输入至少 16 位的个人服务访问口令');
  }
  async request(path, body, contentType, language = 'mixed') {
    const response = await this.fetch(`${this.url}/${path}`, {method: 'POST', redirect: 'error', cache: 'no-store',
      headers: {'Authorization': `Bearer ${this.accessCode}`, 'Content-Type': contentType, 'X-Speech-Language': language},
      body, signal: AbortSignal.timeout(60000)});
    if (!response.ok) {
      const reasons = {401:'服务访问口令不正确',403:'服务未允许此网页访问',429:'云服务额度或速率已到上限，请稍后手动重试；未自动开启付费',503:'联网服务尚未配置完成'};
      throw new Error(reasons[response.status] || `云端处理失败（${response.status}），原声保留，可手动重试`);
    }
    const data = await response.json();
    if (path === 'transcribe' && typeof data.original !== 'string') throw new Error('云端没有返回有效原文');
    if (path === 'translate' && (typeof data.zh !== 'string' || typeof data.en !== 'string' || !data.zh.trim() || !data.en.trim())) throw new Error('云端译文不完整，原文已保留');
    return data;
  }
  transcribe(wav, language) { return this.request('transcribe', wav, 'audio/wav', language); }
  translate(text) { return this.request('translate', JSON.stringify({text}), 'application/json'); }
  check() { return this.request('check', '{}', 'application/json'); }
}
