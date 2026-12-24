import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { getAzureEndpoint, resetTokenCache } from '../../src/core/azure-token';

function makeFakeJwt(expSec: number): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ exp: expSec })).toString('base64url');
    return `${header}.${payload}.sig`;
}

function makeJsonResponse(body: unknown, status = 200): Response {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        text: async () => JSON.stringify(body),
        headers: { get: () => 'application/json' },
    } as unknown as Response;
}

test('azure-token：临近过期窗口触发后台静默续期（Stale-While-Revalidate），不阻塞当前请求', async () => {
    const originalFetch = globalThis.fetch;
    resetTokenCache();

    const nowSec = Math.floor(Date.now() / 1000);
    // 第一次签发：距离过期还有 100 秒（落入 20s ~ 180s 静默续期窗口）
    const token1 = makeFakeJwt(nowSec + 100);
    // 第二次签发：新鲜 600 秒
    const token2 = makeFakeJwt(nowSec + 600);

    let fetchCount = 0;
    let resolveBgRefresh!: () => void;
    const bgRefreshStarted = new Promise<void>((r) => { resolveBgRefresh = r; });

    globalThis.fetch = (async () => {
        fetchCount++;
        if (fetchCount === 1) {
            return makeJsonResponse({ r: 'eastasia', t: token1 });
        }
        resolveBgRefresh();
        await new Promise((r) => setTimeout(r, 25));
        return makeJsonResponse({ r: 'southeastasia', t: token2 });
    }) as unknown as typeof fetch;

    try {
        const first = await getAzureEndpoint();
        assert.equal(first.token, token1);
        assert.equal(fetchCount, 1);

        // 第二次调用处于 100s 窗口：应立即返回 token1（0ms 阻塞），同时后台启动 token2 刷新
        const t0 = Date.now();
        const second = await getAzureEndpoint();
        const elapsed = Date.now() - t0;
        assert.equal(second.token, token1);
        assert.ok(elapsed < 20, `SWR 不应阻塞当前请求，耗时 ${elapsed}ms`);

        await bgRefreshStarted;
        await new Promise((r) => setTimeout(r, 40));

        // 后台刷新完成后，第三次调用直接命中新 token2 且不再发起请求
        const third = await getAzureEndpoint();
        assert.equal(third.token, token2);
        assert.equal(third.region, 'southeastasia');
        assert.equal(fetchCount, 2);
    } finally {
        resetTokenCache();
        globalThis.fetch = originalFetch;
    }
});

test('azure-token：Token 已彻底过期且刷新失败时，绝不回退过期缓存', async () => {
    const originalFetch = globalThis.fetch;
    resetTokenCache();

    const nowSec = Math.floor(Date.now() / 1000);
    const expiredToken = makeFakeJwt(nowSec - 10);
    let fetchCount = 0;

    globalThis.fetch = (async () => {
        fetchCount++;
        if (fetchCount === 1) {
            return makeJsonResponse({ r: 'eastasia', t: expiredToken });
        }
        return makeJsonResponse({ error: 'service unavailable' }, 503);
    }) as unknown as typeof fetch;

    try {
        await getAzureEndpoint();
        await assert.rejects(() => getAzureEndpoint(), /Azure 认证端点获取失败/);
    } finally {
        resetTokenCache();
        globalThis.fetch = originalFetch;
    }
});
