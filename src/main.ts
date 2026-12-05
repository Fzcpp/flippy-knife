import { AudioKit } from './audio';
import { KNIVES, MODES, type ModeId } from './config';
import { Game } from './game';
import { loadKnifeModels } from './models';
import { Stage } from './scene';
import { loadSave, screenToWorld, storeSave } from './util';
import type { GameEvent, SaveData, Vec2 } from './types';

type ScreenName = 'loading' | 'start' | 'shop' | 'pause' | 'over' | null;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
const screens: Record<Exclude<ScreenName, null>, HTMLElement> = {
  loading: $('screen-loading'),
  start: $('screen-start'),
  shop: $('screen-shop'),
  pause: $('screen-pause'),
  over: $('screen-over'),
};

let save: SaveData = loadSave();
const audio = new AudioKit(save);
const stage = new Stage(canvas);
let game: Game | null = null;
let selectedMode: ModeId = 'combo';
let screen: ScreenName = 'loading';
let playing = false;
let lastFrame = 0;
let hudClock = 0;
let toastTimer = 0;

function showScreen(name: ScreenName): void {
  screen = name;
  for (const [key, element] of Object.entries(screens)) element.hidden = key !== name;
  $('hud').hidden = !(name === null || name === 'pause');
  $('mode-bar').hidden = name !== null;
  playing = name === null && game !== null && !game.finished;
}

function toast(text: string, duration = 1900): void {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  toastTimer = duration / 1000;
}

function floatText(text: string, world: Vec2, tone: 'amber' | 'cyan' | 'red' = 'amber'): void {
  const rect = canvas.getBoundingClientRect();
  const scale = stage.viewHeight / Math.max(1, rect.height);
  const x = (world.x - stage.camera.position.x) / scale + rect.width / 2;
  const y = (stage.camera.position.y - world.y) / scale + rect.height / 2;
  if (x < -60 || x > rect.width + 60 || y < -40 || y > rect.height + 40) return;
  const el = document.createElement('span');
  el.className = `float-text ${tone === 'amber' ? '' : tone}`.trim();
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  $('float-layer').appendChild(el);
  window.setTimeout(() => el.remove(), 1000);
}

function handleEvent(event: GameEvent): void {
  switch (event.type) {
    case 'stick':
      floatText(`+${event.points}`, event.pos);
      if (event.flips >= 2) floatText(`${event.flips} 圈`, { x: event.pos.x - 0.45, y: event.pos.y + 0.5 }, 'cyan');
      break;
    case 'miss':
      floatText(event.reason, event.pos, 'red');
      break;
    case 'coin':
      floatText(`+${event.amount} 金币`, event.pos);
      break;
    case 'chest':
      floatText('宝箱 +45', event.pos);
      toast('连续命中八次，宝箱到手！', 2200);
      break;
    case 'combo-full':
      toast('连击条充满 · 6 秒双倍得分！', 2200);
      floatText('双倍得分！', { x: stage.camera.position.x, y: 1.2 }, 'cyan');
      break;
    case 'flip':
      floatText(`⟳${event.count}`, { x: stage.camera.position.x - 1.5, y: 1.6 }, 'cyan');
      break;
    case 'summit':
      window.setTimeout(() => finish('登顶成功，宝箱到手！'), 700);
      break;
  }
}

function renderModes(): void {
  const grid = $('mode-grid');
  grid.textContent = '';
  for (const mode of MODES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `mode-card${mode.id === selectedMode ? ' on' : ''}`;
    button.dataset.mode = mode.id;
    button.setAttribute('aria-pressed', String(mode.id === selectedMode));
    button.innerHTML = `<span class="mode-glyph">${mode.glyph}</span>
      <span class="mode-copy"><b>${mode.name}</b><small>${mode.desc}</small></span>
      <span class="mode-best">最高 <b data-best="${mode.id}">${save.best[mode.id]}</b></span>
      <i class="mode-mark" aria-hidden="true"></i>`;
    button.addEventListener('click', () => {
      selectedMode = mode.id;
      audio.unlockAudio();
      audio.play('click');
      renderModes();
    });
    grid.appendChild(button);
  }
}

