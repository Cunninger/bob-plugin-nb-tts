<div align="center">

<img src=".images/banner.png" alt="NB TTS Banner" width="100%" />

<h1>NB TTS</h1>

<p>
  <strong>免 API Key · 48kHz DragonHD · 多通道并发加速的 Bob 语音合成插件</strong>
</p>

<p>
  <a href="https://cunninger.github.io/bob-plugin-nb-tts/"><img src="https://img.shields.io/badge/🎧_Live_Audio_Demo-5s_A%2FB_对比试听-0EA5E9?style=flat-square" alt="Live Audio Demo" /></a>
  <a href="https://bobtranslate.com/"><img src="https://img.shields.io/badge/Bob-1.8.0%2B-3B82F6?style=flat-square" alt="Bob 1.8.0+" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/releases/latest"><img src="https://img.shields.io/github/v/release/Cunninger/bob-plugin-nb-tts?style=flat-square&color=10B981&label=Release" alt="Latest Release" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/releases"><img src="https://img.shields.io/github/downloads/Cunninger/bob-plugin-nb-tts/total?style=flat-square&color=8B5CF6&label=Downloads" alt="Downloads" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Cunninger/bob-plugin-nb-tts/ci.yml?style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/actions/workflows/health-check.yml"><img src="https://img.shields.io/github/actions/workflow/status/Cunninger/bob-plugin-nb-tts/health-check.yml?style=flat-square&label=Providers" alt="Provider Health" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
</p>

<p>
  <strong>简体中文</strong> · <a href="./README_EN.md">English</a>
</p>

<p>
  <a href="#-5-秒在线试听对比">在线试听</a> ·
  <a href="#-核心亮点">核心亮点</a> ·
  <a href="#-性能实测">性能实测</a> ·
  <a href="#-快速开始">快速开始</a> ·
  <a href="#-音色推荐">音色推荐</a> ·
  <a href="#-智能路由与引擎对比">引擎对比</a> ·
  <a href="#-完整配置项">完整配置</a>
</p>

</div>

---

## 🎧 5 秒在线试听对比

> 以下样本均由 **NB TTS** 插件真实合成（零后期处理），点击下图打开交互式试听页，直接 A/B 切换对比 **传统 48kbps Jenny** 与 **48kHz DragonHD（美音 / 英音 V3 / 中英混读）**：

<div align="center">
  <a href="https://cunninger.github.io/bob-plugin-nb-tts/">
    <img src=".images/demo-preview.png" alt="Click to Open NB TTS Interactive Audio Demo" width="92%" />
  </a>
  <p>
    <a href="https://cunninger.github.io/bob-plugin-nb-tts/"><strong>▶️ 打开交互式 5 秒试听页（含实时声波 &amp; 一键 A/B 对比）</strong></a>
    &nbsp;·&nbsp;
    <a href="https://cunninger.github.io/bob-plugin-nb-tts/demo-compare.mp4">📺 观看 21 秒三段对比视频 (MP4)</a>
  </p>
</div>

---

## ✨ 核心亮点

<table>
  <tr>
    <td width="50%">
      <strong>🎙️ 录音棚级音质（DragonHD + 48kHz）</strong><br />
      内置 14 个微软最新 <strong>DragonHD（含 V3）</strong> 美音/英音旗舰音色与 75+ 多语种角色；默认输出 <strong>48kHz / 192kbps MP3</strong> 保留高频齿音与空气感，Edge 通道自动回落至最高档 <code>24kHz / 160kbps</code>。
    </td>
    <td width="50%">
      <strong>⚡ 长文本近 4 倍提速 &amp; 连接复用</strong><br />
      自适应小分块 + 滚动并发池（Azure 4 路并发 / Edge 2 路并发），配合 Edge TTS <strong>WebSocket 30s 空闲长连接复用</strong>，连续划词朗读免重复握手，告别漫长等待。
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>🌊 去机械感 &amp; 划词文本清洗</strong><br />
      Azure 通道在默认参数下自动省略多余 <code>&lt;prosody&gt;</code> 标签，保留原生声学韵律；自动修复 PDF/网页复制的连字符断词与假换行、清理 Markdown/超长 URL，并在多段落间插入自然呼吸停顿。
    </td>
    <td width="50%">
      <strong>🛡️ 智能加速 &amp; 多通道容错兜底</strong><br />
      Edge 遇到长文本或 <code>[Azure]</code> 专属音色时自动借道 Azure 并发提速；任一通道 429 限流或异常时无缝降级。同时支持自建 <strong>OpenAI 兼容网关</strong>（Bearer Key + 自定义模型）。
    </td>
  </tr>
