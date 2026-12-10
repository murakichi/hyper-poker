/**
 * 巨大な数 (コイン・掛け金・ノルマ) を扱う不変の数値型。
 *
 * JavaScript の number は約 1.8e308 で Infinity になり、そこから NaN が生まれてゲームが壊れる。
 * Big は「普通の数 (|x| < 1e300)」ならそのまま number で厳密に計算し、
 * それを超えたら 仮数 m (1 ≤ |m| < 10) × 10^e の形に切り替える。e も number なので実質上限はない。
 */
const SMALL_LIMIT = 1e300;
const SMALL_EXP = 300;

export type BigLike = Big | number;

export class Big {
  /** 小さいとき: 値そのもの。大きいとき: NaN */
  private readonly n: number;
  /** 大きいとき: 仮数と指数 */
  private readonly m: number;
  private readonly e: number;

  private constructor(n: number, m: number, e: number) {
    this.n = n;
    this.m = m;
    this.e = e;
  }

  static readonly ZERO = new Big(0, 0, 0);
  static readonly ONE = new Big(1, 0, 0);

  /** number → Big。Infinity / NaN は 0 として扱う (壊れた値を持ち込まない) */
  static of(x: BigLike): Big {
    if (x instanceof Big) return x;
    if (!Number.isFinite(x)) return Big.ZERO;
    if (Math.abs(x) < SMALL_LIMIT) return new Big(x, 0, 0);
    return Big.fromME(x / 10 ** Math.floor(Math.log10(Math.abs(x))), Math.floor(Math.log10(Math.abs(x))));
  }

  /** 10 の l 乗 (l は大きくてよい) */
  static fromLog10(l: number): Big {
    if (!Number.isFinite(l)) return Big.ZERO;
    if (l < SMALL_EXP) return new Big(10 ** l, 0, 0);
    const e = Math.floor(l);
    return Big.fromME(10 ** (l - e), e);
  }

  /** 仮数・指数から作る。小さければ number に戻す */
  private static fromME(m: number, e: number): Big {
    if (m === 0 || !Number.isFinite(m) || !Number.isFinite(e)) return Big.ZERO;
    const shift = Math.floor(Math.log10(Math.abs(m)));
    m /= 10 ** shift;
    e += shift;
    if (Math.abs(m) >= 10) { m /= 10; e++; }
    if (Math.abs(m) < 1) { m *= 10; e--; }
    if (e < SMALL_EXP) return new Big(m * 10 ** e, 0, 0);
    return new Big(NaN, m, e);
  }

  get isSmall(): boolean { return !Number.isNaN(this.n); }
  get sign(): number { return this.isSmall ? Math.sign(this.n) : Math.sign(this.m); }
  get isZero(): boolean { return this.isSmall && this.n === 0; }

  /** 仮数・指数 (小さいときも計算する) */
  private me(): [number, number] {
    if (!this.isSmall) return [this.m, this.e];
    if (this.n === 0) return [0, 0];
    const e = Math.floor(Math.log10(Math.abs(this.n)));
    return [this.n / 10 ** e, e];
  }

  /** log10(|x|)。0 なら -Infinity */
  log10(): number {
    if (this.isSmall) return this.n === 0 ? -Infinity : Math.log10(Math.abs(this.n));
    return Math.log10(Math.abs(this.m)) + this.e;
  }

  /** number に戻す (大きすぎれば Infinity)。表示や比率計算用 */
  toNumber(): number {
    return this.isSmall ? this.n : this.m * 10 ** Math.min(this.e, 400);
  }

  add(o: BigLike): Big {
    const b = Big.of(o);
    if (this.isSmall && b.isSmall) {
      const r = this.n + b.n;
      if (Math.abs(r) < SMALL_LIMIT) return new Big(r, 0, 0);
    }
    if (b.isZero) return this;
    if (this.isZero) return b;
    const [m1, e1] = this.me();
    const [m2, e2] = b.me();
    if (e1 - e2 > 17) return this;
    if (e2 - e1 > 17) return b;
    return e1 >= e2 ? Big.fromME(m1 + m2 * 10 ** (e2 - e1), e1) : Big.fromME(m2 + m1 * 10 ** (e1 - e2), e2);
  }

  sub(o: BigLike): Big {
    return this.add(Big.of(o).neg());
  }

  neg(): Big {
    return this.isSmall ? new Big(-this.n, 0, 0) : new Big(NaN, -this.m, this.e);
  }