function renderModeBar(): void {
  const bar = $('mode-bar');
  bar.textContent = '';
  for (const mode of MODES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.mode = mode.id;
    button.className = mode.id === game?.mode ? 'on' : '';
    button.textContent = mode.name;
    button.addEventListener('click', () => switchMode(mode.id));
    bar.appendChild(button);
  }
}

function switchMode(id: ModeId): void {
  if (!game) return;
  if (playing) {
    const gained = game.bank();
    if (gained > 0) {
      save.coins += gained;
      storeSave(save);
    }
  }
  selectedMode = id;
  game.start(id, save.selected);
  showScreen(null);
  renderModeBar();
  updateMenu();
  updateHud();
  toast(MODES.find((m) => m.id === id)!.hint, 2000);
}

function renderShop(): void {
  const grid = $('knife-grid');
  grid.textContent = '';
  $('shop-coins').textContent = String(save.coins);
  for (const knife of KNIVES) {
    const owned = save.unlocked.includes(knife.id);
    const chosen = save.selected === knife.id;
    const card = document.createElement('div');
    card.className = `knife-card${chosen ? ' on' : ''}${owned ? '' : ' locked'}`;
    card.style.setProperty('--blade', knife.accent);
    card.innerHTML = `<div class="knife-card-icon" aria-hidden="true"></div>
      <b>${knife.name}</b>
      <small>${knife.desc}</small>
      <span class="knife-tag">重量 ${knife.weight.toFixed(1)} · ${knife.coinValue} 币/次</span>
      <button type="button" ${chosen ? 'disabled' : ''}>${chosen ? '使用中' : owned ? '选用' : `${knife.cost} 金币`}</button>`;
    const button = card.querySelector('button')!;
    if (chosen) button.disabled = true;
    else button.addEventListener('click', () => {
      audio.unlockAudio();
      if (!owned) {
        if (save.coins < knife.cost) {
          toast(`还差 ${knife.cost - save.coins} 金币`);
          return;
        }
        save.coins -= knife.cost;
        save.unlocked.push(knife.id);
        audio.play('unlock');
        toast(`解锁了「${knife.name}」！`);
      } else {
        audio.play('click');
      }
      save.selected = knife.id;
      storeSave(save);
      renderShop();
      updateMenu();
    });
    if (!owned && save.coins < knife.cost) button.disabled = true;
    grid.appendChild(card);
  }
}

function updateMenu(): void {
  $('menu-coins').textContent = String(save.coins);
  const selected = KNIVES.find((k) => k.id === save.selected) || KNIVES[0];
  $('knife-name').textContent = selected.name;
  $('knife-swatch').style.background = selected.accent;
  for (const mode of MODES) {
    const el = document.querySelector<HTMLElement>(`[data-best="${mode.id}"]`);
    if (el) el.textContent = String(save.best[mode.id]);
  }
  updateSoundButtons();
}

function updateSoundButtons(): void {
  document.body.classList.toggle('muted', save.muted);
  for (const id of ['sound-btn', 'menu-sound', 'pause-sound']) {
    const button = $(id);
    button.setAttribute('aria-pressed', String(!save.muted));
    if (id !== 'sound-btn') button.textContent = `音效：${save.muted ? '关' : '开'}`;
  }
}

function toggleMute(): void {
  save.muted = !save.muted;
  audio.setMuted(save.muted);
  storeSave(save);
  updateSoundButtons();
}

function startGame(): void {
  if (!game) return;
  audio.unlockAudio();
  audio.play('click');
  game.start(selectedMode, save.selected);
  showScreen(null);
  const mode = MODES.find((m) => m.id === selectedMode)!;
  toast(mode.hint, 2600);
  updateHud();
}

