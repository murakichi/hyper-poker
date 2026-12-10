import { Big, type BigLike } from './game/big';

/** 日本語の大数単位。指数関数的に増えるコインを「億」「兆」「京」…で表示してインフレ感を出す */
const UNITS = ['', '万', '億', '兆', '京', '垓', '𥝱', '穣', '溝', '澗', '正', '載', '極', '恒河沙', '阿僧祇', '那由他', '不可思議', '無量大数'];

export function fmt(x: BigLike | string): string {
  if (typeof x === 'string') x = Big.parse(x);
  if (x instanceof Big) {
    if (x.isSmall) return fmt(x.toNumber());
    if (x.sign < 0) return '-' + fmt(x.neg());
    return fmtLog(x.log10());
  }
  let n = x;
  if (!Number.isFinite(n)) return '∞';
  n = Math.floor(n);
  if (n < 0) return '-' + fmt(-n);
  if (n < 10000) return n.toLocaleString('en-US');
  let unit = Math.floor(Math.log10(n) / 4);
  if (unit >= UNITS.length) return n.toExponential(2).replace('e+', 'e');
  let v = n / Math.pow(10000, unit);
  if (v >= 10000) { v /= 10000; unit++; }
  if (unit >= UNITS.length) return n.toExponential(2).replace('e+', 'e');
  const s = v >= 1000 ? Math.floor(v).toString() : v >= 100 ? (Math.floor(v * 10) / 10).toFixed(1) : (Math.floor(v * 100) / 100).toFixed(2);
  return s + UNITS[unit];
}

/** 10^l を表示 (無量大数 = 10^68 を超えたら 1.23e456 形式。e も巨大なら 1.23e4.56万 のように e も単位付き) */
function fmtLog(l: number): string {
  const unit = Math.floor(l / 4);
  if (unit < UNITS.length) {
    const v = 10 ** (l - unit * 4);
    const s = v >= 1000 ? Math.floor(v).toString() : v >= 100 ? (Math.floor(v * 10) / 10).toFixed(1) : (Math.floor(v * 100) / 100).toFixed(2);
    return s + UNITS[unit];
  }
  const e = Math.floor(l);
  const m = Math.floor(10 ** (l - e) * 100 + 1e-6) / 100;
  return `${m.toFixed(2)}e${e < 1e6 ? e : fmt(e)}`;
}

export function fmtMult(n: number): string {
  if (n >= 10000) return fmt(n);
  return Number.isInteger(n) ? String(n) : n.toFixed(n < 10 ? 2 : 1).replace(/\.?0+$/, '');
}
