/**
 * @file Provider 路由中心
 * @description TTS Provider 的注册、解析、智能提速路由、自动降级与通用音频缓存。
 */

import type { ProviderId, SynthesisProvider, SynthesisRequest } from '../types';
import { VALID_PROVIDER_IDS } from '../types';
import { makeError } from '../util/error';
import { normalizeBytes } from '../util/bytes';
import { looksLikeAudioBytes } from '../core/audio';
import { AudioCache } from '../core/audio-cache';
import { estimateSpeechUnits } from '../core/tts-timeout';
import { synthesizeViaAzureCognitive } from './azure-cognitive';
import { synthesizeViaAzureTrial } from './azure-trial';
import { resolveOutputFormat as resolveEdgeOutputFormat, synthesizeViaEdgeTts } from './edge-tts';
import { resolveOpenAiSpeechEndpoint, synthesizeViaOpenAiGateway } from './openai-gateway';

/** 默认 Provider 注册表 */
const defaultProviders: Record<ProviderId, SynthesisProvider> = {
    'azure-cognitive': synthesizeViaAzureCognitive,
    'edge-tts': synthesizeViaEdgeTts,
    'azure-trial': synthesizeViaAzureTrial,
    'openai-gateway': synthesizeViaOpenAiGateway,
};

/**
 * 菜单中仅 Azure 认知服务支持的音色集合（Edge TTS 端点不支持）。
 * 当启用智能加速与容错且用户选中这些音色时，自动路由到 Azure 认知服务，避免 Edge 报错。
 */
export const AZURE_ONLY_VOICES = new Set([
    'zh-CN-XiaochenNeural',
    'zh-CN-XiaohanNeural',
    'zh-CN-XiaomengNeural',
    'zh-CN-XiaomoNeural',
    'zh-CN-XiaoqiuNeural',
    'zh-CN-XiaoruiNeural',
    'zh-CN-XiaoshuangNeural',
    'zh-CN-XiaoxuanNeural',
    'zh-CN-XiaoyanNeural',
    'zh-CN-XiaoyouNeural',
    'zh-CN-XiaozhenNeural',
    'zh-CN-YunfengNeural',
    'zh-CN-YunhaoNeural',
    'zh-CN-YunyeNeural',
    'zh-CN-YunzeNeural',
    'en-US-JennyMultilingualNeural',
    'en-US-AmberNeural',
    'en-US-AshleyNeural',
    'en-US-BrandonNeural',
    'en-US-CoraNeural',
    'en-US-DavisNeural',
    'en-US-ElizabethNeural',
    'en-US-JacobNeural',
    'en-US-JaneNeural',
    'en-US-JasonNeural',
    'en-US-MonicaNeural',
    'en-US-NancyNeural',
    'en-US-SaraNeural',
    'en-US-TonyNeural',
    'en-US-AIGenerate1Neural',
    'en-US-AIGenerate2Neural',
    'ja-JP-AoiNeural',
    'ja-JP-DaichiNeural',
    'ja-JP-MayuNeural',
    'ja-JP-NaokiNeural',
    'ja-JP-ShioriNeural',
    'ko-KR-BongJinNeural',
    'ko-KR-GookMinNeural',
    'ko-KR-JiMinNeural',
    'ko-KR-SeoHyeonNeural',
    'ko-KR-SoonBokNeural',
    'ko-KR-YuJinNeural',
]);

/**
 * 判断音色是否仅 Azure 认知服务支持（Edge TTS 不支持 DragonHD、Turbo 及部分扩展音色）。
 */
export function isAzureOnlyVoice(voice: string): boolean {
    return AZURE_ONLY_VOICES.has(voice)
        || /:DragonHD/i.test(voice)
        || /Turbo/i.test(voice);
}

/** Edge 模式下触发长文本自动借道 Azure 并发加速的有效发音单位阈值（约 180 汉字或 720 英文字母） */
const SMART_LONG_TEXT_UNITS_THRESHOLD = 180;

/** 成功音频缓存时长（毫秒） */
const AUDIO_CACHE_TTL_MS = 5 * 60 * 1000;

/** 成功音频缓存总字节上限 */
const AUDIO_CACHE_MAX_TOTAL_BYTES = 16 * 1024 * 1024;

/** 单条音频进入缓存的最大字节数 */
const AUDIO_CACHE_MAX_ENTRY_BYTES = 8 * 1024 * 1024;

/** 最多保留的缓存条目数 */
const AUDIO_CACHE_MAX_ENTRIES = 10;

/** 所有 Provider 共用的音频缓存 */
const audioCache = new AudioCache(
    AUDIO_CACHE_TTL_MS,
    AUDIO_CACHE_MAX_TOTAL_BYTES,
    AUDIO_CACHE_MAX_ENTRY_BYTES,
    AUDIO_CACHE_MAX_ENTRIES,
);

/**
 * 构造音频缓存 key
 * @description 仅纳入对最终音频有实际影响的参数，按各 Provider 真实生效参数归一化。
 */
