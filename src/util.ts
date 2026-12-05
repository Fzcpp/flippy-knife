import type { ModeId } from './config';
import type { SaveData, Vec2 } from './types';

const SAVE_KEY = 'flippy-knife:save:v1';

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export function defaultSave(): SaveData {
  return {
    coins: 0,
    best: { combo: 0, target: 0, arcade: 0, climb: 0 },
    unlocked: ['kitchen'],
    selected: 'kitchen',
    muted: false,
  };
}

export function loadSave(): SaveData {
  const fallback = defaultSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return fallback;
    const data = JSON.parse(raw) as Partial<SaveData>;
    const valid = ['kitchen', 'kukri', 'ninja', 'machete', 'butcher', 'survival', 'dagger', 'gold'];
    const unlocked = Array.isArray(data.unlocked)
      ? [...new Set(data.unlocked.filter((id): id is string => typeof id === 'string' && valid.includes(id)))]
      : fallback.unlocked;
    if (!unlocked.includes('kitchen')) unlocked.unshift('kitchen');
    const best = { ...fallback.best };
    if (data.best && typeof data.best === 'object') {
      for (const mode of Object.keys(best) as ModeId[]) {
        const value = (data.best as Record<string, unknown>)[mode];
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) best[mode] = Math.floor(value);
      }
    }
    return {
      coins: typeof data.coins === 'number' && Number.isFinite(data.coins) ? Math.max(0, Math.floor(data.coins)) : 0,
      best,
      unlocked,
      selected: unlocked.includes(data.selected || '') ? data.selected! : 'kitchen',
      muted: Boolean(data.muted),
    };
  } catch {
    return fallback;
  }
}

export function storeSave(save: SaveData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    /* 隐私模式下 localStorage 可能不可用；游戏本身仍然可玩。 */
  }
}

/** 把 Canvas 像素坐标映射到世界坐标（Y 向上）。 */
export function screenToWorld(
  px: number, py: number, width: number, height: number,
  centerX: number, centerY: number, viewHeight: number,
): Vec2 {
  const scale = viewHeight / height;
  return {
    x: centerX + (px - width / 2) * scale,
    y: centerY - (py - height / 2) * scale,
  };
}
