/** シード付き乱数 (mulberry32)。同じシードなら同じ展開になる → デイリーチャレンジ等に流用可能 */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  get state(): number { return this.s; }
  set state(v: number) { this.s = v >>> 0; }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(arr: readonly T[]): T {
    return arr[this.int(arr.length)];
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

export function randomSeed(): number {
  return (Math.random() * 2 ** 32) >>> 0;
}

export function seedToString(seed: number): string {
  return seed.toString(36).toUpperCase().padStart(7, '0');
}

export function parseSeed(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = parseInt(t, 36);
  return Number.isFinite(n) ? n >>> 0 : null;
}
