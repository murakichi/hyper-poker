import { cardValue, type Card } from './cards';
import { evaluateHand, handBase, handMult, HANDS, type HandType } from './hands';
import type { Game } from './game';
import { getItemDef, type ItemInstance } from './items';

/** 演出がどこを光らせるか */
export type StepSource =
  | { kind: 'hand' }
  | { kind: 'card'; cardId: string }
  | { kind: 'item'; uid: number };

export type StepFx = 'hand' | 'base' | 'mult' | 'xmult';

/** 1ステップ適用後の状態スナップショット。UIはこれを順に再生するだけ */
export interface ScoreStep {
  src: StepSource;
  fx: StepFx;
  label: string;
  base: number;
  mult: number;
}

export interface ScoreResult {
  type: HandType;
  level: number;
  scoring: Card[];
  steps: ScoreStep[];
  base: number;
  mult: number;
  fever: number;
  newStreak: number;
  feverBroken: boolean;
  total: number;
}

/** アイテムのフックに渡されるコンテキスト */
export interface ScoreCtx {
  game: Game;
  hand: HandType;
  played: Card[];
  scoring: Card[];
  readonly base: number;
  readonly mult: number;
  addBase(n: number, src: StepSource): void;
  addMult(n: number, src: StepSource): void;
  xMult(n: number, src: StepSource): void;
}

export function computeScore(game: Game, played: Card[]): ScoreResult {
  const { type, scoring } = evaluateHand(played);
  const level = game.handLevels[type];
  const steps: ScoreStep[] = [];
  let base = handBase(type, level);
  let mult = handMult(type, level);
  steps.push({ src: { kind: 'hand' }, fx: 'hand', label: HANDS[type].name, base, mult });

  const ctx: ScoreCtx = {
    game,
    hand: type,
    played,
    scoring,
    get base() { return base; },
    get mult() { return mult; },
    addBase(n, src) {
      if (!n) return;
      base += n;
      steps.push({ src, fx: 'base', label: `+${n}`, base, mult });
    },
    addMult(n, src) {
      if (!n) return;
      mult += n;
      steps.push({ src, fx: 'mult', label: `+${n} 倍率`, base, mult });
    },
    xMult(n, src) {
      if (n === 1) return;
      mult *= n;
      steps.push({ src, fx: 'xmult', label: `×${round2(n)}`, base, mult });
    },
  };

  const items: ItemInstance[] = game.items;
  // 1. 得点カードを左から順に
  for (const card of scoring) {
    ctx.addBase(cardValue(card), { kind: 'card', cardId: card.id });
    for (const inst of items) getItemDef(inst.defId).onScoreCard?.(ctx, card, inst);
  }
  // 2. アイテムの役全体への効果 (所持順)
  for (const inst of items) getItemDef(inst.defId).onScoreHand?.(ctx, inst);

  // 3. フィーバー (連続で役を出すほど上がる)
  const feverBroken = type === 'HIGH_CARD' && game.streak > 0;
  const newStreak = type === 'HIGH_CARD' ? 0 : game.streak + 1;
  const fever = 1 + newStreak * game.feverStep;

  const total = Math.floor(base * mult * fever);
  return { type, level, scoring, steps, base, mult, fever, newStreak, feverBroken, total };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
