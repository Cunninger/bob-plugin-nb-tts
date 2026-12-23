/**
 * @file Azure 免费体验 Provider
 * @description 通过 Azure 官网在线体验端点合成 raw PCM，并统一封装为 WAV 格式。
 */

import type { SynthesisRequest } from '../types';
import { makeError } from '../util/error';
import { concatBytes, normalizeBytes } from '../util/bytes';
import { rawPcmToWavBytes } from '../core/audio';
import { buildSsml } from '../core/ssml';
import { planFastChunks } from '../core/text-split';
import { computeTtsTimeoutMs } from '../core/tts-timeout';
import { withRetry } from '../util/retry';
import { runConcurrentPool } from '../util/concurrency';
import { USER_AGENT } from '../config';

const ACC_FREE_TRIAL_URL = 'https://southeastasia.api.speech.microsoft.com/accfreetrial/texttospeech/acc/v3.0-beta1/vcg/speak';
const MAX_CHUNK_SIZE = 1200;
const MAX_CHUNKS = 30;
const CONCURRENCY = 2;
const MAX_GLOBAL_BUDGET_MS = 55_000;

async function fetchRawPcmChunk(params: SynthesisRequest, deadline?: number): Promise<number[]> {
    return withRetry(async () => {
        const baseTimeout = computeTtsTimeoutMs(params.text, params.rate);
        const timeout = deadline != null
            ? Math.max(1000, Math.min(baseTimeout, deadline - Date.now()))
            : baseTimeout;
        if (deadline != null && Date.now() >= deadline) {
            throw makeError('api', 'Azure 体验服务请求超时');
        }

        const ssml = buildSsml(params, { richSsml: true });
        const response = await fetch(ACC_FREE_TRIAL_URL, {
            method: 'POST',
            headers: {
                'Accept': '*/*',
                'Accept-Language': 'zh-CN,zh;q=0.9',
                'Cache-Control': 'no-cache',
                'Content-Type': 'application/json',
                'Origin': 'https://azure.microsoft.com',
                'Pragma': 'no-cache',
                'Referer': 'https://azure.microsoft.com/',
                'User-Agent': USER_AGENT,
            },
            body: JSON.stringify({
                ttsAudioFormat: 'raw-24khz-16bit-mono-pcm',
                ssml: ssml,
            }),
            timeout,
        });

        if (!response.ok) {
            let detail = '';
            try { detail = await response.text(); } catch (_) {}
            throw makeError(
                'api',
                detail ? `Azure 体验服务 ${response.status}：${detail}` : `Azure 体验服务 ${response.status} 无响应体`,
                detail,
                response.status,
            );
        }

        const contentType = response.headers.get('content-type');
        if (contentType && !/^audio\//i.test(contentType)) {
            let detail = '';
            try { detail = await response.text(); } catch (_) {}
            throw makeError(
                'api',
                detail ? `Azure 体验服务没有返回音频：${detail}` : 'Azure 体验服务没有返回音频',
                detail,
            );
        }

        return normalizeBytes(await response.blob());
    }, {
        maxRetries: 2,
        baseDelayMs: 1000,
    });
}

export async function synthesizeViaAzureTrial(params: SynthesisRequest): Promise<number[]> {
    const chunks = planFastChunks(params.text, {
        minUnitsForSplit: 150,
        targetConcurrency: CONCURRENCY,
        maxChunkUnits: 320,
        maxChunkChars: MAX_CHUNK_SIZE,
        minChunkChars: 150,
    });

    if (chunks.length <= 1) {
        const rawBytes = await fetchRawPcmChunk(params);
        return rawPcmToWavBytes(rawBytes, 24000);
    }

    if (chunks.length > MAX_CHUNKS) {
        throw makeError('api', `文本过长，分块数量(${chunks.length})超过限制(${MAX_CHUNKS})`);
    }

    const totalBudgetMs = Math.min(
        MAX_GLOBAL_BUDGET_MS,
        Math.max(computeTtsTimeoutMs(params.text, params.rate), 15_000),
    );
    const globalDeadline = Date.now() + totalBudgetMs;

    const pcmChunks = await runConcurrentPool(
        chunks,
        (chunk) => fetchRawPcmChunk({ ...params, text: chunk }, globalDeadline),
        {
            concurrency: CONCURRENCY,
            deadline: globalDeadline,
            onTimeout: () => makeError('api', `Azure 体验服务请求超时（${Math.ceil(totalBudgetMs / 1000)}s）`),
        },
    );

    return rawPcmToWavBytes(concatBytes(pcmChunks), 24000);
}
