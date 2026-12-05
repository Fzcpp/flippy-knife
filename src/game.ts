import * as THREE from 'three';
import { AudioKit } from './audio';
import { KNIVES, PHYSICS, type KnifeDef, type ModeId } from './config';
import { instantiate, type KnifeTemplates } from './models';
import { Stage } from './scene';
import { clamp, distance } from './util';
import type { EventHandler, GameEvent, HudSnapshot, Vec2 } from './types';

type Phase = 'idle' | 'aiming' | 'flying' | 'failing';

interface FloatingCoin { x: number; y: number; taken: boolean; mesh: THREE.Mesh }

const STEP = 1 / 120;
const TAU = Math.PI * 2;
const KNIFE_SCALE = 1.25;

export class Game {
  mode: ModeId = 'combo';
  knife: KnifeDef = KNIVES[0];
  phase: Phase = 'idle';
  paused = false;
  finished = false;

  private stage: Stage;
  private audio: AudioKit;
  private templates: KnifeTemplates;
  private onEvent: EventHandler;
  private object: THREE.Group | null = null;
  private vel: Vec2 = { x: 0, y: 0 };
  private pos: Vec2 = { x: 0, y: 0 };
  private angle = 0;
  private launchAngle = 0;
  private omega = 0;
  private flips = 0;
  private dragStart: Vec2 = { x: 0, y: 0 };
  private dragEnd: Vec2 = { x: 0, y: 0 };
  private accumulator = 0;
  private timer = 0;
  private resetAfter: 'stick' | 'miss' | null = null;
  private launch = { x: -2.4, y: -3.3 };
  private score = 0;
  private coinsRun = 0;
  private bankCoins = 0;
  private comboBlocks = 0;
  private doubleLeft = 0;
  private chestStreak = 0;
  private prize = 0;
  private platformIndex = 0;
  private height = 0;
  private side = -1;
  private discBaseY = 0.3;
  private discSpeed = 0;
  private discPhase = 0;
  private floatCoins: FloatingCoin[] = [];
  private lands = 0;
  private misses = 0;
  private bestFlips = 0;
  private lastFlipNotice = 0;

  constructor(stage: Stage, audio: AudioKit, templates: KnifeTemplates, onEvent: EventHandler) {
    this.stage = stage;
    this.audio = audio;
    this.templates = templates;
    this.onEvent = onEvent;
  }

  start(mode: ModeId, knifeId: string): void {
    this.mode = mode;
    this.knife = KNIVES.find((k) => k.id === knifeId) || KNIVES[0];
    this.paused = false;
    this.finished = false;
    this.score = 0;
    this.coinsRun = 0;
    this.bankCoins = 0;
    this.comboBlocks = 0;
    this.doubleLeft = 0;
    this.chestStreak = 0;
    this.prize = 0;
    this.platformIndex = 0;
    this.height = 0;
    this.side = -1;
    this.lands = 0;
    this.misses = 0;
    this.bestFlips = 0;
    this.discSpeed = 0;
    this.discPhase = 0;
    this.discBaseY = 0.3;
    this.stage.setMode(mode);
    this.stage.moveDisc(this.discBaseY);
    this.setupFloatCoins();
    this.prepareThrow();
  }

  private setupFloatCoins(): void {
    for (const coin of this.floatCoins) this.stage.removeActor(coin.mesh);
    this.floatCoins = [];
    if (this.mode !== 'arcade') return;
    const geometry = new THREE.CylinderGeometry(0.13, 0.13, 0.035, 8);
    const material = new THREE.MeshStandardMaterial({ color: 0xf7c64d, metalness: 0.65, roughness: 0.25, flatShading: true });
    for (let i = 0; i < 7; i++) {
      const platform = this.stage.platforms[i];
      if (!platform) break;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(platform.x + 1.1, platform.y + 1.35, 0.6);
      this.stage.addActor(mesh);
      this.floatCoins.push({ x: mesh.position.x, y: mesh.position.y, taken: false, mesh });
    }
  }

