import { rankLabel, SUIT_SYMBOL, SUITS, type Card } from '../game/cards';
import { CONFIG } from '../game/config';
import { Game, type ClearResult, type SaveData } from '../game/game';
import { evaluateHand, HAND_TYPES, HANDS, nearMiss } from '../game/hands';
import { describeItem, getItemDef, priceOf, RARITY_LABEL, sellValueOf, type ItemDef } from '../game/items';
import { parseSeed, randomSeed, seedToString } from '../game/rng';
import type { ScoreResult, StepSource } from '../game/scoring';
import { feverApplies } from '../game/scoring';
import { bestDiscard, handProfiles, oddsFor, suitRates, whatIf, type HandProfile } from '../game/odds';
import { fmt, fmtMult } from '../format';
import { Big, lerpBig } from '../game/big';
import { sfx } from '../fx/audio';
import { center, flash, floatText, pop, settings, shake, tween, vibrate, wait } from '../fx/effects';
import { Particles } from '../fx/particles';
import { openShareModal, type ShareInfo } from './share';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const TIER_WORDS = ['', 'NICE!', 'GREAT!!', 'AMAZING!!!', 'INSANE!!!!', 'GODLIKE!!!!!'];
const FACE_GLYPH: Record<number, string> = { 11: '♞', 12: '♛', 13: '♚' };
const PAY_HANDS = HAND_TYPES.filter((t) => t !== 'HIGH_CARD').reverse();
/** 配当表用の短い役名 (スマホ幅で切れないように) */
const SHORT_NAME: Partial<Record<string, string>> = { ROYAL_FLUSH: 'ロイヤル', STRAIGHT_FLUSH: 'ストフラ', FOUR: 'フォーカード', THREE: 'スリーカード' };
const SAVE_KEY = 'hp.save.v1';
const BEST_KEY = 'hp.best';

interface BestRecord { stage: number; coins: number | string; date: string }

/** 1, 2, 5, 10, 20, 50 … の「きりのいい」掛け金の段階 */
function niceStep(v: Big, dir: 1 | -1): Big {
  const exp = Math.floor(Math.max(0, v.log10()));
  const candidates: Big[] = [];
  for (let e = Math.max(0, exp - 1); e <= exp + 1; e++) for (const m of [1, 2, 5]) candidates.push(Big.fromLog10(e).mul(m).floor());
  return dir > 0 ? candidates.find((c) => c.gt(v)) ?? v.mul(2) : [...candidates].reverse().find((c) => c.lt(v)) ?? Big.ONE;
}

export class App {
  private game!: Game;
  private busy = true;
  /** 交換するカード (タップで選択)。選ばなかったカードが手元に残る */
  private marked = new Set<string>();
  private slots: HTMLElement[] = [];
  private displayedCoins: Big = Big.ZERO;
  /** ratio が数値なら「所持コインの◯%」で毎ゲーム自動追従、null なら固定額 */
  private betMode: { ratio: number | null; value: Big } = { ratio: CONFIG.defaultBetRatio, value: Big.ZERO };
  /** ラストゲームで自動 ALL IN にする前の掛け金設定 (次のステージで元に戻す) */
  private betBeforeLastGame: { ratio: number | null; value: Big } | null = null;
  /** DEAL 時点の掛け金設定。カード選択中の上乗せは次のゲームに持ち越さない */
  private betModeAtDeal: { ratio: number | null; value: Big } | null = null;
  private heartTimer = 0;
  private fx: Particles;

  private el = {
    app: $('app'),
    btnOdds: $<HTMLButtonElement>('btn-odds'),
    odds: $('odds'),
    stage: $('stage'),
    coins: $('coins'),
    coinIco: $('coin-ico'),
    quota: $('quota'),
    quotaRest: $('quota-rest'),
    quotaFill: $('quota-fill'),
    quotaBar: $('quota-bar'),
    games: $('games'),
    tickets: $('tickets'),
    fever: $('fever'),
    feverBox: $('fever-box'),
    streak: $('streak'),
    items: $('items'),
    paytable: $('paytable'),
    handName: $('hand-name'),
    base: $('base'),
    mult: $('mult'),
    feverX: $('fever-x'),
    slam: $('slam'),
    hand: $('hand'),
    betPanel: $('bet-panel'),
    bet: $('bet'),
    betDown: $<HTMLButtonElement>('bet-down'),
    betUp: $<HTMLButtonElement>('bet-up'),
    btnMain: $<HTMLButtonElement>('btn-main'),
    btnSub: $<HTMLButtonElement>('btn-sub'),
    btnSpeed: $<HTMLButtonElement>('btn-speed'),
    btnMute: $<HTMLButtonElement>('btn-mute'),
    btnShare: $<HTMLButtonElement>('btn-share'),
    overlay: $('overlay'),
    tooltip: $('tooltip'),
  };

  constructor() {
    this.fx = new Particles($<HTMLCanvasElement>('fx'));
    for (let i = 0; i < CONFIG.handSize; i++) {
      const s = document.createElement('div');
      s.className = 'slot';
      s.dataset.i = String(i);
      this.el.hand.appendChild(s);
      this.slots.push(s);
    }
    this.bindControls();
    this.refreshSettingButtons();
    this.showTitle();
  }

