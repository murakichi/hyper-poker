import { SUIT_NAME, SUIT_SYMBOL, SUITS, type Card } from './cards';
import { containsPair, HAND_TYPES, HANDS, isFlushType, isStraightType, type HandType } from './hands';
import type { Game } from './game';
import type { ScoreCtx } from './scoring';
import type { Rng } from './rng';
import { CONFIG } from './config';
import { Big } from './big';
import { fmt } from '../format';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary';
/** stock: スロットに入れて持ち続ける / consume: 購入した瞬間に効果を発揮して消える */
export type ItemKind = 'stock' | 'consume';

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
  /** 1ステージのゲーム数 */
  games: number;
  /** 1ゲームのドロー回数 */
  draws: number;
  feverStepMul: number;
  ticketsPerGame: number;
}

/**
 * アイテム定義。スキル/アイテムを増やすときはここに追加するだけで
 * ショップ・所持欄・スコア計算・演出に自動で組み込まれる。
 */
export interface ItemDef {
  id: string;
  kind: ItemKind;
  name: string;
  icon: string;
  rarity: Rarity;
  /** 価格 (チケット)。省略時はレアリティ/種類ごとの既定価格 */
  price?: number;
  /** consume 専用: 購入時の効果。戻り値は表示するメッセージ */
  onUse?(game: Game): string;
  desc: string | ((inst?: ItemInstance) => string);
  /** true なら重複して所持できない */
  unique?: boolean;
  /** 役を構成するカード1枚ごとに呼ばれる */
  onScoreCard?(ctx: ScoreCtx, card: Card, inst: ItemInstance): void;
  /** カード処理のあと、役全体に1回呼ばれる */
  onScoreHand?(ctx: ScoreCtx, inst: ItemInstance): void;
  /** ステージ開始時。戻り値のコインを獲得 */
  onStageStart?(game: Game, inst: ItemInstance): Big | number | void;
  /** 取得した瞬間に1回 */
  onAcquire?(game: Game, inst: ItemInstance): void;
  /** 売値の上乗せ (育つアイテムなど) */
  sellBonus?(inst: ItemInstance): number;
  /** 常時効果 (ゲーム数・ドロー回数など) */
  modify?(m: Modifiers, inst: ItemInstance): void;
}

const src = (inst: ItemInstance) => ({ kind: 'item' as const, uid: inst.uid });