function finish(reason: string): void {
  if (!game || !playing) return;
  const hud = game.getHud();
  const gained = game.bank();
  const isRecord = hud.score > save.best[hud.mode];
  if (isRecord) save.best[hud.mode] = hud.score;
  save.coins += gained;
  storeSave(save);
  const stats = game.getStats();
  $('over-reason').textContent = reason;
  $('final-score').textContent = String(hud.score);
  $('final-coins').textContent = `+${gained}`;
  $('stat-land').textContent = String(stats.lands);
  $('stat-miss').textContent = String(stats.misses);
  $('stat-flip').textContent = String(stats.bestFlips);
  $('record-badge').hidden = !isRecord;
  game.finished = true;
  showScreen('over');
  updateMenu();
}

function backToMenu(): void {
  if (game && playing) {
    const gained = game.bank();
    if (gained > 0) {
      save.coins += gained;
      storeSave(save);
    }
  }
  game?.dispose();
  playing = false;
  showScreen('start');
  updateMenu();
}

function restart(): void {
  if (!game) return;
  game.start(selectedMode, save.selected);
  showScreen(null);
  updateHud();
}

function pauseGame(): void {
  if (!game || !playing) return;
  game.setPaused(true);
  showScreen('pause');
}

function resumeGame(): void {
  if (!game) return;
  game.setPaused(false);
  showScreen(null);
}

function exitGame(): void {
  audio.play('click');
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'lowpoly:exit', game: 'flippy-knife' }, '*');
  } else {
    toast('可以直接关闭这个标签页');
  }
}

function updateHud(): void {
  if (!game) return;
  const hud = game.getHud();
  const mode = MODES.find((m) => m.id === hud.mode)!;
  $('hud-mode').textContent = mode.name;
  $('score').textContent = String(hud.score);
  $('hud-best').textContent = String(save.best[hud.mode]);
  $('hud-coins').textContent = String(save.coins + hud.coins);
  const meter = $('combo-meter');
  if (!meter.children.length) {
    for (let i = 0; i < 10; i++) meter.appendChild(document.createElement('i'));
  }
  for (let i = 0; i < 10; i++) meter.children[i].classList.toggle('on', i < hud.combo);
  const badges: string[] = [];
  if (hud.doubled) badges.push(`<span class="badge">双倍 ${hud.doubleLeft.toFixed(1)}s</span>`);
  if (hud.mode === 'target') badges.push(`<span class="badge">宝箱 ${hud.chest}/8</span>`);
  if (hud.mode === 'arcade') badges.push(`<span class="badge cyan">奖励 ${hud.prize}/10</span>`);
  if (hud.mode === 'climb') badges.push(`<span class="badge cyan">高度 ${hud.height}</span>`);
  $('hud-badges').innerHTML = badges.join('');
  $('hud-hint').textContent = hud.flying ? '看准时机，等刀尖落定' : mode.hint;
}

function pointerWorld(clientX: number, clientY: number): Vec2 {
  const rect = canvas.getBoundingClientRect();
  return screenToWorld(
    clientX - rect.left, clientY - rect.top,
    rect.width, rect.height,
    stage.camera.position.x, stage.camera.position.y, stage.viewHeight,
  );
}

