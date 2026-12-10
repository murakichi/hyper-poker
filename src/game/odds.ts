import { createDeck, SUITS, type Card, type Suit } from './cards';
import type { Game } from './game';
import { evaluateHand, HAND_TYPES, type HandType } from './hands';
import { Rng } from './rng';
import { computeScore } from './scoring';

/**
 * 交換の確率計算。
 * 「選んだカードを交換したら、どの役がどれくらいの確率で出来て、平均で掛け金の何倍が戻るか」を求める。
 * 倍率はアイテム・強化・FEVER・ブースト込み (実際の computeScore で採点)。
 * 山札の並びは使わない (= プレイヤーが知り得ない情報は使わない)。見えていないカードの集合だけを使う。
 */
export interface Odds {
  /** 交換する枚数 */
  k: number;
  /** 役ごとの確率 (0..1) */
  prob: Record<HandType, number>;
  /** 役ごとの平均払い戻し倍率 (その役が出来たときの 払い戻し ÷ 掛け金) */
  payout: Record<HandType, number>;
  /** 期待値: 平均払い戻し ÷ 掛け金。1 を超えれば得 */
  ev: number;
  /** 正確な全列挙か (false ならモンテカルロ近似) */
  exact: boolean;
  samples: number;
}

const PROBE_BET = 1000;

/** 採点用の影武者: アイテムの成長データ (無限機関など) を書き換えても本体に影響しないよう複製する */
function scorer(game: Game) {
  const shadow = Object.create(game) as Game;
  return (cards: Card[]): number => {
    shadow.items = game.items.map((i) => ({ ...i, data: { ...i.data } }));
    return computeScore(shadow, cards, PROBE_BET).total.ratio(PROBE_BET);
  };
}

