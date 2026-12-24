/**
 * @file 语音合成请求参数构建
 * @description 将 Bob 运行时传入的查询参数和选项转换为标准化的 SynthesisRequest 对象。
 */

import { defaultVoices, supportedLanguages } from '../config';
import type { BobLang, BobQuery, Locale, ProviderId, SynthesisRequest } from '../types';
import { makeError } from '../util/error';
import type { OptionBag } from '../runtime/bob-options';
import { readOption } from '../runtime/bob-options';
import { resolveProviderId } from '../providers';
import { normalizeTextForSpeech } from '../core/text-normalize';

/** Bob 语种代码到 Azure Locale 的映射表 */
const langMap = new Map<BobLang, Locale>(supportedLanguages);

/** 返回插件支持的语言列表 */
export function supportLanguages(): BobLang[] {
    return supportedLanguages.map(([standardLang]) => standardLang);
}

/**
 * 当 Bob 传入 `auto` 时，基于字符集分布轻量推断最合适的语音语种，
 * 避免英文/日文/韩文文本被硬编码为中文语音朗读。
 */
export function detectLocaleFromText(text: string): Locale {
    let kana = 0;
    let hangul = 0;
    let han = 0;
    let latin = 0;

    for (const ch of text) {
        const code = ch.codePointAt(0);
        if (code == null) continue;
        if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0xff66 && code <= 0xff9f)) {
            kana++;
        } else if ((code >= 0xac00 && code <= 0xd7af)
            || (code >= 0x1100 && code <= 0x11ff)
            || (code >= 0x3130 && code <= 0x318f)) {
            hangul++;
        } else if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) {
            han++;
        } else if ((code >= 0x0041 && code <= 0x005a) || (code >= 0x0061 && code <= 0x007a)) {
            latin++;
        }
    }

    if (kana > 0 && kana >= hangul) return 'ja-JP';
    if (hangul > 0 && hangul > kana) return 'ko-KR';
    if (han === 0 && latin > 0) return 'en-US';
    if (latin > han * 4 && latin >= 12) return 'en-US';
    return 'zh-CN';
}

/** 将 Bob 语种代码解析为 Azure Locale，不支持时抛出错误 */
export function resolveLocale(lang: string, text = ''): Locale {
    if (lang === 'auto') {
        return text ? detectLocaleFromText(text) : 'zh-CN';
    }
    const locale = langMap.get(lang as BobLang);
    if (!locale) {
        throw makeError('unsupportLanguage', '不支持该语种');
    }
    return locale;
}

/** 从 Bob 选项中读取 Provider 标识，未知值回退到默认 Provider */
export function readProviderOption(options: OptionBag): ProviderId {
    const raw = readOption(options, 'provider') || undefined;
    const customEndpoint = (readOption(options, 'ttsEndpoint') || '').trim();
    const azureRegion = (readOption(options, 'azureSpeechRegion') || '').trim();
    const azureKey = (readOption(options, 'azureSpeechKey') || '').trim();
    return resolveProviderId(raw, customEndpoint, azureRegion, azureKey);
}

/**
 * 解析可选的自定义语音覆盖配置。
 *
 * 支持两种写法：
 * - 单音色名（如 `en-GB-Sonia:DragonHDV3Neural`）：自动按语言前缀（`en` 匹配 `en-US`）仅覆盖对应语种；
 * - 逗号/分号分隔的多音色列表（如 `en-GB-Sonia:DragonHDV3Neural, zh-CN-XiaoxiaoMultilingualNeural`）。
 */
export function resolveCustomVoice(customVoiceRaw: string | undefined, locale: Locale): string | undefined {
    const raw = (customVoiceRaw || '').trim();
    if (!raw) return undefined;

    const targetLangPrefix = locale.split('-')[0].toLowerCase();
    const entries = raw.split(/[,;\n]+/).map((item) => item.trim()).filter(Boolean);

    for (const entry of entries) {
        const prefixMatch = entry.match(/^([a-z]{2,3})-[A-Z]{2}-/i);
        if (prefixMatch) {
            if (prefixMatch[1].toLowerCase() === targetLangPrefix) {
                return entry;
            }
            continue;
        }
        // 非标准微软前缀的自定义音色名（如自建网关的 `af_heart` / `alloy`），仅单条时直接生效
        if (entries.length === 1) {
            return entry;
        }
    }

    return undefined;
}

/**
 * 构建语音合成请求参数
 */
export function createSynthesisRequest(query: BobQuery, options: OptionBag): SynthesisRequest {
    const rawText = query.text.trim();
    const cleanupOption = (readOption(options, 'textCleanup') || 'on').trim().toLowerCase();
    const textCleanup = cleanupOption !== 'off' && cleanupOption !== 'false' && cleanupOption !== '0';
    const text = textCleanup ? normalizeTextForSpeech(rawText) : rawText;

    const locale = resolveLocale(query.lang, text);
    const smartOption = (readOption(options, 'smartAcceleration') || 'on').trim().toLowerCase();
    const silenceOption = (readOption(options, 'leadingSilence') || 'on').trim().toLowerCase();
    const customVoice = resolveCustomVoice(readOption(options, 'customVoice'), locale);

    return {
        providerId: readProviderOption(options),
        text,
        locale,
        voice: customVoice || readOption(options, `${locale}-speaker`) || defaultVoices[locale],
        rate: readOption(options, 'rate') || '+0%',
        pitch: readOption(options, 'pitch') || '+0Hz',
        volume: readOption(options, 'volume') || '+0%',
        style: readOption(options, 'style') || 'general',
        styleDegree: readOption(options, 'styleDegree') || '1.0',
        outputFormat: readOption(options, 'outputFormat') || 'audio-48khz-192kbitrate-mono-mp3',
        customEndpoint: (readOption(options, 'ttsEndpoint') || '').trim(),
        apiKey: (readOption(options, 'ttsApiKey') || '').trim(),
        ttsModel: (readOption(options, 'ttsModel') || '').trim(),
        azureRegion: (readOption(options, 'azureSpeechRegion') || '').trim(),
        azureKey: (readOption(options, 'azureSpeechKey') || '').trim(),
        smartAcceleration: smartOption !== 'off' && smartOption !== 'false' && smartOption !== '0',
        textCleanup,
        leadingSilence: silenceOption !== 'off' && silenceOption !== 'false' && silenceOption !== '0',
    };
}
