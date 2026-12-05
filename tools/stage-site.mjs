import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 只把浏览器运行时文件放进 site/。总站 CI 和本地预览共用这份脚本。
 * 先执行 npm run build 生成 dist/game.js。
 */
const root = process.cwd();
const site = join(root, 'site');
const dist = join(root, 'dist');
const generated = join(root, 'assets', 'models', 'generated');

rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });

for (const file of ['game.html', 'styles.css']) {
  copyFileSync(join(root, file), join(site, file));
}

const bundle = join(dist, 'game.js');
if (!existsSync(bundle)) throw new Error('dist/game.js missing; run npm run build first');
copyFileSync(bundle, join(site, 'game.js'));

// GLB 是运行时资产，跟着站点一起发布。
if (!existsSync(generated)) throw new Error('assets/models/generated missing; run npm run models first');
const modelDir = join(site, 'assets', 'models', 'generated');
cpSync(generated, modelDir, { recursive: true });

// 内容哈希清单：模型更新后不会被 CDN 缓存卡住。
const manifest = {};
for (const file of readdirSync(modelDir)) {
  if (!file.endsWith('.glb')) continue;
  manifest[file] = createHash('sha256').update(readFileSync(join(modelDir, file))).digest('hex').slice(0, 10);
}
writeFileSync(join(modelDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

// GitHub Pages 会跑 Jekyll，加个标记跳过。
writeFileSync(join(site, '.nojekyll'), '');

let bytes = 0;
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else bytes += statSync(full).size;
  }
}
walk(site);
console.log(`site staged: ${(bytes / 1024).toFixed(1)} KB`);
if (bytes > 8 * 1024 * 1024) throw new Error('staged site unexpectedly large');
