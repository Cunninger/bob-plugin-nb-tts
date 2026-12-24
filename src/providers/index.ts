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
import { isShortLookupText } from '../core/ssml';
import { synthesizeViaAzureCognitive } from './azure-cognitive';
import { isValidAzureOfficialConfig, synthesizeViaAzureOfficial } from './azure-official';
import { synthesizeViaAzureTrial } from './azure-trial';
import { resolveOutputFormat as resolveEdgeOutputFormat, synthesizeViaEdgeTts } from './edge-tts';
import { resolveOpenAiSpeechEndpoint, synthesizeViaOpenAiGateway } from './openai-gateway';

/** 默认 Provider 注册表 */
const defaultProviders: Record<ProviderId, SynthesisProvider> = {
    'azure-cognitive': synthesizeViaAzureCognitive,
    'edge-tts': synthesizeViaEdgeTts,
    'azure-official': synthesizeViaAzureOfficial,
    'azure-trial': synthesizeViaAzureTrial,
    'openai-gateway': synthesizeViaOpenAiGateway,
};

/**
 * 菜单中仅 Azure 认知服务支持的音色集合（Edge TTS 端点不支持）。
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
 * 判断音色是否仅 Azure 通道支持（Edge TTS 不支持 DragonHD、Turbo 及部分扩展音色）。
 */
export function isAzureOnlyVoice(voice: string): boolean {
    return AZURE_ONLY_VOICES.has(voice)
        || /:DragonHD/i.test(voice)
        || /Turbo/i.test(voice);
}

/** Edge 模式下触发长文本自动借道 Azure 并发加速的有效发音单位阈值 */
const SMART_LONG_TEXT_UNITS_THRESHOLD = 180;

const AUDIO_CACHE_TTL_MS = 5 * 60 * 1000;
const AUDIO_CACHE_MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const AUDIO_CACHE_MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const AUDIO_CACHE_MAX_ENTRIES = 10;

const audioCache = new AudioCache(
    AUDIO_CACHE_TTL_MS,
    AUDIO_CACHE_MAX_TOTAL_BYTES,
    AUDIO_CACHE_MAX_ENTRY_BYTES,
    AUDIO_CACHE_MAX_ENTRIES,
);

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
        : (providerId === 'azure-official' ? (request.azureRegion || '').trim().toLowerCase() : '');
    const modelKey = providerId === 'openai-gateway'
        ? (request.ttsModel || '').trim()
        : '';
    const leadingKey = (providerId === 'azure-cognitive' || providerId === 'azure-official' || providerId === 'azure-trial')
        && isShortLookupText(request.text)
        ? (request.leadingSilence !== false ? '1' : '0')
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
        leadingKey,
    ]);
}

/** 默认 Provider：与 info.json 一致，开箱即享 DragonHD 48kHz 与 4 路并发 */
const DEFAULT_PROVIDER_ID: ProviderId = 'azure-cognitive';

export function resolveProviderId(
    providerId: string | undefined,
    customEndpoint: string | undefined,
    azureRegion?: string,
    azureKey?: string,
): ProviderId {
    if (!providerId || !VALID_PROVIDER_IDS.has(providerId as ProviderId)) {
        return DEFAULT_PROVIDER_ID;
    }
    if (providerId === 'openai-gateway') {
        if (!customEndpoint || !/^https?:\/\//i.test(customEndpoint.trim())) {
            throw makeError('api', '已选择 OpenAI 兼容网关，但网关地址为空或不是 HTTP(S) URL');
        }
        return 'openai-gateway';
    }
    if (providerId === 'azure-official') {
        if (!isValidAzureOfficialConfig(azureRegion, azureKey)) {
            throw makeError('api', '已选择 Azure 官方密钥，但未填写有效的 Region（如 eastasia）和 API Key');
        }
        return 'azure-official';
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
    const hasOfficialKey = isValidAzureOfficialConfig(request.azureRegion, request.azureKey);
    const units = estimateSpeechUnits(request.text);

    if (primary === 'azure-official') {
        return azureOnly ? ['azure-official', 'azure-cognitive'] : ['azure-official', 'azure-cognitive', 'edge-tts'];
    }

    if (primary === 'edge-tts') {
        if (azureOnly) {
            return hasOfficialKey ? ['azure-cognitive', 'azure-official'] : ['azure-cognitive'];
        }
        if (units >= SMART_LONG_TEXT_UNITS_THRESHOLD) {
            return hasOfficialKey
                ? ['azure-cognitive', 'edge-tts', 'azure-official']
                : ['azure-cognitive', 'edge-tts'];
        }
        return hasOfficialKey
            ? ['edge-tts', 'azure-cognitive', 'azure-official']
            : ['edge-tts', 'azure-cognitive'];
    }

    if (primary === 'azure-cognitive') {
        const order: ProviderId[] = ['azure-cognitive'];
        if (hasOfficialKey) order.push('azure-official');
        if (!azureOnly) order.push('edge-tts');
        return order;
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

export async function synthesizeWithProvider(
    request: SynthesisRequest,
    providers: Record<ProviderId, SynthesisProvider> = defaultProviders,
): Promise<number[]> {
    if (!request.text || !request.text.trim()) {
        throw makeError('api', '文本内容为空');
    }

    const configuredProvider = resolveProviderId(
        request.providerId,
        request.customEndpoint,
        request.azureRegion,
        request.azureKey,
    );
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
