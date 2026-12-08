import type { Card } from './cards';

export type HandType =
  | 'HIGH_CARD'
  | 'PAIR'
  | 'TWO_PAIR'
  | 'THREE'
  | 'STRAIGHT'
  | 'FLUSH'
  | 'FULL_HOUSE'
  | 'FOUR'
  | 'STRAIGHT_FLUSH'
  | 'ROYAL_FLUSH';

export interface HandInfo {
  name: string;
  en: string;
  /** 配当倍率 (掛け金 × pay が払い戻される。0 = 負け, 1 = 引き分け) */
  pay: number;
  /** 0=最弱。演出の強さにも使う */
  tier: number;
}

export const HANDS: Record<HandType, HandInfo> = {
  HIGH_CARD:      { name: 'ハイカード',          en: 'HIGH CARD',       pay: 0,   tier: 0 },
  PAIR:           { name: 'ワンペア',            en: 'ONE PAIR',        pay: 1, tier: 1 },
  TWO_PAIR:       { name: 'ツーペア',            en: 'TWO PAIR',        pay: 2,   tier: 2 },
  THREE:          { name: 'スリーカード',        en: 'THREE OF A KIND', pay: 3,   tier: 3 },
  STRAIGHT:       { name: 'ストレート',          en: 'STRAIGHT',        pay: 5,   tier: 4 },
  FLUSH:          { name: 'フラッシュ',          en: 'FLUSH',           pay: 7,   tier: 5 },
  FULL_HOUSE:     { name: 'フルハウス',          en: 'FULL HOUSE',      pay: 10,   tier: 6 },
  FOUR:           { name: 'フォーカード',        en: 'FOUR OF A KIND',  pay: 30,  tier: 7 },
  STRAIGHT_FLUSH: { name: 'ストレートフラッシュ', en: 'STRAIGHT FLUSH',  pay: 60,  tier: 8 },
  ROYAL_FLUSH:    { name: 'ロイヤルフラッシュ',  en: 'ROYAL FLUSH',     pay: 250,  tier: 9 },
};

export const HAND_TYPES = Object.keys(HANDS) as HandType[];

/** 「ペアを含む」役か (アイテム判定用) */
export function containsPair(t: HandType): boolean {
  return t === 'PAIR' || t === 'TWO_PAIR' || t === 'THREE' || t === 'FULL_HOUSE' || t === 'FOUR';
}
export function isStraightType(t: HandType): boolean {
  return t === 'STRAIGHT' || t === 'STRAIGHT_FLUSH' || t === 'ROYAL_FLUSH';
}
export function isFlushType(t: HandType): boolean {
  return t === 'FLUSH' || t === 'STRAIGHT_FLUSH' || t === 'ROYAL_FLUSH';
}

export interface Evaluated {
  type: HandType;
  /** 得点に数えられるカード */
  scoring: Card[];
}

/** 1〜5枚のカードから役を判定する */
export function evaluateHand(cards: Card[]): Evaluated {
  if (cards.length === 0) throw new Error('no cards');
  const byRank = new Map<number, Card[]>();
  for (const c of cards) {
    const g = byRank.get(c.rank);
    if (g) g.push(c);
    else byRank.set(c.rank, [c]);
  }
  const groups = [...byRank.values()].sort((a, b) => b.length - a.length || b[0].rank - a[0].rank);
  const ranks = [...byRank.keys()].sort((a, b) => a - b);

  const five = cards.length === 5;
  const isFlush = five && cards.every((c) => c.suit === cards[0].suit);
  const isStraight =
    five && ranks.length === 5 && (ranks[4] - ranks[0] === 4 || ranks.join(',') === '2,3,4,5,14');

  if (isStraight && isFlush) {
    return { type: ranks[0] === 10 ? 'ROYAL_FLUSH' : 'STRAIGHT_FLUSH', scoring: [...cards] };
  }
  if (groups[0].length === 4) return { type: 'FOUR', scoring: groups[0] };
  if (groups[0].length === 3 && groups[1]?.length === 2) return { type: 'FULL_HOUSE', scoring: [...cards] };
  if (isFlush) return { type: 'FLUSH', scoring: [...cards] };
  if (isStraight) return { type: 'STRAIGHT', scoring: [...cards] };
  if (groups[0].length === 3) return { type: 'THREE', scoring: groups[0] };
  if (groups[0].length === 2 && groups[1]?.length === 2) {
    return { type: 'TWO_PAIR', scoring: [...groups[0], ...groups[1]] };
  }
  if (groups[0].length === 2) return { type: 'PAIR', scoring: groups[0] };
  return { type: 'HIGH_CARD', scoring: [groups[0][0]] };
}

/** 負けたときの「惜しい!」判定 (あと1枚でフラッシュ/ストレート) */
export function nearMiss(cards: Card[]): string | null {
  if (cards.length !== 5) return null;
  const suitCount = new Map<string, number>();
  for (const c of cards) suitCount.set(c.suit, (suitCount.get(c.suit) ?? 0) + 1);
  if ([...suitCount.values()].some((n) => n === 4)) return 'あと1枚でフラッシュ!';
  const ranks = new Set(cards.map((c) => c.rank));
  if (ranks.has(14)) ranks.add(1);
  for (let lo = 1; lo <= 10; lo++) {
    let hit = 0;
    for (let r = lo; r < lo + 5; r++) if (ranks.has(r)) hit++;
    if (hit === 4) return 'あと1枚でストレート!';
  }
  return null;
}
