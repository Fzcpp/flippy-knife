# 飞刀翻转 · FLIPPY KNIFE LOWPOLY

一个非官方、非商业的《Flippy Knife》同人复刻：Three.js 低多边形 3D、全程序化模型与 WebAudio 音效，无外部素材、无前端框架。

- 总站入口：<https://fzcpp.github.io/lowpoly-game/>（`games/flippy-knife/`）
- 游戏仓库：<https://github.com/Fzcpp/flippy-knife>

## 玩法

按住鼠标左键或手指在画面里拖出一条弧线，松手把飞刀甩出去。拖动的长度和甩动速度决定力度与旋转快慢，方向决定抛物线；虚线会预览飞行轨迹和落点。飞行中有轻微空气阻尼；刀尖朝下扎进目标才算成功，没扎中时会反弹翻滚落地，扎中后刀柄会自然抖动。

四种模式还原原作的核心循环：

| 模式 | 规则 |
| --- | --- |
| 连击 | 只有一个树桩：刀从桩上垂直翻起，落回同一个桩。每成功一次连击条加一格；满十格进入 6 秒双倍得分。失手清空得分与连击，得分按刀的币值换成金币 |
| 靶心 | 左侧发射木桩 → 右侧白色方靶：外白 1 分、外红 2 分、内白 3 分、蓝心红点 4 分。每次命中后靶子换高度；连续八次得到 45 金币宝箱；30 分以后靶子持续移动 |
| 闯关 | 一路向右落在书架、书本、椅子、电视等平台上；可以跳过平台，落空不清空分数。沿途金币 +5，平台钱袋 +20，红色电视 +30 |
| 攀爬 | 在左右两棵树干之间交替上攀，扎中一次升一段高度；失手从头再来，抵达无人机宝箱可获得 120 金币 |

八把飞刀可在「飞刀收藏」里用金币解锁。重量影响投掷速度与旋转快慢，币值影响每次得分换算的金币。金币、最高分、解锁与静音设置保存在 `localStorage`。

## 操作

- 鼠标：按住拖动瞄准，松开投掷。
- 触摸：手指按住屏幕拖动，松开投掷。
- 键盘：`Enter` 开始，`1`–`4` 选模式，`Space` 快速甩刀，`Esc` 暂停 / 继续，`M` 静音，`R` 重开。
- 嵌入总站时发送 `lowpoly:ready` 与 `lowpoly:exit` 消息；游戏内所有「返回游戏厅」都走 `postMessage`，不直接操作总站。

## 开发

需要 Node.js 20+。

```powershell
npm install
npm run models     # 只有修改 .forma 源文件时才需要（全局 sculta）
npm run build      # esbuild src/main.ts -> dist/game.js
npm run stage      # game.html + styles.css + game.js + GLB -> site/
npm run check      # build + stage
python -m http.server 8765 --directory site --bind 127.0.0.1
```

- `game.html` / `styles.css`：界面；`src/main.ts`：DOM、输入、存档、循环与消息。
- `src/game.ts`：四种模式的状态机、抛物线物理、碰撞判定、计分与金币。
- `src/scene.ts`：Three.js 场景、灯光、靶子 / 树桩 / 平台 / 树干、瞄准虚线与粒子。
- `src/models.ts`：加载已导出的飞刀 GLB，并用内容哈希避免 CDN 缓存。
- `assets/models/src/*.forma`：八把刀的建模源文件；`npm run models` 导出到 `assets/models/generated/`。
- `site/`、`dist/`、`node_modules/` 不提交；`assets/models/generated/*.glb` 作为运行时资产提交。

## 素材与版权

《Flippy Knife》原作版权归 Beresnev Games 所有。本项目为非官方、非商业的同人学习项目，不使用原作的图片、音频、字体、代码或关卡资源。八把飞刀由 `sculta` 源文件生成，场景、界面与音效全部在运行时程序化生成。

## 部署

子仓库 CI 验证独立构建；总站 `lowpoly-game` 通过 submodule 接入，CI 执行 `npm ci` → `npm run build` → `npm run stage` 后复制 `site/`。推送顺序：本仓库 commit + push → 总站 bump gitlink → push `main`。
