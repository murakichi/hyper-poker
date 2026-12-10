import { describe, expect, it } from 'vitest';
import type { Card, Suit } from './cards';
import { evaluateHand, nearMiss } from './hands';
import { fmt } from '../format';

let i = 0;
const c = (s: string): Card => {
  const suit = s.slice(-1) as Suit;
  const r = s.slice(0, -1);
  const rank = ({ A: 14, K: 13, Q: 12, J: 11 } as Record<string, number>)[r] ?? Number(r);
  return { id: `${s}${i++}`, rank, suit };
};
const ev = (...cs: string[]) => evaluateHand(cs.map(c));

describe('evaluateHand', () => {
  it('high card scores only top card', () => {
    const r = ev('2S', '9H', 'KD');
    expect(r.type).toBe('HIGH_CARD');
    expect(r.scoring.map((x) => x.rank)).toEqual([13]);
  });
  it('pair / two pair / three', () => {
    expect(ev('5S', '5H', 'KD').type).toBe('PAIR');
    expect(ev('5S', '5H', 'KD', 'KS', '2C').type).toBe('TWO_PAIR');
    expect(ev('5S', '5H', 'KD', 'KS', '2C').scoring).toHaveLength(4);
    expect(ev('5S', '5H', '5D').type).toBe('THREE');
  });
  it('straights incl. wheel, flush, full house, four', () => {
    expect(ev('2S', '3H', '4D', '5S', '6C').type).toBe('STRAIGHT');
    expect(ev('AS', '2H', '3D', '4S', '5C').type).toBe('STRAIGHT');
    expect(ev('QS', 'KH', 'AD', '2S', '3C').type).toBe('HIGH_CARD');
    expect(ev('2H', '9H', '4H', 'JH', 'KH').type).toBe('FLUSH');
    expect(ev('9S', '9H', '9D', '4S', '4C').type).toBe('FULL_HOUSE');
    expect(ev('9S', '9H', '9D', '9C', '4C').type).toBe('FOUR');
  });
  it('straight flush and royal', () => {
    expect(ev('5D', '6D', '7D', '8D', '9D').type).toBe('STRAIGHT_FLUSH');
    expect(ev('10S', 'JS', 'QS', 'KS', 'AS').type).toBe('ROYAL_FLUSH');
  });
  it('4 cards never make straight/flush', () => {
    expect(ev('2H', '3H', '4H', '5H').type).toBe('HIGH_CARD');
  });
});

describe('nearMiss', () => {
  it('detects 4-flush and 4-straight', () => {
    expect(nearMiss(['2H', '9H', '4H', 'JH', 'KS'].map(c))).toBe('あと1枚でフラッシュ!');
    expect(nearMiss(['5S', '6H', '7D', '9S', 'KC'].map(c))).toBe('あと1枚でストレート!');
    expect(nearMiss(['2S', '6H', '9D', 'JS', 'KC'].map(c))).toBeNull();
  });
});

describe('fmt', () => {
  it('uses Japanese large-number units', () => {
    expect(fmt(1234)).toBe('1,234');
    expect(fmt(12345)).toBe('1.23万');
    expect(fmt(1e8)).toBe('1.00億');
    expect(fmt(99999999)).toBe('9999万');
    expect(fmt(3.5e12)).toBe('3.50兆');
  });
});
