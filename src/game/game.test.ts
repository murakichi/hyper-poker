import { computeScore } from './scoring';
import { describe, expect, it } from 'vitest';
import { Game } from './game';
import { Big } from './big';
import { CONFIG, slotsAt } from './config';
import { getItemDef, sellValueOf } from './items';

describe('five card draw flow', () => {
  it('deal takes the bet, draw keeps held cards in place, settle pays and gives a ticket', () => {
    const g = new Game(1);
    g.startStage();
    const start = g.coins.toNumber();
    const hand = g.deal(30);
    expect(g.coins.toNumber()).toBe(start - 30);
    expect(hand).toHaveLength(5);
    const held = [hand[0].id, hand[2].id];
    const replaced = g.draw(held);
    expect(replaced.map((r) => r.index)).toEqual([1, 3, 4]);
    expect(g.hand[0].id).toBe(hand[0].id);
    expect(g.hand[2].id).toBe(hand[2].id);
    const { result, tickets } = g.settle();
    expect(g.coins.toNumber()).toBe(start - 30 + result.total.toNumber());
    expect(tickets).toBe(CONFIG.ticketsPerGame);
    expect(g.gamesLeft).toBe(CONFIG.gamesPerStage - 1);
  });

  it('cannot bet more than owned', () => {
    const g = new Game(2);
    g.startStage();
    expect(g.canDeal(g.coins.add(1))).toBe(false);
    expect(g.canDeal(g.coins)).toBe(true);
  });

  it('game over when games run out or bankrupt below quota', () => {
    const g = new Game(3);
    g.startStage();
    g.gamesLeft = 0;
    expect(g.isOver).toBe(true);
    const h = new Game(4);
    h.startStage();
    h.coins = Big.ZERO;
    expect(h.isOver).toBe(true);
  });

  it('clear gives tickets for clear and unused games', () => {
    const g = new Game(5);
    g.startStage();
    g.gamesLeft = 2;
    g.coins = g.quota;
    const r = g.advanceClearedStages();
    expect(r.stages).toBe(1);
    expect(g.tickets).toBe(CONFIG.ticketsPerClear + 2 * CONFIG.ticketsPerUnusedGame);
  });
});

describe('shop and slots', () => {
  it('buys with tickets and replaces when full with half refund', () => {
    const g = new Game(6);
    g.startStage();
    for (let i = 0; i < g.itemSlots; i++) g.acquire(getItemDef('lucky7'));
    g.tickets = 100;
    g.shop = [getItemDef('goldenX'), null, null];
    expect(() => g.buy(0)).toThrow();
    const first = g.items[0].uid;
    const { refund } = g.buy(0, first);
    expect(refund).toBe(Math.floor(CONFIG.prices.common / 2));
    expect(g.tickets).toBe(100 - CONFIG.prices.rare + refund);
    expect(g.items.at(-1)!.defId).toBe('goldenX');
    expect(g.shop[0]).toBeNull();
  });

  it('slots grow at stage 10 and 20', () => {
    expect(slotsAt(1)).toBe(5);
    expect(slotsAt(9)).toBe(5);
    expect(slotsAt(10)).toBe(6);
    expect(slotsAt(20)).toBe(7);
  });
});

describe('consumables and save', () => {
  it('hand payout x1.1 and suit x1.05 consumables apply on purchase', () => {
    const g = new Game(7);
    g.startStage();
    g.tickets = 50;
    g.shopConsumables = [getItemDef('boost_PAIR'), getItemDef('suit_H'), null];
    g.buyConsumable(0);
    g.buyConsumable(1);
    expect(g.payFor('PAIR')).toBeCloseTo(1.1);
    expect(g.suitMul.H).toBeCloseTo(1.05);
    expect(g.items).toHaveLength(0);
    expect(g.shopConsumables[0]).toBeNull();
  });

  it('round-trips through JSON including RNG state', () => {
    const g = new Game(8);
    g.startStage();
    g.deal(20);
    g.handMul.FLUSH = 1.21;
    const copy = Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    expect(copy.hand).toEqual(g.hand);
    expect(copy.coins.eq(g.coins)).toBe(true);
    expect(copy.payFor('FLUSH')).toBeCloseTo(g.payFor('FLUSH'));
    // 同じ乱数状態 → 同じドロー結果 (リロードで引き直しはできない)
    expect(copy.draw([]).map((r) => r.card.id)).toEqual(g.draw([]).map((r) => r.card.id));
  });
});

