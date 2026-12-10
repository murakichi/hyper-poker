/**
 * 効果音はすべて WebAudio でその場合成 (音声ファイル不要)。
 * 連続ヒットほど音程が上がる = 期待感が積み上がる設計。
 */
const PENTA = [0, 2, 4, 7, 9];
function scaleStep(i: number): number {
  i = Math.max(0, Math.floor(i) || 0);
  return PENTA[i % 5] + 12 * Math.floor(i / 5);
}
const st = (base: number, semis: number) => base * Math.pow(2, semis / 12);

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = localStorage.getItem('hp.muted') === '1';

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(m: boolean) {
    this.muted = m;
    localStorage.setItem('hp.muted', m ? '1' : '0');
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.02);
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.15, opts: { slide?: number; delay?: number; attack?: number } = {}) {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted) return;
    const t = ctx.currentTime + (opts.delay ?? 0);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (opts.slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slide), t + dur);
    const a = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, vol: number, freq: number, opts: { delay?: number; q?: number; slide?: number; type?: BiquadFilterType } = {}) {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuf || this.muted) return;
    const t = ctx.currentTime + (opts.delay ?? 0);
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? 'bandpass';
    f.frequency.setValueAtTime(freq, t);
    if (opts.slide) f.frequency.exponentialRampToValueAtTime(opts.slide, t + dur);
    f.Q.value = opts.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t);
    s.stop(t + dur + 0.02);
  }

  click() { this.tone(660, 0.04, 'square', 0.06); }
  select(n: number) {
    const f = st(523, scaleStep(n));
    this.tone(f, 0.07, 'square', 0.09);
    this.tone(f * 2, 0.05, 'triangle', 0.05, { delay: 0.02 });
  }
  deselect() { this.tone(330, 0.06, 'triangle', 0.08, { slide: 220 }); }
  deal(i: number) { this.noise(0.05, 0.25, 2500 + i * 250, { q: 2 }); this.tone(st(392, scaleStep(i)), 0.04, 'triangle', 0.04); }
  whoosh() { this.noise(0.3, 0.35, 400, { slide: 3000, q: 0.8 }); }
  discard() { this.noise(0.25, 0.3, 3000, { slide: 300, q: 0.8 }); }

  handReveal(tier: number) {
    const root = st(220, tier * 2);
    [0, 4, 7, 12].forEach((s, i) => this.tone(st(root, s), 0.18, 'sawtooth', 0.07, { delay: i * 0.035 }));
    this.tone(root / 2, 0.3, 'sine', 0.3, { slide: root / 4 });
  }
  /** 得点ヒット。i が大きいほど高い音 */
  chip(i: number) {
    const f = st(440, scaleStep(i));
    this.tone(f, 0.09, 'square', 0.1);
    this.tone(f * 1.5, 0.07, 'triangle', 0.06, { delay: 0.015 });
  }
  mult(i: number) {
    const f = st(330, scaleStep(i));
    this.tone(f, 0.12, 'sawtooth', 0.1, { slide: f * 1.5 });
    this.tone(f * 2, 0.08, 'square', 0.05, { delay: 0.03 });
  }
  xmult(i: number) {
    const f = st(262, scaleStep(i) + 12);
    [0, 7, 12, 19].forEach((s, k) => this.tone(st(f, s), 0.22, 'sawtooth', 0.08, { delay: k * 0.025 }));
    this.noise(0.25, 0.25, 6000, { slide: 1500 });
    this.tone(80, 0.25, 'sine', 0.35, { slide: 40 });
  }
  tick(i: number) { this.tone(1400 + (i % 12) * 60, 0.03, 'triangle', 0.04); }
  coinLand(i: number) { this.tone(st(1568, scaleStep(i % 10)), 0.06, 'square', 0.035); }

  /** 最終スコア確定のドーン。tier 0-5 */
  slam(tier: number) {
    this.tone(140, 0.5 + tier * 0.1, 'sine', 0.6, { slide: 35 });
    this.noise(0.4 + tier * 0.1, 0.4, 200, { type: 'lowpass', q: 0.5 });
    if (tier >= 1) {
      const root = st(262, tier * 2);
      const chord = tier >= 4 ? [0, 4, 7, 11, 14, 19] : [0, 4, 7, 12];
      chord.forEach((s, k) => this.tone(st(root, s), 0.5 + tier * 0.1, 'sawtooth', 0.06, { delay: 0.04 + k * 0.03 }));
    }
    if (tier >= 3) this.noise(0.8, 0.25, 8000, { slide: 2000, q: 0.5 });
  }

  feverUp(streak: number) {
    const f = st(440, Math.min(streak, 24));
    this.tone(f, 0.15, 'sawtooth', 0.08, { slide: f * 2 });
  }
  feverBreak() {
    this.noise(0.5, 0.4, 5000, { slide: 200, q: 0.6 });
    [0, -3, -6, -12].forEach((s, i) => this.tone(st(440, s), 0.15, 'square', 0.08, { delay: i * 0.08 }));
  }

  fanfare(n: number) {
    const seq = [0, 4, 7, 12, 16, 19, 24];
    seq.forEach((s, i) => {
      this.tone(st(523, s), 0.16, 'square', 0.09, { delay: i * 0.06 });
      this.tone(st(262, s), 0.16, 'triangle', 0.08, { delay: i * 0.06 });
    });
    const end = seq.length * 0.06;
    [0, 4, 7, 12].forEach((s) => this.tone(st(523, s + 12), 1.0 + n * 0.2, 'sawtooth', 0.06, { delay: end, attack: 0.02 }));
    this.tone(65, 1.2, 'sine', 0.5, { delay: end, slide: 50 });
    this.noise(1.2, 0.25, 9000, { delay: end, slide: 3000 });
  }

  reveal(rarity: 'common' | 'uncommon' | 'rare' | 'legendary') {
    if (rarity === 'common') return this.tone(660, 0.1, 'triangle', 0.08);
    if (rarity === 'uncommon') return [0, 7].forEach((s, i) => this.tone(st(660, s), 0.15, 'square', 0.07, { delay: i * 0.05 }));
    if (rarity === 'rare') return [0, 4, 7, 12].forEach((s, i) => this.tone(st(660, s), 0.2, 'square', 0.07, { delay: i * 0.05 }));
    [0, 4, 7, 11, 14, 19, 23, 26].forEach((s, i) => this.tone(st(523, s), 0.35, 'sawtooth', 0.06, { delay: i * 0.045 }));
    this.noise(1.5, 0.3, 9000, { slide: 4000 });
    this.tone(55, 1.2, 'sine', 0.5, { slide: 40 });
  }
  pick() {
    [0, 7, 12].forEach((s, i) => this.tone(st(784, s), 0.12, 'square', 0.08, { delay: i * 0.04 }));
  }

  heartbeat() {
    [0, 0.18, 0.7, 0.88].forEach((d, i) => this.tone(i % 2 ? 50 : 60, 0.16, 'sine', 0.6, { delay: d, slide: 35 }));
    this.tone(880, 0.5, 'square', 0.04, { delay: 0.05, slide: 440 });
  }

  flip(i: number) {
    this.noise(0.04, 0.2, 4000, { q: 3 });
    this.tone(st(587, scaleStep(i)), 0.06, 'square', 0.07);
  }
  /** スクイーズ (最後の1枚をじらす) */
  squeeze(i: number) { this.tone(st(220, i), 0.08, 'triangle', 0.12); this.noise(0.05, 0.1, 1200 + i * 200); }
  lose() {
    this.tone(196, 0.25, 'triangle', 0.12, { slide: 98 });
    this.tone(147, 0.35, 'triangle', 0.1, { delay: 0.12, slide: 73 });
  }
  nearMiss() { [0, 4, 3].forEach((s, i) => this.tone(st(392, s), 0.14, 'square', 0.07, { delay: i * 0.09 })); }
  ticket() { [0, 7, 12].forEach((s, i) => this.tone(st(988, s), 0.07, 'square', 0.06, { delay: i * 0.04 })); }
  deny() { this.tone(110, 0.15, 'square', 0.1); this.tone(104, 0.15, 'square', 0.1, { delay: 0.08 }); }
  bet(i: number) { this.tone(st(784, i % 12), 0.04, 'square', 0.05); this.noise(0.03, 0.1, 6000, { q: 4 }); }
  allIn() {
    for (let i = 0; i < 12; i++) this.noise(0.06, 0.15 + i * 0.02, 300, { delay: i * 0.06, type: 'lowpass' });
    this.tone(55, 1.0, 'sawtooth', 0.15, { delay: 0.7, slide: 110 });
    [0, 3, 7, 10].forEach((s) => this.tone(st(220, s), 0.6, 'sawtooth', 0.05, { delay: 0.75 }));
  }
  consume() {
    [0, 4, 7, 12, 16].forEach((s, i) => this.tone(st(659, s), 0.12, 'triangle', 0.08, { delay: i * 0.035 }));
    this.noise(0.3, 0.15, 7000, { slide: 2000 });
  }

  /** 心音の1拍 (ラストゲーム中ループ) */
  thump(i = 0) {
    this.tone(i % 2 ? 52 : 62, 0.18, 'sine', 0.55, { slide: 34 });
    this.noise(0.05, 0.08, 180, { type: 'lowpass' });
  }
  /** ラストゲーム突入のサイレン */
  siren() {
    for (let k = 0; k < 3; k++) {
      this.tone(620, 0.22, 'sawtooth', 0.07, { delay: k * 0.45, slide: 980 });
      this.tone(980, 0.22, 'sawtooth', 0.07, { delay: k * 0.45 + 0.22, slide: 620 });
    }
    this.tone(45, 1.4, 'sine', 0.5, { slide: 30 });
    this.noise(0.6, 0.25, 200, { type: 'lowpass' });
  }
  /** 逆転クリア */
  clutch() {
    this.noise(0.4, 0.4, 6000, { slide: 300 });
    this.tone(40, 0.8, 'sine', 0.7, { slide: 25 });
    [0, 4, 7, 12, 16, 19, 24, 28, 31, 36].forEach((s, i) => this.tone(st(392, s), 0.4, 'square', 0.06, { delay: 0.15 + i * 0.05 }));
    [0, 4, 7, 12].forEach((s) => this.tone(st(523, s), 1.4, 'sawtooth', 0.05, { delay: 0.7 }));
  }
  /** ラストゲーム敗北: 心停止 */
  flatline() {
    this.tone(62, 0.18, 'sine', 0.55, { slide: 34 });
    this.tone(1000, 1.6, 'sine', 0.09, { delay: 0.35 });
  }
  gameOver() {
    [0, -1, -2, -3, -7, -12].forEach((s, i) => this.tone(st(330, s), 0.35, 'sawtooth', 0.08, { delay: i * 0.18 }));
    this.tone(60, 2, 'sine', 0.4, { slide: 30, delay: 0.9 });
  }
}

export const sfx = new Sfx();
