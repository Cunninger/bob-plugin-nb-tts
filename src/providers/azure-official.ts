/**
 * @file 官方 Azure Speech API Key Provider
 * @description 使用用户自带的微软官方 Azure Speech Subscription Key 与 Region 直连合成。
 *
 * 微软官方 Azure Speech 免费层每月提供 50 万字符免费额度，零逆向签名风险、
 * 完整支持 DragonHD / 48kHz / `<p>` 段落呼吸与 4 路滚动并发。
 */

import type { SynthesisRequest } from '../types';
import { makeError } from '../util/error';
import { normalizeBytes } from '../util/bytes';
import { concatMp3Chunks } from '../core/audio';
import { buildSsml } from '../core/ssml';
import { planFastChunks } from '../core/text-split';
import { computeTtsTimeoutMs } from '../core/tts-timeout';
import { withRetry } from '../util/retry';
import { runConcurrentPool } from '../util/concurrency';
import { USER_AGENT } from '../config';

const MAX_CHUNK_SIZE = 1500;
const MAX_CHUNKS = 40;
const CONCURRENCY = 4;
const MAX_GLOBAL_BUDGET_MS = 55_000;
const REGION_RE = /^[a-z0-9-]+$/i;

export function isValidAzureOfficialConfig(region: string | undefined, key: string | undefined): boolean {
    const r = (region || '').trim();
    const k = (key || '').trim();
    return r.length > 0 && REGION_RE.test(r) && k.length > 0;
}

function computeChunkTimeout(text: string, rate: string, deadline?: number): number {
    const base = computeTtsTimeoutMs(text, rate);
    if (deadline == null) return base;
    const left = deadline - Date.now();
    if (left <= 0) {
        throw makeError('api', 'Azure 官方服务请求超时');
    }
    return Math.max(1000, Math.min(base, left));
}

async function fetchOfficialChunk(
    params: SynthesisRequest,
    region: string,
    key: string,
    deadline?: number,
    onRateLimit?: () => void,
): Promise<number[]> {
    const url = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
    const ssml = buildSsml(params, { richSsml: true });

    return withRetry(async () => {
        const timeout = computeChunkTimeout(params.text, params.rate, deadline);
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Ocp-Apim-Subscription-Key': key,
                'Content-Type': 'application/ssml+xml',
                'User-Agent': USER_AGENT,
                'X-Microsoft-OutputFormat': params.outputFormat,
            },
            body: ssml,
            timeout,
        });

        if (response.status === 429 && onRateLimit) {
            onRateLimit();
        }

        if (!response.ok) {
            let detail = '';
            try { detail = await response.text(); } catch (_) {}
            const hint = response.status === 401 || response.status === 403
                ? '（请检查 Azure Speech Key 与 Region 是否匹配）'
                : '';
            throw makeError(
                'api',
                detail
                    ? `Azure 官方服务 ${response.status}${hint}：${detail}`
                    : `Azure 官方服务 ${response.status}${hint}`,
                detail,
                response.status,
            );
        }

        return normalizeBytes(await response.blob());
    }, { maxRetries: 2, baseDelayMs: 400 });
}

export async function synthesizeViaAzureOfficial(params: SynthesisRequest): Promise<number[]> {
    const region = (params.azureRegion || '').trim().toLowerCase();
    const key = (params.azureKey || '').trim();
    if (!isValidAzureOfficialConfig(region, key)) {
        throw makeError('api', '已选择 Azure 官方密钥通道，请填写有效的 Azure Speech Region（如 eastasia）和 API Key');
    }

    const chunks = planFastChunks(params.text, {
        minUnitsForSplit: 80,
        targetConcurrency: CONCURRENCY,
        maxChunkUnits: 220,
        maxChunkChars: MAX_CHUNK_SIZE,
        minChunkChars: 120,
    });

    if (chunks.length <= 1) {
        return fetchOfficialChunk(params, region, key);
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
        (chunk, _idx, notifyRateLimit) => fetchOfficialChunk(
            { ...params, text: chunk },
            region,
            key,
            globalDeadline,
            notifyRateLimit,
        ),
        {
            concurrency: CONCURRENCY,
            deadline: globalDeadline,
            onTimeout: () => makeError('api', `Azure 官方服务请求超时（${Math.ceil(totalBudgetMs / 1000)}s）`),
        },
    );

    return concatMp3Chunks(audioChunks);
}
