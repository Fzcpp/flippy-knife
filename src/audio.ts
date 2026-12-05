import type { SaveData } from './types';

type Sound = 'throw' | 'flip' | 'stick' | 'miss' | 'coin' | 'chest' | 'unlock' | 'click' | 'double' | 'win';

/** 全部音效由 WebAudio 实时合成，不加载任何音频文件。 */
export class AudioKit {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;

  constructor(save: SaveData) {
    this.muted = save.muted;
  }

  setMuted(value: boolean): void {
    this.muted = value;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(value ? 0 : 0.85, this.ctx.currentTime, 0.02);
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** 必须在用户手势中调用。 */
  unlockAudio(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.85;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 5;
      master.connect(comp).connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
    } catch {
      this.ctx = null;
    }
  }

  play(sound: Sound): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    const tone = (freq: number, endFreq: number, duration: number, type: OscillatorType, volume: number, delay = 0): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + delay);
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + delay + duration);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.exponentialRampToValueAtTime(volume, now + delay + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + duration);
      osc.connect(gain).connect(master);
      osc.start(now + delay);
      osc.stop(now + delay + duration + 0.02);
    };

    const noise = (duration: number, volume: number, lowpass: number, delay = 0): void => {
      const frames = Math.floor(ctx.sampleRate * duration);
      const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = lowpass;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(filter).connect(gain).connect(master);
      source.start(now + delay);
    };

    switch (sound) {
      case 'throw':
        noise(0.16, 0.22, 1900);
        tone(280, 660, 0.16, 'triangle', 0.12);
        break;
      case 'flip':
        tone(880, 1180, 0.06, 'square', 0.035);
        break;
      case 'stick':
        noise(0.13, 0.42, 780);
        tone(180, 74, 0.16, 'triangle', 0.28);
        tone(540, 240, 0.09, 'square', 0.05, 0.01);
        break;
      case 'miss':
        noise(0.22, 0.3, 520);
        tone(210, 80, 0.26, 'sawtooth', 0.11);
        break;
      case 'coin':
        tone(1050, 1500, 0.1, 'sine', 0.14);
        tone(1560, 2100, 0.11, 'sine', 0.1, 0.07);
        break;
      case 'chest':
        [523, 659, 784, 1047].forEach((f, i) => tone(f, f * 1.01, 0.32, 'triangle', 0.12, i * 0.09));
        break;
      case 'unlock':
        [392, 523, 659, 880].forEach((f, i) => tone(f, f * 1.02, 0.28, 'square', 0.07, i * 0.08));
        break;
      case 'click':
        tone(620, 780, 0.05, 'triangle', 0.07);
        break;
      case 'double':
        [660, 880, 1100].forEach((f, i) => tone(f, f * 1.3, 0.24, 'triangle', 0.09, i * 0.08));
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, f * 1.01, 0.45, 'triangle', 0.13, i * 0.11));
        break;
    }
  }
}
