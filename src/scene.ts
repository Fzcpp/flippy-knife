import * as THREE from 'three';
import { WORLD, type ModeId } from './config';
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

const MAX_PARTICLES = 260;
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

  viewHeight = 7.34;
  mode: ModeId = 'combo';
  scrollX = 0;
  scrollY = 0;
  discY = WORLD.targetY;

  private backdrop: THREE.Mesh;
  private backdropMaterials: Partial<Record<ModeId, THREE.MeshBasicMaterial>> = {};
  private aimGeometry: THREE.BufferGeometry;
  private aimPoints: THREE.Points;
  private reticle: THREE.Group;
  private particles: THREE.Points;
  private pPos = new Float32Array(MAX_PARTICLES * 3);
  private pVel = new Float32Array(MAX_PARTICLES * 3);
  private pLife = new Float32Array(MAX_PARTICLES);
  private pCursor = 0;
  private trailGeometry: THREE.BufferGeometry;
  private trailLine: THREE.Line;
  private trailPositions = new Float32Array(TRAIL_MAX * 3);
  private trailCount = 0;
  private flashes: Array<{ mesh: THREE.Mesh; life: number }> = [];
  private shards: Array<{ mesh: THREE.Mesh; life: number; angle: number; origin: Vec2 }> = [];
  private core!: THREE.Mesh;
  private coreLife = 0;
  private shake = 0;
  private elapsed = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);
    this.camera.position.set(0, 0.25, 12);
    this.camera.lookAt(0, 0.25, 0);

    this.scene.add(new THREE.HemisphereLight(0xf0f4ff, 0x7a5a3c, 1.5));
    const sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
    sun.position.set(-4, 8, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -10;
    sun.shadow.camera.right = 10;
    sun.shadow.camera.top = 10;
    sun.shadow.camera.bottom = -10;
    sun.shadow.camera.far = 32;
    sun.shadow.bias = -0.0012;
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xb0d4ff, 0.8);
    fill.position.set(5, 3, -4);
    this.scene.add(fill);

    this.scene.add(this.world, this.stuck, this.actors);

    this.backdropMaterials = {
      combo: new THREE.MeshBasicMaterial({ map: gradientTexture([[0, '#2b356d'], [0.55, '#7a5f9f'], [1, '#e6a17c']]), fog: false }),
      target: new THREE.MeshBasicMaterial({ map: gradientTexture([[0, '#263c6a'], [0.55, '#8a68a1'], [1, '#eeb07e']]), fog: false }),
      climb: new THREE.MeshBasicMaterial({ map: gradientTexture([[0, '#26305f'], [0.5, '#a26394'], [1, '#ffb06c']]), fog: false }),
      arcade: new THREE.MeshBasicMaterial({ color: 0x2c2a3c, fog: false }),
    };
    this.backdrop = mesh(new THREE.PlaneGeometry(70, 26), this.backdropMaterials.combo!, 0, 1, -12);
    this.backdrop.castShadow = false;
    this.scene.add(this.backdrop);

    this.aimGeometry = new THREE.BufferGeometry();
    this.aimGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_AIM * 3), 3));
    this.aimGeometry.setDrawRange(0, 0);
    this.aimPoints = new THREE.Points(this.aimGeometry, new THREE.PointsMaterial({
      color: 0xffffff, size: 0.1, transparent: true, opacity: 0.95, depthTest: false,
    }));
    this.aimPoints.renderOrder = 10;
    this.aimPoints.visible = false;
    this.scene.add(this.aimPoints);

    this.reticle = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xe8edf2, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false });
    this.reticle.add(mesh(new THREE.RingGeometry(0.2, 0.26, 24), ringMat));
    this.reticle.add(mesh(new THREE.CircleGeometry(0.04, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false })));
    this.reticle.children.forEach((c) => { c.renderOrder = 11; });
    this.reticle.visible = false;
    this.scene.add(this.reticle);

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

    const colors = new Float32Array(MAX_PARTICLES * 3);
    for (let i = 0; i < MAX_PARTICLES; i++) this.pPos[i * 3 + 1] = -999;
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    particleGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.particles = new THREE.Points(particleGeo, new THREE.PointsMaterial({
      size: 0.11, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false,
    }));
    this.scene.add(this.particles);

    for (let i = 0; i < FLASH_COUNT; i++) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.16, 0.22, 16),
        new THREE.MeshBasicMaterial({ color: 0xffd15c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false }),
      );
      ring.visible = false;
      ring.renderOrder = 12;
      this.flashes.push({ mesh: ring, life: 0 });
      this.scene.add(ring);
    }

    // 放射状冲击线：尖锐的黄色光条从接触点炸开。
    for (let i = 0; i < 14; i++) {
      const shard = new THREE.Mesh(
        new THREE.PlaneGeometry(0.06, 0.85),
        new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0, side: THREE.DoubleSide, depthTest: false }),
      );
      shard.visible = false;
      shard.renderOrder = 13;
      this.shards.push({ mesh: shard, life: 0, angle: 0, origin: { x: 0, y: 0 } });
      this.scene.add(shard);
    }

    this.core = new THREE.Mesh(
      new THREE.CircleGeometry(0.32, 18),
      new THREE.MeshBasicMaterial({ color: 0xfff6d8, transparent: true, opacity: 0, depthTest: false }),
    );
    this.core.visible = false;
    this.core.renderOrder = 14;
    this.scene.add(this.core);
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
    this.camera.position.y = 0.25 + y;
    this.camera.lookAt(x, 0.25 + y, 0);
  }

  private clearWorld(): void {
    for (const child of [...this.world.children]) this.world.remove(child);
    this.stuck.clear();
    this.actors.clear();
    this.platforms.length = 0;
    this.setTrail({ x: 0, y: 0 }, false);
    this.setScroll(0, 0);
  }

  setMode(mode: ModeId): void {
    this.mode = mode;
    this.clearWorld();
    this.backdrop.material = this.backdropMaterials[mode]!;
    switch (mode) {
      case 'combo': this.buildCombo(); break;
      case 'target': this.buildTarget(); break;
      case 'arcade': this.buildArcade(); break;
      case 'climb': this.buildClimb(); break;
    }
  }

  private addGround(color = 0x5aa85e): void {
    const ground = mesh(new THREE.BoxGeometry(70, 0.7, 7), material(color, 0.95), 0, WORLD.groundY - 0.35, 0);
    ground.receiveShadow = true;
    this.world.add(ground);
    this.world.add(mesh(new THREE.BoxGeometry(70, 0.1, 7.1), material(0x74bd63, 0.9), 0, WORLD.groundY + 0.05, 0));
  }

  private addGrass(x: number, z = 0.7, scale = 1): void {
    const green = material(0x7ecb6a, 0.9);
    for (let i = -1; i <= 1; i++) {
      const blade = mesh(new THREE.ConeGeometry(0.05 * scale, (0.36 + i * 0.06) * scale, 4), green, x + i * 0.08 * scale, WORLD.groundY + 0.2 * scale, z);
      blade.rotation.z = i * 0.32;
      this.world.add(blade);
    }
  }

  private addMushroom(x: number, z = 0.8): void {
    this.world.add(mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.13, 6), material(0xf2e8d8), x, WORLD.groundY + 0.07, z));
    this.world.add(mesh(new THREE.ConeGeometry(0.09, 0.1, 6), material(0xd46a9b), x, WORLD.groundY + 0.17, z));
  }

  private addPine(x: number, z: number, height: number, color = 0x3a8f5b): void {
    this.world.add(mesh(new THREE.CylinderGeometry(0.11, 0.16, height * 0.45, 6), material(0x6b4a32), x, WORLD.groundY + height * 0.225, z));
    for (let i = 0; i < 3; i++) {
      this.world.add(mesh(new THREE.ConeGeometry(0.85 - i * 0.15, 1.3, 6), material(color, 0.95), x, WORLD.groundY + height * 0.5 + i * 0.55, z));
    }
  }

  private addMountains(): void {
    const colors = this.mode === 'arcade' ? [0x252334, 0x2b283b] : [0x3b3f78, 0x5a4c82, 0x8a5f8a];
    for (let i = 0; i < 3; i++) {
      const hill = mesh(new THREE.ConeGeometry(10 - i * 1.5, 7 - i, 5), new THREE.MeshBasicMaterial({ color: colors[i % colors.length], fog: false }), -12 + i * 12, -4.6, -10 + i * 0.3);
      hill.castShadow = false;
      this.world.add(hill);
    }
  }

  private buildCombo(): void {
    this.addGround();
    this.addMountains();
    for (const x of [-9, -5, 4, 8]) this.addPine(x, -4, 4.6);
    for (let i = 0; i < 16; i++) this.addGrass(-7 + i * 0.9, 0.7, 0.8);
    for (const x of [-2.8, -0.8, 2.4, 3.4]) this.addMushroom(x);

    const stump = new THREE.Group();
    stump.add(mesh(new THREE.CylinderGeometry(0.72, 0.86, 1.0, 9), material(0x8a5c36), 0, -0.5, 0));
    stump.add(mesh(new THREE.CylinderGeometry(0.71, 0.71, 0.05, 9), material(0xc3945c), 0, 0.01, 0));
    const squares: Array<[number, number]> = [[1.05, 0xf2c14e], [0.82, 0xb9844e], [0.6, 0xf2c14e], [0.38, 0xb9844e], [0.18, 0xf2c14e]];
    for (const [size, color] of squares) {
      const square = mesh(new THREE.BoxGeometry(size, size, 0.02), new THREE.MeshBasicMaterial({ color }), 0, 0.05 + size * 0.001, 0);
      square.rotation.x = -Math.PI / 2;
      square.castShadow = false;
      stump.add(square);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const chunk = mesh(new THREE.BoxGeometry(0.2, 0.15, 0.18), material(0x744c30), Math.sin(a) * 0.9, -0.44, Math.cos(a) * 0.9);
      chunk.rotation.y = a;
      stump.add(chunk);
    }
    stump.position.set(WORLD.comboStumpX, WORLD.comboStumpY, 0);
    stump.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).receiveShadow = true; });
    this.world.add(stump);
  }

  private buildTarget(): void {
    this.addGround(0x5aa85e);
    this.addMountains();
    for (const x of [-7, -3.5, 4.5, 8]) this.addPine(x, -4.2, 4.4);
    for (let i = 0; i < 12; i++) this.addGrass(-7 + i * 1.2);

    const launch = new THREE.Group();
    launch.add(mesh(new THREE.CylinderGeometry(0.5, 0.58, 0.6, 8), material(0x8a5c36), 0, -0.3, 0));
    launch.add(mesh(new THREE.CylinderGeometry(0.49, 0.49, 0.04, 8), material(0xc3945c), 0, 0.02, 0));
    const top = mesh(new THREE.BoxGeometry(0.68, 0.68, 0.02), new THREE.MeshBasicMaterial({ color: 0xf2c14e }), 0, 0.05, 0);
    top.rotation.x = -Math.PI / 2;
    launch.add(top);
    launch.position.set(WORLD.launchStumpX, WORLD.launchStumpY, 0);
    this.world.add(launch);

    this.world.add(mesh(new THREE.CylinderGeometry(0.08, 0.11, 4.2, 6), material(0x6b4a32), WORLD.targetX, -1.1, -0.4));
    const board = new THREE.Group();
    board.add(mesh(new THREE.BoxGeometry(2.1, 2.1, 0.14), material(0xf2efe6), 0, 0, 0));
    board.add(mesh(new THREE.BoxGeometry(1.4, 1.4, 0.03), material(0xd8504c), 0, 0, 0.09));
    board.add(mesh(new THREE.BoxGeometry(0.8, 0.8, 0.03), material(0xf2efe6), 0, 0, 0.12));
    const blue = mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 14), material(0x3f72b8), 0, 0, 0.15);
    blue.rotation.x = Math.PI / 2;
    board.add(blue);
    const red = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 12), material(0xd8504c), 0, 0, 0.18);
    red.rotation.x = Math.PI / 2;
    board.add(red);
    board.position.set(WORLD.targetX, WORLD.targetY, 0);
    this.world.add(board);
    this.discGroup = board;

    const tent = new THREE.Group();
    tent.add(mesh(new THREE.ConeGeometry(0.8, 0.95, 4), material(0x3f9b6e), 0, 0.48, 0));
    tent.add(mesh(new THREE.BoxGeometry(0.42, 0.3, 0.04), material(0xdfe9ee), 0, 0.3, 0.65));
    tent.position.set(-4.3, WORLD.groundY + 0.1, 0.4);
    this.world.add(tent);

    const fire = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      fire.add(mesh(new THREE.SphereGeometry(0.14, 5, 4), material(0x8d8a86), Math.sin(a) * 0.4, 0.04, Math.cos(a) * 0.4));
    }
    for (let i = 0; i < 3; i++) {
      const log = mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.6, 6), material(0x6a422a), 0, 0.06, 0);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = (i / 3) * Math.PI;
      fire.add(log);
    }
    fire.add(mesh(new THREE.ConeGeometry(0.24, 0.6, 5), new THREE.MeshBasicMaterial({ color: 0xff9b3d }), 0, 0.42, 0));
    fire.add(mesh(new THREE.ConeGeometry(0.13, 0.38, 5), new THREE.MeshBasicMaterial({ color: 0xffe27a }), 0, 0.4, 0));
    fire.position.set(-0.5, WORLD.groundY + 0.1, 1.5);
    fire.traverse((o) => { o.castShadow = false; });
    this.world.add(fire);

    for (const x of [-6, 3.8]) {
      const bush = new THREE.Group();
      bush.add(mesh(new THREE.SphereGeometry(0.38, 6, 5), material(0x3f8a54), 0, 0.3, 0));
      for (let i = 0; i < 3; i++) bush.add(mesh(new THREE.SphereGeometry(0.07, 5, 4), material(0xd8504c), -0.22 + i * 0.22, 0.45 + (i % 2) * 0.1, 0.26));
      bush.position.set(x, WORLD.groundY, 0.8);
      this.world.add(bush);
    }

    const chest = new THREE.Group();
    chest.add(mesh(new THREE.BoxGeometry(0.55, 0.38, 0.38), material(0xe0a93f, 0.55, 0.35), 0, 0, 0));
    chest.add(mesh(new THREE.BoxGeometry(0.57, 0.1, 0.4), material(0xb87c26, 0.6, 0.3), 0, 0.12, 0));
    for (const side of [-1, 1]) chest.add(mesh(new THREE.BoxGeometry(0.025, 0.7, 0.025), material(0x9a9a9a, 0.4, 0.7), side * 0.18, 0.5, 0));
    chest.position.set(0.4, 2.4, -0.6);
    this.world.add(chest);
  }

  private platformMesh(p: Omit<PlatformVisual, 'mesh'>): THREE.Group {
    const group = new THREE.Group();
    const colors: Record<PlatformKind, number> = {
      shelf: 0xb2804c, chair: 0x926c42, book: 0x5a7cbb, tv: 0x3c4354, moving: 0xbe9058, moose: 0x88664a,
    };
    group.add(mesh(new THREE.BoxGeometry(p.w, 0.14, 0.9), material(colors[p.kind], 0.78), 0, 0, 0));
    group.add(mesh(new THREE.BoxGeometry(p.w, 0.04, 0.95), material(0xf2c14e), 0, 0.09, 0));
    if (p.kind === 'shelf' || p.kind === 'moving') {
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.86, 0.09, 0.65), material(0x7a5434), 0, -0.38, -0.05));
      for (const side of [-1, 1]) group.add(mesh(new THREE.BoxGeometry(0.09, 0.44, 0.6), material(0x7a5434), side * (p.w / 2 - 0.12), -0.2, 0));
    } else if (p.kind === 'book') {
      for (let i = 0; i < 4; i++) group.add(mesh(new THREE.BoxGeometry(0.2, 0.38, 0.65), material([0xb7524b, 0x4d8a72, 0xd2a14a, 0x5a6ba8][i]), -p.w / 2 + 0.18 + i * 0.22, -0.26, 0));
    } else if (p.kind === 'tv') {
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.9, 0.55, 0.45), material(0x262b36), 0, -0.34, -0.1));
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.72, 0.38, 0.05), new THREE.MeshBasicMaterial({ color: p.red ? 0xff4a46 : 0x4fa7c9 }), 0, -0.32, 0.16));
    } else if (p.kind === 'chair') {
      for (const side of [-1, 1]) group.add(mesh(new THREE.BoxGeometry(0.14, 0.85, 0.14), material(0x7a5434), side * (p.w / 2 - 0.16), -0.48, 0));
    } else if (p.kind === 'moose') {
      for (const side of [-1, 1]) {
        group.add(mesh(new THREE.BoxGeometry(0.09, 0.6, 0.09), material(0xc8b38c), side * 0.16, 0.36, 0));
        group.add(mesh(new THREE.BoxGeometry(0.34, 0.08, 0.09), material(0xc8b38c), side * 0.34, 0.62, 0));
      }
    }
    if (p.bag) group.add(mesh(new THREE.BoxGeometry(0.32, 0.3, 0.28), material(0xe5b34c, 0.6, 0.25), 0, 0.26, 0));
    group.position.set(p.x, p.y, 0);
    return group;
  }

  private discGroup: THREE.Group | null = null;

  private buildArcade(): void {
    const wall = mesh(new THREE.PlaneGeometry(70, 18), new THREE.MeshBasicMaterial({ color: 0x2b2939, fog: false }), 0, 2, -4);
    wall.castShadow = false;
    this.world.add(wall);
    const posters = [0xd8504c, 0x4f8fb5, 0xd2a14a, 0x6a4f8f, 0x4d8a72];
    for (let i = 0; i < 8; i++) {
      const x = -12 + i * 3.6;
      this.world.add(mesh(new THREE.BoxGeometry(0.85, 0.65, 0.06), material(0x14151d), x, 1.4 + (i % 2) * 0.4, -3.92));
      this.world.add(mesh(new THREE.BoxGeometry(0.7, 0.5, 0.02), new THREE.MeshBasicMaterial({ color: posters[i % posters.length] }), x, 1.4 + (i % 2) * 0.4, -3.86));
    }
    this.world.add(mesh(new THREE.BoxGeometry(1.4, 0.07, 0.1), material(0x8d7a63), 5.5, 0.5, -3.85));
    for (const x of [5.2, 5.55, 5.9]) this.world.add(mesh(new THREE.BoxGeometry(0.05, 0.4, 0.07), material(0x4a3b30), x, 0.7, -3.85));
    this.world.add(mesh(new THREE.BoxGeometry(0.5, 0.45, 0.4), material(0xb5433c, 0.5, 0.3), -4.5, WORLD.groundY + 0.25, -2.4));

    this.addGround(0x4a6b56);
    const kinds: PlatformKind[] = ['shelf', 'book', 'chair', 'shelf', 'moving', 'book', 'tv', 'moose', 'shelf'];
    for (let i = 0; i < 9; i++) {
      const p: Omit<PlatformVisual, 'mesh'> = {
        x: -2.2 + i * 2.9, y: -2.6 + Math.sin(i * 1.3) * 0.45, w: i % 3 === 0 ? 1.7 : 1.25,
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
      x, y, w: index % 3 === 0 ? 1.7 : 1.25, kind: kinds[index % kinds.length],
      bag: index > 0 && index % 4 === 0, red: index % 9 === 6,
    };
    const visual = { ...p, mesh: this.platformMesh(p) };
    this.platforms.push(visual);
    this.world.add(visual.mesh);
    return visual;
  }

  private buildClimb(): void {
    this.addGround(0x4a7b58);
    this.addMountains();
    for (const x of [-7, 7]) this.addPine(x, -4.4, 5);
    for (const x of [WORLD.climbLeft, WORLD.climbRight]) {
      this.world.add(mesh(new THREE.CylinderGeometry(0.32, 0.4, 14, 8), material(0x7a4a36), x, 3.2, -0.2));
      for (let i = 0; i < 12; i++) {
        const sign = x < 0 ? 1 : -1;
        const branch = mesh(new THREE.BoxGeometry(0.4, 0.1, 0.14), material(0x5c3c28), x + sign * 0.34, -2.6 + i * 0.95, -0.05);
        branch.rotation.z = sign * 0.25;
        this.world.add(branch);
      }
      for (let i = 0; i < 6; i++) {
        const coin = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 8), material(0xf2c14e, 0.3, 0.6), x, -1.8 + i * 1.9, 0.35);
        coin.rotation.x = Math.PI / 2;
        this.world.add(coin);
      }
    }
    const flag = new THREE.Group();
    flag.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 6), material(0xd8dee4), 0, 0, 0));
    flag.add(mesh(new THREE.BoxGeometry(0.28, 0.18, 0.02), material(0xe8608f), 0.16, 0.25, 0));
    flag.position.set(-1.4, WORLD.groundY + 0.4, 0.6);
    this.world.add(flag);

    const drone = new THREE.Group();
    drone.add(mesh(new THREE.BoxGeometry(0.85, 0.28, 0.5), material(0x6b589c, 0.5, 0.4), 0, 0, 0));
    drone.add(mesh(new THREE.BoxGeometry(0.45, 0.34, 0.38), material(0xc08a42, 0.6, 0.2), 0, -0.3, 0));
    for (const side of [-1, 1]) {
      drone.add(mesh(new THREE.BoxGeometry(0.45, 0.05, 0.13), material(0x8879b5), side * 0.55, 0.04, 0));
      drone.add(mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 8), material(0xb9aedc, 0.4, 0.5), side * 0.75, 0.1, 0));
    }
    drone.position.set(0, WORLD.climbTop, 0);
    this.world.add(drone);
  }

  moveDisc(y: number): void {
    this.discY = y;
    if (this.discGroup) this.discGroup.position.y = y;
  }

  addActor(object: THREE.Object3D): void { this.actors.add(object); }
  removeActor(object: THREE.Object3D): void { this.actors.remove(object); }

  addStuckKnife(object: THREE.Object3D): void {
    this.stuck.add(object);
    while (this.stuck.children.length > 12) {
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
      this.reticle.position.set(landing.x, landing.y, 1.0);
      this.reticle.scale.setScalar(1 + Math.sin(this.elapsed * 8) * 0.08);
      this.reticle.visible = true;
    } else {
      this.reticle.visible = false;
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
    slot.life = 0.3;
    slot.mesh.position.set(pos.x, pos.y, 1.1);
    slot.mesh.scale.setScalar(0.4);
    slot.mesh.visible = true;
    (slot.mesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
  }

  /** 扎中特效：放射冲击线 + 冲击环 + 木屑 + 震屏。 */
  impact(pos: Vec2): void {
    this.impactFlash(pos);
    this.shake = 0.22;
    this.coreLife = 0.22;
    this.core.position.set(pos.x, pos.y, 1.25);
    this.core.scale.setScalar(0.5);
    this.core.visible = true;
    (this.core.material as THREE.MeshBasicMaterial).opacity = 0.95;
    for (const shard of this.shards) {
      shard.life = 0.28;
      shard.angle = Math.random() * Math.PI * 2;
      shard.origin = { ...pos };
      shard.mesh.visible = true;
      shard.mesh.position.set(pos.x, pos.y, 1.2);
      shard.mesh.rotation.z = shard.angle - Math.PI / 2;
      shard.mesh.scale.setScalar(0.6);
      (shard.mesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
    }
  }

  burst(pos: Vec2, hexColor: string, count = 16, spread = 3.2): void {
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
      this.pVel[idx * 3 + 1] = Math.abs(Math.sin(angle)) * speed + 1.0;
      this.pVel[idx * 3 + 2] = (Math.random() - 0.5) * 1.2;
      this.pLife[idx] = 0.5 + Math.random() * 0.5;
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
      const t = Math.max(0, flash.life / 0.3);
      flash.mesh.scale.setScalar(0.4 + (1 - t) * 2);
      (flash.mesh.material as THREE.MeshBasicMaterial).opacity = t * 0.95;
      if (flash.life <= 0) flash.mesh.visible = false;
    }
    for (const shard of this.shards) {
      if (shard.life <= 0) continue;
      shard.life -= dt;
      const t = Math.max(0, shard.life / 0.28);
      const radius = (1 - t) * 0.75;
      shard.mesh.position.set(
        shard.origin.x + Math.cos(shard.angle) * radius,
        shard.origin.y + Math.sin(shard.angle) * radius,
        1.2,
      );
      shard.mesh.scale.set(0.6 + (1 - t) * 0.6, 0.4 + t * 0.8, 1);
      (shard.mesh.material as THREE.MeshBasicMaterial).opacity = t * 0.95;
      if (shard.life <= 0) shard.mesh.visible = false;
    }
    if (this.coreLife > 0) {
      this.coreLife -= dt;
      const t = Math.max(0, this.coreLife / 0.22);
      this.core.scale.setScalar(0.5 + (1 - t) * 1.4);
      (this.core.material as THREE.MeshBasicMaterial).opacity = t * 0.95;
      if (this.coreLife <= 0) this.core.visible = false;
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const amp = this.shake * 0.14;
      this.camera.position.x = this.scrollX + (Math.random() - 0.5) * amp;
      this.camera.position.y = 0.25 + this.scrollY + (Math.random() - 0.5) * amp;
      this.camera.lookAt(this.scrollX, 0.25 + this.scrollY, 0);
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
