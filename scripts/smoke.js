/**
 * @file 健康检查运行脚本
 * @description 与 `scripts/test.js` 相同的思路：用 esbuild 把 `tests/smoke/providers.smoke.ts`
 *   打包为单个 ESM 文件后执行。该检查会真实访问微软接口，因此不纳入 `pnpm test`，
 *   由 `pnpm run smoke` 或每日定时工作流单独调用。
 */

import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'node_modules', '.cache', 'bob-plugin-smoke');
const bundlePath = path.join(outDir, 'smoke.mjs');

fs.rmSync(outDir, {recursive: true, force: true});
fs.mkdirSync(outDir, {recursive: true});

esbuild.buildSync({
    entryPoints: [path.join(root, 'tests', 'smoke', 'providers.smoke.ts')],
    outfile: bundlePath,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node24'],
    external: ['node:*'],
    logLevel: 'warning',
});

const result = spawnSync(process.execPath, [bundlePath], {stdio: 'inherit'});
process.exit(result.status ?? 1);
