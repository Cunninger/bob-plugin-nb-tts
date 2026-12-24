<div align="center">

<img src=".images/banner.png" alt="NB TTS Banner" width="100%" />

<h1>NB TTS</h1>

<p>
  <strong>Zero-API-Key · 48kHz DragonHD · Multi-Provider Concurrent TTS Plugin for Bob</strong>
</p>

<p>
  <a href="https://cunninger.github.io/bob-plugin-nb-tts/"><img src="https://img.shields.io/badge/🎧_Live_Audio_Demo-5s_A%2FB_Compare-0EA5E9?style=flat-square" alt="Live Audio Demo" /></a>
  <a href="https://bobtranslate.com/"><img src="https://img.shields.io/badge/Bob-1.8.0%2B-3B82F6?style=flat-square" alt="Bob 1.8.0+" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/releases/latest"><img src="https://img.shields.io/github/v/release/Cunninger/bob-plugin-nb-tts?style=flat-square&color=10B981&label=Release" alt="Latest Release" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/releases"><img src="https://img.shields.io/github/downloads/Cunninger/bob-plugin-nb-tts/total?style=flat-square&color=8B5CF6&label=Downloads" alt="Downloads" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Cunninger/bob-plugin-nb-tts/ci.yml?style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="https://github.com/Cunninger/bob-plugin-nb-tts/actions/workflows/health-check.yml"><img src="https://img.shields.io/github/actions/workflow/status/Cunninger/bob-plugin-nb-tts/health-check.yml?style=flat-square&label=Providers" alt="Provider Health" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
</p>

<p>
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="#-5-second-live-audio-demo">Live Demo</a> ·
  <a href="#-highlights">Highlights</a> ·
  <a href="#-benchmark">Benchmark</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-recommended-voices">Voices</a> ·
  <a href="#-smart-routing--providers">Providers</a> ·
  <a href="#-configuration">Configuration</a>
</p>

</div>

---

## 🎧 5-Second Live Audio Demo

> All clips are synthesized live by **NB TTS** with zero post-processing. Click below to open the interactive A/B comparison page (**Legacy 48kbps Jenny** vs **48kHz DragonHD US / UK V3 / Bilingual**):

<div align="center">
  <a href="https://cunninger.github.io/bob-plugin-nb-tts/">
    <img src=".images/demo-preview.png" alt="Click to Open NB TTS Interactive Audio Demo" width="92%" />
  </a>
  <p>
    <a href="https://cunninger.github.io/bob-plugin-nb-tts/"><strong>▶️ Open Interactive Audio Demo (Live Waveform &amp; A/B Switch)</strong></a>
    &nbsp;·&nbsp;
    <a href="https://cunninger.github.io/bob-plugin-nb-tts/demo-compare.mp4">📺 Watch 21s Comparison Video (MP4)</a>
  </p>
</div>

---

## ✨ Highlights

<table>
  <tr>
    <td width="50%">
      <strong>🎙️ Studio-Grade Audio (DragonHD + 48kHz)</strong><br />
      Includes 14 flagship Microsoft <strong>DragonHD (incl. V3)</strong> US/UK English voices and 75+ multilingual voices. Defaults to <strong>48kHz / 192kbps MP3</strong> for crisp high-frequency clarity, gracefully falling back to Edge's max <code>24kHz / 160kbps</code> when needed.
    </td>
    <td width="50%">
      <strong>⚡ Up to 4× Faster Long-Text Synthesis</strong><br />
      Adaptive micro-chunking with a rolling concurrency pool (4-way Azure / 2-way Edge) plus <strong>30s WebSocket keep-alive reuse</strong> for Edge TTS—eliminating redundant handshakes during continuous reading.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>🌊 Natural Prosody &amp; Smart Text Cleanup</strong><br />
      Omits redundant <code>&lt;prosody&gt;</code> tags on Azure default settings to preserve native acoustic cadence. Automatically fixes PDF hyphenated line-breaks, cleans Markdown/long URLs, and inserts natural paragraph pauses.
    </td>
    <td width="50%">
      <strong>🛡️ Smart Acceleration &amp; Seamless Failover</strong><br />
      Automatically routes long text or Azure-exclusive DragonHD voices through Azure's 4-way pipeline and fails over transparently on HTTP 429 or network errors. Also supports custom <strong>OpenAI-compatible gateways</strong> (Bearer auth + custom <code>model</code>).
    </td>
  </tr>