const STOCK_ITEMS: Omit<ItemDef, 'kind'>[] = [
  // ---------- COMMON ----------
  {
    id: 'lucky7', name: 'ラッキー7', icon: '🎰', rarity: 'common',
    desc: '役に 7 が含まれるたび 配当 +1倍',
    onScoreCard(ctx, card, inst) { if (card.rank === 7) ctx.addMult(1, src(inst)); },
  },
  {
    id: 'heartbeat', name: 'ハートビート', icon: '💗', rarity: 'common',
    desc: '役に ♥ が含まれるたび 配当 +0.5倍',
    onScoreCard(ctx, card, inst) { if (card.suit === 'H') ctx.addMult(0.5, src(inst)); },
  },
  {
    id: 'diamondRain', name: 'ダイヤの雨', icon: '💎', rarity: 'common',
    desc: '役に ♦ が含まれるたび 配当 +0.5倍',
    onScoreCard(ctx, card, inst) { if (card.suit === 'D') ctx.addMult(0.5, src(inst)); },
  },
  {
    id: 'spadeEdge', name: 'スペードの刃', icon: '🗡️', rarity: 'common',
    desc: '役に ♠ が含まれるたび 配当 +0.5倍',
    onScoreCard(ctx, card, inst) { if (card.suit === 'S') ctx.addMult(0.5, src(inst)); },
  },
  {
    id: 'clover', name: '四つ葉', icon: '🍀', rarity: 'common',
    desc: '役に ♣ が含まれるたび 配当 +0.5倍',
    onScoreCard(ctx, card, inst) { if (card.suit === 'C') ctx.addMult(0.5, src(inst)); },
  },
  {
    id: 'pairPro', name: 'ペア職人', icon: '👯', rarity: 'common',
    desc: 'ペアを含む役で 配当 +1倍',
    onScoreHand(ctx, inst) { if (containsPair(ctx.hand)) ctx.addMult(1, src(inst)); },
  },
  {
    id: 'faces', name: '仮面舞踏会', icon: '🎭', rarity: 'common',
    desc: '役に絵札 (J/Q/K) が含まれるたび 配当 +0.5倍',
    onScoreCard(ctx, card, inst) { if (card.rank >= 11 && card.rank <= 13) ctx.addMult(0.5, src(inst)); },
  },
  {
    id: 'insurance', name: '保険証券', icon: '🛟', rarity: 'common',
    desc: '負けても掛け金の 40% が戻る。重ねると「まだ戻っていない分」の40%ずつ増える (2個 64% / 3個 78% …100%には届かない)',
    // 逓減: 戻り率 = 1 - 0.6^n。何個重ねても負けは必ず少し損 (無敵にはならない)
    onScoreHand(ctx, inst) {
      if (ctx.hand !== 'HIGH_CARD' || ctx.mult >= 1) return;
      ctx.addMultAlways((1 - ctx.mult) * 0.4, src(inst));
    },
  },
  // ---------- UNCOMMON ----------
  {
    id: 'extraGame', name: 'もう一勝負', icon: '✋', rarity: 'uncommon',
    desc: '持っている間 ステージのゲーム数 +1 (途中で買えばすぐ +1、手放すと -1)',
    modify(m) { m.games += 1; },
  },
  {
    id: 'ticketPrinter', name: 'チケット印刷機', icon: '🖨️', rarity: 'uncommon',
    desc: '1ゲーム終了ごとのチケット +1',
    modify(m) { m.ticketsPerGame += 1; },
  },
  {
    id: 'straightCrown', name: '一直線', icon: '📏', rarity: 'uncommon',
    desc: 'ストレート系の役で 配当 ×2',
    onScoreHand(ctx, inst) { if (isStraightType(ctx.hand)) ctx.xMult(2, src(inst)); },
  },
  {
    id: 'flushFlame', name: '同色の炎', icon: '🔥', rarity: 'uncommon',
    desc: 'フラッシュ系の役で 配当 ×2',
    onScoreHand(ctx, inst) { if (isFlushType(ctx.hand)) ctx.xMult(2, src(inst)); },
  },
  {
    id: 'doubleTrouble', name: 'ダブルトラブル', icon: '✌️', rarity: 'uncommon',
    desc: 'ツーペアで 配当 ×2.5',
    onScoreHand(ctx, inst) { if (ctx.hand === 'TWO_PAIR') ctx.xMult(2.5, src(inst)); },
  },
  // ---------- RARE ----------
  {
    id: 'goldenX', name: '黄金の掛け算', icon: '✴️', rarity: 'rare',
    desc: '勝ったとき 配当 ×1.5',
    onScoreHand(ctx, inst) { if (ctx.mult > 0) ctx.xMult(1.5, src(inst)); },
  },
  {
    id: 'secondDraw', name: 'セカンドドロー', icon: '🔁', rarity: 'rare', unique: true,
    desc: '1ゲームのドロー回数 +1',
    modify(m) { m.draws += 1; },
  },
  {
    id: 'feverEngine', name: 'フィーバーエンジン', icon: '🚀', rarity: 'rare', unique: true,
    desc: 'フィーバーの上昇量が 2倍',
    modify(m) { m.feverStepMul *= 2; },
  },
  {
    id: 'compound', name: '複利の魔法', icon: '🏦', rarity: 'rare',
    desc: 'ステージ開始時、所持コインの 10% を獲得',
    onStageStart(game) { return game.coins.mul(0.1).floor(); },
  },
  // ---------- LEGENDARY ----------
  {
    id: 'jackpot', name: 'ジャックポット', icon: '💰', rarity: 'legendary',
    desc: 'フラッシュ以上の役で 配当 ×5',
    onScoreHand(ctx, inst) { if (HANDS[ctx.hand].tier >= HANDS.FLUSH.tier) ctx.xMult(5, src(inst)); },
  },
  {
    id: 'perpetual', name: '無限機関', icon: '♾️', rarity: 'legendary',
    desc: (inst) => `勝つたび成長する。配当 ×(1 + 0.1×勝利数)。売値も1勝ごとに +1🎫${inst ? `  [現在 ×${(1 + 0.1 * (inst.data.n ?? 0)).toFixed(1)}]` : ''}`,
    sellBonus: (inst) => inst.data.n ?? 0,
    onScoreHand(ctx, inst) {
      if (ctx.mult <= 0) return;
      inst.data.n = (inst.data.n ?? 0) + 1;
      ctx.xMult(1 + 0.1 * inst.data.n, src(inst));
    },
  },
];