  private prepareThrow(): void {
    if (this.object) this.stage.removeActor(this.object);
    this.object = instantiate(this.templates[this.knife.id] || this.templates.kitchen);
    // 起手时刀尖已经扎在表面里：Combo / Target / Arcade 刀尖朝下，Climb 刀尖扎进侧面的树干。
    this.angle = this.mode === 'climb' ? (this.side === -1 ? Math.PI / 2 : -Math.PI / 2) : Math.PI;
    this.launchAngle = this.angle;
    this.omega = 0;
    this.vel = { x: 0, y: 0 };
    this.flips = 0;
    this.resetAfter = null;
    this.timer = 0;
    this.accumulator = 0;

    if (this.mode === 'combo') {
      // 原作 Combo 只有一个树桩：原地起跳、原地落回。
      this.launch = { x: this.stage.stump.x, y: this.stage.stump.topY - 0.12 + this.bladeLength };
    } else if (this.mode === 'target') {
      this.launch = { x: -2.4, y: -3.5 - 0.12 + this.bladeLength };
    } else if (this.mode === 'arcade') {
      const platform = this.stage.platforms[this.platformIndex];
      if (platform) {
        this.launch = { x: platform.x, y: platform.y - 0.12 + this.bladeLength };
        this.stage.setScroll(platform.x + 2.4, 0);
      } else {
        this.launch = { x: -2.4, y: -2.1 };
      }
    } else {
      this.launch = { x: this.side * 2.05, y: -3.15 + this.height };
      this.stage.setScroll(0, this.height * 0.82);
    }

    this.pos = { ...this.launch };
    this.object.position.set(this.pos.x, this.pos.y, 0.5);
    this.object.rotation.z = this.angle;
    this.stage.addActor(this.object);
    this.stage.setTrail(this.pos, false);
    this.applyGlow();
    this.stage.setAim([], null);
    this.phase = 'idle';
  }

