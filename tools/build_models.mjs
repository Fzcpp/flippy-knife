import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * 从 .forma（Sculta 源文件）导出运行时 GLB。CI 与普通构建只使用已提交的 GLB，不需要 sculta。
 */
const ROOT = process.cwd();
const SRC = join(ROOT, 'assets', 'models', 'src');
const OUT = join(ROOT, 'assets', 'models', 'generated');
const SCULTA = process.platform === 'win32' ? 'sculta.cmd' : 'sculta';

const models = [
  'classic', 'machete', 'kukri', 'ninja',
  'butcher', 'survival', 'dagger', 'gold',
].map((id) => [`knife_${id}.forma`, `knife_${id}.glb`]);

mkdirSync(OUT, { recursive: true });

for (const [source, output] of models) {
  const src = join(SRC, source);
  if (!existsSync(src)) throw new Error(`missing Sculta source: ${source}`);
  const result = spawnSync(SCULTA, ['eval', '--scene', '--strict', '--out', join(OUT, output), src], {
    stdio: 'inherit',
    cwd: ROOT,
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`sculta failed for ${source} (exit ${result.status})`);
}

console.log('\n✓ knife GLBs rebuilt');