function bindInput(): void {
  canvas.addEventListener('pointerdown', (event) => {
    if (!playing || !game) return;
    audio.unlockAudio();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* 合成事件没有活动指针时忽略 */ }
    game.pointerDown(pointerWorld(event.clientX, event.clientY));
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!playing || !game) return;
    game.pointerMove(pointerWorld(event.clientX, event.clientY));
  });
  canvas.addEventListener('pointerup', (event) => {
    if (!game) return;
    game.pointerUp(pointerWorld(event.clientX, event.clientY));
  });
  canvas.addEventListener('pointercancel', () => game?.cancelAim());

  window.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    const key = event.key.toLowerCase();
    if (key === 'm') { toggleMute(); return; }
    if (key === 'escape') {
      if (playing) pauseGame();
      else if (screen === 'pause') resumeGame();
      return;
    }
    if (key === 'enter') {
      if (screen === 'start' || screen === 'over') startGame();
      else if (screen === 'shop') backToMenu();
      return;
    }
    if (key === 'r') {
      if (screen === 'over' || playing) restart();
      return;
    }
    if (key >= '1' && key <= '4' && (screen === 'start' || playing)) {
      selectedMode = MODES[Number(key) - 1].id;
      if (playing) switchMode(selectedMode);
      else {
        renderModes();
        audio.play('click');
      }
      return;
    }
    if (key === ' ' && playing) {
      event.preventDefault();
      game?.quickThrow();
    }
  });
}

function bindButtons(): void {
  $('start-btn').addEventListener('click', startGame);
  $('knife-pick').addEventListener('click', () => {
    audio.unlockAudio();
    audio.play('click');
    renderShop();
    showScreen('shop');
  });
  $('shop-back').addEventListener('click', backToMenu);
  $('pause-btn').addEventListener('click', pauseGame);
  $('resume-btn').addEventListener('click', resumeGame);
  $('restart-btn').addEventListener('click', restart);
  $('pause-menu-btn').addEventListener('click', backToMenu);
  $('again-btn').addEventListener('click', startGame);
  $('over-menu-btn').addEventListener('click', backToMenu);
  $('bank-btn').addEventListener('click', () => finish('收刀结算'));
  $('bank-pause-btn').addEventListener('click', () => {
    game?.setPaused(false);
    playing = true;
    finish('收刀结算');
  });
  const exitIds = ['menu-exit', 'pause-exit', 'over-exit'];
  for (const id of exitIds) $(id).addEventListener('click', exitGame);
  for (const id of ['sound-btn', 'menu-sound', 'pause-sound']) $(id).addEventListener('click', toggleMute);
}

function resize(): void {
  stage.resize(canvas.clientWidth, canvas.clientHeight);
}

function frame(time: number): void {
  const dt = lastFrame ? Math.min(0.05, (time - lastFrame) / 1000) : 0;
  lastFrame = time;
  if (game) {
    game.update(dt);
    hudClock += dt;
    if (hudClock >= 0.1 && (playing || screen === 'pause')) {
      hudClock = 0;
      updateHud();
    }
  }
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) $('toast').hidden = true;
  }
  stage.render();
  requestAnimationFrame(frame);
}

async function boot(): Promise<void> {
  resize();
  window.addEventListener('resize', resize);
  bindInput();
  bindButtons();
  updateSoundButtons();
  try {
    const templates = await loadKnifeModels((loaded, total) => {
      const ratio = total > 0 ? loaded / total : 0;
      $('loading-fill').style.width = `${Math.round(10 + ratio * 90)}%`;
    });
    game = new Game(stage, audio, templates, handleEvent);
    (window as unknown as { __flippy: unknown }).__flippy = {
      get game() { return game; },
      get stage() { return stage; },
      get save() { return save; },
      get screen() { return screen; },
      start: (mode: ModeId) => { selectedMode = mode; startGame(); },
      finish,
      backToMenu,
      state: () => (game ? { phase: game.phase, ...game.getHud(), stats: game.getStats() } : null),
    };
    renderModes();
    renderModeBar();
    updateMenu();
    showScreen('start');
    if (window.parent !== window) window.parent.postMessage({ type: 'lowpoly:ready' }, '*');
  } catch (error) {
    console.error('飞刀模型载入失败', error);
    $('screen-loading').innerHTML = '<div class="loading-inner"><p>模型载入失败，请刷新页面重试</p></div>';
    return;
  }
  requestAnimationFrame(frame);
}

void boot();
