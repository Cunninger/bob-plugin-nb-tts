/**
 * @file Edge 大声朗读 Provider 主流程
 * @description 通过 Microsoft Edge 浏览器“大声朗读” WebSocket 协议进行语音合成。
 *
 * 优化特性：
 * - **WebSocket 长连接复用（Keep-Alive Pool）**：单条连接在空闲 30 秒内可连续复用，
 *   省去每次朗读和分块合成时 1~3 秒的 TLS/WS 握手耗时并降低握手 429 概率；
 * - **小分块受控并发**：较长文本按句子边界切块后最多 2 路并发合成，显著压缩总等待时间；
 * - **全局截止时间保护**：多块合成共享整次请求的全局预算，避免超过 Bob 60 秒硬超时；
 * - **失败自动淘汰坏连接 + 指数退避重试**：仅重试可恢复错误，无可读字符的空音频不再徒劳重试。
 */

import type { SynthesisRequest } from '../../types';
import { makeError } from '../../util/error';
import { delay } from '../../util/async';
import { buildSsml } from '../../core/ssml';
import { planFastChunks } from '../../core/text-split';
import {
    buildSpeechConfig,
    buildWebSocketHeaders,
    buildWebSocketUrl,
    createConnectionId,
    makeSsmlMessage,
} from './protocol';
import { concatBytes } from '../../util/bytes';
import { concatMp3Chunks } from '../../core/audio';
import { parseEdgeAudioFrame } from './frame';
import { computeTtsTimeoutMs, estimateSpeechUnits } from '../../core/tts-timeout';
import { runConcurrentPool } from '../../util/concurrency';

/** 默认音频输出格式（当用户选择了不支持的低档位时回退） */
const DEFAULT_OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

/** Edge 协议支持的最高 MP3 输出格式（当用户配置 48kHz 高码率时优先回退到此档，保证高质感） */
const HIGHEST_EDGE_OUTPUT_FORMAT = 'audio-24khz-160kbitrate-mono-mp3';

/** Edge 协议稳定支持的 MP3 输出格式白名单 */
const SUPPORTED_OUTPUT_FORMATS = new Set([
    'audio-24khz-48kbitrate-mono-mp3',
    'audio-24khz-96kbitrate-mono-mp3',
    'audio-24khz-160kbitrate-mono-mp3',
]);

/** 单块文本硬上限 */
const MAX_CHUNK_SIZE = 1500;

/** 最大分块数量 */
const MAX_CHUNKS = 40;

/** Edge 长文本最大并发连接数（兼顾提速与 429 控制） */
const MAX_EDGE_CONCURRENCY = 2;

/** 空闲 WebSocket 连接池上限 */
const MAX_IDLE_SESSIONS = 2;

/** 空闲连接自动关闭时间（毫秒） */
const SESSION_IDLE_TTL_MS = 30_000;

/** 全局请求预算上限（毫秒，留出余量低于 Bob 60s 硬超时） */
const MAX_GLOBAL_BUDGET_MS = 55_000;

/** 单块最大尝试次数（含首次） */
const MAX_ATTEMPTS = 4;

/** 重试基础退避时长（毫秒） */
const RETRY_BASE_DELAY_MS = 500;

/** 重试随机抖动上限（毫秒） */
const RETRY_JITTER_MS = 500;

/** 快速失败判定阈值（毫秒） */
const FAST_RETRY_MAX_MS = 5000;

/** 重试前必须保留的最小尝试预算（毫秒） */
const MIN_RETRY_ATTEMPT_MS = 1000;

/** 握手超时允许触发的最大重试次数 */
const MAX_CONNECT_TIMEOUT_RETRIES = 1;

/** 动态握手超时的下限（毫秒） */
const MIN_CONNECT_TIMEOUT_MS = 4000;

/** 动态握手超时的上限（毫秒） */
const MAX_CONNECT_TIMEOUT_MS = 6000;

/** 限流判定：429 出现在状态码字段或错误文本中 */
const RATE_LIMIT_RE = /(?:^|\D)429(?:\D|$)/;