</table>

---

## 📊 性能实测

> 测试条件：770 字中文长文本划词合成，对比传统串行请求与本插件自适应分块并发池。

| 方案 | 耗时 | 相对提速 | 说明 |
| :--- | :---: | :---: | :--- |
| 传统串行合成 | `10.3s` | `1.0×` | 单路请求，长文本等待明显 |
| **NB TTS（冷启动）** | **`3.6s`** | **`2.9×`** | 自适应小分块 + Azure 4 路滚动并发 |
| **NB TTS（热 Token / 复用）** | **`2.6s`** | **`4.0×`** | Token 缓存命中或 WebSocket 30s 长连接复用 |

---

## 🚀 快速开始

1. 前往 [**Releases**](https://github.com/Cunninger/bob-plugin-nb-tts/releases/latest) 下载最新的 `bob-plugin-nb-tts-v*.bobplugin` 安装包。
2. 双击安装包导入 Bob，随后进入：**Bob 设置 → 服务 → 语音合成 → `+` 添加 → 选择 `NB TTS`**。
3. 无需填写任何 API Key，直接点击朗读即可使用，并支持 Bob 内置自动检查更新。

> [!IMPORTANT]
> **从旧版 Microsoft TTS+（v1.5.0 及更早）升级？** 自 v1.5.1 起插件标识改为 `io.cunninger.bob-plugin-nb-tts`，Bob 会把它识别为新插件，旧版**不会自动更新**。请手动安装 NB TTS，确认可用后在 Bob 插件列表中删除旧的 Microsoft TTS+。

> [!TIP]
> **开箱即用最佳配置（v1.6.0 已全部设为默认）**
> - **合成方案**：`Azure 认知服务（推荐）`（可选填自带 **Azure 官方免费 50 万字/月 Key** 作为零风险保险）
> - **英文语音**：美音 `Ava DragonHD` / `Andrew DragonHD`；英音 `Sonia DragonHD V3` / `Ryan DragonHD`
> - **音质**：`48kHz / 192kbps`
> - **语速**：`+0% 原生默认`（保留原生韵律不重采样）或 `+5% 微快`（英文播客感）
> - **查词防吞首音 & 文本清洗**：`开启`（防 AirPods 吞单词开头辅音 + 清理 PDF 断行/论文角标/单词引号逗号）

---

## 🎧 音色推荐

内置 75+ 精选音色，支持 `auto` 语种自动识别中 / 英 / 日 / 韩（自动匹配 `en-US` / `en-GB` 等 SSML `xml:lang`），也支持通过「自定义语音」覆盖任意微软 Voice ID 或自建网关音色：

| 语种 / 场景 | 推荐音色 | 风格特点 |
| :--- | :--- | :--- |
| **美式英语** | `★ Ava DragonHD` / `★ Andrew DragonHD`（含 V3） | 自然呼吸感与语境情感极佳，精读/查词首选 |
| **英式英语** | `★ Sonia DragonHD V3` / `★ Ryan DragonHD` / `★ Ada DragonHD` | 质感细腻纯正，自动切换 `en-GB` 声学发音 |
| **简体中文** | `晓晓` / `晓晓多语言` / `云希` / `云扬` | 稳定流畅，覆盖日常对话、旁白与新闻播报 |
| **日语 / 韩语** | `七海 (Nanami)` / `圭太 (Keita)` / `선히 (SunHi)` | 清晰自然，适合外语学习跟读 |
| **自定义扩展** | 填写任意 `customVoice` | 自由指定任意微软 Neural ID 或本地 `Kokoro-82M` 等网关音色 |

---

## 🧠 智能路由与引擎对比

```mermaid
flowchart LR
    A["划词文本输入"] --> B["文本清洗与段落分段"]
    B --> C{"路由决策"}
    C -->|"默认 / 短文本"| D["Edge TTS<br/>WebSocket 30s 复用"]
    C -->|"长文本 / DragonHD / Azure 模式"| E["Azure 认知服务<br/>4 路并发 · 48kHz"]
    C -->|"自定义端点"| F["OpenAI 兼容网关<br/>Bearer 鉴权 · 并发分块"]
    D -.->|"429 或异常自动降级"| E
    E -.->|"429 或异常自动降级"| D
    D --> G["无损拼接音频输出"]
    E --> G
    F --> G
```

| Provider | 认证方式 | 协议 | 适用场景 |
| :--- | :--- | :---: | :--- |
| **`azure-cognitive`**（默认推荐） | MSTranslator 签名（免 Key，后台静默续期） | HTTP REST | 功能最全：支持 DragonHD 音色、48kHz 音质、`<p>` 段落呼吸、防吞首音与 4 路并发 |
| **`edge-tts`** | Sec-MS-GEC 签名（免 Key） | WebSocket | 免费稳定，支持 30s 连接复用；开启智能加速后长文本与 DragonHD 会自动借道 Azure |
| **`azure-official`** | 自带官方 Region + Key（免费 50 万字/月） | HTTP REST | 零逆向签名风险、完整支持 DragonHD 与 48kHz，也可作为免 Key 通道的终极兜底 |
| **`azure-trial`** | 无需认证 | HTTP REST | Azure 官网体验接口，仅 WAV 格式，易触发 429 限流 |
| **`openai-gateway`** | 可选 `Bearer` API Key | HTTP REST | 接入自建或第三方 OpenAI 兼容语音服务（如 `Kokoro-82M`、One-API、`wangwangit/tts`） |

---

## ⚙️ 完整配置项

<details>
<summary>点击展开全部配置参数说明</summary>

| 配置项 | 类型 | 默认值 | 说明 |
| :--- | :---: | :---: | :--- |
| 合成方案 (`provider`) | menu | `edge-tts` | 选择主 TTS Provider |
| 长文本加速与容错 (`smartAcceleration`) | menu | `on` | 长文本或 `[Azure]` 专属音色自动借道 Azure 并发提速，失败无缝降级兜底 |
| 各语种语音 (`*-speaker`) | menu | 各语种旗舰音色 | 英文默认 `Ava DragonHD`，含美音/英音 DragonHD、Multilingual 与经典 Neural |
| 自定义语音 (`customVoice`) | text | 空 | 可选覆盖，支持任意微软 Voice ID（按语言前缀自动匹配）或自建网关音色名 |
| 语速 (`rate`) | menu | `+0%` | `-50% ~ +50%`，含 `±5%` 精细档；`+0%` 时 Azure 通道省略 `<prosody>` 保留原生质感 |
| 音调 (`pitch`) | menu | `+0Hz` | `-50Hz ~ +50Hz` |
| 音量 (`volume`) | menu | `+0%` | `-50% ~ +50%` |
| 音质 (`outputFormat`) | menu | `48kHz / 192kbps` | 共 6 档 MP3；Edge 遇 48kHz 自动回落至 Edge 最高档 `24kHz / 160kbps` |
| 文本清洗与段落呼吸 (`textCleanup`) | menu | `on` | 修复 PDF 断行连字符、简化 Markdown/URL，多段落间插入自然停顿 |
| 情感风格 (`style`) & 强度 (`styleDegree`) | menu | `general` / `1.0` | 仅 Azure 传统 Neural 音色生效（DragonHD 自带上下文自适应情感） |
| OpenAI 兼容网关地址 / Key / 模型 | text | 空 | 选 `openai-gateway` 时配置，支持 `Authorization: Bearer` 与自定义 `model` |

</details>

---

## 🛠️ 开发与构建

<details>
<summary>点击展开本地开发、测试与打包命令</summary>

```bash
pnpm install
pnpm run typecheck   # TypeScript 类型检查（含测试代码）
pnpm test            # 运行全部单元测试
pnpm run smoke       # 真实联网检查各免 Key 通道是否可用（每日由 GitHub Actions 定时执行）
pnpm run build       # 类型检查 + 单元测试 + 打包 .bobplugin
pnpm run clean       # 清理 dist / release 构建产物
```

- 插件使用独立标识符 `io.cunninger.bob-plugin-nb-tts`，可与其它同类插件共存并独立检查更新。
- 变更记录请查看 [CHANGELOG.md](./CHANGELOG.md)。

</details>

---

## 🙏 致谢

感谢以下优秀开源项目与平台为本项目提供的灵感与基础：

- [zpj80231/bob-plugin-microsoft-tts](https://github.com/zpj80231/bob-plugin-microsoft-tts) — 提供了清晰的 TypeScript 插件架构、测试体系与 Bob 兼容层基础
- [wangwangit/tts](https://github.com/wangwangit/tts) — Azure 认知服务签名协议实现参考
- [rany2/edge-tts](https://github.com/rany2/edge-tts) — Edge Read Aloud 协议参考
- [Bob](https://bobtranslate.com/) — 优秀的 macOS 翻译与 OCR 工具平台

<div align="center">
  <sub>如果这个插件让你的英文阅读和查词体验更丝滑，欢迎点一个 ⭐ Star 支持一下！</sub>
</div>
