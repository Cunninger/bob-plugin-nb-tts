/**
 * @module util/concurrency
 * @description 滚动并发执行池（Worker Pool）。
 *
 * 与分批 `Promise.all` 不同，滚动并发池在任意任务完成后立即拉取下一个任务，
 * 避免“整批等待最慢一块”的木桶效应；同时支持全局截止时间与遇到限流时的动态退避。
 */

import { delay } from './async';

export interface ConcurrentPoolOptions {
    /** 最大并发数（至少为 1） */
    concurrency: number;
    /** 可选全局截止时间戳（毫秒），超时前未启动的任务将被中止 */
    deadline?: number;
    /** 超时时构造错误的回调 */
    onTimeout?: () => Error;
}

/**
 * 判断错误是否为 429 限流
 */
function isRateLimitError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const record = error as { statusCode?: unknown; rateLimited?: unknown; message?: unknown };
    if (record.rateLimited === true || record.statusCode === 429) return true;
    return typeof record.message === 'string' && /(?:^|\D)429(?:\D|$)/.test(record.message);
}

/**
 * 以受控并发执行一组有序任务，并按原输入顺序返回结果。
 *
 * @param items - 待处理输入列表
 * @param worker - 单个任务执行函数，接收当前元素、下标和全局冷却钩子
 * @param options - 并发控制选项
 * @returns 与 `items` 等长且顺序一致的结果数组
 */
export async function runConcurrentPool<T, R>(
    items: T[],
    worker: (item: T, index: number, notifyRateLimit: () => void) => Promise<R>,
    options: ConcurrentPoolOptions,
): Promise<R[]> {
    if (items.length === 0) return [];

    const concurrency = Math.max(1, Math.min(Math.floor(options.concurrency) || 1, items.length));
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    let firstError: unknown = null;
    let aborted = false;
    let cooldownUntil = 0;

    const notifyRateLimit = () => {
        const target = Date.now() + 500;
        if (target > cooldownUntil) {
            cooldownUntil = target;
        }
    };

    const runWorker = async (): Promise<void> => {
        while (!aborted) {
            const currentIndex = nextIndex++;
            if (currentIndex >= items.length) return;

            if (options.deadline != null && Date.now() >= options.deadline) {
                aborted = true;
                if (!firstError) {
                    firstError = options.onTimeout
                        ? options.onTimeout()
                        : new Error('TTS 并发合成超时');
                }
                return;
            }

            const waitCooldown = cooldownUntil - Date.now();
            if (waitCooldown > 0) {
                const maxWait = options.deadline != null
                    ? Math.max(0, options.deadline - Date.now())
                    : waitCooldown;
                if (maxWait <= 0) {
                    aborted = true;
                    if (!firstError) {
                        firstError = options.onTimeout
                            ? options.onTimeout()
                            : new Error('TTS 并发合成超时');
                    }
                    return;
                }
                await delay(Math.min(waitCooldown, maxWait));
            }

            if (aborted) return;

            try {
                results[currentIndex] = await worker(items[currentIndex], currentIndex, notifyRateLimit);
            } catch (err) {
                if (isRateLimitError(err)) {
                    notifyRateLimit();
                }
                aborted = true;
                if (!firstError) {
                    firstError = err;
                }
                return;
            }
        }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) {
        workers.push(runWorker());
    }

    await Promise.all(workers);

    if (firstError != null) {
        throw firstError;
    }

    return results;
}
