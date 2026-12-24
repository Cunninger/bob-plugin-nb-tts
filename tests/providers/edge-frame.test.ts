import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { extractAudioPayload, parseEdgeAudioFrame } from '../../src/providers/edge-tts/frame';

function makeBinaryFrame(headerText: string, payload: number[]): number[] {
    const headerBytes = Array.from(Buffer.from(headerText, 'utf8'));
    return [(headerBytes.length >> 8) & 0xff, headerBytes.length & 0xff, ...headerBytes, ...payload];
}

test('parseEdgeAudioFrame：正确解析 X-RequestId、大小写无关 Content-Type 与音频负载', () => {
    const frame = makeBinaryFrame(
        'X-RequestId:REQ12345\r\nContent-Type:Audio/MPEG; charset=binary\r\nPath:audio\r\n',
        [0xff, 0xfb, 0x90, 0x00],
    );
    const parsed = parseEdgeAudioFrame(frame);
    assert.equal(parsed.requestId, 'REQ12345');
    assert.deepEqual(parsed.payload, [0xff, 0xfb, 0x90, 0x00]);
    assert.deepEqual(extractAudioPayload(frame), [0xff, 0xfb, 0x90, 0x00]);
});

test('parseEdgeAudioFrame：拦截过短帧、越界 header、非音频 path 与不支持的格式', () => {
    assert.throws(() => parseEdgeAudioFrame([0x00]), /过短/);
    assert.throws(() => parseEdgeAudioFrame([0x00, 0xff, 0x41]), /header 长度异常/);
    assert.throws(
        () => parseEdgeAudioFrame(makeBinaryFrame('Path:turn.meta\r\nContent-Type:audio/mpeg\r\n', [1, 2])),
        /不是音频帧/,
    );
    assert.throws(
        () => parseEdgeAudioFrame(makeBinaryFrame('Path:audio\r\nContent-Type:audio/ogg\r\n', [1, 2])),
        /不支持的音频格式/,
    );
});
