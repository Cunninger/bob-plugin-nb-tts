import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { defaultVoices } from '../src/config';
import { VALID_PROVIDER_IDS } from '../src/types';

interface InfoOption {
    identifier: string;
    type: string;
    defaultValue?: string;
    menuValues?: Array<{ title: string; value: string }>;
}

interface InfoManifest {
    identifier: string;
    version: string;
    icon?: unknown;
    options: InfoOption[];
}

test('info.json 清单完整性：无重复配置项、默认值合法且与代码配置一致', () => {
    const manifestPath = path.resolve(process.cwd(), 'info.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as InfoManifest;

    assert.equal(manifest.identifier, 'io.cunninger.bob-plugin-nb-tts');
    // 根目录存在自定义 icon.png，不应保留旧的内置数字图标编号
    assert.equal(manifest.icon, undefined, '存在自定义 icon.png 时不应配置内置数字 icon');

    const seenIds = new Set<string>();
    const optionMap = new Map<string, InfoOption>();

    for (const opt of manifest.options) {
        assert.ok(opt.identifier && !seenIds.has(opt.identifier), `重复或空配置项：${opt.identifier}`);
        seenIds.add(opt.identifier);
        optionMap.set(opt.identifier, opt);

        if (opt.type === 'menu') {
            assert.ok(Array.isArray(opt.menuValues) && opt.menuValues.length > 0, `菜单选项为空：${opt.identifier}`);
            const values = opt.menuValues.map((m) => m.value);
            assert.equal(new Set(values).size, values.length, `菜单存在重复 value：${opt.identifier}`);
            if (opt.defaultValue != null) {
                assert.ok(
                    values.includes(opt.defaultValue),
                    `配置项 ${opt.identifier} 的 defaultValue(${opt.defaultValue}) 不在 menuValues 中`,
                );
            }
        }
    }

    // provider 菜单项均在 VALID_PROVIDER_IDS 内
    const providerOpt = optionMap.get('provider')!;
    for (const item of providerOpt.menuValues!) {
        assert.ok(VALID_PROVIDER_IDS.has(item.value as never), `未知 provider：${item.value}`);
    }

    // 各语种默认音色与 src/config.ts 保持一致
    for (const [locale, voice] of Object.entries(defaultVoices)) {
        const speakerOpt = optionMap.get(`${locale}-speaker`);
        assert.ok(speakerOpt, `缺少语种菜单：${locale}-speaker`);
        assert.equal(speakerOpt.defaultValue, voice, `${locale}-speaker 默认音色与 config.ts 不一致`);
    }
});