function comb(n: number, k: number): number {
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

function* combos<T>(arr: T[], k: number, start = 0, acc: T[] = []): Generator<T[]> {
  if (acc.length === k) {
    yield acc;
    return;
  }
  for (let i = start; i <= arr.length - (k - acc.length); i++) {
    acc.push(arr[i]);
    yield* combos(arr, k, i + 1, acc);
    acc.pop();
  }
}

/** スート強化 (🧲) 込みで1枚引く。Game.drawOne と同じ確率 (山札はシャッフル済みなので同スート内は一様) */
function drawWeighted(pool: Card[], bonus: Record<string, number>, rng: Rng): Card {
  const avail = SUITS.filter((s) => pool.some((c) => c.suit === s));
  const total = SUITS.reduce((a, s) => a + bonus[s], 0);
  const w = avail.map((s) => Math.max(0, 0.25 + bonus[s] - (total - bonus[s]) / 3));
  let r = rng.next() * w.reduce((a, b) => a + b, 0);
  let suit = avail[avail.length - 1];
  for (let i = 0; i < avail.length; i++) {
    r -= w[i];
    if (r < 0) { suit = avail[i]; break; }
  }
  const same = pool.filter((c) => c.suit === suit);
  const card = same[rng.int(same.length)];
  pool.splice(pool.indexOf(card), 1);
  return card;
}

export function oddsFor(game: Game, discardIds: Iterable<string>, opts: { exactLimit?: number; samples?: number } = {}): Odds {
  const exactLimit = opts.exactLimit ?? 20000;
  const samples = opts.samples ?? 6000;
  const discard = new Set(discardIds);
  const kept = game.hand.filter((c) => !discard.has(c.id));
  const k = game.hand.length - kept.length;
  const unseen = game.deck;
  const score = scorer(game);
  const count = Object.fromEntries(HAND_TYPES.map((t) => [t, 0])) as Record<HandType, number>;
  const paySum = Object.fromEntries(HAND_TYPES.map((t) => [t, 0])) as Record<HandType, number>;
  let n = 0;
  const add = (cards: Card[]) => {
    const t = evaluateHand(cards).type;
    const p = score(cards);
    count[t]++;
    paySum[t] += p;
    n++;
  };

  const hasBonus = SUITS.some((s) => game.suitBonus[s] > 0);
  const exact = k === 0 || (!hasBonus && comb(unseen.length, k) <= exactLimit);
  if (k === 0) add(kept);
  else if (exact) for (const drawn of combos(unseen, k)) add([...kept, ...drawn]);
  else {
    // 表示が毎回ぶれないよう、手札から決まるシードで近似
    const rng = new Rng(hashCards(game.hand) ^ (k * 2654435761));
    for (let i = 0; i < samples; i++) {
      const pool = unseen.slice();
      const drawn = Array.from({ length: k }, () => (hasBonus ? drawWeighted(pool, game.suitBonus, rng) : pool.splice(rng.int(pool.length), 1)[0]));
      add([...kept, ...drawn]);
    }
  }

  const prob = {} as Record<HandType, number>;
  const payout = {} as Record<HandType, number>;
  let ev = 0;
  for (const t of HAND_TYPES) {
    prob[t] = count[t] / n;
    payout[t] = count[t] ? paySum[t] / count[t] : 0;
    ev += paySum[t] / n;
  }
  return { k, prob, payout, ev, exact, samples: n };
}

/** 32 通りの交換パターンから期待値が最大のものを探す (同点なら交換枚数が少ない方) */
export function bestDiscard(game: Game): { discard: string[]; ev: number } {
  const ids = game.hand.map((c) => c.id);
  let best = { discard: [] as string[], ev: -1 };
  for (let mask = 0; mask < 1 << ids.length; mask++) {
    const discard = ids.filter((_, i) => mask & (1 << i));
    const o = oddsFor(game, discard, { exactLimit: 1200, samples: 700 });
    if (o.ev > best.ev + 1e-9 || (Math.abs(o.ev - best.ev) < 1e-9 && discard.length < best.discard.length)) best = { discard, ev: o.ev };
  }
  // 表示と数字がずれないよう、選ばれたパターンだけ通常の精度で計算し直す
  return { discard: best.discard, ev: oddsFor(game, best.discard).ev };
}

function hashCards(cards: Card[]): number {
  let h = 2166136261;
  for (const c of cards) for (const ch of c.id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

// ============================================================
// アイテム効果の一覧: 何が出やすく、どの役の払い戻しが高いか
// ============================================================

/** スートごとの「配られる確率」(🧲 磁石の効果込み、山札が満タンのとき) */
export function suitRates(game: Game): Record<Suit, number> {
  const total = SUITS.reduce((a, s) => a + game.suitBonus[s], 0);
  const w = SUITS.map((s) => Math.max(0, 0.25 + game.suitBonus[s] - (total - game.suitBonus[s]) / 3));
  const sum = w.reduce((a, b) => a + b, 0);
  return Object.fromEntries(SUITS.map((s, i) => [s, w[i] / sum])) as Record<Suit, number>;
}

export interface HandProfile {
  type: HandType;
  /** 配られた5枚 (交換前) がこの役である確率。🧲 込み */
  dealt: number;
  /** 基本配当 × 即時消費の強化 */
  pay: number;
  /** ストックアイテム・スート強化込みの平均払い戻し倍率 (FEVER・次ゲーム×2 は含めない) */
  avg: number;
  min: number;
  max: number;
  /** この役で効いたアイテム: uid → 効いた割合 (0..1) */
  items: Map<number, number>;
}

const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

/** 指定した役のランダムな5枚を作る (検算して違えば作り直し) */
function randomHandOf(type: HandType, rng: Rng): Card[] {
  const suit = () => SUITS[rng.int(4)];
  const pickRanks = (n: number, exclude: number[]) => rng.shuffle(RANKS.filter((r) => !exclude.includes(r))).slice(0, n);
  const twoSuits = () => rng.shuffle([...SUITS]).slice(0, 2);
  const threeSuits = () => rng.shuffle([...SUITS]).slice(0, 3);
  let uid = 0;
  const c = (rank: number, s: Suit): Card => ({ id: `p${uid++}`, rank, suit: s });
  for (let attempt = 0; attempt < 200; attempt++) {
    uid = 0;
    let cards: Card[];
    switch (type) {
      case 'ROYAL_FLUSH': { const s = suit(); cards = [10, 11, 12, 13, 14].map((r) => c(r, s)); break; }
      case 'STRAIGHT_FLUSH': { const s = suit(); const lo = 2 + rng.int(8); cards = [0, 1, 2, 3, 4].map((d) => c(lo + d, s)); break; }
      case 'FOUR': { const [r, k] = pickRanks(2, []); cards = [...SUITS.map((s) => c(r, s)), c(k, suit())]; break; }
      case 'FULL_HOUSE': { const [r3, r2] = pickRanks(2, []); cards = [...threeSuits().map((s) => c(r3, s)), ...twoSuits().map((s) => c(r2, s))]; break; }
      case 'FLUSH': { const s = suit(); cards = pickRanks(5, []).map((r) => c(r, s)); break; }
      case 'STRAIGHT': { const lo = 2 + rng.int(9); cards = [0, 1, 2, 3, 4].map((d) => c(lo + d, suit())); break; }
      case 'THREE': { const [r, a, b] = pickRanks(3, []); cards = [...threeSuits().map((s) => c(r, s)), c(a, suit()), c(b, suit())]; break; }
      case 'TWO_PAIR': { const [p1, p2, k] = pickRanks(3, []); cards = [...twoSuits().map((s) => c(p1, s)), ...twoSuits().map((s) => c(p2, s)), c(k, suit())]; break; }
      case 'PAIR': { const [p, ...ks] = pickRanks(4, []); cards = [...twoSuits().map((s) => c(p, s)), ...ks.map((r) => c(r, suit()))]; break; }
      default: cards = pickRanks(5, []).map((r) => c(r, suit()));
    }
    if (evaluateHand(cards).type === type) return cards;
  }
  throw new Error(`could not build ${type}`);
}

export function handProfiles(game: Game, opts: { perType?: number; deals?: number } = {}): HandProfile[] {
  const perType = opts.perType ?? 240;
  const deals = opts.deals ?? 4000;
  const rng = new Rng(0x5eed1234);
  // FEVER と一回限りのブーストを外した影武者で採点する
  const shadow = Object.create(game) as Game;
  shadow.streak = -1; // 勝っても newStreak = 0 → FEVER ×1
  shadow.nextPayMul = 1;

  // 配られる役の確率 (🧲 の重み付きで5枚引く)
  const dealtCount = Object.fromEntries(HAND_TYPES.map((t) => [t, 0])) as Record<HandType, number>;
  const hasBonus = SUITS.some((s) => game.suitBonus[s] > 0);
  const deck = createDeck();
  for (let i = 0; i < deals; i++) {
    const pool = deck.slice();
    const hand = Array.from({ length: 5 }, () => (hasBonus ? drawWeighted(pool, game.suitBonus, rng) : pool.splice(rng.int(pool.length), 1)[0]));
    dealtCount[evaluateHand(hand).type]++;
  }

  return HAND_TYPES.slice().reverse().map((type) => {
    let sum = 0, min = Infinity, max = 0;
    const hits = new Map<number, number>();
    for (let i = 0; i < perType; i++) {
      shadow.items = game.items.map((it) => ({ ...it, data: { ...it.data } }));
      const r = computeScore(shadow, randomHandOf(type, rng), PROBE_BET);
      const x = r.total.ratio(PROBE_BET);
      sum += x;
      min = Math.min(min, x);
      max = Math.max(max, x);
      const used = new Set(r.steps.flatMap((s) => (s.src.kind === 'item' ? [s.src.uid] : [])));
      for (const uid of used) hits.set(uid, (hits.get(uid) ?? 0) + 1);
    }
    for (const [uid, n] of hits) hits.set(uid, n / perType);
    return { type, dealt: dealtCount[type] / deals, pay: game.payFor(type), avg: sum / perType, min, max, items: hits };
  });
}

/**
 * 「もしこうなったら」の比較用: 状態を複製した影武者に変更を加えてから計算する。
 * 本体 (game) は一切書き換えない。
 */
export function whatIf(game: Game, apply: (shadow: Game) => void, opts?: { perType?: number; deals?: number }) {
  const shadow = Object.create(game) as Game;
  shadow.items = game.items.map((i) => ({ ...i, data: { ...i.data } }));
  shadow.handMul = { ...game.handMul };
  shadow.suitMul = { ...game.suitMul };
  shadow.suitBonus = { ...game.suitBonus };
  shadow.playCounts = { ...game.playCounts };
  for (const k of ['coins', 'tickets', 'gamesLeft', 'streak', 'nextPayMul', 'nextUid'] as const) (shadow as unknown as Record<string, unknown>)[k] = game[k];
  apply(shadow);
  return { profiles: handProfiles(shadow, opts), rates: suitRates(shadow), mods: shadow.modifiers };
}
