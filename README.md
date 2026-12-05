# 半拍 0.7.2：Cloudflare 联网 / 离线课堂翻译

0.8.1 改进连接检查：独立 15 秒截止时间、手动取消、Safari 中断与网络错误的明确提示，以及不含口令的后台状态页入口。检查失败或取消后恢复按钮，音频与翻译请求仍不自动重试。自动化模拟通过不代表已解决某一手机网络的访问问题；后台可访问性仍需在该手机确认。

0.8.0 将页面改为聊天式工作区：桌面与 iPad 侧边栏、手机抽屉、课堂历史、标题/原文/译文全文搜索，以及项目新建、重命名和课堂分类。连接和模型准备移入设置弹窗，录音控制固定在底部。项目与搜索完全在本机运行；删除项目仅将课堂移回未分类。数据库从 v2 升级到 v3 保留原录音、文字和元数据；模型缓存继续保留。此版不修改后台，无需重新部署 Worker。没有跨设备同步或新增 AI 问答。

0.7.4 关闭翻译模型的额外思考（`chat_template_kwargs.enable_thinking: false`），保留原识别模型、10 秒录音片段和完整双语翻译。增加每段识别、翻译的请求用时与后台模型用时，允许浏览器缓存 10 分钟的跨域预检。现有用户需更新 Cloudflare 部署代码；网页检查会提示后台是否启用提速版。尚未在真实账户测量提速幅度，需用同一句话复测，不能保证固定延迟。

0.7 将联网服务改为直接使用 Cloudflare Workers AI，不需要 Groq 账号或外部 AI 密钥。服务使用 AI 绑定调用 Whisper large v3 turbo 转写，Qwen 3.8 27B 生成完整中文和英文；不强制中英夹杂音频只用一种语言。保留本机原声、10 秒分段、弱音量增强、0.5 秒识别上下文与阶段保存，翻译失败不重复识别已有原文。

源码和模拟接口测试完成；个人 Worker 尚待用户部署、添加 AI 绑定及个人口令。真实 Cloudflare 模型权限、手机延迟和准确率仍未实测，不能把模拟结果当作准确率提升。网站代码发布成功也不等于用户个人 AI 服务已接通。

保留离线模式与已下载模型，默认不上传旧课堂。联网模式需要用户选择并勾选上传说明；已有课堂重新识别还需确认。网关拒绝错误来源和口令、限制请求大小、拒绝空白或截断译文；不会自动开启付费、重试或切换供应商。

Cloudflare Workers Free 计划的 Workers AI 每日共享 10,000 Neurons，识别与翻译一起消耗。配额是计算量，不是固定录音时长；北京时间每日 08:00（UTC 00:00）重置。保持免费计划，达到供应商限制时暂停请求并保留录音；如果用户自己升级付费，网页不能代替账号账单设置。

浏览器部署步骤见 [联网使用说明](联网使用说明.txt)；[server/worker.mjs](server/worker.mjs) 是可以直接粘贴到 Cloudflare 编辑器的完整代码，无其他依赖。用 Wrangler 部署时使用 server/wrangler.jsonc，并在部署环境设置 ACCESS_TOKEN Secret。不要提交真实口令或账号密钥。

下面保留的“无上传、无需 API、断网”等说明仅适用于离线模式。

# 离线模式说明

给 iPhone / iPad 使用的个人课堂录音与翻译工程，无需 Mac、付费 API 或语音服务器。第一次通过 Wi-Fi 下载约 **331 MB** 程序与模型，此后识别和翻译在设备浏览器内运行。此版本不是原生 iOS 安装包。

