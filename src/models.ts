import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KNIVES } from './config';

export type KnifeTemplates = Record<string, THREE.Object3D>;

const MODEL_ROOT = 'assets/models/generated/';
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

function assetUrl(file: string, manifest: Record<string, string>): string {
  const hash = manifest[file];
  return `${MODEL_ROOT}${file}${hash ? `?v=${encodeURIComponent(hash)}` : ''}`;
}

function prepare(root: THREE.Object3D): THREE.Object3D {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (material && 'emissive' in material) material.emissiveIntensity = 1;
    }
  });
  return root;
}

export async function loadKnifeModels(
  onProgress?: (loaded: number, total: number) => void,
): Promise<KnifeTemplates> {
  const manifest = await loadManifest();
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => onProgress?.(loaded, total);
  const loader = new GLTFLoader(manager);
  const entries = await Promise.all(KNIVES.map(async (knife) => {
    const gltf = await loader.loadAsync(assetUrl(`knife_${knife.model}.glb`, manifest));
    return [knife.id, prepare(gltf.scene)] as const;
  }));
  return Object.fromEntries(entries);
}

export function instantiate(template: THREE.Object3D): THREE.Group {
  const group = new THREE.Group();
  group.scale.setScalar(1.25);
  const clone = template.clone(true);
  clone.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.material = (mesh.material as THREE.Material).clone();
    }
  });
  group.add(clone);
  return group;
}