  mul(o: BigLike): Big {
    const b = Big.of(o);
    if (this.isSmall && b.isSmall) {
      const r = this.n * b.n;
      if (Math.abs(r) < SMALL_LIMIT) return new Big(r, 0, 0);
    }
    if (this.isZero || b.isZero) return Big.ZERO;
    const [m1, e1] = this.me();
    const [m2, e2] = b.me();
    return Big.fromME(m1 * m2, e1 + e2);
  }

  /** this ÷ o を number で (比率用。大きすぎれば Infinity、0 除算は Infinity) */
  ratio(o: BigLike): number {
    const b = Big.of(o);
    if (b.isZero) return this.isZero ? 0 : Infinity;
    if (this.isSmall && b.isSmall) return this.n / b.n;
    const [m1, e1] = this.me();
    const [m2, e2] = b.me();
    const d = e1 - e2;
    if (d > 400) return Infinity * Math.sign(m1 / m2);
    if (d < -400) return 0;
    return (m1 / m2) * 10 ** d;
  }

  floor(): Big {
    if (this.isSmall) return new Big(Math.floor(this.n), 0, 0);
    return this; // 1e300 以上は小数部が表現できないので既に整数
  }

  cmp(o: BigLike): -1 | 0 | 1 {
    const b = Big.of(o);
    if (this.isSmall && b.isSmall) return this.n < b.n ? -1 : this.n > b.n ? 1 : 0;
    const s1 = this.sign, s2 = b.sign;
    if (s1 !== s2) return s1 < s2 ? -1 : 1;
    if (s1 === 0) return 0;
    const [m1, e1] = this.me();
    const [m2, e2] = b.me();
    if (e1 !== e2) return (e1 < e2 ? -1 : 1) * s1 as -1 | 1;
    return m1 < m2 ? -1 : m1 > m2 ? 1 : 0;
  }

  gt(o: BigLike) { return this.cmp(o) > 0; }
  gte(o: BigLike) { return this.cmp(o) >= 0; }
  lt(o: BigLike) { return this.cmp(o) < 0; }
  lte(o: BigLike) { return this.cmp(o) <= 0; }
  eq(o: BigLike) { return this.cmp(o) === 0; }

  static max(a: BigLike, b: BigLike): Big { return Big.of(a).gte(b) ? Big.of(a) : Big.of(b); }
  static min(a: BigLike, b: BigLike): Big { return Big.of(a).lte(b) ? Big.of(a) : Big.of(b); }

  /** セーブ用: 小さければ number、大きければ "m:e" 文字列 */
  toJSON(): number | string {
    return this.isSmall ? this.n : `${this.m}:${this.e}`;
  }

  /** セーブから復元 (古いセーブの number もそのまま読める) */
  static parse(v: unknown): Big {
    if (v instanceof Big) return v;
    if (typeof v === 'number') return Big.of(v);
    if (typeof v === 'string') {
      const [m, e] = v.split(':').map(Number);
      if (Number.isFinite(m) && Number.isFinite(e)) return Big.fromME(m, e);
    }
    return Big.ZERO;
  }

  /**
   * `a < b` や `a + 1` のような演算子の誤用は文字列比較になって静かに壊れるので、例外にして気づけるようにする。
   * テンプレート文字列 (`${x}`) は toString が使われるので OK
   */
  [Symbol.toPrimitive](hint: string): string {
    if (hint === 'string') return this.toString();
    throw new TypeError('Big: 演算子ではなく add / gt などのメソッドを使ってください');
  }

  toString(): string {
    if (this.isSmall) return String(this.n);
    return `${this.m.toFixed(3)}e${this.e}`;
  }
}

/** 掛け金・コイン量の補間 (カウントアップ演出用)。大きな数は桁数 (log) で補間する */
export function lerpBig(from: Big, to: Big, t: number): Big {
  if (t >= 1) return to;
  if (from.isSmall && to.isSmall && Math.abs(to.toNumber()) < 1e15 && Math.abs(from.toNumber()) < 1e15) {
    const a = from.toNumber(), b = to.toNumber();
    return Big.of(a + (b - a) * t);
  }
  if (from.sign <= 0 || to.sign <= 0) return t < 0.5 ? from : to;
  const la = from.log10(), lb = to.log10();
  return Big.fromLog10(la + (lb - la) * t);
}
