/**
 * @file Node 版 Bob `$websocket` 适配层
 * @description 用 Node 24 内置的 WebSocket（undici 实现，支持自定义请求头）
 *   模拟 Bob 注入的 `$websocket` 全局对象，让 Edge TTS Provider 能在 Node 中真实联网运行。
 *   仅供健康检查使用，不会打包进插件。
 */

type Handler = (...args: unknown[]) => void;

interface NodeWebSocketLike {
    binaryType: string;
    onopen: (() => void) | null;
    onmessage: ((event: { data: unknown }) => void) | null;
    onerror: ((event: { message?: string; error?: unknown }) => void) | null;
    onclose: ((event: { code: number; reason: string }) => void) | null;
    send(data: string): void;
    close(): void;
}

type NodeWebSocketCtor = new (
    url: string,
    init?: { headers?: Record<string, string> },
) => NodeWebSocketLike;

export function installNodeWebSocketShim(): void {
    const g = globalThis as unknown as { WebSocket?: NodeWebSocketCtor; $websocket?: unknown };
    const NativeWebSocket = g.WebSocket;
    if (!NativeWebSocket) {
        throw new Error('当前 Node 版本没有内置 WebSocket，请使用 Node 22+');
    }

    g.$websocket = {
        new(options: { url: string; header?: Record<string, string> }) {
            const handlers: Record<string, Handler | undefined> = {};
            let ws: NodeWebSocketLike | undefined;

            const socket = {
                open() {
                    ws = new NativeWebSocket(options.url, { headers: options.header });
                    ws.binaryType = 'arraybuffer';
                    ws.onopen = () => handlers.open?.();
                    ws.onmessage = (event) => {
                        if (typeof event.data === 'string') {
                            handlers.string?.(socket, event.data);
                        } else {
                            handlers.data?.(socket, Array.from(new Uint8Array(event.data as ArrayBuffer)));
                        }
                    };
                    ws.onerror = (event) => {
                        const cause = event.error instanceof Error ? event.error.message : '';
                        handlers.error?.(socket, { message: event.message || cause || 'WebSocket error' });
                    };
                    ws.onclose = (event) => handlers.close?.(socket, event.code, event.reason);
                },
                close() {
                    ws?.close();
                },
                sendString(payload: string) {
                    ws?.send(payload);
                },
                listenOpen(handler: Handler) { handlers.open = handler; },
                listenReceiveString(handler: Handler) { handlers.string = handler; },
                listenReceiveData(handler: Handler) { handlers.data = handler; },
                listenError(handler: Handler) { handlers.error = handler; },
                listenClose(handler: Handler) { handlers.close = handler; },
            };
            return socket;
        },
    };
}
