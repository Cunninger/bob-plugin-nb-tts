# Microsoft TTS+ Bob 插件

> 基于 [zpj80231/bob-plugin-microsoft-tts](https://github.com/zpj80231/bob-plugin-microsoft-tts) 优化增强的免 API Key 微软语音合成 Bob 插件（支持 **DragonHD 美音/英音**、**48kHz 高码率**、**小分块并发加速** 与 **WebSocket 连接复用**）

[![Bob](https://img.shields.io/badge/Bob-1.8.0%2B-blue.svg)](https://bobtranslate.com/)

> **说明**：本项目 Fork 自 [zpj80231/bob-plugin-microsoft-tts](https://github.com/zpj80231/bob-plugin-microsoft-tts)（非常感谢原作者扎实的工程底子），使用独立插件 ID（`io.cunninger.bob-plugin-microsoft-tts`），可与原插件共存并独立检查更新。

## 相比上游的核心增强

- **顶级英文音质（DragonHD + 48kHz）**：
  - 内置 14 个微软最新 **DragonHD**（含 V3）高质感美音与英音角色（如 `Ava / Andrew / Sonia / Ryan / Ada / Ollie DragonHD`），按音色前缀自动设置 SSML `xml:lang`（如 `en-GB`）
  - 默认升级至 **48kHz / 192kbps MP3** 保留高频齿音与空气感；Edge TTS 遇到 48kHz 自动回落至 Edge 最高档 `24kHz / 160kbps`
- **SSML 去机械感 & 划词文本清洗**：
  - Azure 通道下默认语速/音调/音量自动省略 `<prosody>` 标签，保留原生声学韵律；多段落自动包裹 `<p>` + `320ms` 自然 `<break>` 停顿
  - 自动修复英文 PDF/网页复制的行尾连字符断词与段内假换行，轻量清理 Markdown 符号与超长 URL
- **长文本大幅提速 & 连接复用**：
  - 自适应小分块 + 滚动并发池（Azure 4 路并发 / Edge 2 路并发），实测 770 字中文合成耗时从 **10.3s 降至 3.6s**（热 Token **2.6s**）
  - Edge TTS 支持 **WebSocket 长连接复用（30s 空闲保活）**，连续朗读免重复握手
  - 新增「长文本加速与容错」：Edge 长文本或 `[Azure]` 专属音色自动借道 Azure 并发提速，任一通道 429/连接失败自动无缝降级兜底
- **协议与细节修复**：
  - 修复 Azure 认知服务 HTTP 401 时不失效旧 Token 及兜底缓存未校验过期时间的问题
  - 过滤 XML 1.0 非法控制字符；支持可调情感强度 `styleDegree`、英文旁白风格（`narration-professional` / `friendly` / `newscast-casual`）、`±5%` 精细语速与自定义语音覆盖
  - OpenAI 兼容网关新增 API Key（`Bearer` 鉴权）、可选 `model` 参数与长文本并发分块
  - `auto` 语种自动识别中/英/日/韩，不再硬编码中文音色

## Provider 说明

| Provider | 认证方式 | 协议 | 适用场景 |
|----------|---------|------|---------|
| `azure-cognitive`（高质感推荐） | MSTranslatorAndroidApp 签名 | HTTP REST | 功能最全：支持 DragonHD 音色、48kHz 音质、`<p>` 段落停顿、情感风格与 4 路并发 |
| `edge-tts` | Sec-MS-GEC 签名 | WebSocket | 免费稳定，支持 30s 连接复用；开启加速与容错后长文本与 DragonHD 音色会自动借道 Azure |
| `azure-trial` | 无需认证 | HTTP REST | Azure 官网体验接口，仅 WAV，易触发 429 限流 |
| `openai-gateway` | 可选 Bearer API Key | HTTP REST | 自建 OpenAI 兼容网关（如 `wangwangit/tts`、本机 `Kokoro-82M`、One-API 等） |

## 安装

1. 从 [Releases](https://github.com/Cunninger/bob-plugin-microsoft-tts/releases) 下载最新 `.bobplugin` 文件
2. 双击安装到 Bob：Bob 设置 → 服务 → 语音合成 → 添加 → 选择 **Microsoft TTS+**
3. 推荐配置：
   - **合成方案**：`Azure 认知服务`（或 `Edge TTS` + 开启「长文本加速与容错」）
   - **英文语音**：`Ava DragonHD` / `Andrew DragonHD`（美音）或 `Sonia DragonHD V3` / `Ryan DragonHD`（英音）
   - **音质**：`48kHz / 192kbps`
   - **语速**：`+0% 原生默认` 或 `+5% 微快`

## 配置项

| 配置 | 类型 | 默认 | 说明 |
|------|------|------|------|
| 合成方案 (`provider`) | menu | `edge-tts` | 选择主 TTS Provider |
| 长文本加速与容错 (`smartAcceleration`) | menu | `on` | 长文本/Azure 专属音色自动借道 Azure 并发提速，失败自动降级兜底 |
| 各语种语音 (`*-speaker`) | menu | 各语种旗舰音色 | 英文默认 `Ava DragonHD`，含美音/英音 DragonHD、Multilingual 与经典 Neural |
| 自定义语音 (`customVoice`) | text | 空 | 可选覆盖，支持任意微软 Voice ID（按语言前缀匹配）或自建网关音色名 |
| 语速 (`rate`) | menu | `+0%` | `-50% ~ +50%`，含 `±5%` 精细档；`+0%` 时 Azure 通道省略 `<prosody>` 保留原生质感 |
| 音调 (`pitch`) | menu | `+0Hz` | `-50Hz ~ +50Hz` |
| 音量 (`volume`) | menu | `+0%` | `-50% ~ +50%` |
| 音质 (`outputFormat`) | menu | `48kHz / 192kbps` | 共 6 档 MP3；Edge 遇 48kHz 自动回落 Edge 最高档 `24kHz / 160kbps` |
| 文本清洗与段落呼吸 (`textCleanup`) | menu | `on` | 修复 PDF 断行连字符、简化 Markdown/URL，多段落间插入自然停顿 |
| 情感风格 (`style`) & 强度 (`styleDegree`) | menu | `general` / `1.0` | 仅 Azure 传统 Neural 音色生效（DragonHD 自带上下文情感） |
| OpenAI 兼容网关地址 / Key / 模型 | text | 空 | 选 `openai-gateway` 时配置，支持 `Authorization: Bearer` 与自定义 `model` |

## 开发与构建

```bash
pnpm install
pnpm run typecheck   # 类型检查（含测试代码）
pnpm test            # 运行 54 项单元测试
pnpm run build       # 类型检查 + 测试 + 打包 .bobplugin
pnpm run clean       # 清理构建产物
```

## 致谢

- [zpj80231/bob-plugin-microsoft-tts](https://github.com/zpj80231/bob-plugin-microsoft-tts)：上游原项目，提供了清晰的 TypeScript 架构、测试体系与 Bob 兼容层
- [wangwangit/tts](https://github.com/wangwangit/tts)：Azure 认知服务签名协议的原始实现参考
- [rany2/edge-tts](https://github.com/rany2/edge-tts)：Edge Read Aloud 协议参考
- [bobtranslate.com](https://bobtranslate.com/)：Bob 插件平台
