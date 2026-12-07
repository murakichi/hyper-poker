import { rankLabel, SUIT_SYMBOL, type Card } from '../game/cards';
import { CONFIG } from '../game/config';
import { Game } from '../game/game';
import { evaluateHand, handBase, handMult, HANDS } from '../game/hands';
import { describeItem, getItemDef, RARITY_LABEL, type ItemDef } from '../game/items';
import { randomSeed, parseSeed, seedToString } from '../game/rng';
import type { ScoreResult, StepSource } from '../game/scoring';
import { fmt, fmtMult } from '../format';
import { sfx } from '../fx/audio';
import { center, flash, floatText, pop, settings, shake, tween, vibrate, wait } from '../fx/effects';
import { Particles } from '../fx/particles';
import { openShareModal, type ShareInfo } from './share';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const TIER_WORDS = ['', 'NICE!', 'GREAT!!', 'AMAZING!!!', 'INSANE!!!!', 'GODLIKE!!!!!'];
const FACE_GLYPH: Record<number, string> = { 11: '♞', 12: '♛', 13: '♚' };

interface BestRecord { stage: number; coins: number; date: string }

export class App {
  private game!: Game;
  private busy = true;
  private selected: string[] = [];
  private cardEls = new Map<string, HTMLElement>();
  private displayedCoins = 0;
  private fx: Particles;

  private el = {
    app: $('app'),
    stage: $('stage'),
    coins: $('coins'),
    coinIco: $('coin-ico'),
    quota: $('quota'),
    quotaRest: $('quota-rest'),
    quotaFill: $('quota-fill'),
    quotaBar: $('quota-bar'),
    hands: $('hands'),
    discards: $('discards'),
    fever: $('fever'),
    feverBox: $('fever-box'),
    streak: $('streak'),
    items: $('items'),
    handName: $('hand-name'),
    base: $('base'),
    mult: $('mult'),
    feverX: $('fever-x'),
    playArea: $('play-area'),
    slam: $('slam'),
    hand: $('hand'),
    btnPlay: $<HTMLButtonElement>('btn-play'),
    btnDiscard: $<HTMLButtonElement>('btn-discard'),
    btnSpeed: $<HTMLButtonElement>('btn-speed'),
    btnMute: $<HTMLButtonElement>('btn-mute'),
    btnShare: $<HTMLButtonElement>('btn-share'),
    sortRank: $<HTMLButtonElement>('sort-rank'),
    sortSuit: $<HTMLButtonElement>('sort-suit'),
    overlay: $('overlay'),
    tooltip: $('tooltip'),
  };

  constructor() {
    this.fx = new Particles($<HTMLCanvasElement>('fx'));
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
    e.btnPlay.addEventListener('click', () => void this.playSelected());
    e.btnDiscard.addEventListener('click', () => void this.discardSelected());
    e.sortRank.addEventListener('click', () => this.setSort('rank'));
    e.sortSuit.addEventListener('click', () => this.setSort('suit'));
    e.btnSpeed.addEventListener('click', () => {
      const next = settings.speed === 1 ? 2 : settings.speed === 2 ? 4 : 1;
      settings.setSpeed(next);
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
      const card = (ev.target as HTMLElement).closest<HTMLElement>('.card');
      if (card?.dataset.id) this.toggleSelect(card.dataset.id);
    });
    // アイテムの説明 (タップ/ホバー)
    e.items.addEventListener('pointerover', (ev) => this.showItemTip(ev.target as HTMLElement));
    e.items.addEventListener('pointerout', () => this.hideTip());
    e.items.addEventListener('click', (ev) => this.showItemTip(ev.target as HTMLElement));
    // キーボード: 1-9 で選択, Enter で出す, D/Backspace で捨てる
    addEventListener('keydown', (ev) => {
      if (!this.game || this.busy || this.el.overlay.childElementCount) return;
      if (/^[1-9]$/.test(ev.key)) {
        const c = this.game.hand[Number(ev.key) - 1];
        if (c) this.toggleSelect(c.id);
      } else if (ev.key === 'Enter') void this.playSelected();
      else if (ev.key === 'd' || ev.key === 'Backspace') void this.discardSelected();
    });
  }

