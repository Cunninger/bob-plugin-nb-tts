import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {isAzureOnlyVoice, planProviderOrder, resolveProviderId, synthesizeWithProvider} from '../../src/providers';
import {concatMp3Chunks, looksLikeAudioBytes} from '../../src/core/audio';
import {normalizeTextForSpeech} from '../../src/core/text-normalize';
import {detectLocaleFromText, resolveCustomVoice} from '../../src/service/synthesis-request';
import {runConcurrentPool} from '../../src/util/concurrency';
import {closeIdleEdgeSessions, resolveOutputFormat, synthesizeViaEdgeTts} from '../../src/providers/edge-tts';
import type {ProviderId, SynthesisProvider, SynthesisRequest} from '../../src/types';

function makeRequest(overrides: Partial<SynthesisRequest> = {}): SynthesisRequest {
    return {
        providerId: 'azure-trial',
        text: '你好',
        locale: 'zh-CN',
        voice: 'zh-CN-XiaoxiaoNeural',
        rate: '+0%',
        pitch: '+0Hz',
        volume: '+0%',
        style: 'general',
        outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
        customEndpoint: '',
        ...overrides,
    };
}

test('resolveProviderId：合法值原样返回', () => {
    assert.equal(resolveProviderId('edge-tts', ''), 'edge-tts');
    assert.equal(resolveProviderId('azure-cognitive', ''), 'azure-cognitive');
    assert.equal(resolveProviderId('azure-trial', ''), 'azure-trial');
});

test('resolveProviderId：缺失或非法值回退 azure-cognitive', () => {
    assert.equal(resolveProviderId(undefined, ''), 'azure-cognitive');
    assert.equal(resolveProviderId('', ''), 'azure-cognitive');
    assert.equal(resolveProviderId('nonsense', ''), 'azure-cognitive');
});

test('resolveProviderId：azure-official 需有效 Region 与 API Key', () => {
    assert.equal(
        resolveProviderId('azure-official', '', 'eastasia', 'secret-key-123'),
        'azure-official',
    );
    assert.throws(() => resolveProviderId('azure-official', '', '', 'secret-key'));
    assert.throws(() => resolveProviderId('azure-official', '', 'eastasia', ''));
    assert.throws(() => resolveProviderId('azure-official', '', 'bad region!', 'secret-key'));
});

test('resolveProviderId：openai-gateway 需有效 HTTP(S) 端点', () => {
    assert.equal(
        resolveProviderId('openai-gateway', 'https://gw.example.com'),
        'openai-gateway',
    );
    assert.throws(() => resolveProviderId('openai-gateway', ''));
    assert.throws(() => resolveProviderId('openai-gateway', 'ftp://gw.example.com'));
    assert.throws(() => resolveProviderId('openai-gateway', 'httpx://gw.example.com'));
});