describe('deal-rate and next-game consumables', () => {
  it('suit magnet raises that suit\'s deal rate', () => {
    const count = (bonus: number) => {
      let hearts = 0;
      for (let seed = 1; seed <= 400; seed++) {
        const g = new Game(seed);
        g.startStage();
        g.suitBonus.H = bonus;
        g.deal(1);
        hearts += g.hand.filter((c) => c.suit === 'H').length;
      }
      return hearts / 2000;
    };
    expect(count(0)).toBeGreaterThan(0.2);
    expect(count(0)).toBeLessThan(0.3);
    expect(count(0.05)).toBeGreaterThan(0.28);
    expect(count(0.25)).toBeGreaterThan(0.46);
  });

  it('double-up applies to the next game only', () => {
    const g = new Game(9);
    g.startStage();
    g.nextPayMul = 2;
    g.deal(10);
    g.settle();
    expect(g.nextPayMul).toBe(1);
  });
});

describe('selling', () => {
  it('sells for half price (min 1) only outside a game', () => {
    const g = new Game(10);
    g.startStage();
    const rare = g.acquire(getItemDef('goldenX'));
    const common = g.acquire(getItemDef('lucky7'));
    expect(g.sell(rare.uid)).toBe(Math.floor(CONFIG.prices.rare / 2));
    expect(g.items.map((i) => i.uid)).toEqual([common.uid]);
    g.deal(1);
    expect(g.sell(common.uid)).toBe(0);
    expect(g.items).toHaveLength(1);
  });
});

describe('item boosts on one pair, fever only from two pair', () => {
  const C = (id: string, rank: number, suit: 'S' | 'H' | 'D' | 'C') => ({ id, rank, suit });
  const setup = () => {
    const g = new Game(3);
    g.startStage();
    g.items = [{ uid: 1, defId: 'goldenX', data: {} } as never, { uid: 2, defId: 'pairPro', data: {} } as never];
    g.streak = 5;
    g.nextPayMul = 2;
    g.suitMul.H = 2;
    g.handMul.PAIR = 3;
    return g;
  };
  it('one pair gets item boosts but no fever, and continues the streak', () => {
    const g = setup();
    const r = computeScore(g, [C('a', 5, 'H'), C('b', 5, 'S'), C('c', 9, 'D'), C('d', 12, 'C'), C('e', 2, 'H')] as never, 100);
    // 1×3 (handMul) ×2 (♥強化) ×1.5 (goldenX) +1 (pairPro) ×2 (次ゲーム) = 20 → 2000
    expect(r.total.toNumber()).toBe(2000);
    expect(r.fever).toBe(1);
    expect(r.newStreak).toBe(6);
  });
  it('two pair receives items, buffs and fever', () => {
    const g = setup();
    const r = computeScore(g, [C('a', 5, 'H'), C('b', 5, 'S'), C('c', 9, 'D'), C('d', 9, 'C'), C('e', 2, 'H')] as never, 100);
    expect(r.total.toNumber()).toBeGreaterThan(200 * 2);
    expect(r.fever).toBeGreaterThan(1);
  });
  it('insurance still refunds a no-pair loss', () => {
    const g = new Game(3);
    g.startStage();
    g.items = [{ uid: 1, defId: 'insurance', data: {} } as never];
    const r = computeScore(g, [C('a', 5, 'H'), C('b', 7, 'S'), C('c', 9, 'D'), C('d', 12, 'C'), C('e', 2, 'H')] as never, 100);
    expect(r.total.toNumber()).toBe(40);
  });
});

