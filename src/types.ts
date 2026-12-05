import type { ModeId } from './config';

export interface Vec2 { x: number; y: number }

export interface SaveData {
  coins: number;
  best: Record<ModeId, number>;
  unlocked: string[];
  selected: string;
  muted: boolean;
}

export interface HudSnapshot {
  mode: ModeId;
  score: number;
  best: number;
  coins: number;
  bankCoins: number;
  flips: number;
  combo: number;
  doubled: boolean;
  doubleLeft: number;
  chest: number;
  prize: number;
  height: number;
  aimReady: boolean;
  flying: boolean;
}

export type GameEvent =
  | { type: 'stick'; points: number; flips: number; pos: Vec2 }
  | { type: 'miss'; reason: string; pos: Vec2 }
  | { type: 'coin'; amount: number; pos: Vec2 }
  | { type: 'chest'; pos: Vec2 }
  | { type: 'combo-full' }
  | { type: 'land'; index: number }
  | { type: 'summit' }
  | { type: 'flip'; count: number };

export type EventHandler = (event: GameEvent) => void;
