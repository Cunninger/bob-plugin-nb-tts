/**
 * @module core/ssml
 * @description SSML（Speech Synthesis Markup Language）生成器。
 *
 * 针对语音质感与协议兼容性做了两层区分：
 * - `richSsml: true`（Azure 认知服务 / 体验服务）：
 *   1. 按音色前缀精确设置 `xml:lang`（如 `en-GB-Sonia:DragonHDLatestNeural` → `en-GB`）；
 *   2. 语速/音调/音量均为默认值时**省略 `<prosody>` 标签**，让 DragonHD/Multilingual
 *      走原生端到端韵律，避免额外声码器重采样带来的机械感；
 *   3. 多段落文本自动用 `<p>...</p>` 包裹并在段间插入自然 `<break>` 呼吸停顿；
 *   4. 支持可调 `styleDegree`，并对自带上下文情感的 DragonHD 音色默认跳过 `express-as`。
 * - `richSsml: false`（Edge TTS）：严格保持 Edge WebSocket 兼容的极简 SSML 结构。
 */

import type { SynthesisRequest } from '../types';

export interface BuildSsmlOptions {
    /** 是否启用 Azure 高级 SSML 特性（`<p>`、`<break>`、默认省略 `<prosody>`），默认 false 以兼容 Edge */
    richSsml?: boolean;
}

/** 段间呼吸停顿时长 */
const PARAGRAPH_BREAK_MS = '320ms';

/** 查词/极短词组前置防吞首音静音时长（缓解 AirPods / 蓝牙音频唤醒吞字） */
const SHORT_LOOKUP_LEADING_BREAK_MS = '120ms';

/**
 * 过滤 XML 1.0 禁止的控制字符（如 PDF/OCR 复制中常见的 `\x0B`、`\x0C` 等），
 * 避免 TTS 服务端返回 SSML 解析错误。
 */
export function stripInvalidXmlChars(value: string): string {
    return String(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
}

/**
 * 对字符串进行 XML 转义，过滤非法控制字符并替换 XML 特殊字符为对应实体引用。
 */
export function escapeXml(value: string): string {
    return stripInvalidXmlChars(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

/**
 * 根据音色名称前缀推导准确的 `xml:lang`（如 `en-GB-Sonia:DragonHDLatestNeural` → `en-GB`）。
 * 确保英式英语等子语种音色使用纯正的目标口音韵律。
 */
export function resolveVoiceLocale(voice: string, fallbackLocale: string): string {
    const match = String(voice || '').trim().match(/^([a-z]{2,3}-[A-Z]{2})(?:-|:|$)/);
    return match ? match[1] : fallbackLocale;
}

function isZeroPercent(value: string | undefined): boolean {
    if (!value) return true;
    return /^[+-]?0+%$/.test(value.trim());
}

function isZeroHz(value: string | undefined): boolean {
    if (!value) return true;
    return /^[+-]?0+Hz$/i.test(value.trim());
}

function isDragonHdVoice(voice: string): boolean {
    return /:DragonHD/i.test(voice);
}

function normalizeStyleDegree(value: string | undefined): string {
    const num = Number(value);
    if (!isFinite(num) || num <= 0) return '1.0';
    return String(Math.min(2, Math.max(0.01, num)));
}

/**
 * 判断文本是否属于“查词 / 极短词组”场景（单段、英文 ≤ 4 词或中文 ≤ 6 字）。
 */
export function isShortLookupText(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed || trimmed.includes('\n')) return false;
    if (trimmed.length > 48) return false;
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length > 4) return false;
    // 若含中文/日文/韩文，限制总长度在 6 字以内才算极短词查词
    if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/.test(trimmed)) {
        return trimmed.length <= 6;
    }
    return true;
}

/**
 * 将正文渲染为 SSML 内容体：
 * - 多段落包裹 `<p>` 并插入段间停顿；
 * - 单段查词/极短词组在启用 `leadingSilence` 时前置 120ms `<break>` 防止蓝牙/扬声器吞首音。
 */
function renderSsmlBody(text: string, richSsml: boolean, leadingSilence: boolean): string {
    if (!richSsml) {
        return escapeXml(text);
    }

    const paragraphs = text
        .split(/\n[ \t]*\n+/)
        .map((p) => p.trim())
        .filter((p) => p.length > 0);

    if (paragraphs.length <= 1) {
        const single = paragraphs[0] ?? text;
        const escaped = escapeXml(single);
        if (leadingSilence && isShortLookupText(single)) {
            return `<break time="${SHORT_LOOKUP_LEADING_BREAK_MS}"/>${escaped}`;
        }
        return escaped;
    }

    return paragraphs
        .map((p) => `<p>${escapeXml(p)}</p>`)
        .join(`<break time="${PARAGRAPH_BREAK_MS}"/>`);
}

/**
 * 根据语音合成参数构建完整的 SSML 字符串。
 */
export function buildSsml(options: SynthesisRequest, buildOptions: BuildSsmlOptions = {}): string {
    const richSsml = buildOptions.richSsml === true;
    const rate = options.rate || '+0%';
    const pitch = options.pitch || '+0Hz';
    const volume = options.volume || '+0%';
    const voiceLocale = resolveVoiceLocale(options.voice, options.locale);

    const escapedVoice = escapeXml(options.voice);
    const escapedLocale = escapeXml(voiceLocale);
    const escapedRate = escapeXml(rate);
    const escapedPitch = escapeXml(pitch);
    const escapedVolume = escapeXml(volume);
    const bodyXml = renderSsmlBody(options.text, richSsml, options.leadingSilence !== false);

    const isDefaultProsody = isZeroPercent(rate) && isZeroHz(pitch) && isZeroPercent(volume);
    // richSsml 下默认参数省略 <prosody>，避免对 DragonHD/Multilingual 触发不必要的韵律重采样。
    const innerXml = (richSsml && isDefaultProsody)
        ? bodyXml
        : `<prosody rate="${escapedRate}" pitch="${escapedPitch}" volume="${escapedVolume}">${bodyXml}</prosody>`;

    const trimmedStyle = (options.style || '').trim();
    const useExpressAs = Boolean(trimmedStyle)
        && trimmedStyle.toLowerCase() !== 'general'
        && !isDragonHdVoice(options.voice);

    if (useExpressAs) {
        const escapedStyle = escapeXml(trimmedStyle);
        const degree = escapeXml(normalizeStyleDegree(options.styleDegree));
        return `<speak xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" version="1.0" xml:lang="${escapedLocale}"><voice name="${escapedVoice}"><mstts:express-as style="${escapedStyle}" styledegree="${degree}">${innerXml}</mstts:express-as></voice></speak>`;
    }

    return `<speak xmlns="http://www.w3.org/2001/10/synthesis" version="1.0" xml:lang="${escapedLocale}"><voice name="${escapedVoice}">${innerXml}</voice></speak>`;
}