  private refreshSettingButtons() {
    this.el.btnSpeed.textContent = `▶×${settings.speed}`;
    this.el.btnMute.textContent = sfx.muted ? '🔇' : '🔊';
  }

  private setSort(mode: 'rank' | 'suit') {
    if (!this.game || this.busy) return;
    this.game.sortMode = mode;
    this.game.sortHand();
    sfx.click();
    this.renderHand();
    this.el.sortRank.classList.toggle('on', mode === 'rank');
    this.el.sortSuit.classList.toggle('on', mode === 'suit');
  }

  private toggleSelect(id: string) {
    if (this.busy) return;
    const el = this.cardEls.get(id);
    if (!el) return;
    const idx = this.selected.indexOf(id);
    if (idx >= 0) {
      this.selected.splice(idx, 1);
      el.classList.remove('selected');
      sfx.deselect();
    } else {
      if (this.selected.length >= CONFIG.maxSelect) {
        pop(el, 1.08, 6);
        return;
      }
      this.selected.push(id);
      el.classList.add('selected');
      sfx.select(this.selected.length - 1);
      const p = center(el);
      this.fx.sparks(p.x, p.y - 30, 6, '#22e6ff', 4);
    }
    this.updatePreview();
  }

  // ============================================================
  // 画面: タイトル
  // ============================================================
  private showTitle() {
    this.busy = true;
    document.body.classList.add('on-title');
    const best = this.loadBest();
    this.el.overlay.innerHTML = `
      <div class="screen title-screen">
        <div class="logo">${[...'HYPER'].map((c, i) => `<span style="--d:${i}">${c}</span>`).join('')}<br>${[...'POKER'].map((c, i) => `<span class="l2" style="--d:${i + 5}">${c}</span>`).join('')}</div>
        <p class="tagline">役を作れ。コインを稼げ。<br>ノルマは<b>指数関数的</b>に膨らんでいく。</p>
        <button class="btn btn-play big" id="start">START</button>
        ${best ? `<div class="best">BEST&nbsp; STAGE <b>${best.stage}</b> ・ 🪙 ${fmt(best.coins)}</div>` : ''}
        <details class="howto">
          <summary>遊び方</summary>
          <ul>
            <li>手札から最大5枚選んで<b>役を出す</b>とコインを獲得</li>
            <li>獲得コイン = (役の基礎 + カードの点数) × 倍率 × <b class="hot">FEVER</b></li>
            <li>ワンペア以上を<b>連続で出す</b>と FEVER が上昇。ハイカードでリセット</li>
            <li>各ステージ <b>限られたゲーム数 (4回)</b> 以内に累計コインをノルマまで届かせるとクリア → <b>アイテムを1つ獲得</b></li>
            <li>アイテムスロットは <b>5つ</b>。満杯なら入れ替えかスキップ</li>
            <li>1手で複数ノルマを突破すると、その数だけアイテムを獲得</li>
            <li>ゲーム数を使い切ってノルマ未達なら GAME OVER</li>
            <li>PC: 1-9キーで選択 / Enterで出す / Dで捨てる</li>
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
      void this.newRun(seed);
    });
  }

  // ============================================================
  // ゲーム進行
  // ============================================================
  private async newRun(seed: number) {
    this.busy = true;
    this.el.overlay.innerHTML = '';
    document.body.classList.remove('dead', 'on-title', 'last-game');
    this.game = new Game(seed);
    this.displayedCoins = 0;
    this.cardEls.clear();
    this.el.hand.innerHTML = '';
    this.el.playArea.innerHTML = '';
    this.el.sortRank.classList.add('on');
    this.el.sortSuit.classList.remove('on');
    this.renderItems();
    this.renderHUD();
    (window as unknown as { __hp: unknown }).__hp = { app: this, game: this.game };
    await this.startStage(true);
    this.busy = false;
    this.updateControls();
  }

  private async startStage(first = false) {
    const g = this.game;
    const gains = g.startStage();
    this.selected = [];
    this.cardEls.forEach((el) => el.remove());
    this.cardEls.clear();
    this.renderHUD();
    this.resetBoard();
    if (!first) await this.stageIntro();
    const drawn = g.draw();
    this.renderHand(drawn);
    await wait(drawn.length * 60 + 300);
    for (const gain of gains) {
      const itemEl = this.el.items.querySelector(`[data-uid="${gain.uid}"]`);
      if (itemEl) {
        const p = center(itemEl);
        pop(itemEl, 1.5, 10);
        floatText(p.x, p.y, `+${fmt(gain.coins)}`, 'fx-coin');
        this.fx.homingCoins(p.x, p.y, ...this.coinTarget(), 14, () => sfx.coinLand(Math.random() * 10));
        sfx.chip(4);
      }
      await this.countCoins(this.displayedCoins + gain.coins, 600);
    }
    this.updatePreview();
    if (gains.length) await this.resolveClears();
  }

  private async stageIntro() {
    const g = this.game;
    const b = document.createElement('div');
    b.className = 'stage-intro';
    b.innerHTML = `<div class="si-stage">STAGE ${g.stage}</div><div class="si-quota">ノルマ 🪙 ${fmt(g.quota)}</div><div class="si-goal">あと ${fmt(g.quota - g.coins)} を <b>${g.handsLeft}ゲーム</b> 以内に!</div>`;
    this.el.overlay.appendChild(b);
    sfx.handReveal(Math.min(9, g.stage));
    await wait(1100);
    b.remove();
  }

  private async playSelected() {
    const g = this.game;
    if (this.busy || !g || !g.canPlay(this.selected.length)) return;
    this.busy = true;
    this.updateControls();
    const ids = [...this.selected];
    this.selected = [];
    const { played, result } = g.play(ids);
    sfx.whoosh();

    // 手札 → 場 (FLIP アニメーション)
    const els = played.map((c) => this.cardEls.get(c.id)!);
    const before = els.map((el) => el.getBoundingClientRect());
    els.forEach((el, i) => {
      this.cardEls.delete(played[i].id);
      el.classList.remove('selected');
      el.classList.add('in-play');
      this.el.playArea.appendChild(el);
    });
    els.forEach((el, i) => {
      const after = el.getBoundingClientRect();
      el.animate(
        [
          { transform: `translate(${before[i].left - after.left}px, ${before[i].top - after.top}px)` },
          { transform: 'translate(0, 0)' },
        ],
        { duration: 320 / settings.speed, delay: (i * 50) / settings.speed, easing: 'cubic-bezier(.2,.9,.3,1.25)', fill: 'backwards', composite: 'add' },
      );
    });
    this.renderHand();
    await wait(420 + els.length * 50);
    const scoringIds = new Set(result.scoring.map((c) => c.id));
    els.forEach((el) => !scoringIds.has(el.dataset.id!) && el.classList.add('dim'));

    await this.animateScore(result);
    await this.clearPlayArea();

    if (await this.resolveClears()) {
      this.busy = false;
      this.updateControls();
      return;
    }
    if (g.isOver) {
      await this.gameOver();
      return;
    }
    const drawn = g.draw();
    this.renderHand(drawn);
    await wait(drawn.length * 60 + 200);
    this.resetBoard();
    if (g.handsLeft === 1) await this.lastGameWarning();
    this.busy = false;
    this.updateControls();
  }

  /** ラスト1ゲームの緊張感演出 */
  private async lastGameWarning() {
    const g = this.game;
    const b = document.createElement('div');
    b.className = 'last-banner';
    b.innerHTML = `<div class="lb-main">LAST GAME!</div><div class="lb-sub">あと 🪙 ${fmt(g.quota - g.coins)}</div>`;
    this.el.overlay.appendChild(b);
    sfx.heartbeat();
    vibrate([30, 80, 30]);
    shake(this.el.app, 6);
    await wait(1000);
    b.remove();
  }

  private async discardSelected() {
    const g = this.game;
    if (this.busy || !g || !g.canDiscard(this.selected.length)) return;
    this.busy = true;
    const ids = [...this.selected];
    this.selected = [];
    const cards = g.discard(ids);
    sfx.discard();
    cards.forEach((c, i) => {
      const el = this.cardEls.get(c.id)!;
      this.cardEls.delete(c.id);
      el.animate(
        [{ transform: 'translate(0,0) rotate(0)', opacity: 1 }, { transform: `translate(${120 + i * 20}px, 260px) rotate(${60 + i * 15}deg)`, opacity: 0 }],
        { duration: 380 / settings.speed, delay: (i * 40) / settings.speed, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards', composite: 'add' },
      ).onfinish = () => el.remove();
    });
    this.renderHUD();
    await wait(380 + cards.length * 40);
    const drawn = g.draw();
    this.renderHand(drawn);
    await wait(drawn.length * 60 + 200);
    this.busy = false;
    this.updatePreview();
  }

  /** ノルマ突破を処理。クリアがあれば演出→アイテム選択→次ステージまで行い true を返す */
  private async resolveClears(): Promise<boolean> {
    const n = this.game.advanceClearedStages();
    if (n === 0) return false;
    await this.celebrateClear(n);
    for (let k = 0; k < n; k++) await this.pickItem(k, n);
    await this.startStage();
    return true;
  }

  // ============================================================
  // スコア演出
  // ============================================================
  private async animateScore(r: ScoreResult) {
    const info = HANDS[r.type];
    const hn = this.el.handName;
    hn.textContent = `${info.name}${r.level > 1 ? ` Lv.${r.level}` : ''}`;
    hn.className = `hand-name reveal tier-${Math.min(9, info.tier)}`;
    sfx.handReveal(info.tier);
    shake(this.el.app, 2 + info.tier * 1.5);
    const hp = center(hn);
    this.fx.sparks(hp.x, hp.y, 10 + info.tier * 6, info.tier >= 5 ? '#ffd34d' : '#22e6ff', 6 + info.tier);
    if (info.tier >= 7) {
      flash('#ffd34d', 400, 0.4);
      this.fx.stars(hp.x, hp.y, 30);
    }
    const first = r.steps[0];
    this.setFormula(first.base, first.mult);
    pop(this.el.base, 1.3);
    pop(this.el.mult, 1.3);
    await wait(450);

    let i = 0;
    for (const step of r.steps.slice(1)) {
      const srcEl = this.sourceEl(step.src);
      const p = srcEl ? center(srcEl) : center(this.el.base);
      if (srcEl) {
        pop(srcEl, 1.3, (Math.random() - 0.5) * 16);
        srcEl.classList.remove('hit');
        void srcEl.offsetWidth;
        srcEl.classList.add('hit');
      }
      this.setFormula(step.base, step.mult);
      if (step.fx === 'base') {
        floatText(p.x, p.y - 30, step.label, 'fx-base');
        pop(this.el.base, 1.35);
        sfx.chip(i);
        this.fx.sparks(p.x, p.y, 8, '#22e6ff', 5);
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
      await wait(Math.max(85, 330 * Math.pow(0.88, i)));
    }

    // FEVER
    const fx = this.el.feverX;
    if (r.feverBroken) {
      fx.textContent = '';
      this.el.feverBox.classList.add('broken');
      const p = center(this.el.feverBox);
      floatText(p.x, p.y + 20, 'FEVER BREAK…', 'fx-break');
      sfx.feverBreak();
      shake(this.el.app, 10);
      this.fx.sparks(p.x, p.y, 40, '#9aa', 10);
      await wait(600);
      this.el.feverBox.classList.remove('broken');
    } else if (r.fever > 1) {
      fx.textContent = `×${r.fever.toFixed(2)}`;
      fx.className = 'fever-x show';
      pop(fx, 1.6, -6);
      sfx.feverUp(r.newStreak);
      const p = center(fx);
      this.fx.sparks(p.x, p.y, 20, '#ff9d00', 8);
      await wait(420);
    }
    this.renderHUD();

    // 合計
    await this.slamTotal(r.total);
  }

  private tierFor(total: number): number {
    const need = Math.max(1, this.game.quota - this.game.prevQuota);
    const ratio = total / need;
    return ratio < 0.15 ? 0 : ratio < 0.35 ? 1 : ratio < 0.7 ? 2 : ratio < 1.5 ? 3 : ratio < 4 ? 4 : 5;
  }

  private async slamTotal(total: number) {
    const tier = this.tierFor(total);
    const s = this.el.slam;
    s.innerHTML = `<div class="slam-num">+${fmt(total)}</div>${TIER_WORDS[tier] ? `<div class="slam-word">${TIER_WORDS[tier]}</div>` : ''}`;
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

    // コインがカウンターへ吸い込まれる
    let landed = 0;
    this.fx.homingCoins(c.x, c.y, ...this.coinTarget(), Math.min(70, 10 + tier * 12), () => {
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

  private coinTarget(): [number, number] {
    const p = center(this.el.coinIco);
    return [p.x, p.y];
  }

  private async countCoins(to: number, ms: number) {
    const from = this.displayedCoins;
    let lastTick = 0;
    let n = 0;
    this.el.coins.classList.add('counting');
    await tween(from, to, ms, (v) => {
      this.setCoins(v);
      const now = performance.now();
      if (now - lastTick > 45) {
        lastTick = now;
        sfx.tick(n++);
      }
    });
    this.setCoins(to);
    this.el.coins.classList.remove('counting');
    pop(this.el.coins, 1.15);
  }

  private sourceEl(src: StepSource): HTMLElement | null {
    if (src.kind === 'card') return this.el.playArea.querySelector(`[data-id="${src.cardId}"]`);
    if (src.kind === 'item') return this.el.items.querySelector(`[data-uid="${src.uid}"]`);
    return this.el.handName;
  }

  private async clearPlayArea() {
    const cards = [...this.el.playArea.children] as HTMLElement[];
    cards.forEach((el, i) =>
      el.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-80px) scale(.7)', opacity: 0 }], {
        duration: 260 / settings.speed, delay: (i * 30) / settings.speed, fill: 'forwards', easing: 'ease-in', composite: 'add',
      }),
    );
    await wait(300 + cards.length * 30);
    this.el.playArea.innerHTML = '';
  }

  // ============================================================
  // ステージクリア & アイテム選択
  // ============================================================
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
    // HUD を新ステージへ
    this.el.stage.textContent = String(g.stage);
    pop(this.el.stage, 1.8, 10);
    this.el.quotaBar.classList.add('reset');
    this.renderHUD();
    await wait(1900);
    this.el.quotaBar.classList.remove('reset');
    b.classList.add('out');
    await wait(250);
    b.remove();
  }

  private pickItem(k: number, n: number): Promise<void> {
    const g = this.game;
    const choices = g.rollItems();
    const screen = document.createElement('div');
    screen.className = 'screen pick-screen';
    screen.innerHTML = `
      <h2>アイテムを選べ${n > 1 ? ` <small>${k + 1} / ${n}</small>` : ''}</h2>
      <div class="pick-slots">${this.slotsHtml()}</div>
      <div class="pick-cards">
        ${choices
          .map(
            (d, i) => `
          <button class="item-card rarity-${d.rarity}" data-i="${i}" disabled>
            <div class="ic-inner">
              <div class="ic-back">?</div>
              <div class="ic-front">
                <div class="ic-rarity">${RARITY_LABEL[d.rarity]}</div>
                <div class="ic-icon">${d.icon}</div>
                <div class="ic-name">${d.name}</div>
                <div class="ic-desc">${describeItem(d)}</div>
              </div>
            </div>
          </button>`,
          )
          .join('')}
      </div>
      <p class="pick-hint">${g.slotsFull ? `⚠ スロット満杯 (${g.items.length}/${g.itemSlots}) — 選ぶと入れ替え` : `スロット ${g.items.length}/${g.itemSlots}`}</p>
      <button class="btn btn-ghost" data-act="skip">スキップ</button>`;
    this.el.overlay.appendChild(screen);
    const cards = [...screen.querySelectorAll<HTMLButtonElement>('.item-card')];

    // 1枚ずつめくる (レアほど派手)
    cards.forEach((card, i) => {
      setTimeout(() => {
        const d = choices[i];
        card.classList.add('revealed');
        card.disabled = false;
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
      }, (300 + i * 380) / settings.speed);
    });

    return new Promise((resolve) => {
      let locked = false;
      const finish = async () => {
        screen.classList.add('out');
        await wait(250);
        screen.remove();
        resolve();
      };
      const take = async (card: HTMLButtonElement, def: ItemDef, replaceUid?: number) => {
        locked = true;
        cards.forEach((c) => {
          c.disabled = true;
          c.classList.add(c === card ? 'chosen' : 'rejected');
        });
        sfx.pick();
        const p = center(card);
        this.fx.stars(p.x, p.y, 30, '#ffd34d');
        this.fx.ring(p.x, p.y, '#fff', 200);
        if (replaceUid != null) {
          const old = this.el.items.querySelector<HTMLElement>(`[data-uid="${replaceUid}"]`);
          if (old) {
            const q = center(old);
            this.fx.sparks(q.x, q.y, 30, '#ff4d6d', 8);
            old.classList.add('removed');
          }
        }
        g.acquire(def, replaceUid);
        await wait(650);
        this.renderItems(true);
        this.renderHUD();
        for (const m of g.messages.splice(0)) this.toast(m);
        await finish();
      };

      screen.addEventListener('click', async (ev) => {
        if (locked) return;
        const target = ev.target as HTMLElement;
        if (target.closest('[data-act="skip"]')) {
          locked = true;
          sfx.deselect();
          cards.forEach((c) => c.classList.add('rejected'));
          await wait(300);
          await finish();
          return;
        }
        const card = target.closest<HTMLButtonElement>('.item-card');
        if (!card || card.disabled) return;
        const def: ItemDef = choices[Number(card.dataset.i)];
        if (!g.slotsFull) return take(card, def);

        // スロット満杯: 手放すアイテムを選ばせる
        locked = true;
        sfx.click();
        const uid = await this.chooseReplacement(screen, def);
        locked = false;
        if (uid != null) await take(card, def, uid);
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
        <p><b>${incoming.icon} ${incoming.name}</b> と入れ替えるアイテムを選べ</p>
        <div class="rp-list">
          ${g.items
            .map((inst) => {
              const d = getItemDef(inst.defId);
              return `<button class="rp-item rarity-${d.rarity}" data-uid="${inst.uid}">
                <span class="rp-icon">${d.icon}</span>
                <span class="rp-text"><b>${d.name}</b><small>${describeItem(d, inst)}</small></span>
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

  private slotsHtml(): string {
    const g = this.game;
    const filled = g.items.map((inst) => {
      const d = getItemDef(inst.defId);
      return `<div class="item rarity-${d.rarity}" data-uid="${inst.uid}">${d.icon}</div>`;
    });
    const empty = Array.from({ length: Math.max(0, g.itemSlots - g.items.length) }, () => '<div class="item empty"></div>');
    return [...filled, ...empty].join('');
  }

  // ============================================================
  // ゲームオーバー
  // ============================================================
  private async gameOver() {
    const g = this.game;
    sfx.gameOver();
    vibrate([200, 100, 300]);
    document.body.classList.remove('last-game');
    document.body.classList.add('dead');
    await wait(1400);
    const prev = this.loadBest();
    const newRecord = !prev || g.stage > prev.stage || (g.stage === prev.stage && g.coins > prev.coins);
    if (newRecord) localStorage.setItem('hp.best', JSON.stringify({ stage: g.stage, coins: g.coins, date: new Date().toISOString() }));
    const s = g.stats;
    const screen = document.createElement('div');
    screen.className = 'screen over-screen';
    screen.innerHTML = `
      <h1 class="glitch" data-text="GAME OVER">GAME OVER</h1>
      ${newRecord ? '<div class="record">🏆 NEW RECORD!</div>' : ''}
      <div class="over-stage">STAGE <b>${g.stage}</b></div>
      <div class="over-coins">🪙 ${fmt(g.coins)}</div>
      <div class="over-stats">
        <div><small>最高ハンド</small><b>${s.bestHandType ? HANDS[s.bestHandType].name : '-'}</b><span>${fmt(s.bestHandScore)}</span></div>
        <div><small>最大フィーバー</small><b>×${s.maxFever.toFixed(2)}</b><span>${s.maxStreak} 連続</span></div>
        <div><small>プレイ数</small><b>${s.handsPlayed}</b><span>ハンド</span></div>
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

  private loadBest(): BestRecord | null {
    try {
      return JSON.parse(localStorage.getItem('hp.best') ?? 'null');
    } catch {
      return null;
    }
  }

  // ============================================================
  // 描画
  // ============================================================
  private renderHUD() {
    const g = this.game;
    this.el.stage.textContent = String(g.stage);
    this.el.quota.textContent = fmt(g.quota);
    this.el.hands.innerHTML = `${g.handsLeft}<small>/${g.modifiers.hands}</small>`;
    this.el.discards.textContent = String(g.discardsLeft);
    this.el.hands.parentElement!.classList.toggle('danger', g.handsLeft <= 1);
    document.body.classList.toggle('last-game', g.handsLeft === 1 && g.coins < g.quota);
    this.el.fever.textContent = `×${g.fever.toFixed(2)}`;
    this.el.streak.textContent = g.streak > 0 ? `🔥${g.streak}` : '';
    const heat = g.streak >= 10 ? 3 : g.streak >= 6 ? 2 : g.streak >= 3 ? 1 : 0;
    this.el.feverBox.dataset.heat = String(heat);
    document.body.dataset.heat = String(heat);
    this.setCoins(this.displayedCoins);
  }

  private setCoins(v: number) {
    const g = this.game;
    this.displayedCoins = v;
    this.el.coins.textContent = fmt(v);
    const ratio = Math.max(0, Math.min(1, (v - g.prevQuota) / Math.max(1, g.quota - g.prevQuota)));
    this.el.quotaFill.style.width = `${ratio * 100}%`;
    this.el.quotaBar.classList.toggle('full', v >= g.quota);
    this.el.quotaBar.classList.toggle('near', ratio >= 0.75 && v < g.quota);
    const rest = g.quota - v;
    this.el.quotaRest.textContent = rest > 0 ? `あと ${fmt(rest)}` : 'CLEAR!';
  }

  private setFormula(base: number, mult: number) {
    this.el.base.textContent = fmt(base);
    this.el.mult.textContent = fmtMult(mult);
  }

  private resetBoard() {
    this.el.feverX.className = 'fever-x';
    this.el.feverX.textContent = '';
    this.updatePreview();
  }

  private updatePreview() {
    const g = this.game;
    const hn = this.el.handName;
    hn.className = 'hand-name';
    if (!this.selected.length) {
      hn.textContent = 'カードを選んで役を作れ';
      hn.classList.add('dim');
      this.setFormula(0, 0);
    } else {
      const cards = this.selected.map((id) => g.hand.find((c) => c.id === id)).filter((c): c is Card => !!c);
      const { type } = evaluateHand(cards);
      const lv = g.handLevels[type];
      hn.textContent = `${HANDS[type].name}${lv > 1 ? ` Lv.${lv}` : ''}`;
      hn.classList.add('preview', `tier-${HANDS[type].tier}`);
      this.setFormula(handBase(type, lv), handMult(type, lv));
    }
    this.updateControls();
  }

  private updateControls() {
    const g = this.game;
    const n = this.selected.length;
    this.el.btnPlay.disabled = this.busy || !g?.canPlay(n);
    this.el.btnDiscard.disabled = this.busy || !g?.canDiscard(n);
    this.el.btnPlay.classList.toggle('ready', !this.el.btnPlay.disabled);
  }

  private makeCard(c: Card): HTMLElement {
    const el = document.createElement('div');
    const face = c.rank >= 11 && c.rank <= 13;
    el.className = `card suit-${c.suit}${face ? ' face' : ''}${c.rank === 14 ? ' ace' : ''}`;
    el.dataset.id = c.id;
    const r = rankLabel(c.rank);
    const s = SUIT_SYMBOL[c.suit];
    el.innerHTML = `
      <div class="c-corner"><b>${r}</b><i>${s}</i></div>
      <div class="c-center">${face ? `<span class="glyph">${FACE_GLYPH[c.rank]}</span>` : s}</div>
      <div class="c-corner br"><b>${r}</b><i>${s}</i></div>`;
    return el;
  }

  /** 手札を描画。既存カードは FLIP で滑らかに移動、新規カードは配られる演出 */
  private renderHand(dealt: Card[] = []) {
    const container = this.el.hand;
    const hand = this.game.hand;
    const before = new Map<string, DOMRect>();
    this.cardEls.forEach((el, id) => before.set(id, el.getBoundingClientRect()));
    const ids = new Set(hand.map((c) => c.id));
    this.cardEls.forEach((el, id) => {
      if (!ids.has(id)) {
        el.remove();
        this.cardEls.delete(id);
      }
    });
    const n = hand.length;
    container.style.setProperty('--n', String(Math.max(8, n)));
    hand.forEach((c, i) => {
      let el = this.cardEls.get(c.id);
      if (!el) {
        el = this.makeCard(c);
        this.cardEls.set(c.id, el);
      }
      el.style.setProperty('--i', String(i));
      el.style.setProperty('--off', String(i - (n - 1) / 2));
      el.classList.toggle('selected', this.selected.includes(c.id));
      container.appendChild(el);
    });
    const dealtIds = new Set(dealt.map((c) => c.id));
    const cr = container.getBoundingClientRect();
    let k = 0;
    hand.forEach((c) => {
      const el = this.cardEls.get(c.id)!;
      const after = el.getBoundingClientRect();
      if (dealtIds.has(c.id)) {
        const idx = k++;
        const dx = cr.right - after.left + 60;
        const dy = -140;
        el.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) rotate(-200deg) scale(.4)`, opacity: 0 },
            { transform: 'translate(0,0) rotate(0) scale(1)', opacity: 1 },
          ],
          { duration: 420 / settings.speed, delay: (idx * 60) / settings.speed, easing: 'cubic-bezier(.2,.9,.3,1.2)', fill: 'backwards', composite: 'add' },
        );
        setTimeout(() => sfx.deal(idx), (idx * 60) / settings.speed);
      } else {
        const b = before.get(c.id);
        if (b && (b.left !== after.left || b.top !== after.top)) {
          el.animate([{ transform: `translate(${b.left - after.left}px, ${b.top - after.top}px)` }, { transform: 'translate(0,0)' }], {
            duration: 260 / settings.speed, easing: 'cubic-bezier(.2,.9,.3,1.1)', composite: 'add',
          });
        }
      }
    });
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

  private showItemTip(target: HTMLElement) {
    const itemEl = target.closest<HTMLElement>('[data-uid]');
    if (!itemEl) return;
    const inst = this.game.items.find((i) => String(i.uid) === itemEl.dataset.uid);
    if (!inst) return;
    const d = getItemDef(inst.defId);
    const t = this.el.tooltip;
    t.innerHTML = `<div class="tt-head rarity-${d.rarity}"><span>${d.icon} ${d.name}</span><small>${RARITY_LABEL[d.rarity]}</small></div><div>${describeItem(d, inst)}</div>`;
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