/** 服务端明确拒绝的不可重试错误文案 */
const PERMANENT_REJECTION_RE = new RegExp(
    'unsupported\\s+voice'
    + '|(?:invalid|unsupported)\\s+(?:request|ssml|voice)'
    + '|(?:request|ssml)\\s+(?:(?:is|was)\\s+)?invalid'
    + '|invalid\\s+synthesis\\s+request'
    + '|ssml\\s+(?:syntax|format|parse|parsing)\\s+error',
    'i',
);

const ERROR_TYPE_HINTS: Record<string, string> = {
    notAnUpgrade: '服务端拒绝握手（HTTP 状态非 101，常见于限流 429 或封禁 403）',
    upgradeError: '握手升级失败',
    protocolError: 'WebSocket 协议错误',
    compressionError: 'WebSocket 压缩帧解析失败',
    connectionClosed: '连接被服务端关闭',
    timeout: '连接超时',
};

type EdgeError = Error & {
    retryable?: boolean;
    rateLimited?: boolean;
    connectTimedOut?: boolean;
};

interface SocketErrorInfo {
    detail: string;
    statusCode?: number;
    closeCode?: number;
}

interface SocketFailureClassification {
    retryable: boolean;
    rateLimited: boolean;
}

interface ActiveTurn {
    requestId: string;
    hasSpokenContent: boolean;
    chunks: number[][];
    deadline: number;
    timeoutSec: number;
    timer: ReturnType<typeof setTimeout> | undefined;
    resolve: (bytes: number[]) => void;
    reject: (err: Error) => void;
}

/**
 * 解析 Edge TTS 实际使用的音频输出格式（也供缓存键归一化复用）。
 */
export function resolveOutputFormat(format: string | undefined): string {
    if (format && SUPPORTED_OUTPUT_FORMATS.has(format)) return format;
    if (format && /^audio-48khz-/i.test(format)) return HIGHEST_EDGE_OUTPUT_FORMAT;
    return DEFAULT_OUTPUT_FORMAT;
}

function truncate(text: string, max: number): string {
    return text.length > max ? text.slice(0, max) + '…' : text;
}

function toInteger(value: unknown): number | undefined {
    if (typeof value === 'number' && isFinite(value)) return Math.trunc(value);
    if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
    return undefined;
}

function toHttpStatus(value: unknown): number | undefined {
    const code = toInteger(value);
    return code != null && code >= 400 && code <= 599 ? code : undefined;
}

function toCloseCode(value: unknown): number | undefined {
    const code = toInteger(value);
    return code != null && code >= 1000 && code <= 4999 ? code : undefined;
}

function extractHttpStatus(detail: string): number | undefined {
    const match = detail.match(/(?:^|\D)([45]\d{2})(?:\D|$)/);
    if (!match) return undefined;
    return toHttpStatus(match[1]);
}

function describeSocketError(error: unknown): SocketErrorInfo {
    if (typeof error === 'string') {
        return { detail: error };
    }
    if (error instanceof Error) {
        const record = error as Error & { statusCode?: unknown; code?: unknown };
        return {
            detail: error.message,
            statusCode: toHttpStatus(record.statusCode),
            closeCode: toCloseCode(record.code),
        };
    }
    if (error && typeof error === 'object') {
        const record = error as Record<string, unknown>;
        const parts: string[] = [];
        let statusCode: number | undefined;
        let closeCode: number | undefined;

        const textKeys = ['message', 'reason', 'error', 'type', 'description'];
        const numberKeys = ['status', 'statusCode', 'code'];

        for (const key of textKeys) {
            const value = record[key];
            if (typeof value === 'string' && value) {
                parts.push(key === 'type' && ERROR_TYPE_HINTS[value] ? ERROR_TYPE_HINTS[value] : value);
            }
        }
        for (const key of numberKeys) {
            const value = record[key];
            if (typeof value === 'number' || (typeof value === 'string' && value)) {
                parts.push(key + '=' + value);
                if (key === 'code') {
                    closeCode = closeCode || toCloseCode(value);
                }
                statusCode = statusCode || toHttpStatus(value);
            }
        }

        if (parts.length > 0) {
            return { detail: parts.join(', '), statusCode, closeCode };
        }

        try {
            const json = JSON.stringify(error);
            if (json && json !== '{}') {
                return { detail: truncate(json, 200), statusCode, closeCode };
            }
        } catch (_) {}
        return { detail: Object.prototype.toString.call(error), statusCode, closeCode };
    }
    return { detail: String(error) };
}

