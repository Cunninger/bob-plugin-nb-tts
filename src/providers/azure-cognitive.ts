/**
 * @file Azure 认知服务 Provider
 * @description 通过 Microsoft Translator 认证流程获取 Azure Cognitive Services TTS 端点令牌，
 *   调用 TTS API 完成语音合成。
 *
 * 优化特性：
 * - 自适应小分块 + 4 路滚动并发池，长文本耗时降低 60%~70%；
 * - HTTP 401 时自动失效并刷新 Token 缓存重试一次，消除 Token 提前失效导致的连续报错；
 * - 整次请求共享全局超时预算（上限 55s），确保不触及 Bob 60s 硬超时。
 */

import type { SynthesisRequest } from '../types';
import { makeError } from '../util/error';
import { normalizeBytes } from '../util/bytes';
import { concatMp3Chunks } from '../core/audio';
import { buildSsml } from '../core/ssml';
import { getAzureEndpoint, resetTokenCache } from '../core/azure-token';
import { planFastChunks } from '../core/text-split';
import { computeTtsTimeoutMs } from '../core/tts-timeout';
import { withRetry } from '../util/retry';
import { runConcurrentPool } from '../util/concurrency';
import { USER_AGENT } from '../config';

/** 单块文本硬上限 */
const MAX_CHUNK_SIZE = 1500;

/** 最大分块数量 */
const MAX_CHUNKS = 40;

/** 滚动并发度 */
const CONCURRENCY = 4;

/** 全局请求预算上限（毫秒） */
const MAX_GLOBAL_BUDGET_MS = 55_000;

function computeChunkTimeout(text: string, rate: string, deadline?: number): number {
    const base = computeTtsTimeoutMs(text, rate);
    if (deadline == null) return base;
    const left = deadline - Date.now();
    if (left <= 0) {
        throw makeError('api', 'Azure 认知服务请求超时');
    }
    return Math.max(1000, Math.min(base, left));
}

/**
 * 请求单个音频块（支持 401 自动清除过期 Token 并刷新重试一次）。
 */
async function fetchAudioChunk(
    params: SynthesisRequest,
    deadline?: number,
    retriedAuth = false,
): Promise<number[]> {
    const endpoint = await getAzureEndpoint();
    const url = `https://${endpoint.region}.tts.speech.microsoft.com/cognitiveservices/v1`;
    const ssml = buildSsml(params, { richSsml: true });
    const timeout = computeChunkTimeout(params.text, params.rate, deadline);

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Authorization': endpoint.token,
            'Content-Type': 'application/ssml+xml',
            'User-Agent': USER_AGENT,
            'X-Microsoft-OutputFormat': params.outputFormat,
        },
        body: ssml,
        timeout,
    });

    if (response.status === 401 && !retriedAuth) {
        resetTokenCache();
        return fetchAudioChunk(params, deadline, true);
    }

    if (!response.ok) {
        let detail = '';
        try { detail = await response.text(); } catch (_) {}
        throw makeError(
            'api',
            detail ? `Azure 认知服务 ${response.status}：${detail}` : `Azure 认知服务 ${response.status} 无响应体`,
            detail,
            response.status,
        );
    }

    return normalizeBytes(await response.blob());
}

/**
 * 请求单个音频块（带指数退避重试）。
 */
async function fetchAudioChunkWithRetry(
    params: SynthesisRequest,
    deadline?: number,
    onRateLimit?: () => void,
): Promise<number[]> {
    return withRetry(
        async () => {
            try {
                return await fetchAudioChunk(params, deadline);
            } catch (err) {
                const status = (err as { statusCode?: number })?.statusCode;
                if (status === 429 && onRateLimit) {
                    onRateLimit();
                }
                if (deadline != null && Date.now() >= deadline) {
                    throw makeError('api', 'Azure 认知服务请求超时');
                }
                throw err;
            }
        },
        { maxRetries: 3, baseDelayMs: 400 },
    );
}

/**
 * 通过 Azure 认知服务进行语音合成。
 */
export async function synthesizeViaAzureCognitive(params: SynthesisRequest): Promise<number[]> {
    const text = params.text;
    const chunks = planFastChunks(text, {
        minUnitsForSplit: 80,
        targetConcurrency: CONCURRENCY,
        maxChunkUnits: 220,
        maxChunkChars: MAX_CHUNK_SIZE,
        minChunkChars: 120,
    });

    if (chunks.length <= 1) {
        return fetchAudioChunkWithRetry(params);
    }

    if (chunks.length > MAX_CHUNKS) {
        throw makeError('api', `文本过长，分块数量(${chunks.length})超过限制(${MAX_CHUNKS})`);
    }

    const totalBudgetMs = Math.min(
        MAX_GLOBAL_BUDGET_MS,
        Math.max(computeTtsTimeoutMs(text, params.rate), 15_000),
    );
    const globalDeadline = Date.now() + totalBudgetMs;

    // 多块并发前先预热一次 Token，避免首次冷启动时多个并发任务同时等待签名。
    await getAzureEndpoint();

    const audioChunks = await runConcurrentPool(
        chunks,
        (chunk, _index, notifyRateLimit) => fetchAudioChunkWithRetry(
            { ...params, text: chunk },
            globalDeadline,
            notifyRateLimit,
        ),
        {
            concurrency: CONCURRENCY,
            deadline: globalDeadline,
            onTimeout: () => makeError('api', `Azure 认知服务请求超时（${Math.ceil(totalBudgetMs / 1000)}s）`),
        },
    );

    return concatMp3Chunks(audioChunks);
}
