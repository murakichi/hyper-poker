export type Suit = 'S' | 'H' | 'D' | 'C';

export interface Card {
  id: string;
  /** 2..14 (11=J, 12=Q, 13=K, 14=A) */
  rank: number;
  suit: Suit;
}

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];
export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_NAME: Record<Suit, string> = { S: 'スペード', H: 'ハート', D: 'ダイヤ', C: 'クラブ' };

export function rankLabel(rank: number): string {
  switch (rank) {
    case 14: return 'A';
    case 13: return 'K';
    case 12: return 'Q';
    case 11: return 'J';
    default: return String(rank);
  }
}

/** カード1枚が得点したときの基礎コイン */
export function cardValue(c: Card): number {
  if (c.rank === 14) return 11;
  if (c.rank >= 11) return 10;
  return c.rank;
}

let uid = 0;
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (let rank = 2; rank <= 14; rank++) {
      deck.push({ id: `${suit}${rank}_${uid++}`, rank, suit });
    }
  }
  return deck;
}

export function sortCards(cards: Card[], mode: 'rank' | 'suit'): Card[] {
  const suitOrder: Record<Suit, number> = { S: 0, H: 1, C: 2, D: 3 };
  return cards.sort((a, b) =>
    mode === 'rank'
      ? b.rank - a.rank || suitOrder[a.suit] - suitOrder[b.suit]
      : suitOrder[a.suit] - suitOrder[b.suit] || b.rank - a.rank,
  );
}