function classifySocketFailure(info: SocketErrorInfo): SocketFailureClassification {
    const httpStatus = info.statusCode || extractHttpStatus(info.detail);

    if (httpStatus === 429 || RATE_LIMIT_RE.test(info.detail)) {
        return { retryable: true, rateLimited: true };
    }
    if (httpStatus != null && httpStatus >= 500 && httpStatus <= 599) {
        return { retryable: true, rateLimited: false };
    }
    if (httpStatus != null && httpStatus >= 400 && httpStatus < 500
        && httpStatus !== 408 && httpStatus !== 409 && httpStatus !== 425) {
        return { retryable: false, rateLimited: false };
    }
    if (info.closeCode === 1008) {
        return { retryable: false, rateLimited: false };
    }
    if (PERMANENT_REJECTION_RE.test(info.detail)) {
        return { retryable: false, rateLimited: false };
    }
    return { retryable: true, rateLimited: false };
}

function makeEdgeError(
    message: string,
    detail: string,
    retryable: boolean,
    rateLimited: boolean,
    connectTimedOut = false,
): EdgeError {
    const err = makeError('api', message, detail) as EdgeError;
    err.retryable = retryable;
    err.rateLimited = rateLimited;
    err.connectTimedOut = connectTimedOut;
    return err;
}

function remainingMs(deadline: number): number {
    return Math.max(0, deadline - Date.now());
}

function computeConnectTimeoutMs(budgetMs: number): number {
    return Math.round(Math.max(MIN_CONNECT_TIMEOUT_MS, Math.min(MAX_CONNECT_TIMEOUT_MS, budgetMs * 0.45)));
}

function makeRequestTimeoutError(timeoutSec: number): EdgeError {
    return makeEdgeError(
        `Edge TTS 请求超时（${timeoutSec}s）`,
        'request timeout',
        false,
        false,
    );
}

function toEdgeError(raw: unknown): EdgeError {
    if (raw && typeof raw === 'object' && 'retryable' in (raw as Record<string, unknown>)) {
        return raw as EdgeError;
    }
    const message = raw instanceof Error ? raw.message : String(raw);
    return makeEdgeError(message, message, true, false);
}

function finalizeFailure(err: EdgeError, attempts: number): EdgeError {
    if (attempts <= 1) return err;
    const message = err.rateLimited
        ? `Edge TTS 服务端限流（HTTP 429），已尝试 ${attempts} 次仍失败，请稍后再试`
        : `${err.message}（已尝试 ${attempts} 次）`;
    return makeEdgeError(message, err.message, false, !!err.rateLimited);
}

function logAttemptFailure(attempt: number, err: EdgeError, retrying: boolean): void {
    if (typeof $log === 'undefined' || !$log || !$log.error) return;
    $log.error(`[edge-tts] 第 ${attempt} 次合成失败${retrying ? '，准备重试' : ''}：${err.message}`);
}

function extractTextMessageRequestId(message: string): string | undefined {
    const match = message.match(/X-RequestId\s*:\s*([^\r\n]+)/i);
    return match ? match[1].trim() : undefined;
}

function unrefTimer(timer: ReturnType<typeof setTimeout> | undefined): void {
    if (!timer) return;
    const maybe = timer as { unref?: () => void };
    if (typeof maybe.unref === 'function') {
        maybe.unref();
    }
}