  // ============================================================
  // 入力
  // ============================================================
  private bindControls() {
    const e = this.el;
    document.addEventListener('pointerdown', () => sfx.unlock(), { capture: true });
    e.btnMain.addEventListener('click', () => void this.onMain());
    e.btnSub.addEventListener('click', () => void this.onSub());
    e.btnOdds.addEventListener('click', () => this.toggleOdds());
    e.odds.addEventListener('click', (ev) => {
      const act = (ev.target as HTMLElement).closest<HTMLElement>('[data-odds]')?.dataset.odds;
      if (act === 'close') this.toggleOdds(false);
      else if (act === 'tab-items' || act === 'tab-draw') {
        this.oddsTab = act === 'tab-items' ? 'items' : 'draw';
        sfx.click();
        this.renderOdds();
      }
      else if (act === 'best') this.applyBest();
    });
    e.betDown.addEventListener('click', () => this.stepBet(-1));
    e.betUp.addEventListener('click', () => this.stepBet(1));
    e.betPanel.querySelectorAll<HTMLButtonElement>('[data-ratio]').forEach((b) =>
      b.addEventListener('click', () => this.setBetRatio(Number(b.dataset.ratio))),
    );
    e.btnSpeed.addEventListener('click', () => {
      settings.setSpeed(settings.speed === 1 ? 2 : settings.speed === 2 ? 4 : 1);
      sfx.click();
      this.refreshSettingButtons();
    });
    e.btnMute.addEventListener('click', () => {
      sfx.setMuted(!sfx.muted);
      sfx.click();
      this.refreshSettingButtons();
    });
    e.btnShare.addEventListener('click', () => {
      if (this.game) void openShareModal(e.overlay, this.shareInfo(false, false), (m) => this.toast(m));
    });
    e.hand.addEventListener('click', (ev) => {
      const slot = (ev.target as HTMLElement).closest<HTMLElement>('.slot');
      if (slot) this.toggleMark(Number(slot.dataset.i));
    });
    e.items.addEventListener('pointerover', (ev) => this.showItemTip(ev.target as HTMLElement));
    e.items.addEventListener('pointerout', () => this.hideTip());
    e.items.addEventListener('click', (ev) => {
      const itemEl = (ev.target as HTMLElement).closest<HTMLElement>('[data-uid]');
      if (!itemEl) return;
      this.hideTip();
      if (this.busy || this.game.phase !== 'bet') return this.showItemTip(itemEl);
      void this.openItemDetail(Number(itemEl.dataset.uid), this.el.overlay);
    });
    // キーボード: 1-5 交換選択 / Enter・Space 決定 / S ショップ・勝負 / ↑↓ 掛け金
    addEventListener('keydown', (ev) => {
      if (!this.game || this.busy || this.el.overlay.childElementCount) return;
      if (/^[1-5]$/.test(ev.key)) this.toggleMark(Number(ev.key) - 1);
      else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); void this.onMain(); }
      else if (ev.key === 's') void this.onSub();
      else if (ev.key === 'ArrowUp') this.stepBet(1);
      else if (ev.key === 'ArrowDown') this.stepBet(-1);
    });
  }

  private refreshSettingButtons() {
    this.el.btnSpeed.textContent = `▶×${settings.speed}`;
    this.el.btnMute.textContent = sfx.muted ? '🔇' : '🔊';
  }

  private async onMain() {
    if (this.busy || !this.game) return;
    if (this.game.phase === 'bet') await this.deal();
    else if (this.marked.size === 0) {
      // 何も選んでいなければ交換せずに勝負
      this.busy = true;
      this.updateControls();
      await this.settle();
    } else await this.drawCards();
  }

  private async onSub() {
    if (this.busy || !this.game) return;
    this.busy = true;
    this.updateControls();
    if (this.game.phase === 'bet') {
      await this.openShop();
      this.busy = false;
      this.applyLastGameBet();
      this.renderBet();
      this.updateControls();
    } else {
      await this.settle(); // このまま勝負 (ドローせずに確定)
    }
  }

  // ============================================================
  // 掛け金
  // ============================================================
  private currentBet(): Big {
    const g = this.game;
    if (g.phase === 'draw') {
      // カード選択中: 手持ち全体 (掛け金 + 残りコイン) を基準に、DEAL 時の額〜上限の範囲
      const { min, max } = g.raiseRange;
      const want = this.betMode.ratio != null ? g.bet.add(g.coins).mul(this.betMode.ratio) : this.betMode.value;
      return Big.max(min, Big.min(max, want.floor()));
    }
    return this.betMode.ratio != null ? g.clampBet(g.coins.mul(this.betMode.ratio)) : g.clampBet(this.betMode.value);
  }

  /** ベット操作ができる状態か (ベット中、またはカード選択中) */
  private canEditBet(): boolean {
    const g = this.game;
    if (this.busy || !g) return false;
    return g.phase === 'bet' || g.canRaise();
  }

  private stepBet(dir: 1 | -1) {
    if (!this.canEditBet()) return;
    const g = this.game;
    const cur = g.phase === 'draw' ? g.bet : this.currentBet();
    const next = g.phase === 'draw' ? niceStep(cur, dir) : g.clampBet(niceStep(cur, dir));
    this.betMode = { ratio: null, value: next };
    sfx.bet(Math.round(Math.max(0, next.log10()) * Math.log2(10)));
    pop(this.el.bet, 1.2);
    this.applyRaise();
    this.renderBet();
  }

  private setBetRatio(r: number) {
    if (!this.canEditBet()) return;
    this.betMode = { ratio: r, value: Big.ZERO };
    if (r >= 1) {
      sfx.xmult(2);
      shake(this.el.app, 4);
    } else sfx.bet(Math.round(r * 20));
    pop(this.el.bet, 1.3);
    this.applyRaise();
    this.renderBet();
  }

  /** カード選択中なら、ベット設定を実際の掛け金に反映 (上乗せ分のコインが BET 枠へ飛ぶ) */
  private applyRaise() {
    const g = this.game;
    if (g.phase !== 'draw') return;
    const diff = g.setRaise(this.currentBet());
    if (diff.isZero) return;
    if (diff.sign > 0) {
      const from = center(this.el.coinIco);
      const to = center(this.el.base);
      this.fx.homingCoins(from.x, from.y, to.x, to.y, Math.min(20, 3 + Math.round(Math.max(0, diff.log10()) * Math.log2(10))), () => sfx.coinLand(Math.random() * 6));
      floatText(to.x, to.y - 30, `RAISE +${fmt(diff)}`, 'fx-mult');
      if (g.bet.gte(g.raiseRange.max)) floatText(to.x, to.y + 10, g.bet.gte(g.dealBet.mul(CONFIG.raiseMaxMul)) ? 'MAX ×2' : 'ALL IN', 'fx-break');
    }
    this.setFormula(g.payBase, null);
    this.renderRaiseNote();
    pop(this.el.base, 1.25);
    void this.countCoins(g.coins, 250);
    this.renderHUD();
    this.save();
  }

  private renderBet() {
    const g = this.game;
    const bet = this.currentBet();
    this.el.bet.textContent = fmt(bet);
    this.el.betPanel.querySelectorAll<HTMLElement>('[data-ratio]').forEach((b) =>
      b.classList.toggle('on', this.betMode.ratio === Number(b.dataset.ratio)),
    );
    const allIn = g.phase === 'draw' ? g.coins.lt(1) : bet.gte(g.coins.floor());
    this.el.betPanel.classList.toggle('all-in', allIn);
    this.el.betPanel.classList.toggle('raising', g.phase === 'draw');
    if (g.phase === 'bet') this.setFormula(bet, null);
    this.renderPaytable();
    this.updateControls();
  }

  // ============================================================
  // タイトル / 開始 / 再開
  // ============================================================
  private showTitle() {
    this.busy = true;
    document.body.classList.add('on-title');
    const best = this.loadBest();
    const save = this.loadSave();
    this.el.overlay.innerHTML = `
      <div class="screen title-screen">
        <div class="logo">${[...'HYPER'].map((c, i) => `<span style="--d:${i}">${c}</span>`).join('')}<br>${[...'POKER'].map((c, i) => `<span class="l2" style="--d:${i + 5}">${c}</span>`).join('')}</div>
        <p class="tagline">賭けろ。引け。稼げ。<br>ノルマは<b>指数関数的</b>に膨らんでいく。</p>
        ${save ? `<button class="btn btn-play big" id="continue">CONTINUE<small>STAGE ${save.stage} ・ 🪙 ${fmt(save.coins)}</small></button>` : ''}
        <button class="btn ${save ? '' : 'btn-play'} big" id="start">${save ? 'NEW GAME' : 'START'}</button>
        ${save ? '<div class="note">NEW GAME を始めると中断データは消えます</div>' : ''}
        ${best ? `<div class="best">BEST&nbsp; STAGE <b>${best.stage}</b> ・ 🪙 ${fmt(best.coins)}</div>` : ''}
        <details class="howto">
          <summary>遊び方</summary>
          <ul>
            <li><b>掛け金</b>を決めて DEAL → 5枚配られる</li>
            <li><b>交換したいカード</b>をタップして選ぶ → 交換ボタンで1回だけ引き直し</li>
            <li>配られた手が<b>ノーペアのときだけ</b>、交換前に<b>掛け金を上乗せ (レイズ)</b> できる。上限は DEAL 時の額の${CONFIG.raiseMaxMul}倍、上乗せ分の配当は ×${CONFIG.raisePayRatio}</li>
            <li>完成した役の<b>配当倍率 × 掛け金</b>が払い戻される (ワンペアは掛け金が戻るだけ)</li>
            <li>アイテムの倍率アップはワンペア以上に効く。<b>FEVER 倍率はツーペア以上</b>だけ</li>
            <li>ワンペア以上を<b>連続で作る</b>と FEVER が溜まる (ノーペアでリセット)</li>
            <li>各ステージ <b>${CONFIG.gamesPerStage}ゲーム以内</b>に所持コインをノルマまで増やせばクリア</li>
            <li>1ゲームごと・ステージクリアごとに <b>🎫チケット</b>。ショップでアイテムを買える</li>
            <li>アイテムは<b>ストック型</b> (スロット${CONFIG.itemSlots}枠・ステージ${CONFIG.slotMilestones.join('/')}で増加) と<b>即時消費型</b></li>
            <li>ゲーム数を使い切るか、コインが尽きたら GAME OVER</li>
            <li>進行は自動でブラウザに保存されます</li>
            <li>PC: 1-5 交換選択 / Enter 決定 / ↑↓ 掛け金 / S ショップ</li>
          </ul>
        </details>
        <input id="seed-input" class="seed-input" placeholder="シード (空欄でランダム)" maxlength="8" autocomplete="off">
      </div>`;
    const start = $('start');
    start.addEventListener('click', () => {
      sfx.unlock();
      sfx.fanfare(0);
      const seed = parseSeed(($('seed-input') as HTMLInputElement).value) ?? randomSeed();
      const c = center(start);
      this.fx.confetti(c.x, c.y, 80, -Math.PI / 2, Math.PI * 2, 14);
      flash('#ff2bd6', 300, 0.4);
      this.clearSave();
      void this.newRun(seed);
    });
    document.getElementById('continue')?.addEventListener('click', () => {
      sfx.unlock();
      sfx.fanfare(0);
      if (save) void this.continueRun(save);
    });
  }

  private prepareRun() {
    this.el.overlay.innerHTML = '';
    document.body.classList.remove('dead', 'on-title', 'last-game');
    this.syncHeartbeat();
    this.clearMarks();
    this.slots.forEach((s) => (s.innerHTML = ''));
    this.betMode = { ratio: CONFIG.defaultBetRatio, value: Big.ZERO };
    this.betBeforeLastGame = null;
    (window as unknown as { __hp: unknown }).__hp = { app: this, game: this.game };
  }

  private async newRun(seed: number) {
    this.busy = true;
    this.game = new Game(seed);
    this.displayedCoins = this.game.coins;
    this.prepareRun();
    this.renderAll();
    await this.beginStage(true);
    this.enterBetPhase();
  }

  private async continueRun(data: SaveData) {
    this.busy = true;
    try {
      this.game = Game.fromJSON(data);
    } catch {
      this.toast('セーブデータを読み込めませんでした');
      this.clearSave();
      this.showTitle();
      return;
    }
    const g = this.game;
    this.displayedCoins = g.coins;
    this.prepareRun();
    this.renderAll();
    if (g.phase === 'draw') {
      // 配られた手札の途中から再開 (乱数状態も保存しているので、引き直しても同じ結果になる)
      g.hand.forEach((c, i) => this.slots[i].appendChild(this.makeCard(c, false)));
      this.enterDrawPhase();
      return;
    }
    if (await this.resolveClears()) return this.enterBetPhase();
    if (g.isOver) return this.gameOver();
    this.enterBetPhase();
  }

  // ============================================================
  // フェーズ
  // ============================================================
  private enterBetPhase() {
    const g = this.game;
    document.body.dataset.phase = 'bet';
    this.slots.forEach((s) => s.firstElementChild?.classList.add('spent'));
    this.clearMarks();
    if (this.betModeAtDeal) {
      this.betMode = this.betModeAtDeal;
      this.betModeAtDeal = null;
    }
    const lastGame = this.applyLastGameBet();
    this.renderRaiseNote();
    this.el.handName.className = 'hand-name dim';
    this.el.handName.innerHTML = `掛け金を決めて <b>DEAL</b>${lastGame ? '<small class="boost">🔥 ラストゲーム: ALL IN にセット済み</small>' : ''}${g.nextPayMul > 1 ? `<small class="boost">⚡ 次のゲームの払い戻し ×${g.nextPayMul}</small>` : ''}`;
    this.el.feverX.className = 'fever-x';
    this.renderHUD();
    this.busy = false;
    this.renderBet();
    this.save();
  }

  /**
   * ステージ最後のゲームはデフォルトで ALL IN。
   * ラストゲームの時点でノルマ未達 = 外せば GAME OVER なので、出し惜しみする理由がない。
   * ゲーム数が増えた (⏱️ 購入) / 次ステージに進んだら元の設定に戻す
   */
  private applyLastGameBet(): boolean {
    const lastGame = this.game.gamesLeft === 1;
    if (lastGame && !this.betBeforeLastGame) {
      this.betBeforeLastGame = this.betMode;
      this.betMode = { ratio: 1, value: Big.ZERO };
    } else if (!lastGame && this.betBeforeLastGame) {
      this.betMode = this.betBeforeLastGame;
      this.betBeforeLastGame = null;
    }
    return lastGame;
  }

  private enterDrawPhase() {
    document.body.dataset.phase = 'draw';
    this.renderHUD();
    this.setFormula(this.game.payBase, null);
    this.renderRaiseNote();
    this.updatePreview();
    this.busy = false;
    this.updateControls();
  }

  private updateControls() {
    const g = this.game;
    if (!g) return;
    const bet = g.phase === 'bet';
    const e = this.el;
    const editable = this.canEditBet();
    e.btnOdds.hidden = this.busy;
    e.betPanel.classList.toggle('locked', !editable);
    e.betPanel.querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.disabled = !editable));
    // カード選択中: DEAL 時の額より下げる操作・上限を超える操作は押せなくする
    const allInBtn = e.betPanel.querySelector<HTMLButtonElement>('[data-ratio="1"]')!;
    allInBtn.textContent = g.phase === 'draw' ? 'MAX' : 'ALL IN';
    if (g.phase === 'draw' && editable) {
      const { min, max } = g.raiseRange;
      e.betPanel.querySelector<HTMLButtonElement>('#bet-down')!.disabled = g.bet.lte(min);
      e.betPanel.querySelector<HTMLButtonElement>('#bet-up')!.disabled = g.bet.gte(max);
      e.betPanel.querySelectorAll<HTMLButtonElement>('[data-ratio]').forEach((b) => {
        const target = Big.min(max, g.bet.add(g.coins).mul(Number(b.dataset.ratio)).floor());
        b.disabled = target.lte(min) && Number(b.dataset.ratio) < 1;
      });
    }
    if (bet) {
      e.btnMain.textContent = 'DEAL';
      e.btnSub.textContent = '🎫 SHOP';
      e.btnMain.disabled = this.busy || !g.canDeal(this.currentBet());
    } else {
      const n = this.marked.size;
      e.btnMain.textContent = g.drawsLeft <= 0 || n === 0 ? '勝負!' : `${n}枚 交換${g.drawsLeft > 1 ? ` (残り${g.drawsLeft})` : ''}`;
      e.btnSub.textContent = 'このまま勝負';
      e.btnMain.disabled = this.busy;
    }
    e.btnSub.disabled = this.busy;
    e.btnMain.classList.toggle('ready', !e.btnMain.disabled);
  }

  // ============================================================
  // 1ゲーム: DEAL → 交換 → 勝負
  // ============================================================
  private async deal() {
    const g = this.game;
    const bet = this.currentBet();
    if (!g.canDeal(bet)) return sfx.deny();
    this.busy = true;
    this.updateControls();
    const allIn = bet.gte(g.coins.floor());
    const last = g.gamesLeft === 1 && g.coins.lt(g.quota);
    this.betModeAtDeal = { ...this.betMode };
    await this.clearTable();
    g.deal(bet);
    this.save();

    // 掛け金がコインカウンターから BET 枠へ
    const from = center(this.el.coinIco);
    const to = center(this.el.base);
    this.fx.homingCoins(from.x, from.y, to.x, to.y, Math.min(30, 5 + Math.round(Math.max(0, bet.log10()) * Math.log2(10) * 2)), () => sfx.coinLand(Math.random() * 6));
    this.setFormula(bet, null);
    pop(this.el.base, 1.3);
    void this.countCoins(g.coins, 350);
    if (allIn) await this.allInBanner();
    this.renderHUD();
    this.updateControls();

    // 裏向きで配ってから1枚ずつめくる
    const els = g.hand.map((c, i) => {
      const el = this.makeCard(c, true);
      this.slots[i].appendChild(el);
      this.flyIn(el, i);
      return el;
    });
    await wait(420 + els.length * 70);
    for (let i = 0; i < els.length; i++) {
      if (last) {
        sfx.thump(i);
        shake(this.el.app, 3 + i);
        await wait(260);
      }
      this.flip(els[i], i);
      await wait(90);
    }
    await wait(200);
    this.enterDrawPhase();
  }

  private toggleMark(i: number) {
    const g = this.game;
    if (this.busy || g?.phase !== 'draw' || g.drawsLeft <= 0) return;
    const card = g.hand[i];
    const el = this.slots[i].firstElementChild as HTMLElement | null;
    if (!card || !el) return;
    if (this.marked.has(card.id)) {
      this.marked.delete(card.id);
      el.classList.remove('marked');
      sfx.deselect();
    } else {
      this.marked.add(card.id);
      el.classList.add('marked');
      sfx.select(this.marked.size - 1);
      const p = center(el);
      this.fx.sparks(p.x, p.y + 30, 6, '#ff3fa4', 4);
    }
    this.updateControls();
    if (this.oddsOpen) this.renderOdds();
  }

  private clearMarks() {
    this.marked.clear();
    this.slots.forEach((s) => s.firstElementChild?.classList.remove('marked'));
  }

  private async drawCards() {
    const g = this.game;
    this.busy = true;
    this.toggleOdds(false);
    this.updateControls();
    if (g.drawsLeft <= 0) return this.settle();
    // Game.draw は「残すカード」を受け取る: 選ばれていないカードを渡す
    const replaced = g.draw(g.hand.filter((c) => !this.marked.has(c.id)).map((c) => c.id));
    this.clearMarks();
    this.save();
    if (replaced.length) {
      sfx.discard();
      for (const { index } of replaced) {
        const old = this.slots[index].firstElementChild as HTMLElement | null;
        if (old) this.flyOut(old, index);
      }
      await wait(300);
      const els = replaced.map(({ index, card }, k) => {
        const el = this.makeCard(card, true);
        this.slots[index].appendChild(el);
        this.flyIn(el, k);
        return el;
      });
      await wait(400 + els.length * 70);
      // 強い役が完成するなら最後の1枚をじらす
      const finalTier = HANDS[evaluateHand(g.hand).type].tier;
      for (let k = 0; k < els.length; k++) {
        const lastGame = document.body.classList.contains('last-game');
        if (k === els.length - 1 && (finalTier >= HANDS.STRAIGHT.tier || lastGame)) await this.squeeze(els[k], lastGame);
        this.flip(els[k], k);
        await wait(110);
      }
      await wait(200);
    }
    if (g.drawsLeft > 0) {
      this.updatePreview();
      this.busy = false;
      this.updateControls();
      return;
    }
    await this.settle();
  }

  private async settle() {
    const g = this.game;
    this.toggleOdds(false);
    this.clearMarks();
    const clutch = g.gamesLeft === 1 && g.coins.add(g.bet).lt(g.quota);
    const { result, tickets } = g.settle();
    this.save();
    await this.animateScore(result);
    if (clutch && g.coins.gte(g.quota)) await this.clutchBanner();
    else if (clutch) await this.lastGameFail();
    await this.ticketGain(tickets);
    if (!(await this.resolveClears()) && g.isOver) return this.gameOver();
    if (g.gamesLeft === 1 && g.coins.lt(g.quota)) {
      this.renderHUD();
      await this.lastGameWarning();
    }
    this.enterBetPhase();
  }

  // ============================================================
  // カード
  // ============================================================
  private makeCard(c: Card, facedown: boolean): HTMLElement {
    const el = document.createElement('div');
    const face = c.rank >= 11 && c.rank <= 13;
    el.className = `card suit-${c.suit}${face ? ' face' : ''}${c.rank === 14 ? ' ace' : ''}${facedown ? ' facedown' : ''}`;
    el.dataset.id = c.id;
    const r = rankLabel(c.rank);
    const s = SUIT_SYMBOL[c.suit];
    el.innerHTML = `
      <div class="card-inner">
        <div class="cface front">
          <div class="c-corner"><b>${r}</b><i>${s}</i></div>
          <div class="c-center">${face ? `<span class="glyph">${FACE_GLYPH[c.rank]}</span>` : s}</div>
          <div class="c-corner br"><b>${r}</b><i>${s}</i></div>
        </div>
        <div class="cface back"></div>
      </div>
      <div class="hold-tag">交換</div>`;
    return el;
  }

  private flyIn(el: HTMLElement, order: number) {
    const r = el.getBoundingClientRect();
    el.animate(
      [
        { transform: `translate(${innerWidth - r.left}px, ${-r.top - 80}px) rotate(-160deg) scale(.5)`, opacity: 0 },
        { transform: 'translate(0,0) rotate(0) scale(1)', opacity: 1 },
      ],
      { duration: 380 / settings.speed, delay: (order * 70) / settings.speed, easing: 'cubic-bezier(.2,.9,.3,1.15)', fill: 'backwards' },
    );
    setTimeout(() => sfx.deal(order), (order * 70) / settings.speed);
  }

  private flyOut(el: HTMLElement, order: number) {
    el.animate(
      [{ transform: 'translate(0,0) rotate(0)', opacity: 1 }, { transform: `translate(${(order - 2) * 30}px, 240px) rotate(${(order - 2) * 25 + 40}deg)`, opacity: 0 }],
      { duration: 300 / settings.speed, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' },
    ).onfinish = () => el.remove();
  }

  private flip(el: HTMLElement, i: number) {
    el.classList.remove('facedown');
    sfx.flip(i);
    const p = center(el);
    this.fx.sparks(p.x, p.y, 5, '#ffffff', 3);
  }

  /** 最後の1枚をじらしてからめくる */
  private async squeeze(el: HTMLElement, long = false) {
    el.classList.add('squeeze');
    document.body.classList.add('suspense');
    const n = long ? 10 : 6;
    for (let i = 0; i < n; i++) {
      sfx.squeeze(i * 2);
      if (long && i % 3 === 0) sfx.thump(i);
      await wait((long ? 170 : 130) - i * 8);
    }
    el.classList.remove('squeeze');
    document.body.classList.remove('suspense');
    flash('#ffffff', 250, 0.5);
    const p = center(el);
    this.fx.ring(p.x, p.y, '#ffd34d', 160);
    this.fx.stars(p.x, p.y, 24);
  }

  private async clearTable() {
    const olds = this.slots.map((s) => s.firstElementChild as HTMLElement | null);
    olds.forEach((el, i) => el && this.flyOut(el, i));
    if (olds.some(Boolean)) await wait(260);
  }

  // ============================================================
  // スコア演出
  // ============================================================
  private async animateScore(r: ScoreResult) {
    const info = HANDS[r.type];
    const hn = this.el.handName;
    hn.textContent = r.type === 'HIGH_CARD' ? 'ノーペア' : info.name;
    hn.className = `hand-name reveal tier-${info.tier}`;
    sfx.handReveal(info.tier);
    shake(this.el.app, 2 + info.tier * 1.5);
    const hp = center(hn);
    this.fx.sparks(hp.x, hp.y, 10 + info.tier * 6, info.tier >= 5 ? '#ffd34d' : '#22e6ff', 6 + info.tier);
    if (info.tier >= 7) {
      flash('#ffd34d', 400, 0.4);
      this.fx.stars(hp.x, hp.y, 30);
    }
    this.renderPaytable(r.type, r.type !== 'HIGH_CARD');
    const first = r.steps[0];
    this.setFormula(first.base, first.mult);
    pop(this.el.mult, 1.3);
    // 役に関係ないカードは暗く
    const scoringIds = new Set(r.scoring.map((c) => c.id));
    this.slots.forEach((s) => {
      const el = s.firstElementChild as HTMLElement | null;
      if (el && (!scoringIds.has(el.dataset.id!) || r.type === 'HIGH_CARD')) el.classList.add('dim');
    });
    await wait(450);

    let i = 0;
    for (const step of r.steps.slice(1)) {
      const srcEl = this.sourceEl(step.src);
      const p = srcEl ? center(srcEl) : center(this.el.mult);
      if (srcEl) {
        pop(srcEl, 1.25, (Math.random() - 0.5) * 14);
        srcEl.classList.remove('hit');
        void srcEl.offsetWidth;
        srcEl.classList.add('hit');
      }
      this.setFormula(step.base, step.mult);
      if (step.fx === 'card') {
        sfx.chip(i);
        this.fx.sparks(p.x, p.y, 8, '#22e6ff', 5);
      } else if (step.fx === 'base') {
        floatText(p.x, p.y - 30, step.label, 'fx-base');
        pop(this.el.base, 1.35);
        sfx.chip(i);
      } else if (step.fx === 'mult') {
        floatText(p.x, p.y - 30, step.label, 'fx-mult');
        pop(this.el.mult, 1.35);
        sfx.mult(i);
        this.fx.sparks(p.x, p.y, 10, '#ff2bd6', 6);
      } else if (step.fx === 'xmult') {
        floatText(p.x, p.y - 30, step.label, 'fx-xmult');
        pop(this.el.mult, 1.7, 8);
        sfx.xmult(i);
        flash('#ff2bd6', 220, 0.25);
        shake(this.el.app, 8);
        vibrate(30);
        this.fx.stars(p.x, p.y, 16, '#ff7be8');
        this.fx.ring(p.x, p.y, '#ff2bd6', 120);
      }
      i++;
      await wait(Math.max(85, 300 * Math.pow(0.88, i)));
    }

    // FEVER
    const fx = this.el.feverX;
    if (r.feverBroken) {
      this.el.feverBox.classList.add('broken');
      const p = center(this.el.feverBox);
      floatText(p.x, p.y + 20, 'FEVER BREAK…', 'fx-break');
      sfx.feverBreak();
      shake(this.el.app, 10);
      this.fx.sparks(p.x, p.y, 40, '#9aa', 10);
      await wait(500);
      this.el.feverBox.classList.remove('broken');
    } else if (r.fever > 1 && r.win) {
      fx.textContent = `×${r.fever.toFixed(2)}`;
      fx.className = 'fever-x show';
      pop(fx, 1.6, -6);
      sfx.feverUp(r.newStreak);
      const p = center(fx);
      this.fx.sparks(p.x, p.y, 20, '#ff9d00', 8);
      await wait(400);
    }
    this.renderHUD();

    if (r.win) await this.slamTotal(r);
    else await this.loseAnim(r);
  }

  private tierFor(r: ScoreResult): number {
    const g = this.game;
    const odds = r.total.ratio(Big.max(1, r.bet));
    if (odds < 1.01) return 0;
    const before = g.coins.sub(r.total);
    const ratio = r.total.ratio(Big.max(1, g.quota.sub(before)));
    const byNeed = ratio < 0.15 ? 0 : ratio < 0.35 ? 1 : ratio < 0.7 ? 2 : ratio < 1.5 ? 3 : ratio < 4 ? 4 : 5;
    const byOdds = odds < 2 ? 0 : odds < 4 ? 1 : odds < 8 ? 2 : odds < 25 ? 3 : odds < 100 ? 4 : 5;
    return Math.min(5, Math.max(byNeed, byOdds));
  }

  private async slamTotal(r: ScoreResult) {
    const tier = this.tierFor(r);
    const s = this.el.slam;
    const odds = r.total.ratio(Big.max(1, r.bet));
    s.innerHTML = `<div class="slam-num">+${fmt(r.total)}</div><div class="slam-odds">BET ×${fmtMult(Math.floor(odds * 100) / 100)}</div>${TIER_WORDS[tier] ? `<div class="slam-word">${TIER_WORDS[tier]}</div>` : ''}`;
    s.className = `slam show tier-${tier}`;
    sfx.slam(tier);
    shake(this.el.app, 4 + tier * 5);
    vibrate(tier >= 3 ? [40, 30, 80] : 20 + tier * 10);
    const c = center(s);
    this.fx.ring(c.x, c.y, '#ffd34d', 140 + tier * 60);
    this.fx.sparks(c.x, c.y, 20 + tier * 20, '#ffd34d', 8 + tier * 2);
    this.fx.coins(c.x, c.y, 8 + tier * 14, 8 + tier * 2);
    if (tier >= 3) flash(tier >= 5 ? '#ffffff' : '#ffd34d', 450, 0.3 + tier * 0.08);
    if (tier >= 4) {
      this.fx.rain(60 * tier);
      this.fx.ring(c.x, c.y, '#ff2bd6', 400);
    }
    if (tier >= 5) {
      document.body.classList.add('rainbow');
      setTimeout(() => document.body.classList.remove('rainbow'), 2200);
    }
    await wait(550 + tier * 120);

    let landed = 0;
    const [tx, ty] = this.coinTarget();
    this.fx.homingCoins(c.x, c.y, tx, ty, Math.min(70, 10 + tier * 12), () => {
      landed++;
      if (landed % 2 === 0) sfx.coinLand(landed / 2);
      this.el.coinIco.classList.remove('bump');
      void this.el.coinIco.offsetWidth;
      this.el.coinIco.classList.add('bump');
    });
    await wait(300);
    s.classList.add('out');
    await this.countCoins(this.game.coins, 650 + tier * 250);
    s.className = 'slam';
  }

  private async loseAnim(r: ScoreResult) {
    const s = this.el.slam;
    const miss = nearMiss(this.game.hand);
    s.innerHTML = `<div class="slam-num lose">LOSE</div><div class="slam-odds">-${fmt(r.bet)}</div>${miss ? `<div class="slam-miss">惜しい! ${miss}</div>` : ''}`;
    s.className = 'slam show lose';
    sfx.lose();
    if (miss) setTimeout(() => sfx.nearMiss(), 350 / settings.speed);
    shake(this.el.app, 3);
    await wait(miss ? 1300 : 900);
    s.classList.add('out');
    await wait(300);
    s.className = 'slam';
    this.setCoins(this.game.coins);
  }

  private async ticketGain(n: number) {
    if (n <= 0) return;
    const p = center(this.el.tickets);
    floatText(p.x, p.y - 10, `+${n} 🎫`, 'fx-ticket');
    sfx.ticket();
    pop(this.el.tickets.parentElement, 1.25, 4);
    this.fx.sparks(p.x, p.y, 12, '#7cff6b', 5);
    this.renderHUD();
    await wait(380);
  }

  private coinTarget(): [number, number] {
    const p = center(this.el.coinIco);
    return [p.x, p.y];
  }

  private async countCoins(to: Big, ms: number) {
    const from = this.displayedCoins;
    let lastTick = 0;
    let n = 0;
    this.el.coins.classList.add('counting');
    await tween(0, 1, ms, (t) => {
      this.setCoins(lerpBig(from, to, t));
      const now = performance.now();
      if (now - lastTick > 45 && to.gt(from)) {
        lastTick = now;
        sfx.tick(n++);
      }
    });
    this.setCoins(to);
    this.el.coins.classList.remove('counting');
    pop(this.el.coins, 1.15);
  }

  private sourceEl(src: StepSource): HTMLElement | null {
    if (src.kind === 'card') return this.el.hand.querySelector(`[data-id="${src.cardId}"]`);
    if (src.kind === 'item') return this.el.items.querySelector(`[data-uid="${src.uid}"]`);
    if (src.kind === 'buff') return this.el.paytable.querySelector('.on') ?? this.el.handName;
    return this.el.handName;
  }

  // ============================================================
  // ステージ進行
  // ============================================================
  /** ノルマ突破を処理。クリアがあれば演出→チケット→ショップ→次ステージまで行い true */
  private async resolveClears(): Promise<boolean> {
    if (this.game.coins.lt(this.game.quota)) return false;
    const r = this.game.advanceClearedStages();
    if (r.stages === 0) return false;
    this.save();
    await this.celebrateClear(r.stages);
    await this.clearBonus(r);
    if (r.slotsGained > 0) await this.slotUp(r.slotsGained);
    await this.beginStage(false);
    return true;
  }

  private async beginStage(first: boolean) {
    const g = this.game;
    const gains = g.startStage();
    this.save();
    this.renderAll();
    await this.clearTable();
    if (!first) await this.openShop();
    await this.stageIntro();
    for (const gain of gains) {
      const itemEl = this.el.items.querySelector(`[data-uid="${gain.uid}"]`);
      if (itemEl) {
        const p = center(itemEl);
        pop(itemEl, 1.5, 10);
        floatText(p.x, p.y, `+${fmt(gain.coins)}`, 'fx-coin');
        this.fx.homingCoins(p.x, p.y, ...this.coinTarget(), 14, () => sfx.coinLand(Math.random() * 10));
        sfx.chip(4);
      }
      await this.countCoins(this.displayedCoins.add(gain.coins), 600);
    }
    this.setCoins(g.coins);
    if (gains.length) await this.resolveClears();
  }

  private async stageIntro() {
    const g = this.game;
    const b = document.createElement('div');
    b.className = 'stage-intro';
    b.innerHTML = `<div class="si-stage">STAGE ${g.stage}</div><div class="si-quota">ノルマ 🪙 ${fmt(g.quota)}</div><div class="si-goal">あと ${fmt(Big.max(0, g.quota.sub(g.coins)))} を <b>${g.gamesLeft}ゲーム</b> 以内に!</div>`;
    this.el.overlay.appendChild(b);
    sfx.handReveal(Math.min(9, g.stage));
    await wait(1200);
    b.remove();
  }

  private async celebrateClear(n: number) {
    const g = this.game;
    const b = document.createElement('div');
    b.className = 'clear-banner';
    b.innerHTML = `
      <div class="cb-main">${n > 1 ? `${n}× CLEAR!!` : 'STAGE CLEAR!'}</div>
      <div class="cb-sub">${n > 1 ? `${n}ステージ同時突破!!` : `STAGE ${g.stage - 1} → ${g.stage}`}</div>`;
    this.el.overlay.appendChild(b);
    sfx.fanfare(n);
    vibrate([60, 40, 60, 40, 150]);
    flash('#ffd34d', 600, 0.6);
    shake(this.el.app, 18 + n * 4);
    const w = innerWidth, h = innerHeight;
    this.fx.confetti(0, h, 120, -Math.PI / 3, 0.8, 26);
    this.fx.confetti(w, h, 120, (-Math.PI * 2) / 3, 0.8, 26);
    this.fx.rain(120 + n * 60);
    setTimeout(() => {
      this.fx.confetti(w / 2, h, 100, -Math.PI / 2, 0.6, 28);
      this.fx.stars(w / 2, h / 3, 40);
    }, 350);
    this.el.stage.textContent = String(g.stage);
    pop(this.el.stage, 1.8, 10);
    await wait(1900);
    b.classList.add('out');
    await wait(250);
    b.remove();
  }

  private async clearBonus(r: ClearResult) {
    const b = document.createElement('div');
    b.className = 'bonus-panel';
    const lines: [string, number][] = [['クリアボーナス', r.clearTickets], ['残りゲームボーナス', r.unusedTickets]];
    b.innerHTML = lines.map(([l, n]) => `<div class="bp-line"><span>${l}</span><b>+${n} 🎫</b></div>`).join('');
    this.el.overlay.appendChild(b);
    const rows = [...b.querySelectorAll<HTMLElement>('.bp-line')];
    for (let k = 0; k < rows.length; k++) {
      rows[k].classList.add('show');
      if (lines[k][1] > 0) sfx.ticket();
      await wait(380);
    }
    this.renderHUD();
    pop(this.el.tickets.parentElement, 1.3);
    await wait(700);
    b.classList.add('out');
    await wait(250);
    b.remove();
  }

  private async slotUp(n: number) {
    const b = document.createElement('div');
    b.className = 'clear-banner slot-up';
    b.innerHTML = `<div class="cb-main">アイテム枠 +${n}!</div><div class="cb-sub">スロット ${this.game.itemSlots} 枠</div>`;
    this.el.overlay.appendChild(b);
    sfx.reveal('legendary');
    flash('#22e6ff', 500, 0.5);
    this.renderItems();
    const slot = this.el.items.querySelector<HTMLElement>('.item.empty:last-child');
    if (slot) {
      slot.classList.add('new');
      const p = center(slot);
      this.fx.stars(p.x, p.y, 40, '#22e6ff');
    }
    await wait(1600);
    b.remove();
  }

  private async lastGameWarning() {
    const g = this.game;
    const b = document.createElement('div');
    b.className = 'last-banner';
    b.innerHTML = `
      <div class="lb-bar top"></div><div class="lb-bar bottom"></div>
      <div class="lb-tape">⚠ WARNING ⚠ WARNING ⚠ WARNING ⚠ WARNING ⚠ WARNING ⚠</div>
      <div class="lb-main" data-text="LAST GAME">LAST GAME</div>
      <div class="lb-sub">あと 🪙 <b>${fmt(g.quota.sub(g.coins))}</b></div>
      <div class="lb-note">外せば GAME OVER</div>`;
    this.el.overlay.appendChild(b);
    sfx.siren();
    flash('#ff1e3c', 500, 0.55);
    vibrate([60, 60, 60, 60, 200]);
    shake(this.el.app, 14);
    await wait(700);
    sfx.heartbeat();
    shake(this.el.app, 8);
    await wait(1200);
    b.classList.add('out');
    await wait(250);
    b.remove();
  }

  /** ラストゲームでノルマを超えた: 逆転クリア */
  private async clutchBanner() {
    const b = document.createElement('div');
    b.className = 'clutch-banner';
    b.innerHTML = '<div class="cl-main">逆転!!</div><div class="cl-sub">CLUTCH CLEAR</div>';
    document.body.classList.remove('last-game');
    this.syncHeartbeat();
    this.el.overlay.appendChild(b);
    sfx.clutch();
    flash('#ffffff', 300, 0.9);
    await wait(120);
    flash('#ffd34d', 700, 0.6);
    shake(this.el.app, 26);
    vibrate([100, 50, 100, 50, 300]);
    const w = innerWidth, h = innerHeight;
    this.fx.confetti(0, h, 150, -Math.PI / 3, 0.9, 28);
    this.fx.confetti(w, h, 150, (-Math.PI * 2) / 3, 0.9, 28);
    this.fx.ring(w / 2, h / 2, '#ffd34d', 400);
    this.fx.stars(w / 2, h / 2, 60);
    await wait(1600);
    b.remove();
  }

  /** ラストゲームで届かなかった */
  private async lastGameFail() {
    document.body.classList.add('flatline');
    sfx.flatline();
    flash('#ff1e3c', 900, 0.5);
    shake(this.el.app, 20);
    vibrate(600);
    await wait(1300);
    document.body.classList.remove('flatline');
  }

  /** ラストゲーム中は心音を鳴らし続ける (カード選択中は速く) */
  private syncHeartbeat() {
    const on = document.body.classList.contains('last-game') && !document.body.classList.contains('dead');
    const fast = this.game?.phase === 'draw';
    const key = on ? (fast ? 2 : 1) : 0;
    if (key === Number(document.body.dataset.heart ?? 0)) return;
    document.body.dataset.heart = String(key);
    clearInterval(this.heartTimer);
    this.heartTimer = 0;
    if (!on) return;
    const beat = () => {
      sfx.thump(0);
      setTimeout(() => sfx.thump(1), 160);
    };
    beat();
    this.heartTimer = window.setInterval(beat, fast ? 650 : 1000);
  }

  private async allInBanner() {
    const b = document.createElement('div');
    b.className = 'allin-banner';
    b.innerHTML = '<div>ALL IN!!</div>';
    this.el.overlay.appendChild(b);
    sfx.allIn();
    vibrate([20, 30, 20, 30, 120]);
    await wait(700);
    flash('#ff1e3c', 400, 0.45);
    shake(this.el.app, 16);
    await wait(500);
    b.remove();
  }

  // ============================================================
  // ショップ
  // ============================================================
  private openShop(): Promise<void> {
    const g = this.game;
    const screen = document.createElement('div');
    screen.className = 'screen shop-screen';
    this.el.overlay.appendChild(screen);

    const cardHtml = (d: ItemDef | null, i: number, row: 'stock' | 'consume') => {
      if (!d) return `<div class="item-card sold ${row}"><div class="ic-inner"><div class="ic-front"><div class="sold-label">SOLD</div></div></div></div>`;
      const afford = g.tickets >= priceOf(d);
      return `
        <button class="item-card ${row} rarity-${d.rarity}${afford ? '' : ' poor'}" data-row="${row}" data-i="${i}">
          <div class="ic-inner">
            <div class="ic-back">?</div>
            <div class="ic-front">
              <div class="ic-rarity">${row === 'consume' ? '即時' : RARITY_LABEL[d.rarity]}</div>
              <div class="ic-icon">${d.icon}</div>
              <div class="ic-name">${d.name}</div>
              <div class="ic-desc">${describeItem(d)}</div>
              <div class="ic-price">🎫 ${priceOf(d)}</div>
              ${d.onUse && !/(boost_|suit_|deal_|studyNote)/.test(d.id) ? '' : `<span class="ic-compare" data-compare="${row}:${i}" title="買ったらどう変わるか (長押しでも開く)">📊</span>`}
            </div>
          </div>
        </button>`;
    };

    const render = () => {
      const fresh = g.shopFresh;
      g.shopFresh = false;
      screen.innerHTML = `
        <div class="shop-head"><h2>SHOP</h2><div class="shop-tickets">🎫 <b>${g.tickets}</b></div></div>
        <div class="shop-sec"><h4>ストック <small>スロットに入れて持ち続ける (${g.items.length}/${g.itemSlots})</small></h4>
          <div class="pick-slots">${this.slotsHtml()}</div>
          <div class="pick-cards">${g.shop.map((d, i) => cardHtml(d, i, 'stock')).join('')}</div>
        </div>
        <div class="shop-sec"><h4>即時消費 <small>買った瞬間に効果発動</small></h4>
          <div class="pick-cards">${g.shopConsumables.map((d, i) => cardHtml(d, i, 'consume')).join('')}</div>
        </div>
        <div class="shop-btns">
          <button class="btn" data-act="reroll" ${g.canReroll() ? '' : 'disabled'}>🔄 品替え 🎫${CONFIG.rerollCost}</button>
          <button class="btn btn-play" data-act="close">閉じる</button>
        </div>`;
      const cards = [...screen.querySelectorAll<HTMLElement>('.item-card:not(.sold)')];
      if (!fresh) {
        cards.forEach((c) => c.classList.add('revealed'));
        return;
      }
      cards.forEach((card, i) => {
        setTimeout(() => {
          card.classList.add('revealed');
          const row = card.dataset.row as 'stock' | 'consume';
          const d = (row === 'stock' ? g.shop : g.shopConsumables)[Number(card.dataset.i)];
          if (!d) return;
          sfx.reveal(d.rarity);
          const p = center(card);
          if (d.rarity === 'legendary') {
            flash('#ffd34d', 700, 0.7);
            shake(this.el.app, 20);
            vibrate([80, 40, 120]);
            this.fx.stars(p.x, p.y, 60, '#ffd34d');
            this.fx.ring(p.x, p.y, '#ffd34d', 300);
            this.fx.confetti(p.x, p.y, 80, -Math.PI / 2, Math.PI * 2, 14);
          } else if (d.rarity === 'rare') {
            flash('#a46bff', 300, 0.3);
            this.fx.stars(p.x, p.y, 25, '#c9a2ff');
          } else if (d.rarity === 'uncommon') {
            this.fx.sparks(p.x, p.y, 20, '#22e6ff', 6);
          }
        }, (200 + i * 180) / settings.speed);
      });
    };
    render();

    return new Promise((resolve) => {
      let locked = false;
      // 長押しで比較を開く (指を離したときの click は購入にしない)
      let suppressClick = false;
      let pressTimer = 0;
      screen.addEventListener('pointerdown', (ev) => {
        suppressClick = false;
        const card = (ev.target as HTMLElement).closest<HTMLElement>('.item-card[data-row].revealed');
        if (!card || locked) return;
        clearTimeout(pressTimer);
        pressTimer = window.setTimeout(async () => {
          const row = card.dataset.row as 'stock' | 'consume';
          const d = (row === 'stock' ? g.shop : g.shopConsumables)[Number(card.dataset.i)];
          if (!d || locked) return;
          suppressClick = true;
          vibrate(20);
          locked = true;
          await this.openCompare(d, row, screen);
          locked = false;
        }, 450);
      });
      const cancelPress = () => clearTimeout(pressTimer);
      screen.addEventListener('pointerup', cancelPress);
      screen.addEventListener('pointercancel', cancelPress);
      screen.addEventListener('pointerleave', cancelPress);
      screen.addEventListener('contextmenu', (ev) => ev.preventDefault());
      screen.addEventListener('click', async (ev) => {
        if (locked) return;
        const t = ev.target as HTMLElement;
        const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
        if (act === 'close') {
          locked = true;
          sfx.click();
          screen.classList.add('out');
          await wait(250);
          screen.remove();
          resolve();
          return;
        }
        if (act === 'reroll') {
          if (!g.canReroll()) return sfx.deny();
          g.reroll();
          this.save();
          sfx.whoosh();
          this.renderHUD();
          render();
          return;
        }
        const cmp = t.closest<HTMLElement>('[data-compare]')?.dataset.compare;
        if (cmp || suppressClick) {
          suppressClick = false;
          if (!cmp) return;
          const [row, i] = cmp.split(':');
          const d = (row === 'stock' ? g.shop : g.shopConsumables)[Number(i)];
          if (!d) return;
          locked = true;
          await this.openCompare(d, row as 'stock' | 'consume', screen);
          locked = false;
          return;
        }
        const owned = t.closest<HTMLElement>('.pick-slots [data-uid]');
        if (owned) {
          locked = true;
          if (await this.openItemDetail(Number(owned.dataset.uid), screen)) render();
          locked = false;
          return;
        }
        const card = t.closest<HTMLElement>('.item-card[data-row]');
        if (!card || !card.classList.contains('revealed')) return;
        const row = card.dataset.row as 'stock' | 'consume';
        const i = Number(card.dataset.i);
        if (!g.canBuy(i, row)) {
          sfx.deny();
          card.animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], { duration: 200 });
          this.toast('チケットが足りない!');
          return;
        }
        locked = true;
        const p = center(card);
        if (row === 'consume') {
          const msg = g.buyConsumable(i);
          sfx.consume();
          flash('#7cff6b', 300, 0.35);
          this.fx.stars(p.x, p.y, 30, '#7cff6b');
          this.fx.ring(p.x, p.y, '#7cff6b', 180);
          card.classList.add('chosen');
          this.toast(msg);
        } else {
          const def = g.shop[i]!;
          let replaceUid: number | undefined;
          if (g.slotsFull) {
            sfx.click();
            const uid = await this.chooseReplacement(screen, def);
            if (uid == null) {
              locked = false;
              return;
            }
            replaceUid = uid;
            this.el.items.querySelector<HTMLElement>(`[data-uid="${uid}"]`)?.classList.add('removed');
          }
          const { refund } = g.buy(i, replaceUid);
          sfx.pick();
          this.fx.stars(p.x, p.y, 30, '#ffd34d');
          this.fx.ring(p.x, p.y, '#fff', 200);
          card.classList.add('chosen');
          if (refund) this.toast(`下取り +${refund} 🎫`);
        }
        this.save();
        await wait(600);
        this.renderItems(true);
        this.renderHUD();
        this.renderPaytable();
        render();
        locked = false;
      });
    });
  }

  /** 入れ替えで手放すアイテムを選ぶパネル。キャンセルなら null */
  private chooseReplacement(screen: HTMLElement, incoming: ItemDef): Promise<number | null> {
    const g = this.game;
    const panel = document.createElement('div');
    panel.className = 'replace-panel';
    panel.innerHTML = `
      <div class="rp-box">
        <h3>スロットが満杯!</h3>
        <p><b>${incoming.icon} ${incoming.name}</b> と入れ替えるアイテムを選べ<br><small>手放したアイテムは半額で下取り</small></p>
        <div class="rp-list">
          ${g.items
            .map((inst) => {
              const d = getItemDef(inst.defId);
              return `<button class="rp-item rarity-${d.rarity}" data-uid="${inst.uid}">
                <span class="rp-icon">${d.icon}</span>
                <span class="rp-text"><b>${d.name} <em>+${sellValueOf(d, inst)}🎫</em></b><small>${describeItem(d, inst)}</small></span>
              </button>`;
            })
            .join('')}
        </div>
        <button class="btn btn-ghost" data-act="cancel">やめる</button>
      </div>`;
    screen.appendChild(panel);
    return new Promise((resolve) => {
      panel.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const t = ev.target as HTMLElement;
        const item = t.closest<HTMLElement>('.rp-item');
        if (item) {
          panel.remove();
          resolve(Number(item.dataset.uid));
        } else if (t.closest('[data-act="cancel"]') || t === panel) {
          sfx.deselect();
          panel.remove();
          resolve(null);
        }
      });
    });
  }

  /** 所持アイテムの詳細。売却できる。売ったら true */
  /** ショップの商品を買ったら、役ごとの払い戻しやスートの出やすさがどう変わるか */
  private openCompare(d: ItemDef, row: 'stock' | 'consume', parent: HTMLElement): Promise<void> {
    const g = this.game;
    sfx.click();
    const panel = document.createElement('div');
    panel.className = 'replace-panel compare-panel';
    panel.innerHTML = `<div class="rp-box rarity-${d.rarity}"><h3>${d.icon} ${d.name}</h3><p class="cp-calc">計算中…</p></div>`;
    parent.appendChild(panel);
    const close = new Promise<void>((resolve) => {
      panel.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const t = ev.target as HTMLElement;
        if (t === panel || t.closest('[data-act="cancel"]')) {
          panel.remove();
          resolve();
        }
      });
    });
    setTimeout(() => {
      const opts = { perType: 160, deals: 3000 };
      const before = whatIf(g, () => {}, opts);
      const after = whatIf(
        g,
        (s) => {
          if (row === 'stock') {
            const inst = { uid: -1, defId: d.id, data: {} };
            s.items.push(inst);
            d.onAcquire?.(s, inst);
          } else d.onUse?.(s);
        },
        opts,
      );
      const x = (v: number) => (v > 0 ? '×' + fmtMult(Math.round(v * 100) / 100) : '—');
      const pct = (p: number) => (p === 0 ? '—' : p < 0.001 ? '<0.1%' : `${(p * 100).toFixed(1)}%`);
      const byType = new Map<string, HandProfile>(before.profiles.map((p) => [p.type, p]));
      const rows = after.profiles
        .map((a) => {
          const b = byType.get(a.type)!;
          const payUp = a.avg > b.avg * 1.0005 + 1e-9;
          const dealtUp = a.dealt > b.dealt + 1e-9 && Math.abs(a.dealt - b.dealt) > b.dealt * 0.05;
          const dealtDown = a.dealt < b.dealt - 1e-9 && Math.abs(a.dealt - b.dealt) > b.dealt * 0.05;
          const ratio = b.avg > 0 ? a.avg / b.avg : 0;
          const name = a.type === 'HIGH_CARD' ? 'ノーペア' : (({ FOUR: '4カード', THREE: '3カード' } as Record<string, string>)[a.type] ?? SHORT_NAME[a.type] ?? HANDS[a.type].name);
          return `<div class="cp-row ${payUp || dealtUp ? 'up' : 'same'}">
            <span>${name}</span>
            <span class="cp-p ${dealtUp ? 'g' : dealtDown ? 'r' : ''}">${pct(a.dealt)}</span>
            <span class="cp-b">${x(b.avg)}</span>
            <span class="cp-a ${payUp ? 'g' : ''}">${x(a.avg)}</span>
            <span class="cp-d">${payUp ? (b.avg > 0 ? `+${Math.round((ratio - 1) * 100)}%` : 'NEW') : ''}</span>
          </div>`;
        })
        .join('');
      const suitChange = SUITS.filter((s) => Math.abs(after.rates[s] - before.rates[s]) > 1e-6)
        .map((s) => `<span class="cp-suit s-${s}">${SUIT_SYMBOL[s]} ${(before.rates[s] * 100).toFixed(1)}% → <b>${(after.rates[s] * 100).toFixed(1)}%</b></span>`)
        .join('');
      const anyUp = after.profiles.some((a) => a.avg > byType.get(a.type)!.avg * 1.0005 + 1e-9) || suitChange;
      panel.querySelector('.rp-box')!.innerHTML = `
        <h3>${d.icon} ${d.name}</h3>
        <p class="cp-desc">${describeItem(d)}</p>
        ${suitChange ? `<div class="cp-suits">配られる確率 ${suitChange}</div>` : ''}
        <div class="cp-head"><span>役</span><span>配られる</span><span>今</span><span>買ったら</span><span></span></div>
        <div class="cp-rows">${rows}</div>
        ${anyUp ? '' : '<p class="cp-none">払い戻し・確率は変わりません (ゲーム数やコインなど別の効果)</p>'}
        <small class="cp-note">アイテム込みの平均 (FEVER 別)。${row === 'stock' ? (g.slotsFull ? 'スロット満杯: 入れ替えるアイテムの分は差し引かれます。' : 'いちばん右に追加した場合。') : ''}</small>
        <button class="btn btn-ghost" data-act="cancel">閉じる</button>`;
    }, 30);
    return close;
  }

  private openItemDetail(uid: number, parent: HTMLElement): Promise<boolean> {
    const g = this.game;
    const inst = g.items.find((i) => i.uid === uid);
    if (!inst) return Promise.resolve(false);
    const d = getItemDef(inst.defId);
    const value = sellValueOf(d, inst);
    sfx.click();
    const panel = document.createElement('div');
    panel.className = 'replace-panel item-detail';
    panel.innerHTML = `
      <div class="rp-box rarity-${d.rarity}">
        <div class="id-icon">${d.icon}</div>
        <div class="id-rarity">${RARITY_LABEL[d.rarity]}</div>
        <h3>${d.name}</h3>
        <p>${describeItem(d, inst)}</p>
        <div class="id-order">
          <button class="btn btn-ghost" data-act="left">◀</button>
          <span class="id-pos"></span>
          <button class="btn btn-ghost" data-act="right">▶</button>
        </div>
        <small class="id-order-note">効果は左から順に発動 (+倍 を ×倍 より先に置くと伸びる)</small>
        <div class="id-diff"><b>手放すと</b><span class="cp-calc">計算中…</span></div>
        <button class="btn btn-sell" data-act="sell" ${g.canSell ? '' : 'disabled'}>売る <b>+${value} 🎫</b></button>
        <button class="btn btn-ghost" data-act="cancel">閉じる</button>
      </div>`;
    parent.appendChild(panel);
    let moved = false;
    const updatePos = () => {
      const idx = g.items.findIndex((i) => i.uid === uid);
      panel.querySelector('.id-pos')!.textContent = `${idx + 1} / ${g.items.length} 番目`;
      panel.querySelector<HTMLButtonElement>('[data-act="left"]')!.disabled = !g.canSell || idx <= 0;
      panel.querySelector<HTMLButtonElement>('[data-act="right"]')!.disabled = !g.canSell || idx >= g.items.length - 1;
    };
    updatePos();
    // 手放したら何が変わるか (売る前の確認)
    setTimeout(() => {
      if (!panel.isConnected) return;
      const opts = { perType: 160, deals: 2000 };
      const now = whatIf(g, () => {}, opts);
      const gone = whatIf(g, (s) => { s.items = s.items.filter((i) => i.uid !== uid); }, opts);
      const handLines: string[] = [];
      const lines: string[] = [];
      const x = (v: number) => (v > 0 ? '×' + fmtMult(Math.round(v * 100) / 100) : '×0');
      for (const a of now.profiles) {
        const b = gone.profiles.find((p) => p.type === a.type)!;
        if (Math.abs(a.avg - b.avg) > a.avg * 0.0005 + 1e-9) {
          const name = a.type === 'HIGH_CARD' ? 'ノーペア' : (SHORT_NAME[a.type] ?? HANDS[a.type].name);
          handLines.push(`<li>${name} <s>${x(a.avg)}</s> → <b class="${b.avg < a.avg ? 'r' : 'g'}">${x(b.avg)}</b></li>`);
        }
      }
      const m0 = now.mods, m1 = gone.mods;
      if (m1.games !== m0.games) lines.push(`<li>ステージのゲーム数 <s>${m0.games}</s> → <b class="r">${m1.games}</b>${g.gamesLeft > 0 ? ` (今の残りも ${m1.games - m0.games})` : ''}</li>`);
      if (m1.draws !== m0.draws) lines.push(`<li>交換回数 <s>${m0.draws}</s> → <b class="r">${m1.draws}</b></li>`);
      if (m1.ticketsPerGame !== m0.ticketsPerGame) lines.push(`<li>1ゲームのチケット <s>${m0.ticketsPerGame}</s> → <b class="r">${m1.ticketsPerGame}</b></li>`);
      if (m1.feverStepMul !== m0.feverStepMul) lines.push(`<li>FEVER 上昇 <s>×${m0.feverStepMul}</s> → <b class="r">×${m1.feverStepMul}</b> (今の FEVER ×${g.fever.toFixed(2)} → ×${(1 + g.streak * CONFIG.feverStep * m1.feverStepMul).toFixed(2)})</li>`);
      if (d.onStageStart) lines.push('<li>ステージ開始時の効果がなくなる</li>');
      if (d.sellBonus && d.sellBonus(inst) > 0) lines.push(`<li>育てた分 (${d.sellBonus(inst)}勝) は失われ、売値に +${d.sellBonus(inst)}🎫 で上乗せ</li>`);
      lines.push(...handLines); // ゲーム数などの特殊効果を先に見せる
      const box = panel.querySelector('.id-diff');
      if (box) box.innerHTML = `<b>手放すと</b>${lines.length ? `<ul>${lines.slice(0, 8).join('')}</ul>${lines.length > 8 ? `<small>ほか ${lines.length - 8} 件</small>` : ''}` : '<span>払い戻しは変わらない</span>'}`;
    }, 30);
    return new Promise((resolve) => {
      panel.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const t = ev.target as HTMLElement;
        const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
        if (act === 'left' || act === 'right') {
          if (!g.canSell || !g.moveItem(uid, act === 'left' ? -1 : 1)) return sfx.deny();
          moved = true;
          sfx.select(2);
          this.save();
          this.renderItems();
          const ps = parent.querySelector('.pick-slots');
          if (ps) ps.innerHTML = this.slotsHtml();
          updatePos();
          return;
        }
        if (act === 'sell') {
          const itemEl = this.el.items.querySelector<HTMLElement>(`[data-uid="${uid}"]`);
          const got = g.sell(uid);
          if (!got) return sfx.deny();
          this.save();
          sfx.ticket();
          sfx.discard();
          if (itemEl) {
            const p = center(itemEl);
            itemEl.classList.add('removed');
            this.fx.sparks(p.x, p.y, 24, '#7cff6b', 7);
          }
          const tp = center(this.el.tickets);
          floatText(tp.x, tp.y - 10, `+${got} 🎫`, 'fx-ticket');
          panel.remove();
          await wait(450);
          this.renderItems();
          this.renderHUD();
          this.renderBet();
          resolve(true);
        } else if (act === 'cancel' || t === panel) {
          panel.remove();
          resolve(moved);
        }
      });
    });
  }

  // ============================================================
  // ゲームオーバー
  // ============================================================
  private async gameOver() {
    const g = this.game;
    this.busy = true;
    this.updateControls();
    this.clearSave();
    sfx.gameOver();
    vibrate([200, 100, 300]);
    document.body.classList.remove('last-game');
    this.syncHeartbeat();
    document.body.classList.add('dead');
    await wait(1400);
    const prev = this.loadBest();
    const newRecord = !prev || g.stage > prev.stage || (g.stage === prev.stage && g.coins.gt(Big.parse(prev.coins)));
    if (newRecord) {
      try {
        localStorage.setItem(BEST_KEY, JSON.stringify({ stage: g.stage, coins: g.coins.toJSON(), date: new Date().toISOString() }));
      } catch { /* 保存できない環境 */ }
    }
    const s = g.stats;
    const reason = g.bankrupt ? '破産… コインが尽きた' : 'ノルマ未達…';
    const screen = document.createElement('div');
    screen.className = 'screen over-screen';
    screen.innerHTML = `
      <h1 class="glitch">GAME OVER</h1>
      <div class="over-reason">${reason}</div>
      ${newRecord ? '<div class="record">🏆 NEW RECORD!</div>' : ''}
      <div class="over-stage">STAGE <b>${g.stage}</b></div>
      <div class="over-coins">🪙 ${fmt(g.coins)}</div>
      <div class="over-stats">
        <div><small>最高配当</small><b>${s.bestHandType ? HANDS[s.bestHandType].name : '-'}</b><span>${fmt(s.bestHandScore)}</span></div>
        <div><small>最大BET</small><b>${fmt(s.maxBet)}</b><span>${s.gamesPlayed} ゲーム</span></div>
        <div><small>最大フィーバー</small><b>×${s.maxFever.toFixed(2)}</b><span>${s.maxStreak} 連続</span></div>
      </div>
      <div class="over-items">${g.items.map((i) => getItemDef(i.defId).icon).join(' ') || '<small>アイテムなし</small>'}</div>
      <div class="over-btns">
        <button class="btn btn-play big" data-act="share">📸 シェア</button>
        <button class="btn big" data-act="retry">もう一度</button>
        <button class="btn btn-ghost" data-act="title">タイトルへ</button>
      </div>
      <div class="seed-label">SEED ${seedToString(g.seed)}</div>`;
    this.el.overlay.appendChild(screen);
    if (newRecord) {
      setTimeout(() => {
        sfx.fanfare(1);
        this.fx.rain(200);
      }, 400);
    }
    screen.addEventListener('click', (ev) => {
      const act = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'share') void openShareModal(this.el.overlay, this.shareInfo(true, newRecord), (m) => this.toast(m));
      if (act === 'retry') { sfx.click(); void this.newRun(randomSeed()); }
      if (act === 'title') { sfx.click(); document.body.classList.remove('dead'); this.showTitle(); }
    });
  }

  private shareInfo(gameOver: boolean, newRecord: boolean): ShareInfo {
    const g = this.game;
    return {
      stage: g.stage,
      coins: g.coins,
      bestHandName: g.stats.bestHandType ? HANDS[g.stats.bestHandType].name : null,
      bestHandScore: g.stats.bestHandScore,
      maxFever: g.stats.maxFever,
      itemIcons: g.items.map((i) => getItemDef(i.defId).icon),
      seed: seedToString(g.seed),
      gameOver,
      newRecord,
    };
  }

  // ============================================================
  // 保存 (localStorage)
  // ============================================================
  private save() {
    if (!this.game) return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.game.toJSON()));
    } catch { /* プライベートモード等 */ }
  }

  private loadSave(): SaveData | null {
    try {
      return JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  private clearSave() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch { /* noop */ }
  }

  private loadBest(): BestRecord | null {
    try {
      return JSON.parse(localStorage.getItem(BEST_KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  // ============================================================
  // 描画
  // ============================================================
  private renderAll() {
    this.renderItems();
    this.renderHUD();
    this.renderPaytable();
    this.renderBet();
  }

  private renderHUD() {
    const g = this.game;
    this.el.stage.textContent = String(g.stage);
    this.el.quota.textContent = fmt(g.quota);
    this.el.games.innerHTML = `${g.gamesLeft}<small>/${g.modifiers.games}</small>`;
    this.el.games.parentElement!.classList.toggle('danger', g.gamesLeft <= 1);
    this.el.tickets.textContent = `🎫 ${g.tickets}`;
    this.el.fever.textContent = `×${g.fever.toFixed(2)}`;
    this.el.streak.textContent = g.streak > 0 ? `🔥${g.streak}` : '';
    const heat = g.streak >= 10 ? 3 : g.streak >= 6 ? 2 : g.streak >= 3 ? 1 : 0;
    this.el.feverBox.dataset.heat = String(heat);
    document.body.dataset.heat = String(heat);
    document.body.classList.toggle('last-game', g.gamesLeft === 1 && g.coins.add(g.phase === 'draw' ? g.bet : 0).lt(g.quota));
    this.syncHeartbeat();
    this.setCoins(this.displayedCoins);
  }

  private setCoins(v: Big) {
    const g = this.game;
    this.displayedCoins = v;
    this.el.coins.textContent = fmt(v);
    const ratio = Math.max(0, Math.min(1, v.ratio(Big.max(1, g.quota))));
    this.el.quotaFill.style.width = `${ratio * 100}%`;
    this.el.quotaBar.classList.toggle('full', v.gte(g.quota));
    this.el.quotaBar.classList.toggle('near', ratio >= 0.75 && v.lt(g.quota));
    const rest = g.quota.sub(v);
    this.el.quotaRest.textContent = rest.sign > 0 ? `あと ${fmt(rest)}` : 'CLEAR!';
  }

  /** レイズ中は BET 枠の下に「上乗せ分 ×0.8」の注記を出す */
  private renderRaiseNote() {
    const g = this.game;
    const r = g.raised;
    let note = this.el.base.parentElement!.querySelector<HTMLElement>('.raise-note');
    if (r.isZero) return note?.remove();
    if (!note) {
      note = document.createElement('div');
      note.className = 'raise-note';
      this.el.base.parentElement!.appendChild(note);
    }
    note.textContent = `${fmt(g.dealBet)} + レイズ${fmt(r)}×${CONFIG.raisePayRatio}`;
  }

  private setFormula(base: Big, mult: number | null) {
    this.el.base.textContent = fmt(base);
    this.el.mult.textContent = mult == null ? '?' : fmtMult(Math.round(mult * 100) / 100);
  }

  private renderPaytable(highlight?: string, win = false) {
    const g = this.game;
    this.el.paytable.innerHTML = PAY_HANDS.map((t) => {
      const pay = g.payFor(t);
      const boosted = g.handMul[t] > 1.0001;
      const cls = [t === highlight ? 'on' : '', t === highlight && win ? 'win' : '', boosted ? 'boosted' : ''].join(' ');
      const title = feverApplies(t) ? '' : ' title="ワンペアには FEVER 倍率が乗りません (連勝数は伸びます)"';
      return `<div class="pt-row ${cls}" data-type="${t}"${title}><span>${SHORT_NAME[t] ?? HANDS[t].name}</span><b>×${fmtMult(Math.round(pay * 100) / 100)}</b></div>`;
    }).join('');
  }

  // ============================================================
  // 確率表示 (📊)
  // ============================================================
  private oddsOpen = false;
  private oddsTab: 'items' | 'draw' = 'items';
  private profileCache: { key: string; html: string } | null = null;
  private bestCache: { key: string; discard: string[]; ev: number } | null = null;

  private toggleOdds(open = !this.oddsOpen) {
    if (open === this.oddsOpen) return;
    this.oddsOpen = open;
    this.el.odds.hidden = !open;
    this.el.btnOdds.classList.toggle('on', open);
    document.body.classList.toggle('odds-open', open);
    if (open) {
      sfx.click();
      this.renderOdds();
    } else this.slots.forEach((s) => s.firstElementChild?.classList.remove('suggest'));
  }

  private cardLabel(c: Card) {
    return `<span class="ol-card s-${c.suit}">${SUIT_SYMBOL[c.suit]}${rankLabel(c.rank)}</span>`;
  }

  private renderOdds() {
    const g = this.game;
    const canDraw = g.phase === 'draw' && g.drawsLeft > 0;
    if (!canDraw) this.oddsTab = 'items';
    const tabs = `<div class="ol-tabs">
        <button data-odds="tab-items" class="${this.oddsTab === 'items' ? 'on' : ''}">🧰 アイテム効果</button>
        <button data-odds="tab-draw" class="${this.oddsTab === 'draw' ? 'on' : ''}" ${canDraw ? '' : 'disabled'}>🔄 この交換</button>
        <button class="ol-close" data-odds="close">✕</button>
      </div>`;
    if (this.oddsTab === 'items') {
      this.slots.forEach((s) => s.firstElementChild?.classList.remove('suggest'));
      this.el.odds.innerHTML = tabs + this.itemsViewHtml();
      return;
    }
    this.el.odds.innerHTML = tabs + this.drawOddsHtml();
    const best = this.bestCache && this.getBest();
    this.slots.forEach((s, i) => s.firstElementChild?.classList.toggle('suggest', !!best && best.discard.includes(g.hand[i]?.id)));
  }

  /** アイテム効果: スートの出やすさ / 役ごとの出やすさと払い戻し (アイテム込み) */
  private itemsViewHtml(): string {
    const g = this.game;
    const key = JSON.stringify([g.items, g.handMul, g.suitMul, g.suitBonus]);
    if (this.profileCache?.key === key) return this.profileCache.html;
    const rates = suitRates(g);
    const suits = SUITS.map((s) => {
      const up = rates[s] > 0.2505, down = rates[s] < 0.2495;
      const mul = g.suitMul[s];
      return `<div class="ol-suit s-${s} ${up ? 'up' : down ? 'down' : ''}">
        <b>${SUIT_SYMBOL[s]}</b>
        <span>${(rates[s] * 100).toFixed(1)}%</span>
        <small>${mul !== 1 ? `配当 ×${(Math.round(mul * 100) / 100).toFixed(2)}` : '　'}</small>
      </div>`;
    }).join('');
    const profiles = handProfiles(g);
    const BASE_DEALT: Record<string, number> = {
      ROYAL_FLUSH: 0.0000015, STRAIGHT_FLUSH: 0.0000139, FOUR: 0.00024, FULL_HOUSE: 0.00144, FLUSH: 0.00197,
      STRAIGHT: 0.00392, THREE: 0.0211, TWO_PAIR: 0.0475, PAIR: 0.4226, HIGH_CARD: 0.5012,
    };
    const pct = (p: number) => (p === 0 ? '—' : p < 0.001 ? '<0.1%' : `${(p * 100).toFixed(1)}%`);
    const x = (v: number) => (v > 0 ? '×' + fmtMult(Math.round(v * 100) / 100) : '—');
    const rows = profiles.map((p) => {
      const lose = p.type === 'HIGH_CARD';
      const base = HANDS[p.type].pay;
      const boosted = p.avg > base * 1.0001;
      const range = p.max - p.min > 0.01 ? `<small>${x(p.min)}〜${x(p.max)}</small>` : '';
      const icons = [...p.items.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([uid, rate]) => {
          const inst = g.items.find((i) => i.uid === uid);
          if (!inst) return '';
          const def = getItemDef(inst.defId);
          return `<i class="${rate < 0.999 ? 'some' : ''}" title="${def.name}${rate < 0.999 ? ` (${Math.round(rate * 100)}%の手で発動)` : ''}">${def.icon}</i>`;
        })
        .join('');
      // 確率: 🧲 で変わっていれば矢印で比較
      const dealtUp = p.dealt > BASE_DEALT[p.type] * 1.15 && p.dealt > 0.0005;
      return `<div class="ol-prow ${lose ? 'lose' : ''} ${boosted ? 'boosted' : ''}">
        <span class="ol-name">${lose ? 'ノーペア' : (({ FOUR: '4カード', THREE: '3カード' } as Record<string, string>)[p.type] ?? SHORT_NAME[p.type] ?? HANDS[p.type].name)}</span>
        <span class="ol-p ${dealtUp ? 'up' : ''}">${pct(p.dealt)}${dealtUp ? '↑' : ''}</span>
        <span class="ol-base">×${fmtMult(base)}</span>
        <span class="ol-x">${x(p.avg)}${range}</span>
        <span class="ol-icons">${icons}</span>
      </div>`;
    }).join('');
    const html = `
      <div class="ol-sec">スートの出やすさ<small>🧲で変化 ・ 配当はスート強化</small></div>
      <div class="ol-suits">${suits}</div>
      <div class="ol-sec">役ごとの払い戻し<small>アイテム込み ・ FEVER 別</small></div>
      <div class="ol-pcols"><span>役</span><span>配られる</span><span>基本</span><span>アイテム込み</span><span>効く</span></div>
      <div class="ol-rows">${rows}</div>
      <div class="ol-note">アイテムは左から順に発動 (タップで並び替え)。アイテム込みはその役のランダムな手での平均 (範囲は最小〜最大)。カードによって変わるアイテムは半透明。現在の FEVER ×${g.fever.toFixed(2)} はツーペア以上にさらに掛かる</div>`;
    this.profileCache = { key, html };
    return html;
  }

  /** この交換: 選んだカードを交換したときの役の確率・払い戻し・期待値 */
  private drawOddsHtml(): string {
    const g = this.game;
    const o = oddsFor(g, this.marked);
    const types = HAND_TYPES.slice().reverse().filter((t) => o.prob[t] > 0);
    const pct = (p: number) => (p >= 0.9995 ? '100' : p < 0.001 ? '<0.1' : (p * 100).toFixed(1));
    const rows = types
      .map((t) => {
        const lose = t === 'HIGH_CARD';
        const name = lose ? 'ノーペア (負け)' : (SHORT_NAME[t] ?? HANDS[t].name);
        return `<div class="ol-row ${lose ? 'lose' : ''} tier-${HANDS[t].tier}">
          <span class="ol-name">${name}</span>
          <span class="ol-bar"><i style="width:${Math.max(1.5, o.prob[t] * 100)}%"></i></span>
          <span class="ol-p">${pct(o.prob[t])}%</span>
          <span class="ol-x">${o.payout[t] > 0 ? '×' + fmtMult(Math.round(o.payout[t] * 100) / 100) : '—'}</span>
        </div>`;
      })
      .join('');
    const evCls = o.ev >= 1 ? 'plus' : 'minus';
    const best = this.getBest();
    const markedIds = [...this.marked].sort().join();
    const isBest = best && best.discard.slice().sort().join() === markedIds;
    const bestCards = best ? g.hand.filter((c) => best.discard.includes(c.id)) : [];
    return `
      <div class="ol-head">
        <b>${o.k === 0 ? 'このまま勝負したら' : `${o.k}枚 交換したら`}</b>
      </div>
      <div class="ol-cols"><span>役</span><span></span><span>確率</span><span>払い戻し</span></div>
      <div class="ol-rows">${rows}</div>
      <div class="ol-ev ${evCls}">
        <span>期待値</span><b>×${(Math.round(o.ev * 100) / 100).toFixed(2)}</b>
        <small>${o.ev >= 1 ? '賭けた額より多く戻る見込み' : '平均すると賭けた額を下回る'}${o.exact ? '' : ' ・ 近似'}</small>
      </div>
      <div class="ol-best">
        ${
          !best
            ? '<span class="ol-calc">おすすめを計算中…</span>'
            : isBest
              ? `<span>✅ いまの選択がおすすめ (期待値 ×${best.ev.toFixed(2)})</span>`
              : `<span>おすすめ: ${bestCards.length ? bestCards.map((c) => this.cardLabel(c)).join('') + ' を交換' : 'このまま勝負'} <small>×${best.ev.toFixed(2)}</small></span>
                 <button class="ol-apply" data-odds="best">選ぶ</button>`
        }
      </div>
      <div class="ol-note">払い戻しはアイテム・強化・FEVER 込み。掛け金に対する倍率</div>`;
  }

  /** おすすめの交換 (32 通りを比較)。重いので手札ごとにキャッシュし、初回は次のフレームで計算 */
  private getBest() {
    const g = this.game;
    const key = g.hand.map((c) => c.id).join() + '|' + g.items.length + '|' + g.streak;
    if (this.bestCache?.key === key) return this.bestCache;
    setTimeout(() => {
      if (!this.oddsOpen || g.phase !== 'draw' || this.oddsTab !== 'draw') return;
      const k2 = g.hand.map((c) => c.id).join() + '|' + g.items.length + '|' + g.streak;
      if (k2 !== key || this.bestCache?.key === key) return;
      this.bestCache = { key, ...bestDiscard(g) };
      this.renderOdds();
    }, 30);
    return null;
  }

  private applyBest() {
    const g = this.game;
    const best = this.getBest();
    if (!best || this.busy || g.phase !== 'draw') return;
    this.clearMarks();
    g.hand.forEach((c, i) => {
      if (best.discard.includes(c.id)) {
        this.marked.add(c.id);
        this.slots[i].firstElementChild?.classList.add('marked');
      }
    });
    sfx.pick();
    this.updateControls();
    this.renderOdds();
  }

  private updatePreview() {
    const g = this.game;
    if (g.phase !== 'draw' || g.hand.length !== CONFIG.handSize) return;
    const { type } = evaluateHand(g.hand);
    const hn = this.el.handName;
    hn.className = `hand-name preview tier-${HANDS[type].tier}`;
    hn.innerHTML = `${type === 'HIGH_CARD' ? 'ノーペア' : HANDS[type].name}<small>${g.drawsLeft > 0 ? (g.canRaise() ? '交換したいカードをタップ ・ ノーペアなのでレイズ可' : '交換したいカードをタップ') : ''}</small>`;
    this.renderPaytable(type);
    if (this.oddsOpen) this.renderOdds();
  }

  private renderItems(animateNew = false) {
    const prev = new Set([...this.el.items.querySelectorAll<HTMLElement>('[data-uid]')].map((e) => e.dataset.uid));
    this.el.items.innerHTML = this.slotsHtml();
    if (animateNew) {
      this.el.items.querySelectorAll<HTMLElement>('[data-uid]').forEach((e) => {
        if (!prev.has(e.dataset.uid)) {
          e.classList.add('new');
          const p = center(e);
          this.fx.stars(p.x, p.y, 16, '#ffd34d');
        }
      });
    }
  }

  private slotsHtml(): string {
    const g = this.game;
    const filled = g.items.map((inst) => {
      const d = getItemDef(inst.defId);
      return `<div class="item rarity-${d.rarity}" data-uid="${inst.uid}">${d.icon}</div>`;
    });
    const empty = Array.from({ length: Math.max(0, g.itemSlots - g.items.length) }, () => '<div class="item empty"></div>');
    return [...filled, ...empty].join('');
  }

  private showItemTip(target: HTMLElement) {
    const itemEl = target.closest<HTMLElement>('[data-uid]');
    if (!itemEl) return;
    const inst = this.game.items.find((i) => String(i.uid) === itemEl.dataset.uid);
    if (!inst) return;
    const d = getItemDef(inst.defId);
    const t = this.el.tooltip;
    t.innerHTML = `<div class="tt-head"><span>${d.icon} ${d.name}</span><small>${RARITY_LABEL[d.rarity]}</small></div><div>${describeItem(d, inst)}</div>`;
    const r = itemEl.getBoundingClientRect();
    t.style.left = `${Math.min(innerWidth - 250, Math.max(10, r.left + r.width / 2 - 120))}px`;
    t.style.top = `${r.bottom + 8}px`;
    t.classList.add('show');
  }

  private hideTip() {
    this.el.tooltip.classList.remove('show');
  }

  private toast(msg: string) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2200);
    setTimeout(() => t.remove(), 2600);
  }
}
