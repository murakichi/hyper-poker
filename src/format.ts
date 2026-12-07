/** 日本語の大数単位。指数関数的に増えるコインを「億」「兆」「京」…で表示してインフレ感を出す */
const UNITS = ['', '万', '億', '兆', '京', '垓', '𥝱', '穣', '溝', '澗', '正', '載', '極', '恒河沙', '阿僧祇', '那由他', '不可思議', '無量大数'];

export function fmt(n: number): string {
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

export function fmtMult(n: number): string {
  if (n >= 10000) return fmt(n);
  return Number.isInteger(n) ? String(n) : n.toFixed(n < 10 ? 2 : 1).replace(/\.?0+$/, '');
}
