/**
 * @file Edge WebSocket 二进制帧解析
 * @description 解析 Edge 大声朗读 WebSocket 协议返回的二进制帧头部和音频负载。
 */

import { makeError } from '../../util/error';
import { decodeUtf8Bytes, normalizeBytesSync } from '../../util/bytes';

export interface ParsedEdgeAudioFrame {
    /** 帧头携带的 X-RequestId（若存在） */
    requestId?: string;
    /** 音频 payload 字节数组 */
    payload: number[];
}

/**
 * 解析帧头部的键值对文本
 */
function parseHeaders(headerBytes: number[]): Record<string, string> {
    const headers: Record<string, string> = {};
    const text = decodeUtf8Bytes(headerBytes);

    const lines = text.split('\r\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const index = line.indexOf(':');
        if (index < 0) continue;
        headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
    }

    return headers;
}

/**
 * 从 Edge TTS 二进制帧中解析头部元数据与音频 payload。
 */
export function parseEdgeAudioFrame(frame: unknown): ParsedEdgeAudioFrame {
    const bytes = normalizeBytesSync(frame);
    if (bytes.length < 2) {
        throw makeError('api', 'Edge TTS 返回的二进制帧过短');
    }

    const headerLength = (bytes[0] << 8) | bytes[1];
    const headerEnd = 2 + headerLength;
    if (headerEnd > bytes.length) {
        throw makeError('api', 'Edge TTS 返回的二进制帧 header 长度异常');
    }

    const headers = parseHeaders(bytes.slice(2, headerEnd));
    const payload = bytes.slice(headerEnd);
    const requestId = headers['x-requestid'];

    if (headers.path !== 'audio') {
        throw makeError('api', 'Edge TTS 返回的二进制帧不是音频帧');
    }

    const contentType = headers['content-type'];
    if (!contentType) {
        if (payload.length === 0) {
            return { requestId, payload: [] };
        }
        throw makeError('api', 'Edge TTS 返回了缺少 Content-Type 的音频数据');
    }

    if (!contentType.toLowerCase().startsWith('audio/mpeg')) {
        throw makeError('api', 'Edge TTS 返回了不支持的音频格式：' + contentType);
    }

    return { requestId, payload };
}

/**
 * 从 Edge TTS 二进制帧中提取音频 payload（保持原有导出兼容）。
 */
export function extractAudioPayload(frame: unknown): number[] {
    return parseEdgeAudioFrame(frame).payload;
}
