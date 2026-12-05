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

const MAX_PARTICLES = 220;
const MAX_AIM = 90;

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

  stump = { x: 2.55, topY: -3.05, halfW: 0.72 };
  disc = { x: 2.9, y: 0.3, r: 1.15 };
  trunks = { left: -2.35, right: 2.35 };
  droneY = 9.2;

  scrollX = 0;
  scrollY = 0;

  private discGroup: THREE.Group | null = null;
  private drone: THREE.Group | null = null;
  private aimGeometry: THREE.BufferGeometry;
  private aimPoints: THREE.Points;
  private landing: THREE.Group;
  private particles: THREE.Points;
  private pPos: Float32Array;
  private pVel: Float32Array;
  private pLife: Float32Array;
  private pCursor = 0;
  private elapsed = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene.background = new THREE.Color('#101d2b');
    this.scene.fog = new THREE.Fog('#101d2b', 18, 42);
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    this.camera.position.set(0, 0.3, 16);
    this.camera.lookAt(0, 0.3, 0);

    this.scene.add(new THREE.HemisphereLight(0xd8eaff, 0x5b4532, 1.15));
    const key = new THREE.DirectionalLight(0xfff0d2, 2.1);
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
    const fill = new THREE.DirectionalLight(0x88bbff, 0.65);
    fill.position.set(6, 2, -5);
    this.scene.add(fill);

    this.scene.add(this.world, this.stuck, this.actors);
    this.buildBackdrop();

    // 瞄准虚线
    this.aimGeometry = new THREE.BufferGeometry();
    const aimArray = new Float32Array(MAX_AIM * 3);
    this.aimGeometry.setAttribute('position', new THREE.BufferAttribute(aimArray, 3));
    this.aimGeometry.setDrawRange(0, 0);
    this.aimPoints = new THREE.Points(this.aimGeometry, new THREE.PointsMaterial({
      color: 0xffe3a0, size: 0.16, transparent: true, opacity: 1, depthTest: false,
    }));
    this.aimPoints.renderOrder = 10;
    this.aimPoints.visible = false;
    this.scene.add(this.aimPoints);

    this.landing = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.24, 20),
      new THREE.MeshBasicMaterial({ color: 0xffd878, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false }),
    );
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.045, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff3c4, depthTest: false }),
    );
    ring.renderOrder = 11;
    dot.renderOrder = 11;
    this.landing.add(ring, dot);
    this.landing.visible = false;
    this.scene.add(this.landing);

    // 木屑 / 火花粒子
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pVel = new Float32Array(MAX_PARTICLES * 3);
    this.pLife = new Float32Array(MAX_PARTICLES);
    const colors = new Float32Array(MAX_PARTICLES * 3);
    for (let i = 0; i < MAX_PARTICLES; i++) this.pPos[i * 3 + 1] = -999;
    this.particles = new THREE.Points(this.particlesGeometry(this.pPos, colors), new THREE.PointsMaterial({
      size: 0.13, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false,
    }));
    this.scene.add(this.particles);
  }

  private particlesGeometry(pos: Float32Array, colors: Float32Array): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  private buildBackdrop(): void {
    const back = mesh(new THREE.PlaneGeometry(90, 34), new THREE.MeshBasicMaterial({ color: 0x1a3044 }), 0, 1, -12);
    back.castShadow = false;
    this.scene.add(back);
    const hillColors = [0x1b3a3e, 0x1d4140, 0x225047];
    for (let i = 0; i < 3; i++) {
      const hill = mesh(new THREE.ConeGeometry(12 - i * 2, 9 - i * 1.5, 5), material(hillColors[i], 1), -14 + i * 13, -5.6, -9 + i * 0.4);
      hill.castShadow = false;
      this.scene.add(hill);
    }
    for (let i = 0; i < 7; i++) {
      const cloud = new THREE.Group();
      const white = new THREE.MeshBasicMaterial({ color: 0x2d4d66 });
      cloud.add(mesh(new THREE.SphereGeometry(0.55, 6, 4), white, -0.5, 0, 0));
      cloud.add(mesh(new THREE.SphereGeometry(0.75, 6, 4), white, 0.1, 0.12, 0));
      cloud.add(mesh(new THREE.SphereGeometry(0.5, 6, 4), white, 0.7, 0, 0));
      cloud.position.set(-16 + i * 5.5, 3.3 + (i % 3) * 0.9, -8);
      cloud.traverse((o) => { o.castShadow = false; });
      this.scene.add(cloud);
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
    this.drone = null;
    this.setScroll(0, 0);
  }

  setMode(mode: ModeId): void {
    this.mode = mode;
    this.clearWorld();
    switch (mode) {
      case 'combo': this.buildCombo(); break;
      case 'target': this.buildTarget(); break;
      case 'arcade': this.buildArcade(); break;
      case 'climb': this.buildClimb(); break;
    }
  }

  private addGround(color = 0x2f6c47): void {
    const ground = mesh(new THREE.BoxGeometry(80, 0.7, 7), material(color, 0.95), 0, -4.4, 0);
    ground.receiveShadow = true;
    this.world.add(ground);
    const lip = mesh(new THREE.BoxGeometry(80, 0.12, 7.1), material(0x4c8a53, 0.9), 0, -4.02, 0);
    this.world.add(lip);
  }

  private addGrassTuft(x: number, y = -3.98, z = 0.4, scale = 1): void {
    const green = material(0x63a85b, 0.9);
    for (let i = -1; i <= 1; i++) {
      const blade = mesh(new THREE.ConeGeometry(0.055 * scale, (0.34 + Math.abs(i) * -0.08) * scale, 4), green, x + i * 0.1 * scale, y + 0.17 * scale, z);
      blade.rotation.z = i * 0.38;
      this.world.add(blade);
    }
  }

  private addTree(x: number, z: number, height: number): void {
    const trunk = mesh(new THREE.CylinderGeometry(0.16, 0.23, height, 6), material(0x5a3f2c), x, -4.05 + height / 2, z);
    this.world.add(trunk);
    const crown = material(0x2c7045, 0.95);
    for (let i = 0; i < 3; i++) {
      const cone = mesh(new THREE.ConeGeometry(1.05 - i * 0.18, 1.5, 6), crown, x, -3.0 + height * 0.52 + i * 0.7, z);
      this.world.add(cone);
    }
  }

  private buildCombo(): void {
    this.addGround();
    for (const x of [-13, -8, 8, 13]) this.addTree(x, -2.2, 4.2 + (x % 3) * 0.4);
    for (let i = 0; i < 14; i++) this.addGrassTuft(-7 + i * 1.15, -3.98, 0.6, 0.7 + (i % 3) * 0.2);

    const stump = new THREE.Group();
    stump.add(mesh(new THREE.CylinderGeometry(0.74, 0.86, 1.0, 9), material(0x6d4a30), 0, -0.5, 0));
    stump.add(mesh(new THREE.CylinderGeometry(0.71, 0.71, 0.045, 9), material(0xc3945c), 0, 0.015, 0));
    stump.add(mesh(new THREE.TorusGeometry(0.42, 0.022, 4, 12), material(0x9b7047), 0, 0.045, 0));
    stump.add(mesh(new THREE.TorusGeometry(0.22, 0.02, 4, 12), material(0x9b7047), 0, 0.05, 0));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const bark = mesh(new THREE.BoxGeometry(0.07, 0.85, 0.04), material(0x533722), Math.sin(a) * 0.79, -0.5, Math.cos(a) * 0.79);
      bark.rotation.y = a;
      stump.add(bark);
    }
    stump.position.set(this.stump.x, this.stump.topY, 0);
    stump.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).receiveShadow = true; });
    this.world.add(stump);

    // 起手木桩
    const start = mesh(new THREE.CylinderGeometry(0.5, 0.58, 0.55, 8), material(0x75563c), -2.4, -3.78, -0.2);
    start.receiveShadow = true;
    this.world.add(start);
  }

  private buildTarget(): void {
    this.addGround(0x4b6b4e);
    for (const x of [-10, -5, 7, 12]) this.addTree(x, -3.3, 3.5);
    for (let i = 0; i < 11; i++) this.addGrassTuft(-8 + i * 1.6, -3.98, 0.7, 0.8);

    const pole = mesh(new THREE.CylinderGeometry(0.09, 0.12, 4.5, 6), material(0x5a3f2c), this.disc.x, -1.9, -0.35);
    this.world.add(pole);

    const group = new THREE.Group();
    const ringSpecs: Array<[number, number, number]> = [
      [1.15, 0xf1ede4, 0], [0.86, 0xd8504c, 0.09], [0.56, 0xf1ede4, 0.17], [0.26, 0xf2c14e, 0.25],
    ];
    for (const [r, color, z] of ringSpecs) {
      const ring = mesh(new THREE.CylinderGeometry(r, r, 0.1, 28), material(color, 0.86), 0, 0, z);
      ring.rotation.x = Math.PI / 2;
      ring.castShadow = false;
      group.add(ring);
    }
    const rim = mesh(new THREE.TorusGeometry(1.15, 0.05, 5, 28), material(0x6c4a30), 0, 0, 0.06);
    group.add(rim);
    group.position.set(this.disc.x, this.disc.y, 0);
    this.discGroup = group;
    this.world.add(group);

    // 前景篝火
    const fire = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const log = mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.85, 6), material(0x6a422a), 0, 0.05, 0);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = (i / 3) * Math.PI;
      fire.add(log);
    }
    fire.add(mesh(new THREE.ConeGeometry(0.24, 0.65, 5), new THREE.MeshBasicMaterial({ color: 0xff9b3d }), 0, 0.42, 0));
    fire.add(mesh(new THREE.ConeGeometry(0.13, 0.4, 5), new THREE.MeshBasicMaterial({ color: 0xffe27a }), 0, 0.38, 0));
    fire.position.set(-1.5, -3.85, 2.2);
    fire.traverse((o) => { o.castShadow = false; });
    this.world.add(fire);

    const start = mesh(new THREE.CylinderGeometry(0.5, 0.58, 0.55, 8), material(0x75563c), -2.4, -3.78, -0.2);
    this.world.add(start);
  }

  private platformMesh(p: Omit<PlatformVisual, 'mesh'>): THREE.Group {
    const group = new THREE.Group();
    const colors: Record<PlatformKind, number> = {
      shelf: 0x9a6d42, chair: 0x7b5638, book: 0x4a6db0, tv: 0x373d4b, moving: 0xa87c4a, moose: 0x6e5138,
    };
    const wood = material(colors[p.kind], 0.78);
    const top = mesh(new THREE.BoxGeometry(p.w, 0.16, 1.0), wood, 0, 0, 0);
    group.add(top);
    if (p.kind === 'shelf' || p.kind === 'moving') {
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.86, 0.1, 0.72), material(0x6b482c), 0, -0.42, -0.05));
      for (const side of [-1, 1]) {
        group.add(mesh(new THREE.BoxGeometry(0.1, 0.5, 0.7), material(0x6b482c), side * (p.w / 2 - 0.14), -0.24, 0));
      }
    } else if (p.kind === 'book') {
      for (let i = 0; i < 4; i++) {
        group.add(mesh(new THREE.BoxGeometry(0.22, 0.42, 0.7), material([0xb7524b, 0x4d8a72, 0xd2a14a, 0x5a6ba8][i]), -p.w / 2 + 0.2 + i * 0.24, -0.28, 0));
      }
    } else if (p.kind === 'tv') {
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.9, 0.62, 0.5), material(0x262b36), 0, -0.38, -0.1));
      group.add(mesh(new THREE.BoxGeometry(p.w * 0.72, 0.42, 0.05), new THREE.MeshBasicMaterial({ color: p.red ? 0xff4a46 : 0x4fa7c9 }), 0, -0.36, 0.18));
    } else if (p.kind === 'chair') {
      group.add(mesh(new THREE.BoxGeometry(0.15, 1.0, 0.15), material(0x6b482c), p.w / 2 - 0.18, -0.55, 0));
      group.add(mesh(new THREE.BoxGeometry(0.15, 1.0, 0.15), material(0x6b482c), -p.w / 2 + 0.18, -0.55, 0));
    } else if (p.kind === 'moose') {
      for (const side of [-1, 1]) {
        group.add(mesh(new THREE.BoxGeometry(0.1, 0.7, 0.1), material(0xc8b38c), side * 0.18, 0.4, 0));
        group.add(mesh(new THREE.BoxGeometry(0.38, 0.09, 0.1), material(0xc8b38c), side * 0.38, 0.7, 0));
      }
    }
    if (p.bag) {
      const bag = mesh(new THREE.BoxGeometry(0.36, 0.34, 0.3), material(0xe5b34c, 0.6, 0.25), 0, 0.28, 0);
      group.add(bag);
    }
    group.position.set(p.x, p.y, 0);
    return group;
  }

  private buildArcade(): void {
    const wall = mesh(new THREE.PlaneGeometry(90, 22), new THREE.MeshBasicMaterial({ color: 0x2c2a3c }), 0, 2, -4);
    wall.castShadow = false;
    this.world.add(wall);
    this.addGround(0x3d5c48);
    const kinds: PlatformKind[] = ['shelf', 'book', 'chair', 'shelf', 'moving', 'book', 'tv', 'moose', 'shelf'];
    for (let i = 0; i < 9; i++) {
      const p: Omit<PlatformVisual, 'mesh'> = {
        x: -2.4 + i * 3.15,
        y: -3.0 + Math.sin(i * 1.3) * 0.55,
        w: i % 3 === 0 ? 1.8 : 1.35,
        kind: kinds[i],
        bag: i > 0 && i % 4 === 0,
        red: i === 6,
      };
      const visual = { ...p, mesh: this.platformMesh(p) };
      this.platforms.push(visual);
      this.world.add(visual.mesh);
    }
  }

  createPlatform(x: number, y: number, index: number): PlatformVisual {
    const kinds: PlatformKind[] = ['shelf', 'book', 'chair', 'shelf', 'moving', 'book', 'tv', 'moose'];
    const p: Omit<PlatformVisual, 'mesh'> = {
      x, y,
      w: index % 3 === 0 ? 1.8 : 1.35,
      kind: kinds[index % kinds.length],
      bag: index > 0 && index % 4 === 0,
      red: index % 9 === 6,
    };
    const visual = { ...p, mesh: this.platformMesh(p) };
    this.platforms.push(visual);
    this.world.add(visual.mesh);
    return visual;
  }

  private buildClimb(): void {
    this.addGround(0x356044);
    for (const x of [this.trunks.left, this.trunks.right]) {
      const trunk = mesh(new THREE.CylinderGeometry(0.34, 0.44, 14, 8), material(0x63452e), x, 2.95, -0.2);
      trunk.receiveShadow = true;
      this.world.add(trunk);
      for (let i = 0; i < 13; i++) {
        const y = -3.2 + i * 1.05;
        const sign = x < 0 ? 1 : -1;
        const branch = mesh(new THREE.BoxGeometry(0.45, 0.12, 0.16), material(0x4e3624), x + sign * 0.36, y, -0.05);
        branch.rotation.z = sign * 0.25;
        this.world.add(branch);
      }
    }
    const drone = new THREE.Group();
    drone.add(mesh(new THREE.BoxGeometry(0.95, 0.3, 0.55), material(0x3d4858, 0.5, 0.4), 0, 0, 0));
    drone.add(mesh(new THREE.BoxGeometry(0.5, 0.38, 0.42), material(0xc08a42, 0.6, 0.2), 0, -0.32, 0));
    for (const side of [-1, 1]) {
      const arm = mesh(new THREE.BoxGeometry(0.5, 0.06, 0.14), material(0x667588), side * 0.6, 0.05, 0);
      drone.add(arm);
      const rotor = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 8), material(0x9fb2c4, 0.4, 0.5), side * 0.82, 0.12, 0);
      drone.add(rotor);
    }
    drone.position.set(0, this.droneY, 0);
    this.drone = drone;
    this.world.add(drone);
  }

  moveDisc(y: number): void {
    this.disc.y = y;
    if (this.discGroup) this.discGroup.position.y = y;
  }

  setDroneVisible(visible: boolean): void {
    if (this.drone) this.drone.visible = visible;
  }

  addActor(object: THREE.Object3D): void {
    this.actors.add(object);
  }

  removeActor(object: THREE.Object3D): void {
    this.actors.remove(object);
  }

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
      const pulse = 1 + Math.sin(this.elapsed * 8) * 0.11;
      this.landing.scale.setScalar(pulse);
      this.landing.visible = true;
    } else {
      this.landing.visible = false;
    }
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
    if (this.drone) {
      this.drone.position.y = this.droneY + Math.sin(this.elapsed * 1.8) * 0.12;
      this.drone.rotation.y = Math.sin(this.elapsed * 0.9) * 0.12;
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