/**
 * 可复用的 Edge TTS WebSocket 会话。
 *
 * 生命周期：
 * - 单次握手后可顺序执行多个 `X-RequestId` 合成回合；
 * - 任意网络错误、关闭、超时或协议异常时立即销毁，绝不复用坏连接；
 * - 空闲超过 {@link SESSION_IDLE_TTL_MS} 自动关闭释放资源。
 */
class EdgeWebSocketSession {
    private socket: BobWebSocket | undefined;
    private state: 'connecting' | 'open' | 'closed' = 'connecting';
    private configuredFormat: string | undefined;
    private activeTurn: ActiveTurn | undefined;
    private idleTimer: ReturnType<typeof setTimeout> | undefined;
    private openWaiter: {
        resolve: () => void;
        reject: (err: Error) => void;
        timer: ReturnType<typeof setTimeout> | undefined;
    } | undefined;

    get isOpen(): boolean {
        return this.state === 'open' && this.socket != null;
    }

    open(deadline: number, budgetMs: number): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            if (remainingMs(deadline) <= 0) {
                this.state = 'closed';
                reject(makeRequestTimeoutError(Math.max(1, Math.ceil(budgetMs / 1000))));
                return;
            }

            const timeoutSec = Math.max(1, Math.ceil(budgetMs / 1000));
            const connectionId = createConnectionId();
            const muid = createConnectionId();

