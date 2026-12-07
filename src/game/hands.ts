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
  base: number;
  mult: number;
  /** レベルアップ1回ごとの上昇量 */
  lvBase: number;
  lvMult: number;
  /** 0=最弱。演出の強さにも使う */
  tier: number;
}

export const HANDS: Record<HandType, HandInfo> = {
  HIGH_CARD:      { name: 'ハイカード',       en: 'HIGH CARD',      base: 10,  mult: 1,  lvBase: 10, lvMult: 1, tier: 0 },
  PAIR:           { name: 'ワンペア',         en: 'ONE PAIR',       base: 20,  mult: 2,  lvBase: 15, lvMult: 1, tier: 1 },
  TWO_PAIR:       { name: 'ツーペア',         en: 'TWO PAIR',       base: 35,  mult: 2,  lvBase: 20, lvMult: 1, tier: 2 },
  THREE:          { name: 'スリーカード',     en: 'THREE OF A KIND', base: 50, mult: 3,  lvBase: 25, lvMult: 2, tier: 3 },
  STRAIGHT:       { name: 'ストレート',       en: 'STRAIGHT',       base: 60,  mult: 4,  lvBase: 30, lvMult: 2, tier: 4 },
  FLUSH:          { name: 'フラッシュ',       en: 'FLUSH',          base: 70,  mult: 4,  lvBase: 25, lvMult: 2, tier: 5 },
  FULL_HOUSE:     { name: 'フルハウス',       en: 'FULL HOUSE',     base: 80,  mult: 5,  lvBase: 30, lvMult: 2, tier: 6 },
  FOUR:           { name: 'フォーカード',     en: 'FOUR OF A KIND', base: 120, mult: 7,  lvBase: 40, lvMult: 3, tier: 7 },
  STRAIGHT_FLUSH: { name: 'ストレートフラッシュ', en: 'STRAIGHT FLUSH', base: 200, mult: 10, lvBase: 50, lvMult: 4, tier: 8 },
  ROYAL_FLUSH:    { name: 'ロイヤルフラッシュ', en: 'ROYAL FLUSH',  base: 300, mult: 20, lvBase: 80, lvMult: 6, tier: 9 },
};

export const HAND_TYPES = Object.keys(HANDS) as HandType[];

export function handBase(type: HandType, level: number): number {
  return HANDS[type].base + HANDS[type].lvBase * (level - 1);
}
export function handMult(type: HandType, level: number): number {
  return HANDS[type].mult + HANDS[type].lvMult * (level - 1);
}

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
