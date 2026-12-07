/** 全画面キャンバスのパーティクル。コイン・紙吹雪・火花・衝撃波リング */
type Kind = 'coin' | 'spark' | 'confetti' | 'ring' | 'star';

interface P {
  kind: Kind;
  x: number; y: number;
  vx: number; vy: number;
  life: number; max: number;
  size: number;
  color: string;
  rot: number; vr: number;
  g: number; drag: number;
  delay: number;
  target?: { x: number; y: number };
  onArrive?: () => void;
}

const CONFETTI_COLORS = ['#ff2bd6', '#22e6ff', '#ffd34d', '#7cff6b', '#ff6b3d', '#a46bff', '#ffffff'];
const MAX = 1400;

export class Particles {
  private ctx: CanvasRenderingContext2D;
  private list: P[] = [];
  private w = 0;
  private h = 0;
  private last = performance.now();
  private dirty = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    addEventListener('resize', () => this.resize());
    requestAnimationFrame(this.loop);
  }

  private resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private add(p: Partial<P> & { x: number; y: number; kind: Kind }) {
    if (this.list.length >= MAX) this.list.shift();
    this.list.push({
      vx: 0, vy: 0, life: 0, max: 1, size: 6, color: '#fff', rot: Math.random() * 6.28, vr: 0,
      g: 0, drag: 0.98, delay: 0, ...p,
    });
  }

  coins(x: number, y: number, n: number, power = 9) {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const v = power * (0.4 + Math.random() * 0.8);
      this.add({ kind: 'coin', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, max: 1.2 + Math.random() * 0.8, size: 7 + Math.random() * 6, vr: 0.2 + Math.random() * 0.4, g: 0.35, drag: 0.99, color: '#ffd34d' });
    }
  }

  /** 発生源から目標へ吸い込まれるコイン。到着ごとに onArrive */
  homingCoins(x: number, y: number, tx: number, ty: number, n: number, onArrive?: () => void) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 4 + Math.random() * 8;
      this.add({
        kind: 'coin', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 3, max: 4, size: 7 + Math.random() * 5,
        vr: 0.3, drag: 0.92, delay: i * 0.012, target: { x: tx, y: ty }, onArrive, color: '#ffd34d',
      });
    }
  }

  confetti(x: number, y: number, n: number, angle = -Math.PI / 2, spread = 1.2, power = 16) {
    for (let i = 0; i < n; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = power * (0.5 + Math.random() * 0.7);
      this.add({ kind: 'confetti', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, max: 2.5 + Math.random() * 1.5, size: 5 + Math.random() * 6, vr: (Math.random() - 0.5) * 0.5, g: 0.28, drag: 0.975, color: CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0] });
    }
  }

  sparks(x: number, y: number, n: number, color = '#fff', power = 8) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = power * (0.3 + Math.random());
      this.add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, max: 0.35 + Math.random() * 0.4, size: 2 + Math.random() * 2, g: 0.1, drag: 0.92, color });
    }
  }

  stars(x: number, y: number, n: number, color = '#ffd34d') {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 3 + Math.random() * 7;
      this.add({ kind: 'star', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, max: 0.8 + Math.random() * 0.6, size: 6 + Math.random() * 8, vr: 0.2, g: 0.05, drag: 0.95, color });
    }
  }

  ring(x: number, y: number, color = '#fff', size = 160) {
    this.add({ kind: 'ring', x, y, max: 0.5, size, color });
  }

  /** 画面全体に降り注ぐ紙吹雪 */
  rain(n: number) {
    for (let i = 0; i < n; i++) {
      this.add({ kind: Math.random() < 0.3 ? 'coin' : 'confetti', x: Math.random() * this.w, y: -20 - Math.random() * this.h * 0.6, vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 4, max: 4, size: 6 + Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, g: 0.08, drag: 0.995, color: CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0] });
    }
  }

  private loop = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const k = dt * 60;
    const ctx = this.ctx;
    if (this.list.length || this.dirty) {
      ctx.clearRect(0, 0, this.w, this.h);
      this.dirty = this.list.length > 0;
    }
    ctx.globalCompositeOperation = 'lighter';
    const next: P[] = [];
    for (const p of this.list) {
      if (p.delay > 0) { p.delay -= dt; next.push(p); continue; }
      p.life += dt;
      if (p.target) {
        // 最初は散ってから、徐々に目標へ吸い込まれる
        const dx = p.target.x - p.x, dy = p.target.y - p.y;
        const d = Math.hypot(dx, dy);
        const pull = Math.min(1, p.life * 2.2);
        p.vx = p.vx * (1 - pull * 0.25) + (dx / (d || 1)) * pull * 6;
        p.vy = p.vy * (1 - pull * 0.25) + (dy / (d || 1)) * pull * 6;
        if (d < 18 || p.life > p.max) { p.onArrive?.(); continue; }
      }
      p.vy += p.g * k;
      p.vx *= Math.pow(p.drag, k);
      p.vy *= Math.pow(p.drag, k);
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.rot += p.vr * k;
      if (p.life > p.max || p.y > this.h + 60) continue;
      next.push(p);
      const t = p.life / p.max;
      const alpha = p.target ? 1 : t > 0.7 ? (1 - t) / 0.3 : 1;
      ctx.globalAlpha = Math.max(0, alpha);
      switch (p.kind) {
        case 'coin': {
          ctx.globalCompositeOperation = 'source-over';
          const w = Math.abs(Math.cos(p.rot)) * p.size + 1;
          ctx.fillStyle = '#b8860b';
          ctx.beginPath(); ctx.ellipse(p.x, p.y + 1.5, w, p.size, 0, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#ffd34d';
          ctx.beginPath(); ctx.ellipse(p.x, p.y, w, p.size, 0, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#fff6c2';
          ctx.beginPath(); ctx.ellipse(p.x - w * 0.3, p.y - p.size * 0.3, w * 0.3, p.size * 0.3, 0, 0, 6.283); ctx.fill();
          ctx.globalCompositeOperation = 'lighter';
          break;
        }
        case 'confetti': {
          ctx.globalCompositeOperation = 'source-over';
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 4 * Math.abs(Math.sin(p.rot * 2) + 0.3), p.size, p.size / 2);
          ctx.restore();
          ctx.globalCompositeOperation = 'lighter';
          break;
        }
        case 'spark':
          ctx.strokeStyle = p.color; ctx.lineWidth = p.size;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 2, p.y - p.vy * 2); ctx.stroke();
          break;
        case 'star': {
          ctx.fillStyle = p.color;
          const s = p.size * (1 - t);
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.beginPath();
          for (let i = 0; i < 4; i++) { ctx.rotate(Math.PI / 2); ctx.lineTo(0, s); ctx.lineTo(s * 0.25, s * 0.25); }
          ctx.fill(); ctx.restore();
          break;
        }
        case 'ring':
          ctx.strokeStyle = p.color; ctx.lineWidth = 6 * (1 - t) + 1;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.size * Math.sqrt(t), 0, 6.283); ctx.stroke();
          break;
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    this.list = next;
    requestAnimationFrame(this.loop);
  };
}