            try {
                const socket = $websocket!.new({
                    url: buildWebSocketUrl(connectionId),
                    timeoutInterval: Math.max(timeoutSec, Math.ceil(SESSION_IDLE_TTL_MS / 1000) + 5),
                    header: buildWebSocketHeaders(muid),
                });
                this.socket = socket;

                const connectBudgetMs = Math.max(
                    1,
                    Math.min(computeConnectTimeoutMs(budgetMs), remainingMs(deadline)),
                );
                const connectTimer = setTimeout(() => {
                    this.failAndClose(makeEdgeError(
                        `Edge TTS 连接超时（${Math.ceil(connectBudgetMs / 1000)}s 内未建立连接）`,
                        'connect timeout',
                        true,
                        false,
                        true,
                    ));
                }, connectBudgetMs);
                unrefTimer(connectTimer);

                this.openWaiter = { resolve, reject, timer: connectTimer };

                socket.listenOpen(() => {
                    if (this.state !== 'connecting') return;
                    this.state = 'open';
                    const waiter = this.openWaiter;
                    this.openWaiter = undefined;
                    if (waiter) {
                        if (waiter.timer != null) clearTimeout(waiter.timer);
                        waiter.resolve();
                    }
                });

                socket.listenReceiveData((_, data) => {
                    const turn = this.activeTurn;
                    if (!turn || this.state !== 'open') return;
                    try {
                        const parsed = parseEdgeAudioFrame(data);
                        if (parsed.requestId && parsed.requestId !== turn.requestId) {
                            return;
                        }
                        if (parsed.payload.length > 0) {
                            turn.chunks.push(parsed.payload);
                        }
                    } catch (err) {
                        this.failAndClose(toEdgeError(err));
                    }
                });

                socket.listenReceiveString((_, rawMessage) => {
                    const turn = this.activeTurn;
                    if (!turn || this.state !== 'open') return;
                    const message = String(rawMessage);
                    if (message.indexOf('Path:turn.end') < 0) return;

                    const msgReqId = extractTextMessageRequestId(message);
                    if (msgReqId && msgReqId !== turn.requestId) {
                        return;
                    }

                    if (remainingMs(turn.deadline) <= 0) {
                        this.failAndClose(makeRequestTimeoutError(turn.timeoutSec));
                        return;
                    }

                    const bytes = concatBytes(turn.chunks);
                    if (bytes.length === 0) {
                        // 纯标点/Emoji 无发音内容时服务端正常返回空音频，无需徒劳重试。
                        const retryable = turn.hasSpokenContent;
                        const err = makeEdgeError(
                            retryable ? 'Edge TTS 没有返回音频数据' : '待朗读文本不含可发音内容',
                            'empty audio',
                            retryable,
                            false,
                        );
                        this.failAndClose(err);
                        return;
                    }

                    this.finishActiveTurn(bytes);
                });

                socket.listenError((_, error) => {
                    const info = describeSocketError(error);
                    const { retryable, rateLimited } = classifySocketFailure(info);
                    const err = makeEdgeError(
                        rateLimited
                            ? 'Edge TTS 服务端限流（HTTP 429）'
                            : `Edge TTS WebSocket 连接失败：${info.detail}`,
                        info.detail,
                        retryable,
                        rateLimited,
                    );
                    this.failAndClose(err);
                });

                if (typeof socket.listenClose === 'function') {
                    socket.listenClose((_socket: BobWebSocket, ...rest: unknown[]) => {
                        if (this.state === 'closed') return;
                        const code = rest.filter((item): item is number => typeof item === 'number')[0];
                        const reason = rest.filter((item): item is string => typeof item === 'string').join(' ');
                        const detail = 'close ' + (code == null ? '' : code) + ' ' + reason;
                        const { retryable, rateLimited } = classifySocketFailure({
                            detail,
                            closeCode: code,
                        });
                        const label = code == null ? '连接被关闭' : '连接被关闭（code=' + code + '）';
                        const err = makeEdgeError(
                            `Edge TTS ${label}${reason ? '：' + reason : ''}`,
                            detail,
                            retryable,
                            rateLimited,
                        );
                        this.failAndClose(err);
                    });
                }

                socket.open();
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                this.failAndClose(makeEdgeError(`Edge TTS 合成失败：${msg}`, msg, false, false));
            }
        });
    }

    synthesize(
        params: SynthesisRequest,
        outputFormat: string,
        deadline: number,
        budgetMs: number,
    ): Promise<number[]> {
        return new Promise<number[]>((resolve, reject) => {
            if (!this.isOpen || this.activeTurn) {
                reject(makeEdgeError('Edge TTS 连接不可用', 'session unavailable', true, false));
                return;
            }
            if (remainingMs(deadline) <= 0) {
                this.close();
                reject(makeRequestTimeoutError(Math.max(1, Math.ceil(budgetMs / 1000))));
                return;
            }

            this.clearIdleTimer();
            const requestId = createConnectionId();
            const timeoutSec = Math.max(1, Math.ceil(budgetMs / 1000));
            const timer = setTimeout(() => {
                this.failAndClose(makeRequestTimeoutError(timeoutSec));
            }, remainingMs(deadline));
            unrefTimer(timer);

            this.activeTurn = {
                requestId,
                hasSpokenContent: estimateSpeechUnits(params.text) > 0,
                chunks: [],
                deadline,
                timeoutSec,
                timer,
                resolve,
                reject,
            };

            try {
                if (this.configuredFormat !== outputFormat) {
                    this.socket!.sendString(buildSpeechConfig(requestId, outputFormat));
                    this.configuredFormat = outputFormat;
                }
                this.socket!.sendString(makeSsmlMessage(requestId, buildSsml({ ...params, style: '' }, { richSsml: false })));
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                this.failAndClose(makeEdgeError(`Edge TTS 发送请求失败：${msg}`, msg, true, false));
            }
        });
    }

    markIdle(onExpired: () => void): void {
        this.clearIdleTimer();
        if (!this.isOpen) return;
        this.idleTimer = setTimeout(() => {
            this.idleTimer = undefined;
            this.close();
            onExpired();
        }, SESSION_IDLE_TTL_MS);
        unrefTimer(this.idleTimer);
    }

    clearIdleTimer(): void {
        if (this.idleTimer != null) {
            clearTimeout(this.idleTimer);
            this.idleTimer = undefined;
        }
    }

    close(): void {
        if (this.state === 'closed') return;
        this.state = 'closed';
        this.clearIdleTimer();
        if (this.openWaiter?.timer != null) {
            clearTimeout(this.openWaiter.timer);
        }
        this.openWaiter = undefined;
        if (this.activeTurn?.timer != null) {
            clearTimeout(this.activeTurn.timer);
            this.activeTurn.chunks.length = 0;
        }
        this.activeTurn = undefined;
        const activeSocket = this.socket;
        this.socket = undefined;
        if (activeSocket && typeof activeSocket.close === 'function') {
            try { activeSocket.close(); } catch (_) {}
        }
    }

    private finishActiveTurn(bytes: number[]): void {
        const turn = this.activeTurn;
        this.activeTurn = undefined;
        if (!turn) return;
        if (turn.timer != null) clearTimeout(turn.timer);
        turn.chunks.length = 0;
        turn.resolve(bytes);
    }

    private failAndClose(err: EdgeError): void {
        const waiter = this.openWaiter;
        const turn = this.activeTurn;
        this.close();
        removeFromIdlePool(this);
        if (waiter) {
            waiter.reject(err);
        }
        if (turn) {
            turn.reject(err);
        }
    }
}

