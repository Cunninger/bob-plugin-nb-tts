/**
 * @file 免 Key 通道健康检查（真实联网）
 * @description 对每个 Provider **直连**发起一次短文本合成，绕过自动降级逻辑，
 *   确保任一通道失效时都能被单独发现，而不是被兜底通道掩盖。
 *
 * 用法：`node scripts/smoke.js`（由 `.github/workflows/health-check.yml` 每日定时调用）
 *
 * 输出：
 *   - 控制台打印每个通道的结果；
 *   - 若存在 `GITHUB_STEP_SUMMARY`，写入 Markdown 汇总表；
 *   - 若存在 `HEALTH_REPORT_PATH`，写入 Markdown 报告（供工作流开 Issue 使用）；
 *   - 任一 **必需** 通道失败时以退出码 1 结束；可选通道（易限流）失败只记为警告。
 *
 * 注意：这些通道依赖非官方签名协议，本检查只用于提前发现协议变更，不纳入常规 `pnpm test`。
 */

import * as fs from 'node:fs';
import { installNodeWebSocketShim } from './node-websocket-shim';
import { synthesizeViaEdgeTts, closeIdleEdgeSessions } from '../../src/providers/edge-tts';
import { synthesizeViaAzureCognitive } from '../../src/providers/azure-cognitive';
import { synthesizeViaAzureTrial } from '../../src/providers/azure-trial';
import { createSynthesisRequest } from '../../src/service/synthesis-request';
import { looksLikeAudioBytes } from '../../src/core/audio';
import type { SynthesisProvider } from '../../src/types';

installNodeWebSocketShim();

interface Probe {
    name: string;
    /** 必需通道失败会让检查整体失败；可选通道仅告警 */
    required: boolean;
    provider: SynthesisProvider;
    text: string;
    lang: string;
    options: Record<string, string>;
}

interface ProbeResult {
    probe: Probe;
    ok: boolean;
    ms: number;
    bytes: number;
    detail: string;
}

/** 单个探测的总超时，避免某个通道卡死拖垮整个工作流 */
const PROBE_TIMEOUT_MS = 45_000;

const probes: Probe[] = [
    {
        name: 'edge-tts · en-US',
        required: true,
        provider: synthesizeViaEdgeTts,
        text: 'Hello from NB TTS health check.',
        lang: 'en',
        options: { 'en-US-speaker': 'en-US-AriaNeural', outputFormat: 'audio-24khz-96kbitrate-mono-mp3' },
    },
    {
        name: 'edge-tts · zh-CN',
        required: true,
        provider: synthesizeViaEdgeTts,
        text: '你好，这是 NB TTS 的健康检查。',
        lang: 'zh-Hans',
        options: { 'zh-CN-speaker': 'zh-CN-XiaoxiaoNeural', outputFormat: 'audio-24khz-96kbitrate-mono-mp3' },
    },
    {
        name: 'azure-cognitive · DragonHD 48kHz',
        required: true,
        provider: synthesizeViaAzureCognitive,
        text: 'Hello from NB TTS health check.',
        lang: 'en',
        options: { 'en-US-speaker': 'en-US-Ava:DragonHDLatestNeural', outputFormat: 'audio-48khz-192kbitrate-mono-mp3' },
    },
    {
        name: 'azure-cognitive · zh-CN',
        required: true,
        provider: synthesizeViaAzureCognitive,
        text: '你好，这是 NB TTS 的健康检查。',
        lang: 'zh-Hans',
        options: { 'zh-CN-speaker': 'zh-CN-XiaoxiaoNeural' },
    },
    {
        name: 'azure-trial · en-US',
        required: false,
        provider: synthesizeViaAzureTrial,
        text: 'Hello from NB TTS health check.',
        lang: 'en',
        options: { 'en-US-speaker': 'en-US-AriaNeural' },
    },
];

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`超过 ${ms / 1000}s 未完成`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

async function runProbe(probe: Probe): Promise<ProbeResult> {
    const request = createSynthesisRequest(
        { text: probe.text, lang: probe.lang },
        { smartAcceleration: 'off', ...probe.options },
    );
    const started = Date.now();
    try {
        const bytes = await withTimeout(probe.provider(request), PROBE_TIMEOUT_MS);
        const ms = Date.now() - started;
        if (bytes.length < 1000 || !looksLikeAudioBytes(bytes)) {
            return { probe, ok: false, ms, bytes: bytes.length, detail: '返回数据不是有效音频' };
        }
        return { probe, ok: true, ms, bytes: bytes.length, detail: 'OK' };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { probe, ok: false, ms: Date.now() - started, bytes: 0, detail: message.replace(/\s+/g, ' ').slice(0, 300) };
    }
}

function renderReport(results: ProbeResult[]): string {
    const rows = results.map((r) => {
        const status = r.ok ? '✅ 正常' : r.probe.required ? '❌ 失败' : '⚠️ 失败（可选）';
        const size = r.bytes ? `${(r.bytes / 1024).toFixed(1)} KB` : '-';
        return `| ${r.probe.name} | ${status} | ${r.ms} ms | ${size} | ${r.detail.replace(/\|/g, '\\|')} |`;
    });
    return [
        `### NB TTS 通道健康检查（${new Date().toISOString()}）`,
        '',
        '| 通道 | 状态 | 耗时 | 音频大小 | 说明 |',
        '| :--- | :--- | ---: | ---: | :--- |',
        ...rows,
        '',
    ].join('\n');
}

async function main(): Promise<void> {
    const results: ProbeResult[] = [];
    // 串行执行：避免并发请求本身触发限流，导致误报
    for (const probe of probes) {
        const result = await runProbe(probe);
        results.push(result);
        const tag = result.ok ? 'PASS' : result.probe.required ? 'FAIL' : 'WARN';
        console.log(`[${tag}] ${probe.name} (${result.ms} ms, ${result.bytes} bytes) ${result.detail}`);
    }
    closeIdleEdgeSessions();

    const report = renderReport(results);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
    if (process.env.HEALTH_REPORT_PATH) fs.writeFileSync(process.env.HEALTH_REPORT_PATH, report);

    const failedRequired = results.filter((r) => !r.ok && r.probe.required);
    if (failedRequired.length > 0) {
        console.error(`\n${failedRequired.length} 个必需通道失败：${failedRequired.map((r) => r.probe.name).join('、')}`);
        process.exit(1);
    }
    console.log('\n所有必需通道正常');
    process.exit(0);
}

void main();
