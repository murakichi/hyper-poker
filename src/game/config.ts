/** バランス調整用の定数はすべてここに集約 */
export const CONFIG = {
  handSize: 8,
  maxSelect: 5,
  /** 1ステージで役を出せる回数 (= ゲーム数) */
  handsPerStage: 4,
  discardsPerStage: 3,
  /** ステージ1のノルマ (累計コイン) */
  quotaBase: 300,
  /** ノルマの成長率 (ステージごとに ×quotaGrowth) */
  quotaGrowth: 1.8,
  /** 連続で役 (ワンペア以上) を出すごとに上がるフィーバー倍率 */
  feverStep: 0.15,
  itemChoices: 3,
  /** 所持できるアイテム数 */
  itemSlots: 5,
  rarityWeights: { common: 58, uncommon: 28, rare: 11, legendary: 3 },
} as const;

/** ステージ n をクリアするのに必要な累計コイン */
export function quotaFor(stage: number): number {
  return Math.round(CONFIG.quotaBase * Math.pow(CONFIG.quotaGrowth, stage - 1));
}
