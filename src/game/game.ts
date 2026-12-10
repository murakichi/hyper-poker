import { createDeck, SUITS, type Card, type Suit } from './cards';
import { CONFIG, quotaFor, slotsAt } from './config';
import { evaluateHand, HAND_TYPES, HANDS, type HandType } from './hands';
import { getItemDef, priceOf, rollItemChoices, sellValueOf, type ItemDef, type ItemInstance, type Modifiers } from './items';
import { Rng } from './rng';
import { Big, type BigLike } from './big';
import { computeScore, type ScoreResult } from './scoring';

export interface RunStats {
  bestHandScore: Big;
  bestHandType: HandType | null;
  maxStreak: number;
  gamesPlayed: number;
  maxFever: number;
  maxBet: Big;
}

export type Phase = 'bet' | 'draw';

export interface ClearResult {
  stages: number;
  clearTickets: number;
  unusedTickets: number;
  slotsGained: number;
}

/**
 * ゲームの状態とルール (ファイブカードドローの一人用 = ビデオポーカー型)。DOM には一切触れない。
 * 1ゲーム: ベット → 5枚配る → HOLD 以外を交換 → 役で配当
 * coins は所持コイン (累計で持ち越し)。quotaFor(stage) 以上になるとステージクリア。
 */
export class Game {
  readonly seed: number;
  readonly rng: Rng;
  stage = 1;
  coins: Big = Big.of(CONFIG.startCoins);
  tickets = 0;
  gamesLeft = 0;
  drawsLeft = 0;
  phase: Phase = 'bet';
  bet: Big = Big.ZERO;
  /** DEAL 時の掛け金。カード選択中の上乗せはこれ未満には下げられない */
  dealBet: Big = Big.ZERO;
  deck: Card[] = [];
  hand: Card[] = [];
  items: ItemInstance[] = [];
  /** ショップ: ストック型の棚と即時消費型の棚 (売り切れは null) */
  shop: (ItemDef | null)[] = [];
  shopConsumables: (ItemDef | null)[] = [];
  /** ショップの品揃えが更新された (UIでめくる演出をする) */
  shopFresh = false;
  /** 役ごとの払い戻し強化倍率 (即時消費アイテムで上昇) */
  handMul = Object.fromEntries(HAND_TYPES.map((t) => [t, 1])) as Record<HandType, number>;
  /** スートの配られやすさ (+0.05 = 確率 +5%ポイント) */
  suitBonus = Object.fromEntries(SUITS.map((x) => [x, 0])) as Record<Suit, number>;
  /** 次のゲームの払い戻し倍率 (即時消費アイテム。勝負で消費) */
  nextPayMul = 1;
  /** スートごとの倍率 (役に含まれていたとき) */
  suitMul = Object.fromEntries(SUITS.map((x) => [x, 1])) as Record<Suit, number>;
  playCounts = Object.fromEntries(HAND_TYPES.map((t) => [t, 0])) as Record<HandType, number>;
  streak = 0;
  stats: RunStats = { bestHandScore: Big.ZERO, bestHandType: null, maxStreak: 0, gamesPlayed: 0, maxFever: 1, maxBet: Big.ZERO };
  messages: string[] = [];
  nextUid = 1;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = new Rng(seed);
  }

  get quota(): Big { return quotaFor(this.stage); }
  get prevQuota(): Big { return this.stage === 1 ? Big.ZERO : quotaFor(this.stage - 1); }
  get itemSlots(): number { return slotsAt(this.stage); }
  get slotsFull(): boolean { return this.items.length >= this.itemSlots; }

  get modifiers(): Modifiers {
    const m: Modifiers = {
      games: CONFIG.gamesPerStage,
      draws: CONFIG.drawsPerGame,
      feverStepMul: 1,
      ticketsPerGame: CONFIG.ticketsPerGame,
    };
    for (const inst of this.items) getItemDef(inst.defId).modify?.(m, inst);
    return m;
  }
  get feverStep(): number { return CONFIG.feverStep * this.modifiers.feverStepMul; }
  get fever(): number { return 1 + this.streak * this.feverStep; }

  log(msg: string) { this.messages.push(msg); }

  /** 役の現在の払い戻し倍率 */
  /** 実効配当倍率 (即時消費アイテムの強化込み) */
  payFor(type: HandType): number { return HANDS[type].pay * this.handMul[type]; }

  /** ステージ開始。アイテム由来のコイン獲得を返す */
  startStage(): { uid: number; coins: Big }[] {
    this.gamesLeft = this.modifiers.games;
    this.phase = 'bet';
    this.hand = [];
    this.restock();
    const gains: { uid: number; coins: Big }[] = [];
    for (const inst of this.items) {
      const r = getItemDef(inst.defId).onStageStart?.(this, inst);
      const c = r == null ? Big.ZERO : Big.of(r);
      if (c.sign > 0) {
        this.coins = this.coins.add(c);
        gains.push({ uid: inst.uid, coins: c });
      }
    }
    return gains;
  }

  // ---------------- 1ゲームの流れ ----------------
  clampBet(v: BigLike): Big {
    return Big.max(CONFIG.minBet, Big.min(this.coins.floor(), Big.of(v).floor()));
  }

  canDeal(bet: BigLike): boolean {
    const b = Big.of(bet);
    return this.phase === 'bet' && this.gamesLeft > 0 && b.gte(CONFIG.minBet) && b.lte(this.coins);
  }

  /** 掛け金を払って5枚配る */
  deal(betIn: BigLike): Card[] {
    if (!this.canDeal(betIn)) throw new Error('cannot deal');
    const bet = Big.of(betIn).floor();
    this.coins = this.coins.sub(bet);
    this.bet = bet;
    this.dealBet = bet;
    this.stats.maxBet = Big.max(this.stats.maxBet, bet);
    this.deck = this.rng.shuffle(createDeck());
    this.hand = Array.from({ length: CONFIG.handSize }, () => this.drawOne());
    this.drawsLeft = this.modifiers.draws;
    this.phase = 'draw';
    return [...this.hand];
  }

  /** カード選択中に変更できる掛け金の範囲 (DEAL 時の額 〜 その2倍、ただし手持ちまで) */
  get raiseRange(): { min: Big; max: Big } {
    const cap = this.dealBet.mul(CONFIG.raiseMaxMul).floor();
    return { min: this.dealBet, max: Big.min(cap, this.bet.add(this.coins.floor())) };
  }
  /** レイズできるのは「今の手札がノーペア」かつ「まだ交換が残っている」ときだけ */
  canRaise(): boolean {
    return (
      this.phase === 'draw' && this.drawsLeft > 0 && evaluateHand(this.hand).type === 'HIGH_CARD' &&
      this.raiseRange.max.gt(this.raiseRange.min)
    );
  }
  /** 上乗せした額 */
  get raised(): Big {
    return this.phase === 'draw' ? Big.max(0, this.bet.sub(this.dealBet)) : Big.ZERO;
  }
  /** 配当計算に使う額: DEAL 時の額 + 上乗せ分 × レイズ手数料 */
  get payBase(): Big {
    return this.dealBet.add(Big.max(0, this.bet.sub(this.dealBet)).mul(CONFIG.raisePayRatio)).floor();
  }
  /** カード選択中の掛け金変更 (上乗せのみ。DEAL 時の額までは戻せる)。実際の差額を返す */
  setRaise(newBet: BigLike): Big {
    if (!this.canRaise()) return Big.ZERO;
    const { min, max } = this.raiseRange;
    const b = Big.max(min, Big.min(max, Big.of(newBet).floor()));
    const diff = b.sub(this.bet);
    this.coins = this.coins.sub(diff);
    this.bet = b;
    this.stats.maxBet = Big.max(this.stats.maxBet, b);
    return diff;
  }

  /**
   * 山札から1枚引く。スート強化が無ければ普通に一番上。
   * 強化があれば「スートを確率で選ぶ → そのスートの一番上」。
   * 確率 p_s = 25% + b_s − (他スートのボーナス合計)/3 … 強化したスートはちょうど +b_s ポイント、
   * 他の3スートが均等に下がる (合計は常に100%)。残っていないスートは除外して正規化。
   */
  private drawOne(): Card {
    const hasBonus = SUITS.some((x) => this.suitBonus[x] > 0);
    if (!hasBonus) return this.deck.pop()!;
    const avail = SUITS.filter((x) => this.deck.some((c) => c.suit === x));
    const total = SUITS.reduce((a, x) => a + this.suitBonus[x], 0);
    const weights = avail.map((x) => Math.max(0, 0.25 + this.suitBonus[x] - (total - this.suitBonus[x]) / 3));
    let r = this.rng.next() * weights.reduce((a, b) => a + b, 0);
    let suit = avail[avail.length - 1];
    for (let k = 0; k < avail.length; k++) {
      r -= weights[k];
      if (r < 0) { suit = avail[k]; break; }
    }
    for (let k = this.deck.length - 1; k >= 0; k--) {
      if (this.deck[k].suit === suit) return this.deck.splice(k, 1)[0];
    }
    return this.deck.pop()!;
  }

  /** HOLD 以外を交換。位置は保ったまま。交換されたカードを index 付きで返す */
  draw(heldIds: Iterable<string>): { index: number; card: Card }[] {
    if (this.phase !== 'draw' || this.drawsLeft <= 0) return [];
    const held = new Set(heldIds);
    this.drawsLeft--;
    const replaced: { index: number; card: Card }[] = [];
    this.hand = this.hand.map((c, index) => {
      if (held.has(c.id)) return c;
      const card = this.drawOne();
      replaced.push({ index, card });
      return card;
    });
    return replaced;
  }

  /** 勝負。配当を払い、チケットを渡す */
  settle(): { result: ScoreResult; tickets: number } {
    if (this.phase !== 'draw') throw new Error('not in draw phase');
    const result = computeScore(this, this.hand, this.bet, this.payBase);
    this.nextPayMul = 1;
    this.coins = this.coins.add(result.total);
    this.streak = result.newStreak;
    this.gamesLeft--;
    this.phase = 'bet';
    this.playCounts[result.type]++;
    const tickets = this.modifiers.ticketsPerGame;
    this.tickets += tickets;
    const s = this.stats;
    s.gamesPlayed++;
    s.maxStreak = Math.max(s.maxStreak, this.streak);
    s.maxFever = Math.max(s.maxFever, result.fever);
    if (result.total.gt(s.bestHandScore)) {
      s.bestHandScore = result.total;
      s.bestHandType = result.type;
    }
    return { result, tickets };
  }

  /** ノルマを超えた分だけステージを進める (1ゲームで複数クリアもあり得る) */
  advanceClearedStages(): ClearResult {
    const slotsBefore = this.itemSlots;
    let stages = 0;
    // Big なのでコインもノルマも Infinity にならない。ノルマは超指数的に伸びるので必ず止まる
    while (this.coins.gte(this.quota)) {
      this.stage++;
      stages++;
    }
    const clearTickets = stages * CONFIG.ticketsPerClear;
    const unusedTickets = stages > 0 ? this.gamesLeft * CONFIG.ticketsPerUnusedGame : 0;
    this.tickets += clearTickets + unusedTickets;
    return { stages, clearTickets, unusedTickets, slotsGained: this.itemSlots - slotsBefore };
  }

  get bankrupt(): boolean { return this.coins.lt(CONFIG.minBet); }

  get isOver(): boolean {
    return this.phase === 'bet' && this.coins.lt(this.quota) && (this.gamesLeft <= 0 || this.bankrupt);
  }

  // ---------------- ショップ ----------------
  restock() {
    this.shop = rollItemChoices(this.rng, this.items, CONFIG.shopSize, 'stock');
    this.shopConsumables = rollItemChoices(this.rng, this.items, CONFIG.shopConsumables, 'consume');
    this.shopFresh = true;
  }

  private shelf(row: 'stock' | 'consume') { return row === 'stock' ? this.shop : this.shopConsumables; }

  canReroll(): boolean { return this.tickets >= CONFIG.rerollCost; }

  reroll() {
    if (!this.canReroll()) return;
    this.tickets -= CONFIG.rerollCost;
    this.restock();
  }

  canBuy(index: number, row: 'stock' | 'consume' = 'stock'): boolean {
    const def = this.shelf(row)[index];
    return !!def && this.tickets >= priceOf(def);
  }

  /** 即時消費アイテムを購入して即使用。表示用メッセージを返す */
  buyConsumable(index: number): string {
    const def = this.shopConsumables[index];
    if (!def || !this.canBuy(index, 'consume')) throw new Error('cannot buy');
    this.tickets -= priceOf(def);
    this.shopConsumables[index] = null;
    return def.onUse?.(this) ?? '';
  }

  /** 購入。スロット満杯なら replaceUid と入れ替え (手放した方は半額返金) */
  buy(index: number, replaceUid?: number): { inst: ItemInstance; refund: number } {
    const def = this.shop[index];
    if (!def || !this.canBuy(index, 'stock')) throw new Error('cannot buy');
    const refund = replaceUid != null ? this.sell(replaceUid) : 0;
    if (this.slotsFull) throw new Error('item slots full');
    this.tickets -= priceOf(def);
    this.shop[index] = null;
    return { inst: this.acquire(def), refund };
  }

  /** ベット中 (ゲームの外) なら売れる */
  get canSell(): boolean { return this.phase === 'bet'; }

  /** 所持アイテムを売ってチケットに換える。得たチケット数を返す */
  sell(uid: number): number {
    const inst = this.items.find((i) => i.uid === uid);
    if (!inst || !this.canSell) return 0;
    const value = sellValueOf(getItemDef(inst.defId), inst);
    this.removeItem(uid);
    this.tickets += value;
    return value;
  }

  removeItem(uid: number) {
    this.withGamesAdjust(() => {
      this.items = this.items.filter((i) => i.uid !== uid);
    });
  }

  /**
   * ゲーム数を増やすアイテムは「持っている間」だけ効く。
   * ステージ途中で手に入れたら残りゲームを増やし、手放したら減らす (最低1は残す) → 売り抜けできない
   */
  private withGamesAdjust(change: () => void) {
    const before = this.modifiers.games;
    change();
    const diff = this.modifiers.games - before;
    if (diff && this.gamesLeft > 0) this.gamesLeft = Math.max(1, this.gamesLeft + diff);
  }

  /** アイテムの並び替え。効果は左 (先頭) から順に発動するので、+倍 と ×倍 の順番で結果が変わる */
  moveItem(uid: number, dir: -1 | 1): boolean {
    const i = this.items.findIndex((it) => it.uid === uid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= this.items.length) return false;
    [this.items[i], this.items[j]] = [this.items[j], this.items[i]];
    return true;
  }

  acquire(def: ItemDef): ItemInstance {
    if (this.slotsFull) throw new Error('item slots full');
    const inst: ItemInstance = { uid: this.nextUid++, defId: def.id, data: {} };
    this.withGamesAdjust(() => this.items.push(inst));
    def.onAcquire?.(this, inst);
    return inst;
  }

  // ---------------- セーブ / ロード ----------------
  toJSON(): SaveData {
    return {
      v: SAVE_VERSION,
      seed: this.seed,
      rng: this.rng.state,
      stage: this.stage, coins: this.coins.toJSON(), tickets: this.tickets,
      gamesLeft: this.gamesLeft, drawsLeft: this.drawsLeft, phase: this.phase, bet: this.bet.toJSON(), dealBet: this.dealBet.toJSON(),
      deck: this.deck, hand: this.hand, items: this.items,
      shop: this.shop.map((d) => d?.id ?? null),
      shopConsumables: this.shopConsumables.map((d) => d?.id ?? null),
      handMul: this.handMul, suitMul: this.suitMul, suitBonus: this.suitBonus, nextPayMul: this.nextPayMul, playCounts: this.playCounts,
      streak: this.streak, stats: { ...this.stats, bestHandScore: this.stats.bestHandScore.toJSON(), maxBet: this.stats.maxBet.toJSON() },
      nextUid: this.nextUid,
    };
  }

  static fromJSON(d: SaveData): Game {
    if (d.v !== SAVE_VERSION) throw new Error('save version mismatch');
    const g = new Game(d.seed);
    g.rng.state = d.rng;
    Object.assign(g, {
      stage: d.stage, coins: Big.parse(d.coins), tickets: d.tickets, gamesLeft: d.gamesLeft, drawsLeft: d.drawsLeft,
      phase: d.phase, bet: Big.parse(d.bet), dealBet: Big.parse(d.dealBet ?? d.bet), deck: d.deck, hand: d.hand, items: d.items,
      handMul: { ...g.handMul, ...d.handMul }, suitMul: { ...g.suitMul, ...d.suitMul },
      suitBonus: { ...g.suitBonus, ...(d.suitBonus ?? {}) }, nextPayMul: d.nextPayMul ?? 1,
      playCounts: { ...g.playCounts, ...d.playCounts }, streak: d.streak, stats: {
        ...g.stats, ...d.stats,
        bestHandScore: Big.parse(d.stats?.bestHandScore ?? 0), maxBet: Big.parse(d.stats?.maxBet ?? 0),
      },
      shopFresh: false,
    });
    g.nextUid = d.nextUid;
    // 巨大数対応前のセーブで Infinity/NaN になっていたもの (JSON では null) は、そのステージに到達した最低額で救済する
    if (d.coins == null) {
      g.coins = g.prevQuota;
      if (g.phase === 'draw') g.phase = 'bet';
      g.bet = Big.ZERO;
      g.dealBet = Big.ZERO;
      g.hand = [];
    }
    const def = (id: string | null) => (id ? ITEM_LOOKUP(id) : null);
    g.shop = d.shop.map(def);
    g.shopConsumables = d.shopConsumables.map(def);
    return g;
  }
}

export const SAVE_VERSION = 1;

export interface SaveData {
  v: number;
  seed: number;
  rng: number;
  stage: number;
  /** 巨大な数は "仮数:指数" の文字列 (古いセーブは number) */
  coins: SavedNum;
  tickets: number;
  gamesLeft: number;
  drawsLeft: number;
  phase: Phase;
  bet: SavedNum;
  dealBet?: SavedNum;
  deck: Card[];
  hand: Card[];
  items: ItemInstance[];
  shop: (string | null)[];
  shopConsumables: (string | null)[];
  handMul: Record<HandType, number>;
  suitMul: Record<Suit, number>;
  suitBonus?: Record<Suit, number>;
  nextPayMul?: number;
  playCounts: Record<HandType, number>;
  streak: number;
  stats: Omit<RunStats, 'bestHandScore' | 'maxBet'> & { bestHandScore: SavedNum; maxBet: SavedNum };
  nextUid: number;
}

export type SavedNum = number | string;

/** 削除されたアイテムIDを含む古いセーブでも落ちないように */
function ITEM_LOOKUP(id: string): ItemDef | null {
  try {
    return getItemDef(id);
  } catch {
    return null;
  }
}
