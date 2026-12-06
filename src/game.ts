import * as THREE from 'three';
import { AudioKit } from './audio';
import { KNIVES, PHYSICS, WORLD, type KnifeDef, type ModeId } from './config';
import { instantiate, KNIFE_SCALE, type KnifeTemplates } from './models';
import { Stage } from './scene';
import { clamp, distance } from './util';
import type { EventHandler, HudSnapshot, Vec2 } from './types';

type Phase = 'idle' | 'aiming' | 'flying' | 'failing';

interface Contact extends Vec2 {
  part: 'blade' | 'handle';
  penetration: number;
  side?: -1 | 1;
}

interface FloatingCoin { x: number; y: number; taken: boolean; mesh: THREE.Mesh }

const STEP = 1 / 120;
const TAU = Math.PI * 2;
const HANDLE_LENGTH = 0.55;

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
  private angle = Math.PI;
  private launchAngle = Math.PI;
  private omega = 0;
  private flips = 0;
  private dragStart: Vec2 = { x: 0, y: 0 };
  private dragEnd: Vec2 = { x: 0, y: 0 };
  private lastPointer: Vec2 = { x: 0, y: 0 };
  private lastPointerTime = 0;
  private flickSpeed = 0;
  private wobbles: Array<{ obj: THREE.Object3D; base: number; left: number }> = [];
  private leftSurface = false;
  private accumulator = 0;
  private timer = 0;
  private resetAfter: 'stick' | 'miss' | null = null;
  private launch: Vec2 = { x: 0, y: 0 };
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
  private discBaseY = WORLD.targetY;
  private discSpeed = 0;
  private discPhase = 0;
  private floatCoins: FloatingCoin[] = [];
  private lands = 0;
  private misses = 0;
  private bestFlips = 0;

  constructor(stage: Stage, audio: AudioKit, templates: KnifeTemplates, onEvent: EventHandler) {
    this.stage = stage;
    this.audio = audio;
    this.templates = templates;
    this.onEvent = onEvent;
  }

  start(mode: ModeId, knifeId: string): void {
    const nextKnife = KNIVES.find((k) => k.id === knifeId) || KNIVES[0];
    if (this.object && this.knife.id !== nextKnife.id) {
      this.stage.removeActor(this.object);
      this.object = null;
    }
    this.mode = mode;
    this.knife = nextKnife;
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
    this.wobbles = [];
    this.leftSurface = false;
    this.discSpeed = 0;
    this.discPhase = 0;
    this.discBaseY = WORLD.targetY;
    this.stage.setMode(mode);
    this.stage.moveDisc(this.discBaseY);
    this.setupFloatCoins();
    this.prepareThrow();
  }

  private get bladeLength(): number {
    return this.knife.bladeLength * KNIFE_SCALE;
  }

  private setupFloatCoins(): void {
    for (const coin of this.floatCoins) this.stage.removeActor(coin.mesh);
    this.floatCoins = [];
    if (this.mode !== 'arcade') return;
    const geometry = new THREE.CylinderGeometry(0.12, 0.12, 0.035, 8);
    const material = new THREE.MeshStandardMaterial({ color: 0xf7c64d, metalness: 0.65, roughness: 0.25, flatShading: true });
    for (let i = 0; i < 7; i++) {
      const platform = this.stage.platforms[i];
      if (!platform) break;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(platform.x + 0.95, platform.y + 1.15, 0.6);
      this.stage.addActor(mesh);
      this.floatCoins.push({ x: mesh.position.x, y: mesh.position.y, taken: false, mesh });
    }
  }

  private prepareThrow(): void {
    // 全程只有一把刀：扎中后停在目标里，随后拔回起手位置，不生成新刀。
    if (!this.object) {
      this.object = instantiate(this.templates[this.knife.id] || this.templates.kitchen);
    } else {
      this.stage.removeActor(this.object);
      this.stage.stuck.remove(this.object);
      this.wobbles = this.wobbles.filter((w) => w.obj !== this.object);
    }
    this.angle = this.mode === 'climb' ? (this.side === -1 ? Math.PI / 2 : -Math.PI / 2) : Math.PI;
    this.launchAngle = this.angle;
    this.omega = 0;
    this.vel = { x: 0, y: 0 };
    this.flips = 0;
    this.resetAfter = null;
    this.timer = 0;
    this.accumulator = 0;
    this.leftSurface = false;

    if (this.mode === 'combo') {
      this.launch = { x: WORLD.comboStumpX, y: WORLD.comboStumpY - 0.1 + this.bladeLength };
    } else if (this.mode === 'target') {
      this.launch = { x: WORLD.launchStumpX, y: WORLD.launchStumpY - 0.1 + this.bladeLength };
    } else if (this.mode === 'arcade') {
      const platform = this.stage.platforms[this.platformIndex];
      this.launch = platform
        ? { x: platform.x, y: platform.y - 0.1 + this.bladeLength }
        : { x: -2.2, y: -1.5 };
      if (platform) this.stage.setScroll(platform.x + 2.2, 0);
    } else {
      this.launch = {
        x: (this.side === -1 ? WORLD.climbLeft : WORLD.climbRight) + (this.side === -1 ? 0.3 : -0.3),
        y: WORLD.groundY + 0.6 + this.height,
      };
      this.stage.setScroll(0, this.height * 0.75);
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

  private tip(pos = this.pos, angle = this.angle): Vec2 {
    return {
      x: pos.x - Math.sin(angle) * this.bladeLength,
      y: pos.y + Math.cos(angle) * this.bladeLength,
    };
  }

  private bladeDir(angle = this.angle): Vec2 {
    return { x: -Math.sin(angle), y: Math.cos(angle) };
  }


  private launchParams(flick = 0.25): { vel: Vec2; omega: number } {
    const dx = this.dragEnd.x - this.dragStart.x;
    const dy = this.dragEnd.y - this.dragStart.y;
    const len = Math.hypot(dx, dy);
    const mag = clamp(len, 0, PHYSICS.maxDrag);
    const dir = len > 0.001 ? { x: dx / len, y: dy / len } : { x: 0.1, y: 1 };
    // 甩得越快，初速度和角速度越大；重刀需要更用力才能完成一圈。
    const boost = 0.9 + flick * 0.35;
    const speed = Math.min(PHYSICS.maxSpeed, mag * PHYSICS.forceScale * boost);
    const weight = Math.sqrt(this.knife.weight);
    const vel = {
      x: dir.x * speed / weight * (this.mode === 'combo' ? 0.2 : 1),
      y: Math.max(1.5, dir.y * speed / weight),
    };
    // 旋转方向跟随刀柄倾斜：柄朝左倒就逆时针甩出，柄朝右倒就顺时针，避免刀刃往木桩里别。
    const lean = Math.sin(this.angle);
    const spinSign = Math.abs(lean) < 0.05 ? -1 : -Math.sign(lean);
    const omega = spinSign * (PHYSICS.spinBase + mag * PHYSICS.spinScale) * (0.85 + flick * 0.5) / weight;
    return { vel, omega };
  }

  pointerDown(world: Vec2): void {
    if (this.paused || this.finished || this.phase !== 'idle') return;
    this.phase = 'aiming';
    this.dragStart = { ...world };
    this.dragEnd = { ...world };
    this.lastPointer = { ...world };
    this.lastPointerTime = performance.now();
    this.flickSpeed = 0;
  }

  pointerMove(world: Vec2): void {
    if (this.phase !== 'aiming') return;
    const now = performance.now();
    const dt = (now - this.lastPointerTime) / 1000;
    if (dt > 0.001) {
      const speed = distance(world, this.lastPointer) / dt;
      this.flickSpeed = Math.max(this.flickSpeed * 0.65, speed);
    }
    this.lastPointer = { ...world };
    this.lastPointerTime = now;
    this.dragEnd = { ...world };
    this.updateAim();
  }

  pointerUp(world?: Vec2): void {
    if (this.phase !== 'aiming') return;
    if (world) this.dragEnd = { ...world };
    const flick = clamp(this.flickSpeed / 12, 0, 1);
    const { vel, omega } = this.launchParams(flick);
    this.vel = vel;
    this.omega = omega;
    this.launchAngle = this.angle;
    this.flips = 0;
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

  quickThrow(): void {
    if (this.paused || this.finished || this.phase !== 'idle') return;
    this.dragStart = { ...this.pos };
    if (this.mode === 'combo') this.dragEnd = { x: this.pos.x + 0.2, y: this.pos.y + 1.7 };
    else if (this.mode === 'target') this.dragEnd = { x: this.pos.x + 3.0, y: this.pos.y + 1.5 };
    else if (this.mode === 'arcade') this.dragEnd = { x: this.pos.x + 2.4, y: this.pos.y + 1.2 };
    else this.dragEnd = { x: this.pos.x - this.side * 3.4, y: this.pos.y + 1.3 };
    this.audio.unlockAudio();
    this.pointerUp();
  }

  private updateAim(): void {
    const { vel, omega } = this.launchParams();
    let p = { ...this.pos };
    let a = this.angle;
    const v = { ...vel };
    const points: Vec2[] = [];
    let landing: Vec2 | null = null;
    let apex: Vec2 | null = null;
    const h = 0.04;
    for (let i = 0; i < 60; i++) {
      v.y -= PHYSICS.gravity * h;
      p = { x: p.x + v.x * h, y: p.y + v.y * h };
      a += omega * h;
      points.push(p);
      if (!apex || p.y > apex.y) apex = { ...p };
      const hit = this.surfaceAt(p, a, v, omega);
      if (hit) { landing = hit; break; }
      if (p.y < WORLD.groundY - 0.2) break;
    }
    this.stage.setAim(points, this.mode === 'combo' ? apex : landing);
  }

  /** 刀的多边形轮廓（局部坐标，刀尖朝 +Y），包含刀刃、护手、刀柄。 */
  private knifeVertices(at: Vec2, angle: number): Array<Vec2 & { part: 'blade' | 'handle' }> {
    const L = this.bladeLength;
    const H = HANDLE_LENGTH;
    const W = 0.075;
    const local: Array<[number, number]> = [
      [0, L], [W * 0.5, L * 0.8], [W, L * 0.55], [W, L * 0.25], [W, 0],
      [W * 1.4, -0.03], [W * 0.6, -H * 0.5], [W * 0.6, -H], [0, -H * 1.05],
      [-W * 0.6, -H], [-W * 0.6, -H * 0.5], [-W * 1.4, -0.03],
      [-W, 0], [-W, L * 0.25], [-W, L * 0.55], [-W * 0.5, L * 0.8],
    ];
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return local.map(([x, y]) => ({
      x: at.x + x * c - y * s,
      y: at.y + x * s + y * c,
      part: y > 0.001 ? 'blade' as const : 'handle' as const,
    }));
  }

  /** 用刀的真实轮廓与目标求接触；只有接触点正在向目标内部运动才算碰撞。 */
  private surfaceAt(at: Vec2, angle: number, vel: Vec2, omega: number, prevAt = at, prevAngle = angle): Contact | null {
    const vertices = this.knifeVertices(at, angle);
    if (this.mode === 'combo') {
      const top = WORLD.comboStumpY;
      // 正在向上拔出木桩时允许脱桩，不把旋转带出的刀尖误判成一次新撞击。
      if (vel.y > 0 && !this.leftSurface) return null;
      let best: Contact | null = null;
      for (const v of vertices) {
        if (v.y > top || Math.abs(v.x - WORLD.comboStumpX) > 0.8) continue;
        // 接触点速度 = 线速度 + 角速度×杠杆；正在离开木桩的方向不算碰撞。
        const vy = vel.y + omega * (v.x - at.x);
        if (vy >= 0) continue;
        const penetration = top - v.y;
        if (!best || penetration > best.penetration) {
          best = { x: v.x, y: top, part: v.part, penetration };
        }
      }
      if (best) return best;
      // 只有「从桩外撞进桩身」才算侧面；起手已经插在桩里的状态不会触发。
      const prevVertices = this.knifeVertices(prevAt, prevAngle);
      for (let i = 0; i < vertices.length; i++) {
        const v = vertices[i];
        const prev = prevVertices[i];
        const dx = v.x - WORLD.comboStumpX;
        const prevDx = prev.x - WORLD.comboStumpX;
        const entered = Math.abs(prevDx) > 0.78 && Math.abs(dx) <= 0.78;
        if (entered && v.y < top && v.y > top - 1.0) {
          const sign = (dx >= 0 ? 1 : -1) as -1 | 1;
          return { x: WORLD.comboStumpX + sign * 0.78, y: v.y, part: v.part, penetration: 0.78 - Math.abs(dx), side: sign };
        }
      }
    } else if (this.mode === 'target') {
      const center = { x: WORLD.targetX, y: this.stage.discY };
      for (const v of vertices) {
        if (v.part === 'blade' && distance(v, center) <= 1.05) {
          return { x: v.x, y: v.y, part: 'blade', penetration: 0 };
        }
      }
    } else if (this.mode === 'arcade') {
      for (const p of this.stage.platforms) {
        let best: Contact | null = null;
        for (const v of vertices) {
          if (v.y > p.y || Math.abs(v.x - p.x) > p.w / 2 + 0.08) continue;
          const vy = vel.y + omega * (v.x - at.x);
          if (vy >= 0) continue;
          const penetration = p.y - v.y;
          if (!best || penetration > best.penetration) {
            best = { x: v.x, y: p.y, part: v.part, penetration };
          }
        }
        if (best) return best;
      }
    } else {
      const other = this.side === -1 ? WORLD.climbRight : WORLD.climbLeft;
      const tip = this.tip(at, angle);
      if (Math.abs(tip.x - other) < 0.5 && tip.y > WORLD.groundY + 0.2) {
        return { x: other, y: tip.y, part: 'blade', penetration: 0 };
      }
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
      this.doubleLeft = Math.max(0, this.doubleLeft - dt);
      if (this.doubleLeft === 0) this.applyGlow();
    }
    if (this.mode === 'target') {
      if (this.discSpeed > 0) {
        this.discPhase += dt * this.discSpeed;
        this.stage.moveDisc(this.discBaseY + Math.sin(this.discPhase) * 0.7);
      }
    }
    if (this.mode === 'arcade') {
      this.discPhase += dt * 1.4;
      for (const p of this.stage.platforms) {
        if (p.kind === 'moving') p.mesh.position.y = p.y + Math.sin(this.discPhase + p.x * 0.7) * 0.18;
      }
      for (const c of this.floatCoins) if (!c.taken) c.mesh.rotation.z += dt * 3;
    }
    // 插入后刀柄的阻尼抖动，避免「钉死」的塑料感。
    for (let i = this.wobbles.length - 1; i >= 0; i--) {
      const wobble = this.wobbles[i];
      wobble.left -= dt;
      const k = Math.max(0, wobble.left / 0.45);
      wobble.obj.rotation.z = wobble.base + Math.sin((0.45 - wobble.left) * 38) * 0.1 * k;
      if (wobble.left <= 0) {
        wobble.obj.rotation.z = wobble.base;
        this.wobbles.splice(i, 1);
      }
    }
    if (this.timer > 0) {
      this.timer -= dt;
      if (this.resetAfter === 'miss') this.failingPhysics(dt);
      if (this.timer <= 0 && this.resetAfter) {
        const kind = this.resetAfter;
        this.resetAfter = null;
        if (kind === 'stick' && this.mode === 'combo') {
          // 得分后保持扎入的位置和角度，下一刀直接从当前姿态拔起。
          this.vel = { x: 0, y: 0 };
          this.omega = 0;
          this.flips = 0;
          this.launchAngle = this.angle;
          this.phase = 'idle';
          this.stage.setAim([], null);
          return;
        }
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
    const prevPos = { ...this.pos };
    const prevAngle = this.angle;
    // 轻微空气阻力：线速度和角速度都会缓慢衰减。
    const linear = Math.exp(-PHYSICS.linearDrag * h);
    this.vel.x *= linear;
    this.vel.y = this.vel.y * linear - PHYSICS.gravity * h;
    this.omega *= Math.exp(-PHYSICS.angularDrag * h);
    this.pos.x += this.vel.x * h;
    this.pos.y += this.vel.y * h;
    this.angle += this.omega * h;

    const done = Math.floor(Math.abs(this.angle - this.launchAngle) / TAU);
    if (done > this.flips) {
      this.flips = done;
      this.bestFlips = Math.max(this.bestFlips, done);
      this.audio.play('flip');
      this.onEvent({ type: 'flip', count: done });
    }

    if (this.object) {
      this.object.position.set(this.pos.x, this.pos.y, 0.5);
      this.object.rotation.z = this.angle;
    }

    if (this.mode === 'arcade') this.collectCoins();

    if (this.mode === 'combo' && !this.leftSurface) {
      const clear = this.knifeVertices(this.pos, this.angle)
        .filter((v) => v.part === 'blade')
        .every((v) => v.y > WORLD.comboStumpY + 0.03);
      if (clear) this.leftSurface = true;
    }

    const hit = this.surfaceAt(this.pos, this.angle, this.vel, this.omega, prevPos, prevAngle);
    if (hit) {
      this.resolveImpact(hit);
      return;
    }
    if (this.pos.y < WORLD.groundY - 0.5 || Math.abs(this.pos.x) > 12) this.fail('刀子掉地上了', this.tip());
  }

  /** 接触反弹：先退出穿透，再按接触点位置给一个角冲量。 */
  private bounceOff(contact: Contact): void {
    this.pos.y += contact.penetration;
    if (contact.side) this.pos.x += contact.side * contact.penetration;
    this.vel.y = Math.abs(this.vel.y) * 0.28 + 0.5;
    this.vel.x *= 0.5;
    this.omega = -this.omega * 0.35 + (contact.x - this.pos.x) * 1.0;
  }

  /** 失败后的翻滚：仍然与木桩碰撞，直到计时结束重新生成。 */
  private failingPhysics(dt: number): void {
    if (!this.object) return;
    this.accumulator = Math.min(this.accumulator + dt, 0.1);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      const prevPos = { ...this.pos };
      const prevAngle = this.angle;
      this.vel.y -= PHYSICS.gravity * STEP;
      this.vel.x *= Math.exp(-0.5 * STEP);
      this.pos.x += this.vel.x * STEP;
      this.pos.y += this.vel.y * STEP;
      this.angle += this.omega * STEP;
      const contact = this.surfaceAt(this.pos, this.angle, this.vel, this.omega, prevPos, prevAngle);
      if (contact) this.bounceOff(contact);
      if (this.pos.y < WORLD.groundY + 0.05) {
        this.pos.y = WORLD.groundY + 0.05;
        this.vel.y = Math.abs(this.vel.y) * 0.25;
        this.vel.x *= 0.6;
        this.omega *= 0.5;
      }
      this.object.position.set(this.pos.x, this.pos.y, 0.5);
      this.object.rotation.z = this.angle;
    }
  }

  private resolveImpact(hit: Contact): void {
    const dir = this.bladeDir();

    if (this.mode === 'target') {
      const d = distance(hit, { x: WORLD.targetX, y: this.stage.discY });
      if (d <= 1.07 && (dir.x > -0.15 || dir.y < -0.3)) {
        const ring = d < 0.22 ? 4 : d < 0.45 ? 3 : d < 0.75 ? 2 : 1;
        this.stick(hit, ring * this.knife.coinValue, '#ffd15c');
        this.chestStreak++;
        if (this.chestStreak % 8 === 0) {
          this.coinsRun += 45;
          this.audio.play('chest');
          this.onEvent({ type: 'chest', pos: hit });
        }
        if (this.discSpeed === 0) {
          this.discBaseY = WORLD.targetY - 0.5 + Math.random() * 1.8;
          this.stage.moveDisc(this.discBaseY);
        }
        if (this.score >= 30 && this.discSpeed === 0) this.discSpeed = 1.5;
        return;
      }
      this.fail('刀尖没扎进靶子', hit);
      return;
    }

    if (this.mode === 'climb') {
      const targetX = this.side === -1 ? WORLD.climbRight : WORLD.climbLeft;
      if (Math.abs(hit.x - targetX) > 0.62 || dir.x * Math.sign(targetX) < 0.05) {
        this.fail('没扎进树干', hit);
        return;
      }
      this.stick(hit, 2, '#8b6a44');
      this.height += WORLD.climbHeightStep;
      this.score = Math.floor(this.height * 4);
      this.side = this.side === -1 ? 1 : -1;
      this.stage.setScroll(0, this.height * 0.75);
      if (this.height >= WORLD.climbTop - 1) {
        this.coinsRun += 120;
        this.finished = true;
        this.audio.play('win');
        this.onEvent({ type: 'summit' });
      }
      return;
    }

    // 刀刃任何部位切入都算扎中；刀柄/刀背撞上或侧面撞上则反弹。
    const bladeIntoSurface = hit.part === 'blade' && dir.y < 0 && !hit.side && (this.mode !== 'combo' || this.leftSurface);
    if (!bladeIntoSurface) {
      this.bounceOff(hit);
      this.fail(hit.part === 'handle' ? '刀柄先着地' : hit.side ? '撞上木桩侧面' : '刀尖没朝下', hit);
      return;
    }

    // 扎入深度固定为约 0.08：穿透过深就把刀往上抬，不够才轻微下压。
    this.pos.y += hit.penetration - 0.08;

    if (this.mode === 'combo') {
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
  }

  private advanceArcade(): void {
    const current = this.stage.platforms[this.platformIndex];
    if (!current) return;
    const shift = current.x + 2.2;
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
    if (last && last.x < 10) {
      this.stage.createPlatform(last.x + 2.9, -2.6 + Math.sin((this.platformIndex + 8) * 1.3) * 0.45, this.platformIndex + 8);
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
      if (distance(this.pos, coin) < 0.32 || distance(tip, coin) < 0.26) {
        coin.taken = true;
        coin.mesh.visible = false;
        this.coinsRun += 5;
        this.audio.play('coin');
        this.stage.burst(coin, '#ffd15c', 10, 2.4);
        this.onEvent({ type: 'coin', amount: 5, pos: coin });
      }
    }
  }

  private stick(pos: Vec2, points: number, chipColor: string): void {
    if (this.object && this.phase === 'flying') {
      const dir = this.bladeDir();
      // 同一把刀留在目标里短暂停留，prepareThrow 时会拔回起手位置。
      this.object.position.set(this.pos.x + dir.x * 0.1, this.pos.y + dir.y * 0.1, 0.5);
      this.wobbles.push({ obj: this.object, base: this.angle, left: 0.45 });
    }
    this.score += points;
    this.lands++;
    this.leftSurface = false;
    this.audio.play('stick');
    this.stage.impactFlash(pos);
    this.stage.burst(pos, chipColor, 18, 3.2);
    this.onEvent({ type: 'stick', points, flips: this.flips, pos });
    this.phase = 'failing';
    this.timer = 0.32;
    this.resetAfter = 'stick';
  }

  private fail(reason: string, pos: Vec2): void {
    this.audio.play('miss');
    this.misses++;
    this.stage.burst(pos, '#9a7350', 10, 2.4);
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
      coins: this.coinsRun + this.bankCoins,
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

  /**
   * 开发自检：用真实物理跑一组投掷，检查第一次接触后是否仍会穿到木桩下面。
   * 浏览器控制台调用：__flippy.game.selfTest()
   */
  selfTest(): Array<{ dy: number; outcome: string; ok: boolean; detail: string }> {
    const results: Array<{ dy: number; outcome: string; ok: boolean; detail: string }> = [];
    const top = WORLD.comboStumpY;
    this.start('combo', 'kitchen');
    for (const dy of [0.5, 0.8, 1.0, 1.4, 1.7, 2.0, 2.5, 3.0]) {
      this.start('combo', 'kitchen');
      this.pointerDown({ x: 0, y: 0 });
      this.pointerMove({ x: 0, y: dy });
      this.pointerUp({ x: 0, y: dy });
      let firstContact = false;
      let worst = 0;
      let frames = 0;
      let outcome = 'timeout';
      while (frames++ < 240) {
        this.update(1 / 60);
        if (this.phase === 'idle') {
          outcome = this.getStats().lands > 0 ? 'stick' : 'bounce';
          break;
        }
        const contact = this.surfaceAt(this.pos, this.angle, this.vel, this.omega);
        if (contact) firstContact = true;
        if (firstContact) {
          for (const v of this.knifeVertices(this.pos, this.angle)) {
            if (Math.abs(v.x - WORLD.comboStumpX) <= 0.85) {
              worst = Math.max(worst, top - v.y);
            }
          }
        }
      }
      const ok = outcome !== 'timeout' && worst < 0.45;
      results.push({
        dy,
        outcome,
        ok,
        detail: `首次接触后木桩上方最低穿透 ${worst.toFixed(3)}（阈值 0.45）`,
      });
    }
    this.start('combo', 'kitchen');
    return results;
  }
}