function buildCacheKey(request: SynthesisRequest, providerId: ProviderId): string {
    const effectiveStyle = providerId === 'edge-tts' ? '' : request.style;
    const effectiveStyleDegree = providerId === 'edge-tts' || !effectiveStyle || effectiveStyle === 'general'
        ? ''
        : (request.styleDegree || '1.0');
    const effectiveFormat = providerId === 'edge-tts'
        ? resolveEdgeOutputFormat(request.outputFormat)
        : (providerId === 'azure-trial' ? 'wav-24k' : request.outputFormat);
    const endpointKey = providerId === 'openai-gateway'
        ? resolveOpenAiSpeechEndpoint(request.customEndpoint)
        : '';
    const modelKey = providerId === 'openai-gateway'
        ? (request.ttsModel || '').trim()
        : '';

    return JSON.stringify([
        providerId,
        endpointKey,
        modelKey,
        request.text,
        request.locale,
        request.voice,
        request.rate,
        request.pitch,
        request.volume,
        effectiveStyle,
        effectiveStyleDegree,
        effectiveFormat,
    ]);
}

const DEFAULT_PROVIDER_ID: ProviderId = 'edge-tts';

export function resolveProviderId(providerId: string | undefined, customEndpoint: string | undefined): ProviderId {
    if (!providerId || !VALID_PROVIDER_IDS.has(providerId as ProviderId)) {
        return DEFAULT_PROVIDER_ID;
    }
    if (providerId === 'openai-gateway') {
        if (!customEndpoint || !/^https?:\/\//i.test(customEndpoint.trim())) {
            throw makeError('api', '已选择 OpenAI 兼容网关，但网关地址为空或不是 HTTP(S) URL');
        }
        return 'openai-gateway';
    }
    return providerId as ProviderId;
}

/**
 * 规划本次请求的 Provider 尝试顺序（主选 + 可选自动降级）。
 */
export function planProviderOrder(request: SynthesisRequest, primary: ProviderId): ProviderId[] {
    if (request.smartAcceleration === false) {
        return [primary];
    }

    const azureOnly = isAzureOnlyVoice(request.voice);
    const units = estimateSpeechUnits(request.text);

    if (primary === 'edge-tts') {
        // 1. DragonHD / 仅 Azure 音色：直接走 Azure 认知服务，避免 Edge 必然失败。
        if (azureOnly) {
            return ['azure-cognitive'];
        }
        // 2. 长文本：Azure 认知服务 4 路 HTTP 并发明显快于 Edge WebSocket 握手+合成；
        //    若 Azure 异常则无缝回退 Edge TTS。
        if (units >= SMART_LONG_TEXT_UNITS_THRESHOLD) {
            return ['azure-cognitive', 'edge-tts'];
        }
        // 3. 短文本：Edge TTS 优先（连接复用极快），遇到 429/403 耗尽重试时自动降级 Azure。
        return ['edge-tts', 'azure-cognitive'];
    }

    if (primary === 'azure-cognitive' && !azureOnly) {
        return ['azure-cognitive', 'edge-tts'];
    }

    return [primary];
}

async function runSingleProvider(
    providerId: ProviderId,
    request: SynthesisRequest,
    providers: Record<ProviderId, SynthesisProvider>,
): Promise<number[]> {
    const provider = providers[providerId];
    if (!provider) {
        throw makeError('api', `未找到 TTS Provider：${providerId}`);
    }
    const resolvedRequest: SynthesisRequest = { ...request, providerId };
    const bytes = await normalizeBytes(await provider(resolvedRequest));
    if (bytes.length === 0) {
        throw makeError('api', '后端返回的音频数据为空');
    }
    if (providerId === 'openai-gateway' && !looksLikeAudioBytes(bytes)) {
        throw makeError('api', '自建网关没有返回可播放音频，请确认填写的是 /v1/audio/speech 完整 URL');
    }
    return bytes;
}

/**
 * 通过 Provider 执行语音合成（支持智能提速路由、自动降级与通用缓存）。
 */
export async function synthesizeWithProvider(
    request: SynthesisRequest,
    providers: Record<ProviderId, SynthesisProvider> = defaultProviders,
): Promise<number[]> {
    if (!request.text || !request.text.trim()) {
        throw makeError('api', '文本内容为空');
    }

    const configuredProvider = resolveProviderId(request.providerId, request.customEndpoint);
    const plan = planProviderOrder(request, configuredProvider);
    const cacheProvider = plan[0];

    return audioCache.run(
        buildCacheKey({ ...request, providerId: cacheProvider }, cacheProvider),
        async () => {
            let lastError: unknown;
            for (let i = 0; i < plan.length; i++) {
                const candidate = plan[i];
                try {
                    return await runSingleProvider(candidate, request, providers);
                } catch (err) {
                    lastError = err;
                    if (i + 1 < plan.length) {
                        const next = plan[i + 1];
                        if (typeof $log !== 'undefined' && $log && $log.info) {
                            $log.info(`[tts] ${candidate} 合成失败，自动切换至 ${next}：${err instanceof Error ? err.message : String(err)}`);
                        }
                    }
                }
            }
            throw lastError;
        },
    );
}