/** 空闲可复用 WebSocket 会话池 */
const idleSessions: EdgeWebSocketSession[] = [];

function removeFromIdlePool(session: EdgeWebSocketSession): void {
    const idx = idleSessions.indexOf(session);
    if (idx >= 0) {
        idleSessions.splice(idx, 1);
    }
}

function acquireIdleSession(): EdgeWebSocketSession | undefined {
    while (idleSessions.length > 0) {
        const session = idleSessions.pop()!;
        session.clearIdleTimer();
        if (session.isOpen) {
            return session;
        }
        session.close();
    }
    return undefined;
}

function releaseIdleSession(session: EdgeWebSocketSession): void {
    if (!session.isOpen) {
        session.close();
        return;
    }
    removeFromIdlePool(session);
    while (idleSessions.length >= MAX_IDLE_SESSIONS) {
        const oldest = idleSessions.shift();
        oldest?.close();
    }
    idleSessions.push(session);
    session.markIdle(() => removeFromIdlePool(session));
}

/** 关闭并清空所有空闲 Edge WebSocket 连接（供测试或重置使用） */
export function closeIdleEdgeSessions(): void {
    while (idleSessions.length > 0) {
        const session = idleSessions.pop();
        session?.close();
    }
}

/**
 * 单次合成尝试：优先复用空闲 WebSocket，复用失败由外层自动新建连接重试。
 */
async function synthesizeOnce(
    params: SynthesisRequest,
    outputFormat: string,
    deadline: number,
    budgetMs: number,
    allowReuse: boolean,
): Promise<{ bytes: number[]; reused: boolean }> {
    const reusedSession = allowReuse ? acquireIdleSession() : undefined;
    if (reusedSession) {
        try {
            const bytes = await reusedSession.synthesize(params, outputFormat, deadline, budgetMs);
            releaseIdleSession(reusedSession);
            return { bytes, reused: true };
        } catch (err) {
            reusedSession.close();
            throw err;
        }
    }

    const session = new EdgeWebSocketSession();
    try {
        await session.open(deadline, budgetMs);
        const bytes = await session.synthesize(params, outputFormat, deadline, budgetMs);
        releaseIdleSession(session);
        return { bytes, reused: false };
    } catch (err) {
        session.close();
        throw err;
    }
}

