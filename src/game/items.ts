import type { Card } from './cards';
import { containsPair, HAND_TYPES, HANDS, isFlushType, isStraightType } from './hands';
import type { Game } from './game';
import type { ScoreCtx } from './scoring';
import type { Rng } from './rng';
import { CONFIG } from './config';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary';

export const RARITY_LABEL: Record<Rarity, string> = {
  common: 'COMMON',
  uncommon: 'UNCOMMON',
  rare: 'RARE',
  legendary: 'LEGENDARY',
};

/** 所持アイテムの実体。成長系アイテムは data に状態を持つ */
export interface ItemInstance {
  uid: number;
  defId: string;
  data: Record<string, number>;
}

export interface Modifiers {
  handSize: number;
  hands: number;
  discards: number;
  feverStepMul: number;
}

/**
 * アイテム定義。スキル/アイテムを増やすときはここに追加するだけで
 * 抽選・表示・スコア計算に自動で組み込まれる。
 */
export interface ItemDef {
  id: string;
  name: string;
  icon: string;
  rarity: Rarity;
  desc: string | ((inst?: ItemInstance) => string);
  /** true なら重複して取得できない */
  unique?: boolean;
  /** 得点カード1枚ごとに呼ばれる */
  onScoreCard?(ctx: ScoreCtx, card: Card, inst: ItemInstance): void;
  /** カード処理のあと、役全体に1回呼ばれる */
  onScoreHand?(ctx: ScoreCtx, inst: ItemInstance): void;
  /** ステージ開始時。戻り値のコインを獲得 */
  onStageStart?(game: Game, inst: ItemInstance): number | void;
  /** 取得した瞬間に1回 */
  onAcquire?(game: Game, inst: ItemInstance): void;
  /** 常時効果 (手札枚数など) */
  modify?(m: Modifiers, inst: ItemInstance): void;
}

const src = (inst: ItemInstance) => ({ kind: 'item' as const, uid: inst.uid });

