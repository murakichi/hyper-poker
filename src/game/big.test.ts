import { describe, expect, it } from 'vitest';
import { Big, lerpBig } from './big';

describe('Big', () => {
  it('is exact for ordinary integers', () => {
    const a = Big.of(123456789);
    expect(a.sub(25).toNumber()).toBe(123456764);
    expect(a.mul(3).toNumber()).toBe(370370367);
    expect(Big.of(100).mul(0.15).floor().toNumber()).toBe(15);
    expect(Big.of(75).floor().toNumber()).toBe(75);
  });
  it('goes past 1e308 without Infinity or NaN', () => {
    let x = Big.of(1e200);
    x = x.mul(1e200); // 1e400
    expect(x.isSmall).toBe(false);
    expect(x.log10()).toBeCloseTo(400, 9);
    const y = x.mul(x).mul(x); // 1e1200
    expect(y.log10()).toBeCloseTo(1200, 9);
    expect(y.sub(y).isZero).toBe(true);
    expect(y.add(1).eq(y)).toBe(true);
    expect(y.gt(x)).toBe(true);
    expect(x.lt(y)).toBe(true);
    expect(y.ratio(x)).toBe(Infinity);
    expect(x.ratio(x)).toBeCloseTo(1, 12);
    expect(Big.fromLog10(500).mul(2).ratio(Big.fromLog10(500))).toBeCloseTo(2, 9);
  });
  it('comes back to small numbers when it shrinks', () => {
    const big = Big.fromLog10(400);
    const back = big.mul(1e-200).mul(1e-150);
    expect(back.isSmall).toBe(true);
    expect(back.toNumber()).toBeCloseTo(1e50, -38);
  });
  it('round-trips through save data', () => {
    const v = Big.fromLog10(12345.678);
    const r = Big.parse(JSON.parse(JSON.stringify({ v })).v);
    expect(r.log10()).toBeCloseTo(12345.678, 6);
    expect(Big.parse(42).toNumber()).toBe(42);
    expect(Big.parse('junk').isZero).toBe(true);
  });
  it('compares mixed sizes and signs', () => {
    expect(Big.of(-5).lt(Big.fromLog10(400))).toBe(true);
    expect(Big.fromLog10(400).neg().lt(-5)).toBe(true);
    expect(Big.fromLog10(401).cmp(Big.fromLog10(400))).toBe(1);
    expect(Big.max(3, Big.fromLog10(350)).log10()).toBeCloseTo(350, 9);
  });
  it('interpolates huge values on a log scale', () => {
    const mid = lerpBig(Big.fromLog10(400), Big.fromLog10(600), 0.5);
    expect(mid.log10()).toBeCloseTo(500, 6);
    expect(lerpBig(Big.of(0), Big.of(100), 0.25).toNumber()).toBe(25);
  });
});
