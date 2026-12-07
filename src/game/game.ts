import { createDeck, sortCards, type Card } from './cards';
import { CONFIG, quotaFor } from './config';
import { HAND_TYPES, HANDS, type HandType } from './hands';
import { getItemDef, rollItemChoices, type ItemDef, type ItemInstance, type Modifiers } from './items';
import { Rng } from './rng';
import { computeScore, type ScoreResult } from './scoring';

export interface RunStats {
  bestHandScore: number;
  bestHandType: HandType | null;
  maxStreak: number;
  handsPlayed: number;
  maxFever: number;
}

/**
 * ゲームの状態とルール。DOM には一切触れない (演出は UI 側が ScoreResult を再生する)。
 * coins は「累計コイン」。quotaFor(stage) 以上になるとステージクリア。
 */
export class Game {
  readonly seed: number;
  readonly rng: Rng;
  stage = 1;
  coins = 0;
  handsLeft = 0;
  discardsLeft = 0;
  deck: Card[] = [];
  hand: Card[] = [];
  items: ItemInstance[] = [];
  handLevels = Object.fromEntries(HAND_TYPES.map((t) => [t, 1])) as Record<HandType, number>;
  playCounts = Object.fromEntries(HAND_TYPES.map((t) => [t, 0])) as Record<HandType, number>;
  streak = 0;
  sortMode: 'rank' | 'suit' = 'rank';
  stats: RunStats = { bestHandScore: 0, bestHandType: null, maxStreak: 0, handsPlayed: 0, maxFever: 1 };
  messages: string[] = [];
  private nextUid = 1;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = new Rng(seed);
  }

  get quota(): number { return quotaFor(this.stage); }
  get prevQuota(): number { return this.stage === 1 ? 0 : quotaFor(this.stage - 1); }

  get modifiers(): Modifiers {
    const m: Modifiers = {
      handSize: CONFIG.handSize,
      hands: CONFIG.handsPerStage,
      discards: CONFIG.discardsPerStage,
      feverStepMul: 1,
    };
    for (const inst of this.items) getItemDef(inst.defId).modify?.(m, inst);
    return m;
  }
  get feverStep(): number { return CONFIG.feverStep * this.modifiers.feverStepMul; }
  get fever(): number { return 1 + this.streak * this.feverStep; }

  log(msg: string) { this.messages.push(msg); }

  /** ステージ開始。アイテム由来のコイン獲得を返す */
  startStage(): { uid: number; coins: number }[] {
    const m = this.modifiers;
    this.handsLeft = m.hands;
    this.discardsLeft = m.discards;
    this.deck = this.rng.shuffle(createDeck());
    this.hand = [];
    const gains: { uid: number; coins: number }[] = [];
    for (const inst of this.items) {
      const c = getItemDef(inst.defId).onStageStart?.(this, inst);
      if (c && c > 0) {
        this.coins += c;
        gains.push({ uid: inst.uid, coins: c });
      }
    }
    return gains;
  }

  /** 手札を上限まで補充し、新しく引いたカードを返す */
  draw(): Card[] {
    const drawn: Card[] = [];
    const size = this.modifiers.handSize;
    while (this.hand.length < size && this.deck.length > 0) {
      const c = this.deck.pop()!;
      this.hand.push(c);
      drawn.push(c);
    }
    this.sortHand();
    return drawn;
  }

  sortHand() { sortCards(this.hand, this.sortMode); }

  private take(ids: string[]): Card[] {
    const set = new Set(ids);
    const taken = this.hand.filter((c) => set.has(c.id));
    this.hand = this.hand.filter((c) => !set.has(c.id));
    return taken;
  }

  canDiscard(n: number) { return this.discardsLeft > 0 && n > 0 && n <= CONFIG.maxSelect; }
  canPlay(n: number) { return this.handsLeft > 0 && n > 0 && n <= CONFIG.maxSelect; }

  discard(ids: string[]): Card[] {
    if (!this.canDiscard(ids.length)) return [];
    this.discardsLeft--;
    return this.take(ids);
  }

  /** プレイを確定。コインはこの時点でモデルに加算される */
  play(ids: string[]): { played: Card[]; result: ScoreResult } {
    if (!this.canPlay(ids.length)) throw new Error('cannot play');
    // 選択順ではなく手札の並び順で処理 (演出が左→右になる)
    const order = new Map(this.hand.map((c, i) => [c.id, i]));
    const played = this.take(ids).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    this.handsLeft--;
    const result = computeScore(this, played);
    this.coins += result.total;
    this.streak = result.newStreak;
    this.playCounts[result.type]++;
    const s = this.stats;
    s.handsPlayed++;
    s.maxStreak = Math.max(s.maxStreak, this.streak);
    s.maxFever = Math.max(s.maxFever, result.fever);
    if (result.total > s.bestHandScore) {
      s.bestHandScore = result.total;
      s.bestHandType = result.type;
    }
    return { played, result };
  }

  /** ノルマを超えた分だけステージを進め、クリアした数を返す (1手で複数クリアもあり得る) */
  advanceClearedStages(): number {
    let n = 0;
    while (this.coins >= this.quota) {
      this.stage++;
      n++;
    }
    return n;
  }

  get isOver(): boolean {
    return this.handsLeft <= 0 && this.coins < this.quota;
  }

  rollItems(): ItemDef[] {
    return rollItemChoices(this.rng, this.items, CONFIG.itemChoices);
  }

  get itemSlots(): number { return CONFIG.itemSlots; }
  get slotsFull(): boolean { return this.items.length >= this.itemSlots; }

  removeItem(uid: number) {
    this.items = this.items.filter((i) => i.uid !== uid);
  }

  /** アイテムを取得。スロット満杯なら replaceUid のアイテムと入れ替える */
  acquire(def: ItemDef, replaceUid?: number): ItemInstance {
    if (replaceUid != null) this.removeItem(replaceUid);
    if (this.slotsFull) throw new Error('item slots full');
    const inst: ItemInstance = { uid: this.nextUid++, defId: def.id, data: {} };
    this.items.push(inst);
    def.onAcquire?.(this, inst);
    return inst;
  }

  mostPlayedHand(): HandType | null {
    const t = [...HAND_TYPES].sort((a, b) => this.playCounts[b] - this.playCounts[a] || HANDS[b].tier - HANDS[a].tier)[0];
    return this.playCounts[t] > 0 ? t : null;
  }
}