**[打开半拍](https://kovoi-cloud.github.io/suitangyi/)**。0.5 版增加弱音量增强与按停顿识别混合短句，保留 0.4 的模型复用、阶段耗时与已有录音重新识别。模型未变，升级复用已下载资源。10 GB 剩余存储足够保存约 331 MB 的程序与模型，但不代表浏览器可使用的运行内存。

0.3 版增加网站模型下载线路，与 Hugging Face 原站互为备用；最多同时下载两个文件，显示总字节进度与本次平均速度。可以停止并重试，已完整下载的文件保留，未完成文件重新下载。升级时复用旧版运行库和模型缓存。实际加速效果取决于设备所在网络，不承诺固定倍数。

静态检查与自动测试通过，已在开发电脑上禁止网络并运行真实 WASM 模型，验证英文、中文、中英混合语音和双向混合文本翻译。这不能替代 iPhone / iPad 的麦克风、内存、速度、长时间录音与飞行模式重启测试。

用户在 iPhone 上报告混合短句识别错误。0.5 已在开发电脑使用该条原始录音复现错误，并验证按停顿自动分段后可保留相应中文和英文短句；也按应用的 10 秒分块及上下文重放进行了检查。该录音未加入源码或网站。此结果只适用于这条录音，不能代表课堂准确率和手机实时速度。

## 功能与处理方式

- AudioWorklet 持续采集麦克风；按真实设备采样率转换为 16 kHz 单声道。
- 每约 10 秒先把 PCM 录音写入本机 IndexedDB，再按顺序识别和翻译。停止时保存不足 10 秒的末尾。突然退出仍可能损失尚未保存的末尾录音。
- Whisper **base 多语言模型**在“中英混合 · 按停顿”模式下，根据短时能量停顿拆成最多 4 段，各段独立判断中英文；过滤短暂背景点击对分句边界的干扰。识别输入先去直流偏移，并对低幅度语音做有上限的增强，原始 PCM 和导出 WAV 不变。对无可靠边界的音频保留整段送入识别，不凭阈值直接丢弃。
- “中英混合 · 整段”只运行一次识别，较快；整段英语 / 中文也可明确指定语言。强制英语可能把中文写成拼音，不能作为混合课堂的可靠修复。混合语音在没有停顿、噪声大或口音明显时仍可能出错。
- **按停顿识别会增加模型推理次数，速度较慢，可能跟不上实时录音。** 原声仍保存，文字排队处理。需要低延迟时可选整段模式，具体效果由真机试录决定。
- 默认“流畅”模式在一个 Worker 中保留识别模型和最近使用的一个翻译方向，连续录音时不在片段间卸载；翻译方向切换会 dispose 前一个翻译模型。纯英文直接作为英文版本，纯中文直接作为中文版本；不为这类复制切换模型。结束处理或进入后台后释放 Worker。每阶段结果仍独立保存。
- “省内存”模式保留旧版的按阶段终止 Worker 行为，速度较慢。流畅模式增加同时驻留内存；开发电脑测量不代表 iPhone 的内存上限，手机是否稳定仍需验证。每次出现模型错误都会释放 Worker，允许重试。
- 原文按中文 / 拉丁文字片段分别调用本机 OPUS-MT 双向翻译模型，组成中文和英文两个版本。技术术语、语码转换及碎片句子的准确率需要人工核对，无法保证完整无误。
- 英译中按模型说明添加 `>>cmn_Hans<<` 简体中文目标标记；若模型返回空白译文，保留原文并报告失败，避免静默丢段。
- 识别窗口保留 0.5 秒上下文；录音导出不含重复样本。文字只移除较长的精确重叠，边界可能仍有重复或识别偏差。
- Whisper 的 `[BLANK_AUDIO]` 标记不作为课堂内容显示；低幅度录音会显示收音提示。
- 处理积压量与实测耗时可见；失败可以重试、关闭后可继续处理。保存课堂历史、逐段回听、导出 UTF-8 文字和 WAV 录音。也可选择先录音、停止后再翻译。
- 页面显示首次载入与实际推理阶段，每段保存识别 / 两方向翻译耗时。可选择已保存课堂，修改识别语言后点击“按新设置重新识别”；该动作确认后替换现有文字，原始录音保留，请先导出重要文字。
- 重要内容只保存在当前浏览器，iPhone 与 iPad 不会自动同步。可手动导出到“文件”保存。
- 只支持前台使用。切后台停止并保存，尽力请求屏幕常亮；不承诺锁屏、来电、系统强制结束时持续录音。

## 免费安装路线（不需要 Mac）

需要一个支持 HTTPS、Service Worker、JavaScript 模块和 WASM 的静态网站。**不能直接把 index.html 发到手机打开，也不能通过普通局域网 HTTP 地址使用麦克风。**

`web/` 是静态发布目录，无需 npm 构建。GitHub Actions 会从固定版本的官方 npm 包准备运行库及 WASM，并按 SHA-256 核对。`scripts/prepare_models.py` 从固定提交下载模型，检查每个文件的大小与 SHA-256，再把镜像加入 Pages 部署包（总计约 331 MiB）。模型权重不进入 Git 源码；用户仍需明确点击下载才会保存到设备。下载地址和版本固定在 `web/models.json`。不能只上传 index.html。

可通过仓库中的 GitHub Actions 工作流将 `web/` 发布到 GitHub Pages。源文件、运行库和速度测试示例随网页部署，课堂录音与文字存放在当前设备。

手机操作：

1. 发布后，用 Safari 打开 HTTPS 网址，通过分享菜单选择“添加到主屏幕”。
2. 从主屏幕打开，连接 Wi-Fi，点击“下载离线资源”。Safari 和主屏幕 App 的存储可能隔离，建议在主屏幕 App 中准备模型。
   默认优先网站线路；若慢，可停止下载后切换至 Hugging Face 原站重试。不要在大文件即将完成时刷新；重试仅保留完整文件，不支持半个文件的字节续传。
3. 等待全部资源通过检查，再点“测试本机速度”。测试包括英文录音识别与混合文本双向翻译，耗时包含模型加载；不代表中英混合语音准确率。新录音默认“流畅”方式；若页面自行退出，可在重开后选择“省内存”，继续处理已存录音。若跟不上录音，会保留原声并按顺序补齐。
4. **先开启飞行模式，关闭并重新打开 App，录制一小段中文、英文和混合讲话**，验证本机实际表现。
5. 课堂保持前台和屏幕亮着。停止后等待或点击“继续处理 / 重试”，然后导出文字与录音。

Safari 网站数据可能因系统清理、空间不足、卸载等丢失。请及时导出重要录音；不要把浏览器缓存当作唯一备份。准备后若希望绝对不使用流量，使用飞行模式；网页更新检查仍可能有网络请求，但音频推理没有在线回退。

## 电脑开发与检查

本项目使用原生 HTML / CSS / ES Modules，无 Python 第三方依赖；首次在本机从 GitHub 检出后，先运行 `python3 scripts/prepare_runtime.py` 准备运行库。自动检查需要 Python 3 和 Node 22；运行存储测试前使用 npm install 安装固定版本的开发依赖（不进入手机应用）。

如需准备与线上相同的网站模型镜像，运行 `python3 scripts/prepare_models.py`；否则下载器可回退到清单里的原站。模型目录 `web/models/` 已加入 Git 忽略。`scripts/package.py` 生成的小型静态 ZIP 不含模型镜像，单独部署该 ZIP 时可通过原站下载。

```sh
python3 scripts/check.py
node tests/core.test.mjs
node tests/offline.test.mjs
node tests/capture.test.mjs
node tests/db.test.mjs
node tests/inference-client.test.mjs
node tests/whisper-options.test.mjs
node tests/downloads.test.mjs
node tests/audio-preprocess.test.mjs
node --check web/app.mjs
node --check web/inference-worker.mjs
node --check web/sw.js
```

开发用真实模型检查（本机预先下载 `models.json` 所列文件，保持 `models/Xenova/...` 目录结构）：

```sh
node scripts/smoke_models.mjs /path/to/model-root asr
node scripts/smoke_models.mjs /path/to/model-root zh
node scripts/smoke_models.mjs /path/to/model-root en
node scripts/smoke_models.mjs /path/to/model-root asr --language=en --repeat
node scripts/smoke_models.mjs /path/to/model-root zh --repeat
```

该脚本直接执行生产用 Worker，拒绝所有网络请求，不使用在线 API。可另外传入 16 kHz 单声道 PCM16 WAV 路径及预期结果正则表达式；`--repeat` 检查同一 Worker 再次推理不重新读取模型，翻译重复测试使用新句子避免仅命中短语缓存。

电脑本机预览：`python3 scripts/serve.py`，然后打开 `http://localhost:8765`。此服务只监听本机；不是手机安装入口。

## 真机验收（待完成）

需要在具体 iPhone / iPad 上验证：首次模型下载与缓存、飞行模式下关闭后重启、麦克风授权与 44.1/48 kHz 采集、语码切换、静音和小音量讲话、专业术语、连续至少 30 分钟录音、积压处理、停止尾段、来电和切后台、存储不足、失败重试、录音与文本导出。老设备可能因为内存和推理速度无法满足边录边译。

## 文件

- `web/app.mjs`：页面状态、录音、持久化、顺序处理队列与导出。
- `web/inference-worker.mjs`：本地语音识别与双向翻译；禁用远程模型加载。
- `web/inference-client.mjs`：处理阶段切换、Worker 释放、错误与超时恢复。
- `web/whisper-options.mjs`：让音频决定中英文语言提示，固定转写而非音频翻译。
- `web/sw.js`：离线页面、模型与运行库缓存；缺失模型不会联网回退。
- `web/core.mjs`：流式降采样、PCM/WAV、语言分段与时间格式。
- `web/models.json`：固定提交版本的模型文件清单、字节数和可用的 SHA-256 元数据。
- `web/runtime.json`：固定运行库大小和 SHA-256，`scripts/check.py` 校验部署文件。

参考：[Transformers.js](https://huggingface.co/docs/transformers.js/en/index)、[英译中模型说明](https://huggingface.co/Helsinki-NLP/opus-mt-en-zh)、[WebKit 存储策略](https://webkit.org/blog/14403/updates-to-storage-policy/)、[GitHub Pages 与 HTTPS](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https)。
