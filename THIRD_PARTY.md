# 第三方组件

应用未使用付费 API。首次下载开源模型需要网络；用户录音不会发送到这些项目。

- Transformers.js **3.8.1**（Apache-2.0）：https://github.com/huggingface/transformers.js 。已保留 `web/vendor/TRANSFORMERS-LICENSE.txt`。从 npm 官方注册表固定版本下载，归档 SHA-256 为 `207714c36765b87accfd9b7b0672c3505805af97140990e0d9f8ac6e3cd5471e`。
- ONNX Runtime Web：由上述 Transformers.js npm 归档提供的浏览器 bundle 与 `ort-wasm-simd-threaded.jsep` 配套运行文件；Microsoft 开源项目，MIT：https://github.com/microsoft/onnxruntime/blob/main/LICENSE 。本工程不重新编译或修改二进制。
- Whisper base 多语言 ONNX 量化权重：https://huggingface.co/Xenova/whisper-base ，上游 https://github.com/openai/whisper （MIT）。版本 `64da57285918e20ea79ea5c88eed7197933abaa8`。
- OPUS-MT 英译中 ONNX 权重：https://huggingface.co/Xenova/opus-mt-en-zh ，上游模型卡：https://huggingface.co/Helsinki-NLP/opus-mt-en-zh 。版本 `046f55aec303cdee3e0318604406d4df20f1e8ea`。发布/再分发时保留并核对模型卡许可。
- OPUS-MT 中译英 ONNX 权重：https://huggingface.co/Xenova/opus-mt-zh-en ，上游模型卡：https://huggingface.co/Helsinki-NLP/opus-mt-zh-en 。版本 `39d480d52a9ea3065a1f117adfe4dbc55de10e6f`。发布/再分发时保留并核对模型卡许可。
- 速度测试音频：whisper.cpp 项目提供的 JFK 示例音频：https://github.com/ggml-org/whisper.cpp/blob/v1.7.5/samples/jfk.wav 。只用于粗略速度测试，不是用户录音，也不能据此宣称中英混合识别质量已验证。

模型文件不打包到此工程，由用户在准备时从 Hugging Face 下载。模型卡、原项目许可证及其适用条款分别有效。