/** 即時消費アイテム。役ごと・スートごとの強化は自動生成 */
const PAY_HANDS: HandType[] = HAND_TYPES.filter((t) => t !== 'HIGH_CARD');
const HAND_ICON: Partial<Record<HandType, string>> = {
  PAIR: '2️⃣', TWO_PAIR: '👥', THREE: '3️⃣', STRAIGHT: '➡️', FLUSH: '🌊',
  FULL_HOUSE: '🏠', FOUR: '4️⃣', STRAIGHT_FLUSH: '⚡', ROYAL_FLUSH: '👑',
};
const CONSUMABLES: Omit<ItemDef, 'kind'>[] = [
  // 〇〇(役) の払い戻しを ×1.1
  ...PAY_HANDS.map((t): Omit<ItemDef, 'kind'> => ({
    id: `boost_${t}`, name: `${HANDS[t].name}強化`, icon: HAND_ICON[t] ?? '📈', rarity: 'common',
    desc: `${HANDS[t].name} の払い戻しを ×1.1 (永続)`,
    onUse(game) {
      game.handMul[t] *= 1.1;
      return `${HANDS[t].name} の払い戻し ×${game.payFor(t).toFixed(2)} に!`;
    },
  })),
  // 〇〇(スート) が含まれていたときの倍率を ×1.05
  ...SUITS.map((suit): Omit<ItemDef, 'kind'> => ({
    id: `suit_${suit}`, name: `${SUIT_NAME[suit]}の加護`, icon: SUIT_SYMBOL[suit], rarity: 'common',
    desc: `役に ${SUIT_SYMBOL[suit]} が含まれていたときの倍率 ×1.05 (永続)`,
    onUse(game) {
      game.suitMul[suit] *= 1.05;
      return `${SUIT_SYMBOL[suit]} の倍率が ×${game.suitMul[suit].toFixed(2)} に!`;
    },
  })),
  // 〇〇(スート) が配られる確率を +5%
  ...SUITS.map((suit): Omit<ItemDef, 'kind'> => ({
    id: `deal_${suit}`, name: `${SUIT_NAME[suit]}の磁石`, icon: '🧲', rarity: 'common',
    desc: `${SUIT_SYMBOL[suit]} が配られる確率 +5% (永続)`,
    onUse(game) {
      game.suitBonus[suit] += 0.05;
      return `${SUIT_SYMBOL[suit]} が配られる確率 +${Math.round(game.suitBonus[suit] * 100)}%!`;
    },
  })),
  {
    id: 'doubleNext', name: 'ダブルアップ券', icon: '⚡', rarity: 'uncommon', price: 3,
    desc: '次のゲームの払い戻しが 2倍',
    onUse(game) {
      game.nextPayMul *= 2;
      return `次のゲームの払い戻し ×${game.nextPayMul}!`;
    },
  },
  {
    id: 'studyNote', name: '役の研究ノート', icon: '📓', rarity: 'uncommon', price: 4,
    desc: '一番多く出した役の払い戻しを ×1.3 (永続)',
    onUse(game) {
      const best = PAY_HANDS.slice().sort((a, b) => game.playCounts[b] - game.playCounts[a] || HANDS[a].tier - HANDS[b].tier)[0];
      game.handMul[best] *= 1.3;
      return `${HANDS[best].name} の払い戻し ×${game.payFor(best).toFixed(2)} に!`;
    },
  },
  {
    id: 'coinBag', name: 'コイン袋', icon: '👛', rarity: 'uncommon', price: 4,
    desc: '所持コイン +15%',
    onUse(game) {
      const n = game.coins.mul(0.15).floor();
      game.coins = game.coins.add(n);
      return `+${fmt(n)} コイン!`;
    },
  },
  {
    id: 'feverShot', name: 'フィーバー注射', icon: '💉', rarity: 'uncommon', price: 3,
    desc: 'FEVER の連勝数 +3',
    onUse(game) {
      game.streak += 3;
      return `FEVER ×${game.fever.toFixed(2)}!`;
    },
  },
  {
    id: 'bonusGame', name: '延長戦チケット', icon: '⏱️', rarity: 'rare', price: 5,
    desc: 'このステージで 1ゲーム追加',
    onUse(game) {
      game.gamesLeft += 1;
      return `残りゲーム +1!`;
    },
  },
];

export const ITEMS: ItemDef[] = [
  ...STOCK_ITEMS.map((d) => ({ ...d, kind: 'stock' as const })),
  ...CONSUMABLES.map((d) => ({ ...d, kind: 'consume' as const })),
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

export function priceOf(def: ItemDef): number {
  return def.price ?? (def.kind === 'consume' ? CONFIG.consumablePrice : CONFIG.prices[def.rarity]);
}

export function sellValueOf(def: ItemDef, inst?: ItemInstance): number {
  return Math.max(1, Math.floor(priceOf(def) * CONFIG.sellRatio)) + (inst && def.sellBonus ? def.sellBonus(inst) : 0);
}

/** レアリティ重み付きで、重複しない n 個の候補を選ぶ */
export function rollItemChoices(rng: Rng, owned: ItemInstance[], n: number, kind: ItemKind = 'stock'): ItemDef[] {
  const ownedIds = new Set(owned.map((i) => i.defId));
  const pool = ITEMS.filter((d) => d.kind === kind && !(d.unique && ownedIds.has(d.id)));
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
