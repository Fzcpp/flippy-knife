import * as THREE from 'three';
import type { ModeId } from './config';
import type { Vec2 } from './types';

export type PlatformKind = 'shelf' | 'chair' | 'book' | 'tv' | 'moving' | 'moose';

export interface PlatformVisual {
  x: number;
  y: number;
  w: number;
  kind: PlatformKind;
  bag: boolean;
  red: boolean;
  mesh: THREE.Group;
}

const MAX_PARTICLES = 240;
const MAX_AIM = 90;
const TRAIL_MAX = 26;
const FLASH_COUNT = 6;

function material(color: number | string, roughness = 0.82, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true });
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = false;
  return m;
}

function gradientTexture(stops: Array<[number, string]>): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 4, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly world = new THREE.Group();
  readonly stuck = new THREE.Group();
  readonly actors = new THREE.Group();
  readonly platforms: PlatformVisual[] = [];

  viewHeight = 9;
  mode: ModeId = 'combo';

  stump = { x: 0.55, topY: -3.0, halfW: 0.72 };
  disc = { x: 2.9, y: 0.3, r: 1.15 };
  trunks = { left: -2.35, right: 2.35 };
  droneY = 9.2;

  scrollX = 0;
  scrollY = 0;

  private discGroup: THREE.Group | null = null;
  private backdrop: THREE.Mesh;
  private backdropMaterials: Partial<Record<ModeId, THREE.MeshBasicMaterial>> = {};
  private aimGeometry: THREE.BufferGeometry;
  private aimPoints: THREE.Points;
  private landing: THREE.Group;
  private particles: THREE.Points;
  private pPos: Float32Array;
  private pVel: Float32Array;
  private pLife: Float32Array;
  private pCursor = 0;
  private trailGeometry: THREE.BufferGeometry;
  private trailLine: THREE.Line;
  private trailPositions: Float32Array;
  private trailCount = 0;
  private flashes: Array<{ mesh: THREE.Mesh; life: number }> = [];
  private elapsed = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;

    this.scene.background = new THREE.Color('#101d2b');
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    this.camera.position.set(0, 0.3, 16);
    this.camera.lookAt(0, 0.3, 0);

    this.scene.add(new THREE.HemisphereLight(0xe6f0ff, 0x6b4c37, 1.2));
    const key = new THREE.DirectionalLight(0xfff0d2, 2.2);
    key.position.set(-5, 9, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -12;
    key.shadow.camera.right = 12;
    key.shadow.camera.top = 12;
    key.shadow.camera.bottom = -12;
    key.shadow.camera.far = 40;
    key.shadow.bias = -0.0012;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x9dc8ff, 0.7);
    fill.position.set(6, 2, -5);
    this.scene.add(fill);

    this.scene.add(this.world, this.stuck, this.actors);

    // 渐变天空：不同模式配色不同，全部运行时生成。
    this.backdropMaterials = {
      combo: new THREE.MeshBasicMaterial({ map: gradientTexture([[0, '#2b356d'], [0.55, '#745b9c'], [1, '#d49379']]), fog: false }),
      target: new THREE.MeshBasicMaterial({ map: gradientTexture([[0, '#263c6a'], [0.55, '#8a68a1'], [1, '#e6a576']]), fog: false }),
      climb: new THREE.MeshBasicMaterial({ map: gradientTexture([[0, '#26305f'], [0.5, '#9a5f91'], [1, '#f2a56b']]), fog: false }),
      arcade: new THREE.MeshBasicMaterial({ color: 0x2c2a3c, fog: false }),
    };
    this.backdrop = mesh(new THREE.PlaneGeometry(90, 34), this.backdropMaterials.combo!, 0, 1, -12);
    this.backdrop.castShadow = false;
    this.scene.add(this.backdrop);

    // 瞄准：白色圆点虚线 + 灰色准星圆环。
    this.aimGeometry = new THREE.BufferGeometry();
    this.aimGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_AIM * 3), 3));
    this.aimGeometry.setDrawRange(0, 0);
    this.aimPoints = new THREE.Points(this.aimGeometry, new THREE.PointsMaterial({
      color: 0xf2f4f6, size: 0.12, transparent: true, opacity: 0.95, depthTest: false,
    }));
    this.aimPoints.renderOrder = 10;
    this.aimPoints.visible = false;
    this.scene.add(this.aimPoints);

    this.landing = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xd8dee4, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false });
    this.landing.add(mesh(new THREE.RingGeometry(0.26, 0.32, 28), ringMat));
    this.landing.add(mesh(new THREE.CircleGeometry(0.055, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false })));
    this.landing.children.forEach((c) => { c.renderOrder = 11; });
    this.landing.visible = false;
    this.scene.add(this.landing);

    // 飞行拖尾：淡蓝白色残影。
    this.trailPositions = new Float32Array(TRAIL_MAX * 3);
    for (let i = 0; i < TRAIL_MAX; i++) this.trailPositions[i * 3 + 1] = -999;
    this.trailGeometry = new THREE.BufferGeometry();
    this.trailGeometry.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    this.trailGeometry.setDrawRange(0, 0);
    this.trailLine = new THREE.Line(this.trailGeometry, new THREE.LineBasicMaterial({
      color: 0xcfeaff, transparent: true, opacity: 0.55, depthTest: false,
    }));
    this.trailLine.renderOrder = 9;
    this.trailLine.visible = false;
    this.scene.add(this.trailLine);

    // 木屑 / 火花粒子
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pVel = new Float32Array(MAX_PARTICLES * 3);
    this.pLife = new Float32Array(MAX_PARTICLES);
    const colors = new Float32Array(MAX_PARTICLES * 3);
    for (let i = 0; i < MAX_PARTICLES; i++) this.pPos[i * 3 + 1] = -999;
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    particleGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.particles = new THREE.Points(particleGeo, new THREE.PointsMaterial({
      size: 0.14, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false,
    }));
    this.scene.add(this.particles);

    // 命中时的放射状黄色冲击环
    for (let i = 0; i < FLASH_COUNT; i++) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.2, 0.28, 16),
        new THREE.MeshBasicMaterial({ color: 0xffd15c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false }),
      );
      ring.visible = false;
      ring.renderOrder = 12;
      this.flashes.push({ mesh: ring, life: 0 });
      this.scene.add(ring);
    }
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.position.z;
  }

  setScroll(x: number, y: number): void {
    this.scrollX = x;
    this.scrollY = y;
    this.camera.position.x = x;
    this.camera.position.y = 0.3 + y;
    this.camera.lookAt(x, 0.3 + y, 0);
  }

  private clearWorld(): void {
    for (const child of [...this.world.children]) this.world.remove(child);
    for (const child of [...this.stuck.children]) this.stuck.remove(child);
    for (const child of [...this.actors.children]) this.actors.remove(child);
    this.platforms.length = 0;
    this.discGroup = null;
    this.setTrail({ x: 0, y: 0 }, false);
    this.setScroll(0, 0);
  }

  setMode(mode: ModeId): void {
    this.mode = mode;
    this.clearWorld();
    const mat = this.backdropMaterials[mode];
    if (mat) this.backdrop.material = mat;
    switch (mode) {
      case 'combo': this.buildCombo(); break;
      case 'target': this.buildTarget(); break;
      case 'arcade': this.buildArcade(); break;
      case 'climb': this.buildClimb(); break;
    }
  }

  private addGround(color = 0x3f8a52): void {
    const ground = mesh(new THREE.BoxGeometry(80, 0.7, 7), material(color, 0.95), 0, -4.4, 0);
    ground.receiveShadow = true;
    this.world.add(ground);
    this.world.add(mesh(new THREE.BoxGeometry(80, 0.12, 7.1), material(0x56a35c, 0.9), 0, -4.02, 0));
  }

  private addGrassTuft(x: number, y = -3.98, z = 0.4, scale = 1): void {
    const green = material(0x74bd63, 0.9);
    for (let i = -1; i <= 1; i++) {
      const blade = mesh(new THREE.ConeGeometry(0.055 * scale, (0.42 + i * 0.06) * scale, 4), green, x + i * 0.09 * scale, y + 0.2 * scale, z);
      blade.rotation.z = i * 0.34;
      this.world.add(blade);
    }
  }

  private addMushroom(x: number, y = -3.98, z = 0.7): void {
    this.world.add(mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.15, 6), material(0xf2e8d8), x, y + 0.08, z));
    this.world.add(mesh(new THREE.ConeGeometry(0.1, 0.12, 6), material(0xd46a9b), x, y + 0.18, z));
  }

  private addPine(x: number, z: number, height: number, color = 0x2f6d4f): void {
    this.world.add(mesh(new THREE.CylinderGeometry(0.13, 0.19, height * 0.45, 6), material(0x5a3f2c), x, -4.05 + height * 0.225, z));
    for (let i = 0; i < 3; i++) {
      this.world.add(mesh(new THREE.ConeGeometry(0.95 - i * 0.17, 1.5, 6), material(color, 0.95), x, -3.4 + height * 0.5 + i * 0.65, z));
    }
  }

  private addMountains(): void {
    const colors = this.mode === 'arcade' ? [0x252334, 0x2b283b] : [0x3b3f78, 0x5a4c82, 0x7b5887];
    for (let i = 0; i < 3; i++) {
      const hill = mesh(new THREE.ConeGeometry(12 - i * 2, 9 - i * 1.5, 5), new THREE.MeshBasicMaterial({ color: colors[i % colors.length], fog: false }), -14 + i * 14, -5.6, -10 + i * 0.3);
      hill.castShadow = false;
      this.world.add(hill);
    }
  }

  /** 原作 Combo：只有一个树桩，刀垂直翻起后落回同一处。 */
  private buildCombo(): void {
    this.addGround();
    this.addMountains();
    for (const x of [-11, -6.5, 5.5, 10]) this.addPine(x, -4.2, 5.2);
    for (let i = 0; i < 16; i++) this.addGrassTuft(-7 + i * 0.95, -3.98, 0.7, 0.75 + (i % 3) * 0.2);
    for (const x of [-3.4, -1.2, 2.9, 4.1]) this.addMushroom(x);

    const stump = new THREE.Group();
    stump.add(mesh(new THREE.CylinderGeometry(0.78, 0.92, 1.0, 9), material(0x7a5132), 0, -0.5, 0));
    stump.add(mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.05, 9), material(0xc3945c), 0, 0.01, 0));
    // 亮黄色同心方框，原作树桩顶面的标志性「木材年轮」。
    const squares: Array<[number, number]> = [[1.12, 0xf2c14e], [0.88, 0xb9844e], [0.64, 0xf2c14e], [0.4, 0xb9844e], [0.2, 0xf2c14e]];
    for (const [size, color] of squares) {
      const square = mesh(new THREE.BoxGeometry(size, size, 0.02), new THREE.MeshBasicMaterial({ color }), 0, 0.05 + size * 0.001, 0);
      square.rotation.x = -Math.PI / 2;
      square.castShadow = false;
      stump.add(square);
    }
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const chunk = mesh(new THREE.BoxGeometry(0.22, 0.16, 0.2), material(0x6b462c), Math.sin(a) * 0.96, -0.44, Math.cos(a) * 0.96);
      chunk.rotation.y = a;
      stump.add(chunk);
    }
    stump.position.set(this.stump.x, this.stump.topY, 0);
    stump.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).receiveShadow = true; });
    this.world.add(stump);
  }

  /** 靶心模式：左下角发射木桩 + 右侧白色方靶 + 营地道具。 */
  private buildTarget(): void {
    this.addGround(0x4b8456);
    this.addMountains();
    for (const x of [-9, -4, 6, 11]) this.addPine(x, -4.4, 4.8);
    for (let i = 0; i < 12; i++) this.addGrassTuft(-8 + i * 1.4, -3.98, 0.7, 0.8);

    // 发射木桩（左下）
    const launch = new THREE.Group();
    launch.add(mesh(new THREE.CylinderGeometry(0.55, 0.64, 0.6, 8), material(0x7a5132), 0, -0.3, 0));
    launch.add(mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.04, 8), material(0xc3945c), 0, 0.02, 0));
    const top = mesh(new THREE.BoxGeometry(0.75, 0.75, 0.02), new THREE.MeshBasicMaterial({ color: 0xf2c14e }), 0, 0.05, 0);
    top.rotation.x = -Math.PI / 2;
    launch.add(top);
    launch.position.set(-2.4, -3.5, 0);
    this.world.add(launch);

    // 方形白靶 + 木桩
    this.world.add(mesh(new THREE.CylinderGeometry(0.09, 0.12, 4.6, 6), material(0x5a3f2c), this.disc.x, -1.8, -0.4));
    const board = new THREE.Group();
    board.add(mesh(new THREE.BoxGeometry(2.25, 2.25, 0.14), material(0xf2efe6), 0, 0, 0));
    board.add(mesh(new THREE.BoxGeometry(1.5, 1.5, 0.03), material(0xd8504c), 0, 0, 0.09));
    board.add(mesh(new THREE.BoxGeometry(0.88, 0.88, 0.03), material(0xf2efe6), 0, 0, 0.12));
    const blueBull = mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.04, 14), material(0x3f72b8), 0, 0, 0.15);
    blueBull.rotation.x = Math.PI / 2;
    board.add(blueBull);
    const redBull = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 12), material(0xd8504c), 0, 0, 0.18);
    redBull.rotation.x = Math.PI / 2;
    board.add(redBull);
    board.position.set(this.disc.x, this.disc.y, 0);
    this.discGroup = board;
    this.world.add(board);

    // 帐篷
    const tent = new THREE.Group();
    tent.add(mesh(new THREE.ConeGeometry(0.95, 1.1, 4), material(0x3f9b6e), 0, 0.55, 0));
    tent.add(mesh(new THREE.BoxGeometry(0.5, 0.35, 0.04), material(0xdfe9ee), 0, 0.38, 0.78));
    tent.position.set(-4.7, -3.95, 0.4);
    this.world.add(tent);

    // 石头篝火
    const fire = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      fire.add(mesh(new THREE.SphereGeometry(0.16, 5, 4), material(0x8d8a86), Math.sin(a) * 0.45, 0.05, Math.cos(a) * 0.45));
    }
    for (let i = 0; i < 3; i++) {
      const log = mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.7, 6), material(0x6a422a), 0, 0.08, 0);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = (i / 3) * Math.PI;
      fire.add(log);
    }
    fire.add(mesh(new THREE.ConeGeometry(0.26, 0.7, 5), new THREE.MeshBasicMaterial({ color: 0xff9b3d }), 0, 0.5, 0));
    fire.add(mesh(new THREE.ConeGeometry(0.14, 0.42, 5), new THREE.MeshBasicMaterial({ color: 0xffe27a }), 0, 0.46, 0));
    fire.position.set(-0.7, -3.92, 1.7);
    fire.traverse((o) => { o.castShadow = false; });
    this.world.add(fire);

    // 苹果灌木
    for (const x of [-6.5, 4.9]) {
      const bush = new THREE.Group();
      bush.add(mesh(new THREE.SphereGeometry(0.42, 6, 5), material(0x3f8a54), 0, 0.35, 0));
      for (let i = 0; i < 3; i++) {
        bush.add(mesh(new THREE.SphereGeometry(0.08, 5, 4), material(0xd8504c), -0.25 + i * 0.25, 0.5 + (i % 2) * 0.12, 0.3));
      }
      bush.position.set(x, -4.0, 0.8);
      this.world.add(bush);
    }

    // 挂在树上的金色宝箱（八连击进度道具）
    const chest = new THREE.Group();
    chest.add(mesh(new THREE.BoxGeometry(0.6, 0.42, 0.42), material(0xe0a93f, 0.55, 0.35), 0, 0, 0));
    chest.add(mesh(new THREE.BoxGeometry(0.62, 0.1, 0.44), material(0xb87c26, 0.6, 0.3), 0, 0.12, 0));
    for (const side of [-1, 1]) chest.add(mesh(new THREE.BoxGeometry(0.03, 0.75, 0.03), material(0x9a9a9a, 0.4, 0.7), side * 0.2, 0.55, 0));
    chest.position.set(0.5, 2.9, -0.6);
    this.world.add(chest);
  }

  private platformMesh(p: Omit<PlatformVisual, 'mesh'>): THREE.Group {
    const group = new THREE.Group();
    const colors: Record<PlatformKind, number> = {
      shelf: 0xa97644, chair: 0x84603c, book: 0x4a6db0, tv: 0x373d4b, moving: 0xb28650, moose: 0x7c5b3e,
    };
    const wood = material(colors[p.kind], 0.78);
    group.add(mesh(new THREE.BoxGeometry(p.w, 0.16, 1.0), wood, 0, 0, 0));
    group.add(mesh(new THREE.BoxGeometry(p.w, 0.045, 1.05), material(0xf2c14e), 0, 0.1, 0));
    if (p.kind === 'shelf' || p.kind === 'moving') {
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.86, 0.1, 0.72), material(0x6b482c), 0, -0.42, -0.05));
      for (const side of [-1, 1]) group.add(mesh(new THREE.BoxGeometry(0.1, 0.5, 0.7), material(0x6b482c), side * (p.w / 2 - 0.14), -0.24, 0));
    } else if (p.kind === 'book') {
      for (let i = 0; i < 4; i++) {
        group.add(mesh(new THREE.BoxGeometry(0.22, 0.42, 0.7), material([0xb7524b, 0x4d8a72, 0xd2a14a, 0x5a6ba8][i]), -p.w / 2 + 0.2 + i * 0.24, -0.28, 0));
      }
    } else if (p.kind === 'tv') {
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.9, 0.62, 0.5), material(0x262b36), 0, -0.38, -0.1));
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.72, 0.42, 0.05), new THREE.MeshBasicMaterial({ color: p.red ? 0xff4a46 : 0x4fa7c9 }), 0, -0.36, 0.18));
    } else if (p.kind === 'chair') {
      for (const side of [-1, 1]) group.add(mesh(new THREE.BoxGeometry(0.15, 1.0, 0.15), material(0x6b482c), side * (p.w / 2 - 0.18), -0.55, 0));
    } else if (p.kind === 'moose') {
      for (const side of [-1, 1]) {
        group.add(mesh(new THREE.BoxGeometry(0.1, 0.7, 0.1), material(0xc8b38c), side * 0.18, 0.4, 0));
        group.add(mesh(new THREE.BoxGeometry(0.38, 0.09, 0.1), material(0xc8b38c), side * 0.38, 0.7, 0));
      }
    }
    if (p.bag) group.add(mesh(new THREE.BoxGeometry(0.36, 0.34, 0.3), material(0xe5b34c, 0.6, 0.25), 0, 0.28, 0));
    group.position.set(p.x, p.y, 0);
    return group;
  }

  private buildArcade(): void {
    this.backdrop.material = this.backdropMaterials.arcade!;
    const wall = mesh(new THREE.PlaneGeometry(90, 22), new THREE.MeshBasicMaterial({ color: 0x2b2939, fog: false }), 0, 2, -4);
    wall.castShadow = false;
    this.world.add(wall);
    // 墙上相框海报与枪架
    const posters = [0xd8504c, 0x4f8fb5, 0xd2a14a, 0x6a4f8f, 0x4d8a72];
    for (let i = 0; i < 7; i++) {
      const x = -13 + i * 4.2;
      this.world.add(mesh(new THREE.BoxGeometry(0.95, 0.75, 0.06), material(0x14151d), x, 1.6 + (i % 2) * 0.5, -3.92));
      this.world.add(mesh(new THREE.BoxGeometry(0.78, 0.58, 0.02), new THREE.MeshBasicMaterial({ color: posters[i % posters.length] }), x, 1.6 + (i % 2) * 0.5, -3.86));
    }
    this.world.add(mesh(new THREE.BoxGeometry(1.6, 0.08, 0.1), material(0x8d7a63), 6.5, 0.6, -3.85));
    for (const x of [6.1, 6.5, 6.9]) this.world.add(mesh(new THREE.BoxGeometry(0.06, 0.45, 0.08), material(0x4a3b30), x, 0.82, -3.85));
    this.world.add(mesh(new THREE.BoxGeometry(0.6, 0.5, 0.45), material(0xb5433c, 0.5, 0.3), -5.5, -3.6, -2.6));

    this.addGround(0x3d5c48);
    const kinds: PlatformKind[] = ['shelf', 'book', 'chair', 'shelf', 'moving', 'book', 'tv', 'moose', 'shelf'];
    for (let i = 0; i < 9; i++) {
      const p: Omit<PlatformVisual, 'mesh'> = {
        x: -2.4 + i * 3.15, y: -3.0 + Math.sin(i * 1.3) * 0.55, w: i % 3 === 0 ? 1.8 : 1.35,
        kind: kinds[i], bag: i > 0 && i % 4 === 0, red: i === 6,
      };
      const visual = { ...p, mesh: this.platformMesh(p) };
      this.platforms.push(visual);
      this.world.add(visual.mesh);
    }
  }

  createPlatform(x: number, y: number, index: number): PlatformVisual {
    const kinds: PlatformKind[] = ['shelf', 'book', 'chair', 'shelf', 'moving', 'book', 'tv', 'moose'];
    const p: Omit<PlatformVisual, 'mesh'> = {
      x, y, w: index % 3 === 0 ? 1.8 : 1.35, kind: kinds[index % kinds.length],
      bag: index > 0 && index % 4 === 0, red: index % 9 === 6,
    };
    const visual = { ...p, mesh: this.platformMesh(p) };
    this.platforms.push(visual);
    this.world.add(visual.mesh);
    return visual;
  }

  private buildClimb(): void {
    this.addGround(0x3f6b4d);
    this.addMountains();
    for (const x of [-8, 8]) this.addPine(x, -4.5, 6);
    for (const x of [this.trunks.left, this.trunks.right]) {
      this.world.add(mesh(new THREE.CylinderGeometry(0.34, 0.44, 14, 8), material(0x734634), x, 2.95, -0.2));
      for (let i = 0; i < 13; i++) {
        const sign = x < 0 ? 1 : -1;
        const branch = mesh(new THREE.BoxGeometry(0.45, 0.12, 0.16), material(0x543723), x + sign * 0.36, -3.2 + i * 1.05, -0.05);
        branch.rotation.z = sign * 0.25;
        this.world.add(branch);
      }
      for (let i = 0; i < 5; i++) {
        const coin = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 8), material(0xf2c14e, 0.3, 0.6), x, -2.4 + i * 2.1, 0.35);
        coin.rotation.x = Math.PI / 2;
        this.world.add(coin);
      }
    }
    // 高度旗帜
    const flag = new THREE.Group();
    flag.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.8, 6), material(0xd8dee4), 0, 0, 0));
    flag.add(mesh(new THREE.BoxGeometry(0.32, 0.2, 0.02), material(0xe8608f), 0.18, 0.28, 0));
    flag.position.set(-1.55, -3.3, 0.6);
    this.world.add(flag);

    const drone = new THREE.Group();
    drone.add(mesh(new THREE.BoxGeometry(0.95, 0.3, 0.55), material(0x6b589c, 0.5, 0.4), 0, 0, 0));
    drone.add(mesh(new THREE.BoxGeometry(0.5, 0.38, 0.42), material(0xc08a42, 0.6, 0.2), 0, -0.32, 0));
    for (const side of [-1, 1]) {
      drone.add(mesh(new THREE.BoxGeometry(0.5, 0.06, 0.14), material(0x8879b5), side * 0.6, 0.05, 0));
      drone.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 8), material(0xb9aedc, 0.4, 0.5), side * 0.82, 0.12, 0));
    }
    drone.position.set(0, this.droneY, 0);
    this.world.add(drone);
  }

  moveDisc(y: number): void {
    this.disc.y = y;
    if (this.discGroup) this.discGroup.position.y = y;
  }

  addActor(object: THREE.Object3D): void { this.actors.add(object); }
  removeActor(object: THREE.Object3D): void { this.actors.remove(object); }

  addStuckKnife(object: THREE.Object3D): void {
    this.stuck.add(object);
    while (this.stuck.children.length > 13) {
      const old = this.stuck.children[0];
      this.stuck.remove(old);
      old.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry) m.geometry.dispose();
      });
    }
  }

  setAim(points: Vec2[], landing: Vec2 | null): void {
    const attribute = this.aimGeometry.getAttribute('position') as THREE.BufferAttribute;
    const array = attribute.array as Float32Array;
    const count = Math.min(points.length, MAX_AIM);
    for (let i = 0; i < count; i++) {
      array[i * 3] = points[i].x;
      array[i * 3 + 1] = points[i].y;
      array[i * 3 + 2] = 0.9;
    }
    attribute.needsUpdate = true;
    this.aimGeometry.setDrawRange(0, count);
    this.aimPoints.visible = count > 0;
    if (landing) {
      this.landing.position.set(landing.x, landing.y, 1.0);
      const pulse = 1 + Math.sin(this.elapsed * 8) * 0.1;
      this.landing.scale.setScalar(pulse);
      this.landing.visible = true;
    } else {
      this.landing.visible = false;
    }
  }

  setTrail(pos: Vec2, active: boolean): void {
    if (!active) {
      this.trailCount = 0;
      this.trailGeometry.setDrawRange(0, 0);
      this.trailLine.visible = false;
      return;
    }
    for (let i = Math.min(this.trailCount, TRAIL_MAX - 1); i > 0; i--) {
      this.trailPositions[i * 3] = this.trailPositions[(i - 1) * 3];
      this.trailPositions[i * 3 + 1] = this.trailPositions[(i - 1) * 3 + 1];
      this.trailPositions[i * 3 + 2] = this.trailPositions[(i - 1) * 3 + 2];
    }
    this.trailPositions[0] = pos.x;
    this.trailPositions[1] = pos.y;
    this.trailPositions[2] = 0.7;
    this.trailCount = Math.min(this.trailCount + 1, TRAIL_MAX);
    (this.trailGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.trailGeometry.setDrawRange(0, this.trailCount);
    this.trailLine.visible = this.trailCount > 1;
  }

  impactFlash(pos: Vec2): void {
    const slot = this.flashes.find((f) => f.life <= 0) || this.flashes[0];
    slot.life = 0.32;
    slot.mesh.position.set(pos.x, pos.y, 1.1);
    slot.mesh.scale.setScalar(0.4);
    slot.mesh.visible = true;
    (slot.mesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
  }

  burst(pos: Vec2, hexColor: string, count = 16, spread = 3.4): void {
    const color = new THREE.Color(hexColor);
    const colors = (this.particles.geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < count; i++) {
      const idx = this.pCursor;
      this.pCursor = (this.pCursor + 1) % MAX_PARTICLES;
      this.pPos[idx * 3] = pos.x;
      this.pPos[idx * 3 + 1] = pos.y;
      this.pPos[idx * 3 + 2] = 0.4;
      const angle = Math.random() * Math.PI * 2;
      const speed = spread * (0.35 + Math.random() * 0.75);
      this.pVel[idx * 3] = Math.cos(angle) * speed;
      this.pVel[idx * 3 + 1] = Math.abs(Math.sin(angle)) * speed + 1.1;
      this.pVel[idx * 3 + 2] = (Math.random() - 0.5) * 1.2;
      this.pLife[idx] = 0.5 + Math.random() * 0.55;
      colors[idx * 3] = color.r;
      colors[idx * 3 + 1] = color.g;
      colors[idx * 3 + 2] = color.b;
    }
    (this.particles.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dt: number): void {
    this.elapsed += dt;
    let dirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.pLife[i] <= 0) continue;
      this.pLife[i] -= dt;
      if (this.pLife[i] <= 0) {
        this.pPos[i * 3 + 1] = -999;
        dirty = true;
        continue;
      }
      this.pVel[i * 3 + 1] -= 11 * dt;
      this.pPos[i * 3] += this.pVel[i * 3] * dt;
      this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt;
      this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
      dirty = true;
    }
    if (dirty) (this.particles.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    for (const flash of this.flashes) {
      if (flash.life <= 0) continue;
      flash.life -= dt;
      const t = Math.max(0, flash.life / 0.32);
      flash.mesh.scale.setScalar(0.4 + (1 - t) * 2.2);
      (flash.mesh.material as THREE.MeshBasicMaterial).opacity = t * 0.95;
      if (flash.life <= 0) flash.mesh.visible = false;
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
