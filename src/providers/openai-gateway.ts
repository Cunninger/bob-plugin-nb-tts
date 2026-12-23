/**
 * @file OpenAI 兼容网关 Provider
 * @description 通过 OpenAI 兼容的 `/v1/audio/speech` 端点进行语音合成。
 *
 * 支持特性：
 * - 可选 `Authorization: Bearer <apiKey>` 鉴权与可选 `model` 参数，兼容官方/自建网关；
 * - 长文本自动小分块并发合成与安全 MP3 拼接；
 * - UTF-8 错误响应预览解码，避免中文报错乱码。
 */

import type { SynthesisRequest } from '../types';
import { makeError } from '../util/error';
import { concatMp3Chunks, looksLikeAudioBytes } from '../core/audio';
import { planFastChunks } from '../core/text-split';
import { computeTtsTimeoutMs, parseRateMultiplier } from '../core/tts-timeout';
import { decodeUtf8Bytes, normalizeBytes } from '../util/bytes';
import { withRetry } from '../util/retry';
import { runConcurrentPool } from '../util/concurrency';

const MAX_CHUNK_SIZE = 1500;
const MAX_CHUNKS = 40;
const CONCURRENCY = 3;
const MAX_GLOBAL_BUDGET_MS = 55_000;

export function rateToSpeed(rate: string | undefined): number {
    return parseRateMultiplier(rate);
}

export function pitchToHz(pitch: string | undefined): string {
    if (typeof pitch !== 'string') return '0';
    const match = pitch.match(/^([+-])(\d{1,3})Hz$/);
    if (!match) return '0';
    return match[1] + match[2];
}

export function volumeToVoicecraftVolume(volume: string | undefined): string {
    if (typeof volume !== 'string') return '0';
    const match = volume.match(/^([+-])(\d{1,3})%$/);
    if (!match) return '0';
    const pct = parseInt(match[2], 10);
    if (pct === 0) return '0';
    const result = match[1] === '-' ? -(pct / 100) : pct / 100;
    return String(result);
}

export function resolveOpenAiSpeechEndpoint(endpoint: string): string {
    const trimmed = endpoint.trim().replace(/\/+$/, '');
    if (trimmed.endsWith('/v1/audio/speech')) {
        return trimmed;
    }
    return trimmed + '/v1/audio/speech';
}

async function fetchGatewayChunk(
    params: SynthesisRequest,
    endpoint: string,
    headers: Record<string, string>,
    deadline?: number,
): Promise<number[]> {
    const payload: Record<string, unknown> = {
        input: params.text,
        voice: params.voice,
        speed: rateToSpeed(params.rate),
        pitch: pitchToHz(params.pitch),
        volume: volumeToVoicecraftVolume(params.volume),
        style: params.style || 'general',
    };
    const model = (params.ttsModel || '').trim();
    if (model) {
        payload.model = model;
    }

    return withRetry(async () => {
        const baseTimeout = computeTtsTimeoutMs(params.text, params.rate);
        const timeout = deadline != null
            ? Math.max(1000, Math.min(baseTimeout, deadline - Date.now()))
            : baseTimeout;
        if (deadline != null && Date.now() >= deadline) {
            throw makeError('api', '自建网关请求超时');
        }

        let response: Response;
        try {
            response = await fetch(endpoint, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
                timeout,
            });
        } catch (error) {
            throw makeError('api', '自建网关请求失败：' + (error instanceof Error ? error.message : String(error)));
        }

        if (!response.ok) {
            let msg = '';
            try {
                msg = await response.text();
            } catch (_) {}
            throw makeError('api', `自建网关请求失败 ${response.status}：${msg}`, msg, response.status);
        }

        const bytes = await normalizeBytes(await response.blob());
        if (!looksLikeAudioBytes(bytes)) {
            const preview = decodeUtf8Bytes(bytes.slice(0, 128));
            throw makeError('api', `自建网关没有返回可播放音频：${preview || '<无响应体>'}`, preview);
        }
        return bytes;
    }, {
        maxRetries: 2,
        baseDelayMs: 800,
    });
}

export async function synthesizeViaOpenAiGateway(params: SynthesisRequest): Promise<number[]> {
    if (!params.customEndpoint || !/^https?:\/\//i.test(params.customEndpoint.trim())) {
        throw makeError('api', '自建网关地址为空或不是 http(s) URL');
    }

    const endpoint = resolveOpenAiSpeechEndpoint(params.customEndpoint);
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    };
    const apiKey = (params.apiKey || '').trim();
    if (apiKey) {
        headers['Authorization'] = apiKey.toLowerCase().startsWith('bearer ')
            ? apiKey
            : `Bearer ${apiKey}`;
    }

    const chunks = planFastChunks(params.text, {
        minUnitsForSplit: 120,
        targetConcurrency: CONCURRENCY,
        maxChunkUnits: 300,
        maxChunkChars: MAX_CHUNK_SIZE,
        minChunkChars: 150,
    });

    if (chunks.length <= 1) {
        return fetchGatewayChunk(params, endpoint, headers);
    }

    if (chunks.length > MAX_CHUNKS) {
        throw makeError('api', `文本过长，分块数量(${chunks.length})超过限制(${MAX_CHUNKS})`);
    }

    const totalBudgetMs = Math.min(
        MAX_GLOBAL_BUDGET_MS,
        Math.max(computeTtsTimeoutMs(params.text, params.rate), 15_000),
    );
    const globalDeadline = Date.now() + totalBudgetMs;

    const audioChunks = await runConcurrentPool(
        chunks,
        (chunk) => fetchGatewayChunk({ ...params, text: chunk }, endpoint, headers, globalDeadline),
        {
            concurrency: CONCURRENCY,
            deadline: globalDeadline,
            onTimeout: () => makeError('api', `自建网关请求超时（${Math.ceil(totalBudgetMs / 1000)}s）`),
        },
    );

    return concatMp3Chunks(audioChunks);
}