test('synthesizeWithProvider：空文本统一拦截，不发起请求', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (() => {
        fetchCalls++;
        throw new Error('空文本不应触达网络');
    }) as typeof fetch;

    try {
        for (const text of ['', '   ', '\n\t']) {
            await assert.rejects(
                () => synthesizeWithProvider(makeRequest({text})),
                /文本内容为空/,
            );
        }
        assert.equal(fetchCalls, 0, '空文本校验失效：触发了网络请求');
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('planProviderOrder：Edge 长文本与仅 Azure 音色自动提速/切换', () => {
    assert.deepEqual(
        planProviderOrder(makeRequest({ providerId: 'edge-tts', text: '短文本测试' }), 'edge-tts'),
        ['edge-tts', 'azure-cognitive'],
    );
    assert.deepEqual(
        planProviderOrder(makeRequest({ providerId: 'edge-tts', text: '长'.repeat(220) }), 'edge-tts'),
        ['azure-cognitive', 'edge-tts'],
    );
    assert.deepEqual(
        planProviderOrder(makeRequest({ providerId: 'edge-tts', voice: 'zh-CN-XiaohanNeural' }), 'edge-tts'),
        ['azure-cognitive'],
    );
    assert.deepEqual(
        planProviderOrder(makeRequest({
            providerId: 'edge-tts',
            text: '长'.repeat(220),
            smartAcceleration: false,
        }), 'edge-tts'),
        ['edge-tts'],
    );
});

test('synthesizeWithProvider：主 Provider 失败时自动无缝降级到备用 Provider', async () => {
    const called: ProviderId[] = [];
    const fakeProviders: Record<ProviderId, SynthesisProvider> = {
        'edge-tts': async () => {
            called.push('edge-tts');
            throw new Error('模拟 429 限流');
        },
        'azure-cognitive': async () => {
            called.push('azure-cognitive');
            return [0xff, 0xfb, 0x90, 0x00];
        },
        'azure-official': async () => [0xff, 0xfb, 0x90, 0x00],
        'azure-trial': async () => [0x52, 0x49, 0x46, 0x46],
        'openai-gateway': async () => [0xff, 0xfb, 0x90, 0x00],
    };

    const bytes = await synthesizeWithProvider(
        makeRequest({ providerId: 'edge-tts', text: '容错降级测试文本' }),
        fakeProviders,
    );
    assert.deepEqual(called, ['edge-tts', 'azure-cognitive']);
    assert.deepEqual(bytes, [0xff, 0xfb, 0x90, 0x00]);
});

test('detectLocaleFromText：auto 语种正确区分中英日韩', () => {
    assert.equal(detectLocaleFromText('Hello world, this is a test sentence.'), 'en-US');
    assert.equal(detectLocaleFromText('こんにちは、世界！'), 'ja-JP');
    assert.equal(detectLocaleFromText('안녕하세요 세계'), 'ko-KR');
    assert.equal(detectLocaleFromText('今天天气很好，适合出去散步。'), 'zh-CN');
});

test('concatMp3Chunks 与 looksLikeAudioBytes：剥离后续 ID3v2 头并识别 FLAC/M4A', () => {
    // ID3v2 header (10 bytes + 4 bytes tag body = 14 bytes) + MP3 payload [0xff, 0xfb, 0x11]
    const id3Chunk1 = [0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 4, 1, 2, 3, 4, 0xff, 0xfb, 0x11];
    const id3Chunk2 = [0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 4, 9, 9, 9, 9, 0xff, 0xfb, 0x22];
    const merged = concatMp3Chunks([id3Chunk1, id3Chunk2]);
    assert.deepEqual(merged, [...id3Chunk1, 0xff, 0xfb, 0x22]);

    assert.equal(looksLikeAudioBytes([0x66, 0x4c, 0x61, 0x43, 0, 0]), true); // fLaC
    assert.equal(looksLikeAudioBytes([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]), true); // ftyp
});

test('runConcurrentPool：乱序完成仍按原输入顺序返回结果', async () => {
    const items = [30, 5, 20, 10];
    const out = await runConcurrentPool(
        items,
        async (ms, idx) => {
            await new Promise((r) => setTimeout(r, ms));
            return `item-${idx}`;
        },
        { concurrency: 3 },
    );
    assert.deepEqual(out, ['item-0', 'item-1', 'item-2', 'item-3']);
});

test('Edge TTS：连续请求复用同一条 WebSocket 连接，不重复握手', async () => {
    const g = globalThis as unknown as { $websocket?: unknown };
    const originalWs = g.$websocket;
    let createCount = 0;

    function buildAudioFrame(reqId: string, payload: number[]): number[] {
        const header = `X-RequestId:${reqId}\r\nContent-Type:audio/mpeg\r\nPath:audio\r\n`;
        const headerBytes = Array.from(Buffer.from(header, 'utf8'));
        return [(headerBytes.length >> 8) & 0xff, headerBytes.length & 0xff, ...headerBytes, ...payload];
    }

    g.$websocket = {
        new() {
            createCount++;
            let onOpen: (() => void) | undefined;
            let onData: ((s: unknown, d: unknown) => void) | undefined;
            let onStr: ((s: unknown, m: string) => void) | undefined;
            const sock = {
                open() {
                    setTimeout(() => onOpen?.(), 5);
                },
                close() {},
                sendString(msg: string) {
                    if (msg.includes('Path:ssml')) {
                        const m = msg.match(/X-RequestId:([^\r\n]+)/);
                        const reqId = m ? m[1] : '';
                        setTimeout(() => {
                            onData?.(sock, buildAudioFrame(reqId, [0xff, 0xfb, 0x90, 0x01]));
                            onStr?.(sock, `X-RequestId:${reqId}\r\nPath:turn.end\r\n\r\n`);
                        }, 5);
                    }
                },
                listenOpen(cb: () => void) { onOpen = cb; },
                listenReceiveData(cb: (s: unknown, d: unknown) => void) { onData = cb; },
                listenReceiveString(cb: (s: unknown, m: string) => void) { onStr = cb; },
                listenError() {},
                listenClose() {},
            };
            return sock;
        },
    };

    try {
        closeIdleEdgeSessions();
        const r1 = await synthesizeViaEdgeTts(makeRequest({ providerId: 'edge-tts', text: '第一句' }));
        const r2 = await synthesizeViaEdgeTts(makeRequest({ providerId: 'edge-tts', text: '第二句' }));
        assert.deepEqual(r1, [0xff, 0xfb, 0x90, 0x01]);
        assert.deepEqual(r2, [0xff, 0xfb, 0x90, 0x01]);
        assert.equal(createCount, 1, `两次连续请求应复用 1 条连接，实际新建了 ${createCount} 次`);
    } finally {
        closeIdleEdgeSessions();
        g.$websocket = originalWs;
    }
});

test('normalizeTextForSpeech：修复英文 PDF 断行与连字符，清理 Markdown、论文角标与查词误带标点', () => {
    const raw = '## Intro\nThis is a transfor-\nmation [1, 2] of **modern** [audio](https://example.com/a/b?x=1)\nacross lines.\n\n```ts\nconst x = 1;\n```\n\nVisit https://docs.microsoft.com/en-us/azure/speech/overview for `max_retry_count`.';
    const cleaned = normalizeTextForSpeech(raw);
    assert.equal(
        cleaned,
        'Intro This is a transformation of modern audio across lines.\n\nVisit docs.microsoft.com for max retry count.',
    );

    assert.equal(normalizeTextForSpeech('"ubiquitous,"'), 'ubiquitous');
    assert.equal(normalizeTextForSpeech('[deprecated];'), 'deprecated');
    assert.equal(normalizeTextForSpeech('What is this?'), 'What is this?');
});

test('resolveCustomVoice 与 isAzureOnlyVoice：按语言前缀精准覆盖并识别 DragonHD', () => {
    assert.equal(resolveCustomVoice('en-GB-Sonia:DragonHDV3Neural', 'en-US'), 'en-GB-Sonia:DragonHDV3Neural');
    assert.equal(resolveCustomVoice('en-GB-Sonia:DragonHDV3Neural', 'zh-CN'), undefined);
    assert.equal(
        resolveCustomVoice('en-GB-Sonia:DragonHDV3Neural, zh-CN-XiaoxiaoMultilingualNeural', 'zh-CN'),
        'zh-CN-XiaoxiaoMultilingualNeural',
    );
    assert.equal(resolveCustomVoice('af_heart', 'en-US'), 'af_heart');

    assert.equal(isAzureOnlyVoice('en-US-Andrew:DragonHDLatestNeural'), true);
    assert.equal(isAzureOnlyVoice('en-GB-Sonia:DragonHDV3Neural'), true);
    assert.equal(isAzureOnlyVoice('en-US-AvaMultilingualNeural'), false);

    // Edge 遇到 48kHz 自动回落至 24kHz/160kbps 高档位
    assert.equal(resolveOutputFormat('audio-48khz-192kbitrate-mono-mp3'), 'audio-24khz-160kbitrate-mono-mp3');
    assert.equal(resolveOutputFormat('audio-24khz-48kbitrate-mono-mp3'), 'audio-24khz-48kbitrate-mono-mp3');
});