</table>

---

## 📊 Benchmark

> Measured on a 770-character Chinese passage, comparing serial synthesis against adaptive concurrent chunking.

| Mode | Latency | Speedup | Notes |
| :--- | :---: | :---: | :--- |
| Serial synthesis | `10.3s` | `1.0×` | Single sequential request |
| **NB TTS (Cold start)** | **`3.6s`** | **`2.9×`** | Adaptive chunking + 4-way Azure concurrency |
| **NB TTS (Warm token / Reuse)** | **`2.6s`** | **`4.0×`** | Cached token or 30s WebSocket keep-alive reuse |

---

## 🚀 Quick Start

1. Download the latest `bob-plugin-nb-tts-v*.bobplugin` from [**Releases**](https://github.com/Cunninger/bob-plugin-nb-tts/releases/latest).
2. Double-click to install in Bob, then go to **Bob Preferences → Services → TTS → `+` → `NB TTS`**.
3. No API key required—start listening right away with built-in automatic update checks.

> [!IMPORTANT]
> **Upgrading from Microsoft TTS+ (v1.5.0 or earlier)?** Since v1.5.1 the plugin identifier is `io.cunninger.bob-plugin-nb-tts`, so Bob treats it as a new plugin and the old one **will not auto-update**. Install NB TTS manually, then remove the old Microsoft TTS+ from Bob's plugin list.

> [!TIP]
> **Recommended Preset**
> - **Provider**: `Azure Cognitive` (or `Edge TTS` with **Smart Acceleration & Failover** enabled)
> - **English Voice**: `Ava DragonHD` / `Andrew DragonHD` (US) or `Sonia DragonHD V3` / `Ryan DragonHD` (UK)
> - **Audio Quality**: `48kHz / 192kbps`
> - **Speed**: `+0%` (native prosody, no resampling) or `+5%` (crisp podcast pace)
> - **Text Cleanup & Paragraph Breathing**: `On`

---

## 🎧 Recommended Voices

75+ built-in voices with `auto` language detection (Chinese / English / Japanese / Korean) and automatic SSML `xml:lang` matching (`en-US`, `en-GB`, etc.):

| Language / Use Case | Top Picks | Highlights |
| :--- | :--- | :--- |
| **US English** | `★ Ava DragonHD` / `★ Andrew DragonHD` (incl. V3) | Lifelike cadence and contextual emotion for reading & lookup |
| **UK English** | `★ Sonia DragonHD V3` / `★ Ryan DragonHD` / `★ Ada DragonHD` | Authentic British articulation with automatic `en-GB` SSML |
| **Chinese** | `Xiaoxiao` / `XiaoxiaoMultilingual` / `Yunxi` / `Yunyang` | Smooth and natural across dialogue, narration, and news |
| **Japanese / Korean** | `Nanami` / `Keita` / `SunHi` | Clear articulation ideal for language learners |
| **Custom Override** | Any `customVoice` ID | Use any Microsoft Neural Voice ID or self-hosted voice (e.g. `Kokoro-82M`) |

---

## 🧠 Smart Routing & Providers

```mermaid
flowchart LR
    A["Selected Text"] --> B["Text Cleanup & Chunking"]
    B --> C{"Smart Router"}
    C -->|"Default / Short Text"| D["Edge TTS<br/>30s WS Keep-Alive"]
    C -->|"Long Text / DragonHD / Azure"| E["Azure Cognitive<br/>4-Way Concurrency · 48kHz"]
    C -->|"Custom Endpoint"| F["OpenAI-Compatible Gateway<br/>Bearer Auth · Chunking"]
    D -.->|"Auto Failover on 429/Error"| E
    E -.->|"Auto Failover on 429/Error"| D
    D --> G["Seamless Audio Output"]
    E --> G
    F --> G
```

| Provider | Auth | Protocol | Best For |
| :--- | :--- | :---: | :--- |
| **`azure-cognitive`** (Recommended) | MSTranslator signature (Zero Key) | HTTP REST | Full feature set: DragonHD voices, 48kHz MP3, `<p>` paragraph pauses, styles & 4-way concurrency |
| **`edge-tts`** (Default) | Sec-MS-GEC signature (Zero Key) | WebSocket | Free and stable with 30s connection reuse; auto-routes long text & DragonHD to Azure when Smart Acceleration is on |
| **`azure-trial`** | None | HTTP REST | Azure web trial endpoint (WAV only, stricter rate limits) |
| **`openai-gateway`** | Optional `Bearer` API Key | HTTP REST | Self-hosted or third-party OpenAI-compatible TTS (`Kokoro-82M`, One-API, `wangwangit/tts`, etc.) |

---

## ⚙️ Configuration

<details>
<summary>Click to expand all configuration options</summary>

| Option | Type | Default | Description |
| :--- | :---: | :---: | :--- |
| Provider (`provider`) | menu | `edge-tts` | Primary TTS engine |
| Smart Acceleration (`smartAcceleration`) | menu | `on` | Auto-routes long text / Azure-only voices via Azure 4-way concurrency with seamless failover |
| Language Voices (`*-speaker`) | menu | Flagship voice per language | English defaults to `Ava DragonHD`; includes US/UK DragonHD, Multilingual & Neural voices |
| Custom Voice (`customVoice`) | text | Empty | Optional override accepting any Microsoft Voice ID or custom gateway voice |
| Rate (`rate`) | menu | `+0%` | `-50%` to `+50%` including `±5%` steps; `+0%` omits `<prosody>` on Azure for native fidelity |
| Pitch (`pitch`) | menu | `+0Hz` | `-50Hz` to `+50Hz` |
| Volume (`volume`) | menu | `+0%` | `-50%` to `+50%` |
| Audio Quality (`outputFormat`) | menu | `48kHz / 192kbps` | 6 MP3 tiers; Edge auto-falls back to `24kHz / 160kbps` for 48kHz selections |
| Text Cleanup (`textCleanup`) | menu | `on` | Fixes PDF hyphenation/line-breaks, cleans Markdown/URLs, adds natural paragraph pauses |
| Style & Degree (`style` / `styleDegree`) | menu | `general` / `1.0` | Applies to classic Azure Neural voices (DragonHD handles contextual emotion natively) |
| OpenAI Gateway Endpoint / Key / Model | text | Empty | Used by `openai-gateway`, supporting `Authorization: Bearer` and custom `model` |

</details>

---

## 🛠️ Development

<details>
<summary>Click to expand local development, testing, and build commands</summary>

```bash
pnpm install
pnpm run typecheck   # TypeScript typecheck (including tests)
pnpm test            # Run all unit tests
pnpm run smoke       # Live check of every zero-key provider (runs daily via GitHub Actions)
pnpm run build       # Typecheck + tests + package .bobplugin
pnpm run clean       # Remove dist / release artifacts
```

- Uses an independent plugin identifier (`io.cunninger.bob-plugin-nb-tts`), so it can coexist alongside other TTS plugins with independent auto-updates.
- See [CHANGELOG.md](./CHANGELOG.md) for version history.

</details>

---

## 🙏 Credits

Built with appreciation for the open-source projects and tools that made this possible:

- [zpj80231/bob-plugin-microsoft-tts](https://github.com/zpj80231/bob-plugin-microsoft-tts) — Upstream TypeScript architecture, test suite, and Bob compatibility shim
- [wangwangit/tts](https://github.com/wangwangit/tts) — Reference implementation for Azure Cognitive signature auth
- [rany2/edge-tts](https://github.com/rany2/edge-tts) — Edge Read Aloud protocol reference
- [Bob](https://bobtranslate.com/) — macOS translation & OCR platform

<div align="center">
  <sub>If NB TTS makes your reading and listening smoother, consider giving it a ⭐ Star!</sub>
</div>
