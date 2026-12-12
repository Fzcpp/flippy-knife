# AGENTS.md — flippy-knife

## 项目定位

`flippy-knife` 是 `lowpoly-game` 总站里的独立小游戏仓库，用 Three.js 低多边形风格复刻 **Flippy Knife（飞刀翻转）**。非官方、非商业，与 Beresnev Games 无关；不使用原作美术、音频、关卡或代码。

## 硬约束

- 运行时 UI 与文案保持全中文；英文只用于 `FLIPPY KNIFE` 等品牌装饰。
- 只使用原创或程序生成资产；不引入外部 CDN、字体、贴图、音频或原作素材。
- 飞刀模型在 `assets/models/src/knife_*.forma` 维护，用全局 `sculta` 导出 GLB；已提交的 GLB 是运行时资产，CI 不需要 sculta。
- 部署在总站 `/lowpoly-game/games/flippy-knife/`，所有运行时资源用相对路径。
- 返回总站只通过 `postMessage({ type: 'lowpoly:exit', game: 'flippy-knife' })`，不碰 `window.top`；开局可用时发 `lowpoly:ready`。
- 音频必须在用户手势后初始化。

## 运行与构建

```powershell
npm install
npm run models   # 仅修改 .forma 后需要
npm run build    # esbuild src/main.ts -> dist/game.js
npm run stage    # 运行时文件 + GLB -> site/
npm run check
python -m http.server 8765 --directory site --bind 127.0.0.1
```

- 修改 `src/` 后重新 `npm run build && npm run stage`；改 `game.html` / `styles.css` 时 bump 对应 `?v=`。
- `site/`、`dist/`、`node_modules/` 不提交；`assets/models/generated/*.glb` 提交。
- Node 20+；无 lint / typecheck 脚本，esbuild 不做类型检查，改完必须浏览器验证。

## 玩法接线

- 核心操作是按下—拖动—松开：拖动长度决定力度，方向决定抛物线，虚线预览轨迹与落点。空格是固定力度的快速甩刀。
- 物理细节：甩动速度（`pointermove` 的瞬时速度）会额外提升初速度和角速度；线速度/角速度带轻微空气阻尼；没扎中时会反弹、翻滚、落地，扎中后刀柄有阻尼抖动；碰撞用刀身线段与目标顶面的接触点判定。
- 飞刀模型刀尖朝本地 +Y；`Game.tip()` / `Game.bladeDir()` 按 `rotation.z` 计算刀尖位置与朝向。只有刀尖先进入目标表面且朝向满足阈值才算扎中。
- 四种模式：`combo`（**只有一个树桩**，原地竖直翻起落回同一处，横向速度被压到 22%；十格连击条 + 6 秒双倍）、`target`（左侧发射桩 → 右侧白色方靶，四环计分，命中后换高度，八次宝箱 + 30 分后持续移动）、`arcade`（侧滚平台 + 跳过 + 金币 / 钱袋 / 红电视）、`climb`（左右树干交替上攀 + 无人机宝箱）。
- 起手时刀尖已扎进表面：Combo / Target / Arcade 的静止角是 `Math.PI`（刀尖朝下），Climb 按所在树干取 `±Math.PI/2`（刀尖朝侧面）。刀尖位置由 `Game.tip()` 按 `bladeLength * KNIFE_SCALE` 计算，缩放必须与 `models.ts` 的 `instantiate()` 一致。
- 失手处理：连击 / 靶心清零得分与连击，闯关保留分数，攀爬回到底部；都要经过 0.8 秒翻滚后重新生成飞刀。
- 金币：`coinsRun` 是沿途收集，`bankCoins` 是连击得分换算；结算或返回菜单时统一入账。存档键 `flippy-knife:save:v1`。
- 八把刀的数据在 `src/config.ts` 的 `KNIVES`；新增刀要同时加 `.forma`、导出 GLB、更新 `KNIVES` 和 `tools/build_models.mjs`。

## 验证

没有自动化测试，使用浏览器 smoke test；另有内置自检 `__flippy.game.selfTest()`，会用真实物理跑 8 组投掷并断言「第一次接触后不穿到木桩下面」。改碰撞/物理后必须先跑它：

1. `npm run build && npm run stage` 成功，`site/game.html`、8 个 GLB 与 `manifest.json` 存在，控制台无报错。
2. 标题页 → 四种模式 → 开始 → 拖动瞄准 → 松手投掷 → 暂停 → 继续 → 结算 → 再开一局 → 返回菜单。
3. 刀尖朝下扎中树桩 / 平台 / 树干会停住并累积；刀柄或刀尖朝上会失手翻滚。
4. 靶心四环分数正确，八连击宝箱与 30 分后移动靶生效；连击条满八格触发双倍。
5. 闯关能跳过平台并侧滚；攀爬交替树干、失手重置、登顶结算。
6. 刀库能解锁 / 选用 / 刷新后保持；金币与最高分持久化。
7. iframe 内「返回游戏厅」发消息；窄屏（390×700）与横屏（844×390）不溢出。

## 部署 / CI

子仓库 `.github/workflows/build.yml` 验证独立构建；总站 CI 执行 `npm ci` → `npm run build` → `npm run stage`。推送顺序：本仓库 commit + push → 总站 bump gitlink → push `main`。
