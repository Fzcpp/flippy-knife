import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KNIVES } from './config';

export type KnifeTemplates = Record<string, THREE.Object3D>;

const MODEL_ROOT = 'assets/models/generated/';
export const KNIFE_SCALE = 1.3;
let manifestCache: Record<string, string> | null = null;

async function loadManifest(): Promise<Record<string, string>> {
  if (manifestCache) return manifestCache;
  try {
    const response = await fetch(`${MODEL_ROOT}manifest.json`, { cache: 'no-store' });
    if (!response.ok) return {};
    const data = (await response.json()) as Record<string, unknown>;
    const manifest: Record<string, string> = {};
    for (const [file, hash] of Object.entries(data)) {
      if (typeof hash === 'string') manifest[file] = hash;
    }
    manifestCache = manifest;
    return manifest;
  } catch {
    return {};
  }
}

function prepare(root: THREE.Object3D): THREE.Object3D {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) mesh.castShadow = true;
  });
  return root;
}

export async function loadKnifeModels(onProgress?: (loaded: number, total: number) => void): Promise<KnifeTemplates> {
  const manifest = await loadManifest();
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => onProgress?.(loaded, total);
  const loader = new GLTFLoader(manager);
  const entries = await Promise.all(KNIVES.map(async (knife) => {
    const hash = manifest[`knife_${knife.model}.glb`];
    const url = `${MODEL_ROOT}knife_${knife.model}.glb${hash ? `?v=${hash}` : ''}`;
    const gltf = await loader.loadAsync(url);
    return [knife.id, prepare(gltf.scene)] as const;
  }));
  return Object.fromEntries(entries);
}

export function instantiate(template: THREE.Object3D): THREE.Group {
  const group = new THREE.Group();
  group.scale.setScalar(KNIFE_SCALE);
  const clone = template.clone(true);
  clone.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.material = (mesh.material as THREE.Material).clone();
    }
  });
  group.add(clone);
  return group;
}
