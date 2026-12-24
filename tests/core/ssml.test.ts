import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {buildSsml, escapeXml, isShortLookupText, resolveVoiceLocale} from '../../src/core/ssml';
import type {SynthesisRequest} from '../../src/types';

function makeRequest(overrides: Partial<SynthesisRequest> = {}): SynthesisRequest {
    return {
        providerId: 'azure-cognitive',
        text: '你好世界',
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

test('escapeXml：转义全部 XML 特殊字符', () => {
    assert.equal(escapeXml(`<&>"'`), '&lt;&amp;&gt;&quot;&apos;');
});

test('buildSsml：正文与属性均被转义', () => {
    const ssml = buildSsml(makeRequest({
        text: 'a<b>c&d',
        voice: 'v"1',
        style: 'cheerful',
        rate: '+10%',
    }));
    assert.match(ssml, /a&lt;b&gt;c&amp;d/);
    assert.match(ssml, /name="v&quot;1"/);
    assert.match(ssml, /style="cheerful"/);
    assert.match(ssml, /rate="\+10%"/);
    assert.match(ssml, /<mstts:express-as/);
});

test('buildSsml：无 style 时不输出 express-as', () => {
    const ssml = buildSsml(makeRequest({style: ''}));
    assert.doesNotMatch(ssml, /express-as/);
    assert.match(ssml, /<prosody/);
});

test('buildSsml：恶意 style 值被转义，无法闭合属性', () => {
    const ssml = buildSsml(makeRequest({style: 'x"><script>'}));
    assert.doesNotMatch(ssml, /<script>/);
    assert.match(ssml, /&quot;&gt;&lt;script&gt;/);
});

test('buildSsml：空 rate/pitch/volume 回退默认值', () => {
    const ssml = buildSsml(makeRequest({rate: '', pitch: '', volume: ''}));
    assert.match(ssml, /rate="\+0%"/);
    assert.match(ssml, /pitch="\+0Hz"/);
    assert.match(ssml, /volume="\+0%"/);
});

test('buildSsml：style 为 general 时不输出 express-as', () => {
    const ssml = buildSsml(makeRequest({style: 'general'}));
    assert.doesNotMatch(ssml, /express-as/);
});

test('escapeXml：过滤 XML 1.0 非法控制字符', () => {
    assert.equal(escapeXml('hello\x00\x0B\x0C\x1Fworld\n\t'), 'helloworld\n\t');
});

test('resolveVoiceLocale：按音色前缀自动匹配英式/美式 xml:lang', () => {
    assert.equal(resolveVoiceLocale('en-GB-Sonia:DragonHDLatestNeural', 'en-US'), 'en-GB');
    assert.equal(resolveVoiceLocale('en-US-Andrew:DragonHDV3Neural', 'en-US'), 'en-US');
    assert.equal(resolveVoiceLocale('af_heart', 'en-US'), 'en-US');
});

test('buildSsml（richSsml）：默认参数省略 prosody、多段自动包 <p>+<break>、支持 styleDegree', () => {
    const bare = buildSsml(makeRequest({
        voice: 'en-GB-Sonia:DragonHDLatestNeural',
        locale: 'en-US',
        text: 'First paragraph.\n\nSecond paragraph.',
        style: 'friendly',
    }), { richSsml: true });
    assert.match(bare, /xml:lang="en-GB"/);
    assert.doesNotMatch(bare, /<prosody/);
    assert.doesNotMatch(bare, /express-as/, 'DragonHD 音色不应输出 express-as');
    assert.match(bare, /<p>First paragraph\.<\/p><break time="320ms"\/><p>Second paragraph\.<\/p>/);

    const styled = buildSsml(makeRequest({
        voice: 'en-US-JennyNeural',
        locale: 'en-US',
        style: 'narration-professional',
        styleDegree: '0.6',
        rate: '+5%',
    }), { richSsml: true });
    assert.match(styled, /style="narration-professional" styledegree="0.6"/);
    assert.match(styled, /<prosody rate="\+5%"/);
});

test('buildSsml（Edge 模式）：保持兼容结构不输出 <p> 与 <break>', () => {
    const edgeSsml = buildSsml(makeRequest({
        voice: 'en-GB-SoniaNeural',
        locale: 'en-US',
        text: 'Line one.\n\nLine two.',
        style: '',
    }), { richSsml: false });
    assert.match(edgeSsml, /xml:lang="en-GB"/);
    assert.match(edgeSsml, /<prosody/);
    assert.doesNotMatch(edgeSsml, /<p>|<break/);
});

test('isShortLookupText 与查词防吞首音：单/短词在 richSsml 下自动前置 120ms break', () => {
    assert.equal(isShortLookupText('ubiquitous'), true);
    assert.equal(isShortLookupText('take it for granted'), true);
    assert.equal(isShortLookupText('This is a longer sentence with many words.'), false);

    const lookupSsml = buildSsml(makeRequest({
        voice: 'en-US-Ava:DragonHDLatestNeural',
        locale: 'en-US',
        text: 'ubiquitous',
        leadingSilence: true,
    }), { richSsml: true });
    assert.match(lookupSsml, /<break time="120ms"\/>ubiquitous/);

    const noSilenceSsml = buildSsml(makeRequest({
        voice: 'en-US-Ava:DragonHDLatestNeural',
        locale: 'en-US',
        text: 'ubiquitous',
        leadingSilence: false,
    }), { richSsml: true });
    assert.doesNotMatch(noSilenceSsml, /<break/);
});