export const ITEMS: ItemDef[] = [
  // ---------- COMMON ----------
  {
    id: 'lucky7', name: 'ラッキー7', icon: '🎰', rarity: 'common',
    desc: '7 が得点するたび 倍率 +4',
    onScoreCard(ctx, card, inst) { if (card.rank === 7) ctx.addMult(4, src(inst)); },
  },
  {
    id: 'heartbeat', name: 'ハートビート', icon: '💗', rarity: 'common',
    desc: '♥ の得点カード1枚ごとに +25 コイン',
    onScoreCard(ctx, card, inst) { if (card.suit === 'H') ctx.addBase(25, src(inst)); },
  },
  {
    id: 'diamondRain', name: 'ダイヤの雨', icon: '💎', rarity: 'common',
    desc: '♦ の得点カード1枚ごとに 倍率 +2',
    onScoreCard(ctx, card, inst) { if (card.suit === 'D') ctx.addMult(2, src(inst)); },
  },
  {
    id: 'spadeEdge', name: 'スペードの刃', icon: '🗡️', rarity: 'common',
    desc: '♠ の得点カード1枚ごとに +25 コイン',
    onScoreCard(ctx, card, inst) { if (card.suit === 'S') ctx.addBase(25, src(inst)); },
  },
  {
    id: 'clover', name: '四つ葉', icon: '🍀', rarity: 'common',
    desc: '♣ の得点カード1枚ごとに 倍率 +2',
    onScoreCard(ctx, card, inst) { if (card.suit === 'C') ctx.addMult(2, src(inst)); },
  },
  {
    id: 'pairPro', name: 'ペア職人', icon: '👯', rarity: 'common',
    desc: 'ペアを含む役で 倍率 +4',
    onScoreHand(ctx, inst) { if (containsPair(ctx.hand)) ctx.addMult(4, src(inst)); },
  },
  {
    id: 'faces', name: '仮面舞踏会', icon: '🎭', rarity: 'common',
    desc: '絵札 (J/Q/K) が得点するたび +30 コイン',
    onScoreCard(ctx, card, inst) { if (card.rank >= 11 && card.rank <= 13) ctx.addBase(30, src(inst)); },
  },
  // ---------- UNCOMMON ----------
  {
    id: 'extraHand', name: 'もう一手', icon: '✋', rarity: 'uncommon',
    desc: 'ステージごとのハンド +1',
    modify(m) { m.hands += 1; },
  },
  {
    id: 'trashMaster', name: '捨て札の達人', icon: '🗑️', rarity: 'uncommon',
    desc: 'ステージごとのディスカード +2',
    modify(m) { m.discards += 2; },
  },
  {
    id: 'straightCrown', name: '一直線', icon: '📏', rarity: 'uncommon',
    desc: 'ストレート系の役で 倍率 ×2',
    onScoreHand(ctx, inst) { if (isStraightType(ctx.hand)) ctx.xMult(2, src(inst)); },
  },
  {
    id: 'flushFlame', name: '同色の炎', icon: '🔥', rarity: 'uncommon',
    desc: 'フラッシュ系の役で 倍率 ×2',
    onScoreHand(ctx, inst) { if (isFlushType(ctx.hand)) ctx.xMult(2, src(inst)); },
  },
  {
    id: 'minimalist', name: 'ミニマリスト', icon: '🪶', rarity: 'uncommon',
    desc: '出したカードが3枚以下なら 倍率 +8',
    onScoreHand(ctx, inst) { if (ctx.played.length <= 3) ctx.addMult(8, src(inst)); },
  },
  {
    id: 'studyNote', name: '役の研究ノート', icon: '📓', rarity: 'uncommon',
    desc: '取得時: 一番多く出した役のレベル +2',
    onAcquire(game) {
      const best = [...HAND_TYPES].sort((a, b) => game.playCounts[b] - game.playCounts[a])[0];
      game.handLevels[best] += 2;
      game.log(`${HANDS[best].name} が Lv.${game.handLevels[best]} に!`);
    },
  },
  // ---------- RARE ----------
  {
    id: 'goldenX', name: '黄金の掛け算', icon: '✴️', rarity: 'rare',
    desc: 'すべての役で 倍率 ×1.5',
    onScoreHand(ctx, inst) { ctx.xMult(1.5, src(inst)); },
  },
  {
    id: 'feverEngine', name: 'フィーバーエンジン', icon: '🚀', rarity: 'rare', unique: true,
    desc: 'フィーバーの上昇量が 2倍',
    modify(m) { m.feverStepMul *= 2; },
  },
  {
    id: 'bigHand', name: '大きな手', icon: '🖐️', rarity: 'rare', unique: true,
    desc: '手札 +1 枚',
    modify(m) { m.handSize += 1; },
  },
  {
    id: 'compound', name: '複利の魔法', icon: '🏦', rarity: 'rare',
    desc: 'ステージ開始時、所持コインの 12% を獲得',
    onStageStart(game) { return Math.floor(game.coins * 0.12); },
  },
  // ---------- LEGENDARY ----------
  {
    id: 'jackpot', name: 'ジャックポット', icon: '💰', rarity: 'legendary',
    desc: 'フラッシュ以上の役で 倍率 ×5',
    onScoreHand(ctx, inst) { if (HANDS[ctx.hand].tier >= HANDS.FLUSH.tier) ctx.xMult(5, src(inst)); },
  },
  {
    id: 'perpetual', name: '無限機関', icon: '♾️', rarity: 'legendary',
    desc: (inst) => `役を出すたび成長し続ける。倍率 ×(1 + 0.1×回数)${inst ? `  [現在 ×${(1 + 0.1 * (inst.data.n ?? 0)).toFixed(1)}]` : ''}`,
    onScoreHand(ctx, inst) {
      inst.data.n = (inst.data.n ?? 0) + 1;
      ctx.xMult(1 + 0.1 * inst.data.n, src(inst));
    },
  },
];

const ITEM_MAP = new Map(ITEMS.map((d) => [d.id, d]));

export function getItemDef(id: string): ItemDef {
  const d = ITEM_MAP.get(id);
  if (!d) throw new Error(`unknown item ${id}`);
  return d;
}

export function describeItem(def: ItemDef, inst?: ItemInstance): string {
  return typeof def.desc === 'function' ? def.desc(inst) : def.desc;
}

/** レアリティ重み付きで、重複しない n 個の候補を選ぶ */
export function rollItemChoices(rng: Rng, owned: ItemInstance[], n: number): ItemDef[] {
  const ownedIds = new Set(owned.map((i) => i.defId));
  const pool = ITEMS.filter((d) => !(d.unique && ownedIds.has(d.id)));
  const result: ItemDef[] = [];
  const weights = CONFIG.rarityWeights;
  for (let k = 0; k < n && pool.length > 0; k++) {
    const total = pool.reduce((s, d) => s + weights[d.rarity], 0);
    let r = rng.next() * total;
    let idx = 0;
    for (; idx < pool.length - 1; idx++) {
      r -= weights[pool[idx].rarity];
      if (r < 0) break;
    }
    result.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return result;
}
