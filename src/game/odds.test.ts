import { describe, expect, it } from 'vitest';
import { Game } from './game';
import { bestDiscard, oddsFor } from './odds';

const hand = (spec: [number, 'S' | 'H' | 'D' | 'C'][]) => spec.map(([rank, suit], i) => ({ id: `h${i}`, rank, suit }));

function setup(h: ReturnType<typeof hand>) {
  const g = new Game(5);
  g.startStage();
  g.deal(10);
  const dealt = g.hand;
  g.hand = h as never;
  const ids = new Set(h.map((c) => `${c.rank}${c.suit}`));
  g.deck = g.deck.concat(dealt).filter((c) => !ids.has(`${c.rank}${c.suit}`)) as never;
  return g;
}

describe('odds', () => {
  it('four to a flush: drawing one card makes a flush 9/47 of the time', () => {
    const g = setup(hand([[2, 'H'], [6, 'H'], [9, 'H'], [12, 'H'], [4, 'S']]));
    const o = oddsFor(g, ['h4']);
    expect(o.exact).toBe(true);
    expect(o.prob.FLUSH).toBeCloseTo(9 / 47, 5);
    const total = Object.values(o.prob).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 6);
  });
  it('standing pat on a made hand is certain', () => {
    const g = setup(hand([[5, 'H'], [5, 'S'], [5, 'D'], [9, 'C'], [9, 'H']]));
    const o = oddsFor(g, []);
    expect(o.prob.FULL_HOUSE).toBe(1);
    expect(o.ev).toBeGreaterThanOrEqual(10);
  });
  it('does not change item state or the game rng', () => {
    const g = setup(hand([[2, 'H'], [6, 'S'], [9, 'D'], [12, 'C'], [4, 'S']]));
    g.items = [{ uid: 1, defId: 'perpetual', data: { n: 3 } }];
    const rng = g.rng.state;
    oddsFor(g, ['h0', 'h1', 'h2']);
    expect(g.items[0].data.n).toBe(3);
    expect(g.rng.state).toBe(rng);
  });
  it('best discard keeps a made full house', () => {
    const g = setup(hand([[5, 'H'], [5, 'S'], [5, 'D'], [9, 'C'], [9, 'H']]));
    expect(bestDiscard(g).discard).toEqual([]);
  });
});

describe('item effects view', () => {
  it('shows suit deal rates and item-boosted payouts per hand', async () => {
    const { handProfiles, suitRates } = await import('./odds');
    const g = new Game(9);
    g.startStage();
    g.suitBonus.H = 0.25;
    g.items = [{ uid: 1, defId: 'pairPro', data: {} }, { uid: 2, defId: 'straightCrown', data: {} }];
    const r = suitRates(g);
    expect(r.H).toBeCloseTo(0.5, 6);
    expect(r.S + r.H + r.D + r.C).toBeCloseTo(1, 6);
    const t0 = performance.now();
    const prof = Object.fromEntries(handProfiles(g).map((p) => [p.type, p]));
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(prof.PAIR.avg).toBeCloseTo(2, 6); // ×1 + ペア職人 +1
    expect(prof.STRAIGHT.avg).toBeCloseTo(10, 6); // ×5 × ストレートの冠 ×2
    expect(prof.PAIR.items.get(1)).toBe(1);
    expect(prof.HIGH_CARD.avg).toBe(0);
    expect(prof.FLUSH.dealt).toBeGreaterThan(0.004); // 通常 0.2% → ♥ が出やすいので増える
  });
});