const NO_PAIR = () =>
  [
    { id: 'n1', rank: 2, suit: 'H' }, { id: 'n2', rank: 5, suit: 'S' }, { id: 'n3', rank: 9, suit: 'D' },
    { id: 'n4', rank: 12, suit: 'C' }, { id: 'n5', rank: 13, suit: 'H' },
  ] as never;

describe('raise during card selection', () => {
  it('can raise up to 2x the deal bet and back down to it, never below', () => {
    const g = new Game(11);
    g.startStage();
    g.deal(20);
    g.hand = NO_PAIR();
    expect(g.coins.toNumber()).toBe(80);
    expect(g.setRaise(30).toNumber()).toBe(10);
    expect(g.bet.toNumber()).toBe(30);
    expect(g.coins.toNumber()).toBe(70);
    expect(g.payBase.toNumber()).toBe(28); // 20 + 10×0.8
    g.setRaise(1000);
    expect(g.bet.toNumber()).toBe(40); // DEAL 時の2倍まで
    expect(g.coins.toNumber()).toBe(60);
    g.setRaise(5);
    expect(g.bet.toNumber()).toBe(20);
    expect(g.coins.toNumber()).toBe(80);
    const back = Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    expect(back.dealBet.toNumber()).toBe(20);
  });
});

describe('raise fee', () => {
  it('raised part pays at 80%', () => {
    const g = new Game(11);
    g.startStage();
    g.deal(50);
    g.hand = NO_PAIR();
    g.setRaise(100);
    g.hand = [
      { id: 'a', rank: 5, suit: 'H' }, { id: 'b', rank: 5, suit: 'S' }, { id: 'c', rank: 9, suit: 'D' },
      { id: 'd', rank: 9, suit: 'C' }, { id: 'e', rank: 2, suit: 'H' },
    ] as never;
    const { result } = g.settle();
    expect(result.bet.toNumber()).toBe(100);
    expect(result.base.toNumber()).toBe(90);
    expect(result.total.toNumber()).toBe(Math.floor(90 * 2 * result.fever));
  });
});

describe('raise only on no pair', () => {
  it('refuses to raise when the hand already has a pair or no draws remain', () => {
    const g = new Game(11);
    g.startStage();
    g.deal(20);
    g.hand = [
      { id: 'a', rank: 5, suit: 'H' }, { id: 'b', rank: 5, suit: 'S' }, { id: 'c', rank: 9, suit: 'D' },
      { id: 'd', rank: 12, suit: 'C' }, { id: 'e', rank: 2, suit: 'H' },
    ] as never;
    expect(g.canRaise()).toBe(false);
    expect(g.setRaise(40).toNumber()).toBe(0);
    expect(g.bet.toNumber()).toBe(20);
    g.hand = NO_PAIR();
    expect(g.canRaise()).toBe(true);
    g.drawsLeft = 0;
    expect(g.canRaise()).toBe(false);
  });
});

describe('hold-only effects when items leave', () => {
  it('extra game item adds a game when bought mid-stage and removes it when sold', () => {
    const g = new Game(21);
    g.startStage();
    const base = g.gamesLeft;
    g.tickets = 99;
    const inst = g.acquire(getItemDef('extraGame'));
    expect(g.gamesLeft).toBe(base + 1);
    g.gamesLeft = 3;
    g.sell(inst.uid);
    expect(g.gamesLeft).toBe(2);
    const again = g.acquire(getItemDef('extraGame'));
    g.gamesLeft = 1;
    g.sell(again.uid);
    expect(g.gamesLeft).toBe(1); // 最低1は残す
  });
  it('perpetual sells for more as it grows', () => {
    const g = new Game(21);
    g.startStage();
    const inst = g.acquire(getItemDef('perpetual'));
    const base = sellValueOf(getItemDef('perpetual'));
    inst.data.n = 7;
    const before = g.tickets;
    expect(g.sell(inst.uid)).toBe(base + 7);
    expect(g.tickets).toBe(before + base + 7);
  });
});

