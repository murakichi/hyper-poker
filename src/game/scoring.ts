import type { Card } from './cards';
import { evaluateHand, HANDS, type HandType } from './hands';
import { SUIT_SYMBOL, type Suit } from './cards';
import type { Game } from './game';
import { getItemDef } from './items';
import { Big } from './big';

/** 演出がどこを光らせるか */
export type StepSource =
  | { kind: 'hand' }
  | { kind: 'card'; cardId: string }
  | { kind: 'item'; uid: number }
  | { kind: 'buff' };

export type StepFx = 'hand' | 'card' | 'base' | 'mult' | 'xmult';

/** 1ステップ適用後の状態スナップショット。UIはこれを順に再生するだけ */
export interface ScoreStep {
  src: StepSource;
  fx: StepFx;
  label: string;
  base: Big;
  mult: number;
}

export interface ScoreResult {
  type: HandType;
  bet: Big;
  scoring: Card[];
  steps: ScoreStep[];
  base: Big;
  mult: number;
  fever: number;
  newStreak: number;
  feverBroken: boolean;
  win: boolean;
  /** 払い戻し総額 (掛け金込み)。負けなら 0 */
  total: Big;
}

/**
 * アイテムのフックに渡されるコンテキスト。
 * 払い戻し = base (掛け金) × mult (配当倍率) × FEVER
 * 掛け金はインフレしていくので、アイテムは基本 mult を触る (スケールしても腐らない)
 */
export interface ScoreCtx {
  game: Game;
  hand: HandType;
  cards: Card[];
  scoring: Card[];
  bet: Big;
  readonly base: Big;
  readonly mult: number;
  addBase(n: number, src: StepSource): void;
  /** 倍率アップが効く役か (ワンペア以上)。false (ノーペア) のとき addMult / xMult は何もしない */
  readonly boostable: boolean;
  addMult(n: number, src: StepSource): void;
  xMult(n: number, src: StepSource): void;
  /** 救済用: 役に関係なく倍率を足す (保険など、負けの補填に限って使う) */
  addMultAlways(n: number, src: StepSource): void;
}

/** アイテム (ストック・即時消費) による倍率アップはワンペア以上に効く。ノーペアは負けのまま */
export function isBoostable(type: HandType): boolean {
  return type !== 'HIGH_CARD';
}
/** FEVER が倍率として乗るのはツーペア以上 (ワンペアは連勝数を伸ばすだけ) */
export function feverApplies(type: HandType): boolean {
  return HANDS[type].tier >= HANDS.TWO_PAIR.tier;
}

/** bet = 実際に賭けた額。payBase = 配当計算に使う額 (レイズ手数料込み、省略時は bet) */
export function computeScore(game: Game, cards: Card[], betIn: Big | number, payBaseIn: Big | number = betIn): ScoreResult {
  const bet = Big.of(betIn);
  const { type, scoring } = evaluateHand(cards);
  const steps: ScoreStep[] = [];
  let base = Big.of(payBaseIn);
  // 払い戻し倍率は即時消費アイテムで永続的に強化されている (game.handMul)
  const boostable = isBoostable(type);
  let mult = game.payFor(type);
  steps.push({ src: { kind: 'hand' }, fx: 'hand', label: HANDS[type].name, base, mult });

  const ctx: ScoreCtx = {
    game,
    hand: type,
    cards,
    scoring,
    bet,
    get base() { return base; },
    get mult() { return mult; },
    boostable,
    addBase(n, src) {
      if (!n) return;
      base = base.add(n);
      steps.push({ src, fx: 'base', label: `+${Math.floor(n)}`, base, mult });
    },
    addMult(n, src) {
      if (!n || !boostable) return;
      mult += n;
      steps.push({ src, fx: 'mult', label: `+${round2(n)} 倍`, base, mult });
    },
    addMultAlways(n, src) {
      if (!n) return;
      mult += n;
      steps.push({ src, fx: 'mult', label: `+${round2(n)} 倍`, base, mult });
    },
    xMult(n, src) {
      if (n === 1 || !boostable) return;
      mult *= n;
      steps.push({ src, fx: 'xmult', label: `×${round2(n)}`, base, mult });
    },
  };

  // 1. 役を構成するカードを左から順に光らせ、カード単位のアイテム効果
  for (const card of scoring) {
    if (mult > 0 || type !== 'HIGH_CARD') steps.push({ src: { kind: 'card', cardId: card.id }, fx: 'card', label: '', base, mult });
    for (const inst of game.items) getItemDef(inst.defId).onScoreCard?.(ctx, card, inst);
  }
  // 2. スート強化 (即時消費アイテムで積み上げた倍率)。役に含まれるスートごとに1回
  if (boostable) {
    const suits = new Set<Suit>(scoring.map((c) => c.suit));
    for (const suit of suits) {
      const m = game.suitMul[suit];
      if (m !== 1) {
        mult *= m;
        steps.push({ src: { kind: 'buff' }, fx: 'xmult', label: `${SUIT_SYMBOL[suit]} ×${round2(m)}`, base, mult });
      }
    }
  }

  // 3. 役全体へのアイテム効果 (所持順)
  for (const inst of game.items) getItemDef(inst.defId).onScoreHand?.(ctx, inst);

  // 3.5 「次のゲームの払い戻し ×2」などの一回限りのブースト
  if (boostable && game.nextPayMul !== 1) {
    mult *= game.nextPayMul;
    steps.push({ src: { kind: 'buff' }, fx: 'xmult', label: `ブースト ×${round2(game.nextPayMul)}`, base, mult });
  }

  // 4. フィーバー: ワンペア以上で連勝継続 (ノーペアでリセット)。倍率として効くのはツーペア以上
  const handWin = type !== 'HIGH_CARD';
  const feverBroken = !handWin && game.streak > 0;
  const newStreak = handWin ? game.streak + 1 : 0;
  const fever = feverApplies(type) ? 1 + newStreak * game.feverStep : 1;
  const total = mult > 0 ? base.mul(mult * fever).floor() : Big.ZERO;
  const win = total.sign > 0;
  return { type, bet, scoring, steps, base, mult, fever, newStreak, feverBroken, win, total };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
