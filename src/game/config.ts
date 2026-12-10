import { Big } from './big';

/** バランス調整用の定数はすべてここに集約 */
export const CONFIG = {
  /** 初期所持コイン */
  startCoins: 100,
  /** 1ステージで遊べるゲーム数 (1ゲーム = ベット→配札→ドロー→勝負) */
  gamesPerStage: 5,
  /** 1ゲームでカードを交換できる回数 (ファイブカードドローは1回) */
  drawsPerGame: 1,
  handSize: 5,
  minBet: 1,
  /** 最初のベット額 = 所持コイン × この割合 */
  defaultBetRatio: 0.25,
  /** ステージ1のノルマ (所持コイン) */
  quotaBase: 120,
  /** ノルマの成長率 (ステージ1→2 で ×quotaGrowth)。コインは累計で持ち越し */
  quotaGrowth: 1.6,
  /**
   * 成長率そのものの加速 (ステージごとに成長率が ×quotaAccel)。
   * 掛け金は所持コインに比例して複利で増えるため、単純な指数関数だと強いビルドが無限に走る。
   * 成長率を加速させて (超指数関数) 後半ほど厳しくする
   */
  quotaAccel: 1.15,
  /** 序盤の緩和: ステージ1,2,3,4 のノルマにこの倍率を掛ける (5以降は等倍)。ステージ1は開始コインより上に保つこと */
  quotaEarlyEase: [0.92, 0.83, 0.85, 0.9],
  /** 連続で勝つごとに上がるフィーバー倍率 */
  feverStep: 0.1,

  /** アイテムスロットの初期数と、枠が +1 されるステージ */
  itemSlots: 5,
  slotMilestones: [10, 20],

  /** チケット */
  ticketsPerGame: 1,
  ticketsPerClear: 3,
  ticketsPerUnusedGame: 1,

  /** ショップ: ストック型 (スロットを使う) と 即時消費型 の品数 */
  shopSize: 3,
  shopConsumables: 3,
  rerollCost: 1,
  /** カード選択中の上乗せ (レイズ) の上限: 掛け金の合計は DEAL 時の額 × これ まで */
  raiseMaxMul: 2,
  /** レイズ手数料: 上乗せした分は配当計算でこの割合しか効かない */
  raisePayRatio: 0.8,
  /** 売却・下取り価格 = 購入価格 × sellRatio (切り捨て、最低1) */
  sellRatio: 0.5,
  prices: { common: 3, uncommon: 5, rare: 8, legendary: 12 },
  /** 即時消費アイテムの価格 (定義側で price を指定したものはそちら優先) */
  consumablePrice: 2,
  rarityWeights: { common: 55, uncommon: 28, rare: 13, legendary: 4 },
} as const;

/** ステージ n をクリアするのに必要な所持コイン (ステージ100付近で 1e308 を超えるので Big) */
export function quotaFor(stage: number): Big {
  const n = stage - 1;
  // base × Π_{i=0}^{n-1} (growth × accel^i) = base × growth^n × accel^(n(n-1)/2)
  const logQ = Math.log(CONFIG.quotaBase) + n * Math.log(CONFIG.quotaGrowth) + ((n * (n - 1)) / 2) * Math.log(CONFIG.quotaAccel);
  const ease = CONFIG.quotaEarlyEase[n] ?? 1;
  const log10 = (logQ + Math.log(ease)) / Math.LN10;
  if (log10 < 15) return Big.of(Math.round(10 ** log10));
  return Big.fromLog10(log10).floor();
}

export function slotsAt(stage: number): number {
  return CONFIG.itemSlots + CONFIG.slotMilestones.filter((s) => stage >= s).length;
}