  private applyGlow(): void {
    if (!this.object) return;
    const glow = this.doubleLeft > 0;
    this.object.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (!mat || !('emissive' in mat)) return;
      if (!mat.userData.baseEmissive) mat.userData.baseEmissive = mat.emissive.clone();
      mat.emissive.copy(glow ? new THREE.Color(0xffa521) : mat.userData.baseEmissive as THREE.Color);
      mat.emissiveIntensity = glow ? 0.75 : 1;
    });
  }

  private get bladeLength(): number {
    return this.knife.bladeLength * KNIFE_SCALE;
  }

  private tip(pos = this.pos, angle = this.angle): Vec2 {
    return {
      x: pos.x - Math.sin(angle) * this.bladeLength,
      y: pos.y + Math.cos(angle) * this.bladeLength,
    };
  }

  private bladeDir(angle = this.angle): Vec2 {
    return { x: -Math.sin(angle), y: Math.cos(angle) };
  }

  private launchParams(): { vel: Vec2; omega: number } {
    const dx = this.dragEnd.x - this.dragStart.x;
    const dy = this.dragEnd.y - this.dragStart.y;
    const len = Math.hypot(dx, dy);
    const mag = clamp(len, 0, PHYSICS.maxDragWorld);
    const dir = len > 0.001 ? { x: dx / len, y: dy / len } : { x: 0.28, y: 0.96 };
    const speed = Math.min(15, mag * PHYSICS.forceScale);
    const vel = {
      x: dir.x * speed / Math.sqrt(this.knife.weight) * (this.mode === 'combo' ? 0.22 : 1),
      y: Math.max(1.4, dir.y * speed / Math.sqrt(this.knife.weight)),
    };
    const omega = -(PHYSICS.spinBase + mag * PHYSICS.spinScale) / Math.sqrt(this.knife.weight);
    return { vel, omega };
  }

  pointerDown(world: Vec2): void {
    if (this.paused || this.finished || this.phase !== 'idle') return;
    this.phase = 'aiming';
    this.dragStart = { ...world };
    this.dragEnd = { ...world };
  }

  pointerMove(world: Vec2): void {
    if (this.phase !== 'aiming') return;
    this.dragEnd = { ...world };
    this.updateAim();
  }

  pointerUp(world?: Vec2): void {
    if (this.phase !== 'aiming') return;
    if (world) this.dragEnd = { ...world };
    const { vel, omega } = this.launchParams();
    this.vel = vel;
    this.omega = omega;
    this.launchAngle = this.angle;
    this.flips = 0;
    this.lastFlipNotice = 0;
    this.phase = 'flying';
    this.stage.setAim([], null);
    this.audio.play('throw');
  }

  cancelAim(): void {
    if (this.phase === 'aiming') {
      this.phase = 'idle';
      this.stage.setAim([], null);
    }
  }

  /** 空格键的快速甩刀：中等力度、接近竖直的抛物线。 */
  quickThrow(): void {
    if (this.paused || this.finished || this.phase !== 'idle') return;
    this.dragStart = { ...this.pos };
    if (this.mode === 'combo') this.dragEnd = { x: this.pos.x + 0.4, y: this.pos.y + 3.0 };
    else if (this.mode === 'target') this.dragEnd = { x: this.pos.x + 3.2, y: this.pos.y + 1.8 };
    else if (this.mode === 'arcade') this.dragEnd = { x: this.pos.x + 2.6, y: this.pos.y + 1.3 };
    else this.dragEnd = { x: this.pos.x + this.side * -3.0, y: this.pos.y + 1.4 };
    this.audio.unlockAudio();
    this.pointerUp();
  }

  private updateAim(): void {
    const { vel, omega } = this.launchParams();
    let p = { ...this.pos };
    let a = this.angle;
    let v = { ...vel };
    const points: Vec2[] = [];
    let landing: Vec2 | null = null;
    let apex: Vec2 | null = null;
    const h = 0.045;
    for (let i = 0; i < 58; i++) {
      v.y -= PHYSICS.gravity * h;
      p = { x: p.x + v.x * h, y: p.y + v.y * h };
      a += omega * h;
      points.push(p);
      if (!apex || p.y > apex.y) apex = { ...p };
      if (i % 2 === 0) {
        const hit = this.firstSurface(this.tip(p, a), this.tip(
          { x: p.x - v.x * h, y: p.y - v.y * h }, a - omega * h,
        ));
        if (hit) { landing = hit; break; }
      }
      if (p.y < PHYSICS.groundY) break;
    }
    // 原作 Combo 的准星停在抛物线最高点；其它模式标出落点。
    this.stage.setAim(points, this.mode === 'combo' ? apex : landing);
  }

  private firstSurface(tip: Vec2, prevTip: Vec2): Vec2 | null {
    if (this.mode === 'combo') {
      const top = this.stage.stump.topY;
      if (prevTip.y >= top && tip.y <= top && Math.abs(tip.x - this.stage.stump.x) <= this.stage.stump.halfW) return { x: tip.x, y: top };
    } else if (this.mode === 'target') {
      const center = { x: this.stage.disc.x, y: this.stage.disc.y };
      if (distance(tip, center) <= this.stage.disc.r) return { x: tip.x, y: tip.y };
    } else if (this.mode === 'arcade') {
      for (const p of this.stage.platforms) {
        if (prevTip.y >= p.y && tip.y <= p.y && Math.abs(tip.x - p.x) <= p.w / 2) return { x: tip.x, y: p.y };
      }
    } else {
      const other = this.side === -1 ? this.stage.trunks.right : this.stage.trunks.left;
      if (Math.abs(tip.x - other) < 0.45 && tip.y > -3.8) return { x: other, y: tip.y };
    }
    return null;
  }

  setPaused(value: boolean): void {
    this.paused = value;
    if (value) this.cancelAim();
  }

  update(dt: number): void {
    this.stage.update(dt);
    if (this.paused || this.finished) return;
    if (this.doubleLeft > 0) {
      const before = this.doubleLeft;
      this.doubleLeft = Math.max(0, this.doubleLeft - dt);
      if (before > 0 && this.doubleLeft === 0) this.applyGlow();
    }
    if (this.mode === 'target' && this.discSpeed > 0) {
      this.discPhase += dt * this.discSpeed;
      this.stage.moveDisc(this.discBaseY + Math.sin(this.discPhase) * 0.85);
    }
    if (this.mode === 'arcade') {
      for (const p of this.stage.platforms) {
        if (p.kind === 'moving') p.mesh.position.y = p.y + Math.sin(this.discPhase + p.x * 0.7) * 0.22;
      }
      this.discPhase += dt * 1.4;
      for (const c of this.floatCoins) {
        if (!c.taken) c.mesh.rotation.z += dt * 3;
      }
    }
    if (this.timer > 0) {
      this.timer -= dt;
      if (this.timer <= 0 && this.resetAfter) {
        const kind = this.resetAfter;
        this.resetAfter = null;
        if (kind === 'miss' && this.mode === 'climb') {
          this.height = 0;
          this.side = -1;
          this.stage.setScroll(0, 0);
          this.stage.stuck.clear();
        }
        this.prepareThrow();
      }
      return;
    }
    if (this.phase !== 'flying') return;
    this.accumulator = Math.min(this.accumulator + dt, 0.1);
    while (this.accumulator >= STEP && this.phase === 'flying') {
      this.accumulator -= STEP;
      this.physicsStep(STEP);
    }
    this.stage.setTrail(this.pos, this.phase === 'flying');
  }

  private physicsStep(h: number): void {
    const prevTip = this.tip();
    this.vel.y -= PHYSICS.gravity * h;
    this.pos.x += this.vel.x * h;
    this.pos.y += this.vel.y * h;
    this.angle += this.omega * h;

    const done = Math.floor(Math.abs(this.angle - this.launchAngle) / TAU);
    if (done > this.flips) {
      this.flips = done;
      this.bestFlips = Math.max(this.bestFlips, done);
      if (done > this.lastFlipNotice) {
        this.lastFlipNotice = done;
        this.audio.play('flip');
        this.onEvent({ type: 'flip', count: done });
      }
    }

    if (this.object) {
      this.object.position.set(this.pos.x, this.pos.y, 0.5);
      this.object.rotation.z = this.angle;
    }

    if (this.mode === 'arcade') this.collectCoins();

    const hit = this.firstSurface(this.tip(), prevTip);
    if (hit) {
      this.resolveImpact(hit);
      return;
    }
    if (this.pos.y < PHYSICS.groundY - 0.25 || Math.abs(this.pos.x) > 13) this.fail('刀子掉地上了', this.tip());
  }

  private resolveImpact(hit: Vec2): void {
    const dir = this.bladeDir();
    if (this.mode === 'target') {
      const d = distance(hit, { x: this.stage.disc.x, y: this.stage.disc.y });
      if (d <= this.stage.disc.r + 0.02 && (dir.x > -0.12 || dir.y < -0.3)) {
        const ring = d < 0.27 ? 4 : d < 0.57 ? 3 : d < 0.87 ? 2 : 1;
        this.stick(hit, ring * this.knife.coinValue, ring === 4 ? '#ffd15c' : '#d8504c');
        this.chestStreak++;
        if (this.chestStreak % 8 === 0 && this.chestStreak > 0) {
          this.coinsRun += 45;
          this.audio.play('chest');
          this.onEvent({ type: 'chest', pos: hit });
        }
        // 每次命中后靶子换一个高度停住；30 分以后改为持续上下移动。
        if (this.discSpeed === 0) {
          this.discBaseY = -0.7 + Math.random() * 2.2;
          this.stage.moveDisc(this.discBaseY);
        }
        if (this.score >= 30 && this.discSpeed === 0) this.discSpeed = 1.5;
        return;
      }
      this.fail('刀尖没扎进靶子', hit);
      return;
    }

    if (this.mode === 'combo') {
      if (dir.y >= -0.42) {
        this.fail('刀尖没朝下', hit);
        return;
      }
      const points = (this.flips + 1) * (this.doubleLeft > 0 ? 2 : 1);
      this.stick(hit, points, '#c3945c');
      this.comboBlocks++;
      if (this.comboBlocks >= 10) {
        this.comboBlocks = 0;
        this.doubleLeft = 6;
        this.applyGlow();
        this.audio.play('double');
        this.onEvent({ type: 'combo-full' });
      }
      this.bankCoins = Math.floor(this.score * this.knife.coinValue);
      return;
    }

    if (this.mode === 'arcade') {
      if (dir.y >= -0.42) {
        this.fail('刀尖没朝下', hit);
        return;
      }
      const p = this.stage.platforms.find((v) => Math.abs(v.x - hit.x) <= v.w / 2 + 0.05 && Math.abs(v.y - hit.y) < 0.4);
      this.stick(hit, 1, '#c3945c');
      this.platformIndex++;
      this.prize = Math.min(10, this.prize + 1);
      let coins = this.knife.coinValue;
      if (p?.bag) coins += 20;
      if (p?.red) coins += 30;
      this.coinsRun += coins;
      if (coins > 5) this.onEvent({ type: 'coin', amount: coins, pos: hit });
      this.advanceArcade();
      return;
    }

    // climb：交替扎进左右树干
    const targetX = this.side === -1 ? this.stage.trunks.right : this.stage.trunks.left;
    if (Math.abs(hit.x - targetX) > 0.62 || dir.x * Math.sign(targetX) < 0.08) {
      this.fail('没扎进树干', hit);
      return;
    }
    this.stick(hit, 2, '#8b6a44');
    this.height += 1.05;
    this.score = Math.floor(this.height * 4);
    this.side = this.side === -1 ? 1 : -1;
    this.stage.setScroll(0, this.height * 0.82);
    if (this.height >= 7.6) {
      this.coinsRun += 120;
      this.finished = true;
      this.audio.play('win');
      this.onEvent({ type: 'summit' });
    }
  }

  private advanceArcade(): void {
    const current = this.stage.platforms[this.platformIndex];
    if (!current) return;
    const shift = current.x + 2.4;
    for (const p of this.stage.platforms) {
      p.x -= shift;
      p.mesh.position.x = p.x;
    }
    for (const c of this.floatCoins) {
      c.x -= shift;
      c.mesh.position.x = c.x;
    }
    this.stage.setScroll(this.stage.scrollX + shift, 0);
    const last = this.stage.platforms[this.stage.platforms.length - 1];
    if (last && last.x < 11) {
      this.stage.createPlatform(last.x + 3.15, -3.0 + Math.sin((this.platformIndex + 8) * 1.3) * 0.55, this.platformIndex + 8);
    }
    while (this.stage.platforms.length > 12) {
      const old = this.stage.platforms.shift();
      if (old) this.stage.world.remove(old.mesh);
    }
  }

  private collectCoins(): void {
    const tip = this.tip();
    for (const coin of this.floatCoins) {
      if (coin.taken) continue;
      if (distance(this.pos, { x: coin.x, y: coin.y }) < 0.38 || distance(tip, { x: coin.x, y: coin.y }) < 0.3) {
        coin.taken = true;
        coin.mesh.visible = false;
        this.coinsRun += 5;
        this.audio.play('coin');
        this.stage.burst({ x: coin.x, y: coin.y }, '#ffd15c', 10, 2.4);
        this.onEvent({ type: 'coin', amount: 5, pos: { x: coin.x, y: coin.y } });
      }
    }
  }

  private stick(pos: Vec2, points: number, chipColor: string): void {
    if (this.object && this.phase === 'flying') {
      const dir = this.bladeDir();
      this.object.position.set(pos.x - dir.x * 0.08, pos.y - dir.y * 0.08, 0.5);
      this.stage.removeActor(this.object);
      this.stage.addStuckKnife(this.object);
      this.object = null;
    }
    this.score += points;
    this.lands++;
    this.audio.play('stick');
    this.stage.impactFlash(pos);
    this.stage.burst(pos, chipColor, 18, 3.6);
    this.onEvent({ type: 'stick', points, flips: this.flips, pos });
    this.phase = 'failing';
    this.timer = 0.32;
    this.resetAfter = 'stick';
  }

  private fail(reason: string, pos: Vec2): void {
    if (this.object) {
      this.object.rotation.z += 0.4;
      this.stage.burst(pos, '#9a7350', 10, 2.6);
    }
    this.audio.play('miss');
    this.misses++;
    this.onEvent({ type: 'miss', reason, pos });
    if (this.mode === 'combo') {
      this.score = 0;
      this.bankCoins = 0;
      this.comboBlocks = 0;
      this.doubleLeft = 0;
      this.applyGlow();
    } else if (this.mode === 'target') {
      this.score = 0;
      this.chestStreak = 0;
    }
    this.phase = 'failing';
    this.timer = 0.8;
    this.resetAfter = 'miss';
  }

  bank(): number {
    const gained = this.coinsRun + this.bankCoins;
    this.coinsRun = 0;
    this.bankCoins = 0;
    this.score = 0;
    return Math.floor(gained);
  }

  getHud(): HudSnapshot {
    return {
      mode: this.mode,
      score: this.score,
      best: 0,
      coins: this.coinsRun + this.bankCoins,
      bankCoins: this.bankCoins,
      flips: this.flips,
      combo: this.comboBlocks,
      doubled: this.doubleLeft > 0,
      doubleLeft: this.doubleLeft,
      chest: this.chestStreak % 8,
      prize: this.prize,
      height: Math.floor(this.height),
      aimReady: this.phase === 'idle',
      flying: this.phase === 'flying',
    };
  }

  getStats(): { lands: number; misses: number; bestFlips: number } {
    return { lands: this.lands, misses: this.misses, bestFlips: this.bestFlips };
  }

  dispose(): void {
    if (this.object) this.stage.removeActor(this.object);
    this.object = null;
    this.stage.setAim([], null);
  }
}