async function synthesizeWithRetry(
    params: SynthesisRequest,
    outputFormat: string,
    globalDeadline?: number,
    onRateLimit?: () => void,
): Promise<number[]> {
    const chunkBudgetMs = computeTtsTimeoutMs(params.text, params.rate);
    const deadline = globalDeadline != null
        ? Math.min(globalDeadline, Date.now() + chunkBudgetMs)
        : Date.now() + chunkBudgetMs;
    const budgetMs = Math.max(1000, deadline - Date.now());
    const timeoutSec = Math.max(1, Math.ceil(budgetMs / 1000));

    let attempts = 0;
    let connectTimeoutRetries = 0;
    let allowReuse = true;
    let last: EdgeError | undefined;

    while (attempts < MAX_ATTEMPTS) {
        if (remainingMs(deadline) <= 0) {
            last = makeRequestTimeoutError(timeoutSec);
            break;
        }

        attempts++;
        const startedAt = Date.now();
        try {
            const result = await synthesizeOnce(params, outputFormat, deadline, budgetMs, allowReuse);
            return result.bytes;
        } catch (raw) {
            const err = toEdgeError(raw);
            last = err;
            if (err.rateLimited && onRateLimit) {
                onRateLimit();
            }
            if (remainingMs(deadline) <= 0) {
                last = makeRequestTimeoutError(timeoutSec);
                logAttemptFailure(attempts, last, false);
                break;
            }
            // 若本次使用的是复用连接且失败了，下次立刻改用全新连接，且无需长退避。
            const wasReuseAttempt = allowReuse && attempts === 1;
            allowReuse = false;

            const elapsed = Date.now() - startedAt;
            const waitMs = wasReuseAttempt && !err.rateLimited
                ? 50
                : RETRY_BASE_DELAY_MS * Math.pow(2, attempts - 1)
                    + Math.floor(Math.random() * RETRY_JITTER_MS);
            const slowFailure = elapsed >= FAST_RETRY_MAX_MS && !err.connectTimedOut;
            const connectRetryExhausted = !!err.connectTimedOut
                && connectTimeoutRetries >= MAX_CONNECT_TIMEOUT_RETRIES;
            const enoughBudget = waitMs + MIN_RETRY_ATTEMPT_MS <= remainingMs(deadline);
            const retrying = err.retryable !== false
                && attempts < MAX_ATTEMPTS
                && !slowFailure
                && !connectRetryExhausted
                && enoughBudget;
            logAttemptFailure(attempts, err, retrying);
            if (!retrying) break;

            if (err.connectTimedOut) {
                connectTimeoutRetries++;
            }
            await delay(waitMs);
            if (remainingMs(deadline) <= 0) {
                last = makeRequestTimeoutError(timeoutSec);
                break;
            }
        }
    }

    throw finalizeFailure(last!, attempts);
}

/**
 * 通过 Edge 大声朗读 WebSocket 协议进行语音合成。
 */
export async function synthesizeViaEdgeTts(params: SynthesisRequest): Promise<number[]> {
    if (typeof $websocket === 'undefined' || !$websocket || !$websocket.new) {
        throw makeError('api', 'Edge TTS 需要 Bob 1.6.0+ 的 $websocket API');
    }

    const text = params.text;
    const outputFormat = resolveOutputFormat(params.outputFormat);
    const chunks = planFastChunks(text, {
        minUnitsForSplit: 100,
        targetConcurrency: MAX_EDGE_CONCURRENCY,
        maxChunkUnits: 260,
        maxChunkChars: MAX_CHUNK_SIZE,
        minChunkChars: 140,
    });

    if (chunks.length <= 1) {
        return synthesizeWithRetry(params, outputFormat);
    }

    if (chunks.length > MAX_CHUNKS) {
        throw makeError('api', `文本过长，分块数量(${chunks.length})超过限制(${MAX_CHUNKS})`);
    }

    const totalBudgetMs = Math.min(
        MAX_GLOBAL_BUDGET_MS,
        Math.max(computeTtsTimeoutMs(text, params.rate), 15_000),
    );
    const globalDeadline = Date.now() + totalBudgetMs;

    const audioChunks = await runConcurrentPool(
        chunks,
        (chunk, _index, notifyRateLimit) => synthesizeWithRetry(
            { ...params, text: chunk },
            outputFormat,
            globalDeadline,
            notifyRateLimit,
        ),
        {
            concurrency: MAX_EDGE_CONCURRENCY,
            deadline: globalDeadline,
            onTimeout: () => makeRequestTimeoutError(Math.ceil(totalBudgetMs / 1000)),
        },
    );

    return concatMp3Chunks(audioChunks);
}