describe('insurance stacking', () => {
  it('stacks with diminishing returns and never refunds the full bet', () => {
    const lose = [
      { id: 'a', rank: 5, suit: 'H' }, { id: 'b', rank: 7, suit: 'S' }, { id: 'c', rank: 9, suit: 'D' },
      { id: 'd', rank: 12, suit: 'C' }, { id: 'e', rank: 2, suit: 'H' },
    ] as never;
    const g = new Game(3);
    g.startStage();
    const refunds: number[] = [];
    for (let n = 1; n <= 7; n++) {
      g.items = Array.from({ length: n }, (_, i) => ({ uid: i + 1, defId: 'insurance', data: {} }));
      refunds.push(computeScore(g, lose, 1000).total.toNumber());
    }
    expect(refunds.slice(0, 3)).toEqual([400, 640, 784]);
    expect(refunds[6]).toBe(Math.floor(1000 * (1 - 0.6 ** 7))); // 972
    expect(refunds.every((r) => r < 1000)).toBe(true);
    // 少額ベットでも全額は戻らない
    g.items = Array.from({ length: 20 }, (_, i) => ({ uid: i + 1, defId: 'insurance', data: {} }));
    expect(computeScore(g, lose, 1).total.toNumber()).toBe(0);
    expect(computeScore(g, lose, 1000).total.toNumber()).toBeLessThan(1000);
  });
});

describe('quota curve', () => {
  it('stage 1 is above the starting coins and quotas always grow', async () => {
    const { quotaFor, CONFIG } = await import('./config');
    expect(quotaFor(1).toNumber()).toBeGreaterThan(CONFIG.startCoins);
    for (let s = 1; s < 40; s++) expect(quotaFor(s + 1).gt(quotaFor(s))).toBe(true);
  });
});

describe('huge numbers', () => {
  it('a runaway build (♥100% + heartbeat + 6 perpetual) passes stage 100 without Infinity/NaN and the quota eventually catches up', () => {
    const g = new Game(7);
    g.suitBonus.H = 0.75; // ♥ が 100% 配られる
    g.items = [
      { uid: 1, defId: 'heartbeat', data: {} },
      ...Array.from({ length: 6 }, (_, i) => ({ uid: i + 2, defId: 'perpetual', data: {} })),
    ];
    g.nextUid = 10;
    g.startStage();
    let games = 0;
    while (!g.isOver && games < 10000) {
      g.deal(g.coins);
      g.settle();
      games++;
      expect(Number.isFinite(g.coins.log10())).toBe(true);
      if (g.advanceClearedStages().stages > 0) g.startStage(); // UI と同じく、クリアしたら次のステージへ
    }
    expect(g.stage).toBeGreaterThan(100);
    expect(g.coins.isSmall).toBe(false); // 1e300 超え
    expect(g.isOver).toBe(true); // ノルマが最後には追いつく
    // セーブ → ロードしても巨大な数が保たれる
    const back = Game.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    expect(back.coins.eq(g.coins)).toBe(true);
    expect(back.stats.bestHandScore.eq(g.stats.bestHandScore)).toBe(true);
    // seed 7 ではステージ1650 / 4919ゲーム目、ノルマにあと 0.02% 届かず終わる
  });

  it('rescues an old save whose coins overflowed to Infinity (stored as null)', () => {
    const g = new Game(8);
    g.startStage();
    g.stage = 120;
    const raw = JSON.parse(JSON.stringify({ ...g.toJSON(), coins: Infinity, bet: NaN }));
    expect(raw.coins).toBeNull();
    const back = Game.fromJSON(raw);
    expect(back.coins.eq(back.prevQuota)).toBe(true);
    expect(back.coins.isSmall).toBe(false);
    expect(back.isOver).toBe(false);
  });
});
