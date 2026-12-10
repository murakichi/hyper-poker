/** DOM ベースの演出ユーティリティ (揺れ・フラッシュ・浮かぶ数字・速度設定) */

export const settings = {
  speed: Number(localStorage.getItem('hp.speed')) || 1,
  setSpeed(s: number) {
    this.speed = s;
    localStorage.setItem('hp.speed', String(s));
  },
};

export function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms / settings.speed));
}

let shakeAmt = 0;
let shakeEl: HTMLElement | null = null;
let shaking = false;
export function shake(el: HTMLElement, amount: number) {
  shakeEl = el;
  shakeAmt = Math.min(40, Math.max(shakeAmt, amount));
  if (shaking) return;
  shaking = true;
  const step = () => {
    if (!shakeEl) return;
    if (shakeAmt < 0.3) {
      shakeEl.style.transform = '';
      shaking = false;
      shakeAmt = 0;
      return;
    }
    const x = (Math.random() - 0.5) * shakeAmt;
    const y = (Math.random() - 0.5) * shakeAmt;
    const r = (Math.random() - 0.5) * shakeAmt * 0.08;
    shakeEl.style.transform = `translate(${x}px, ${y}px) rotate(${r}deg)`;
    shakeAmt *= 0.88;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function vibrate(pattern: number | number[]) {
  try { navigator.vibrate?.(pattern); } catch { /* noop */ }
}

export function flash(color = '#fff', duration = 300, opacity = 0.7) {
  const el = document.createElement('div');
  el.className = 'flash';
  el.style.background = color;
  document.body.appendChild(el);
  el.animate([{ opacity }, { opacity: 0 }], { duration, easing: 'ease-out' }).onfinish = () => el.remove();
}

export function floatText(x: number, y: number, text: string, cls = '') {
  const el = document.createElement('div');
  el.className = `float-text ${cls}`;
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.appendChild(el);
  const dx = (Math.random() - 0.5) * 30;
  el.animate(
    [
      { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 },
      { transform: 'translate(-50%, -90%) scale(1.35)', opacity: 1, offset: 0.15 },
      { transform: 'translate(-50%, -110%) scale(1)', opacity: 1, offset: 0.5 },
      { transform: `translate(calc(-50% + ${dx}px), -220%) scale(0.9)`, opacity: 0 },
    ],
    { duration: 900 / Math.sqrt(settings.speed), easing: 'cubic-bezier(.2,.8,.3,1)' },
  ).onfinish = () => el.remove();
}

/** 要素をポンッと弾ませる */
export function pop(el: Element | null, scale = 1.25, rot = 0) {
  if (!el) return;
  (el as HTMLElement).animate(
    [
      { transform: 'scale(1) rotate(0deg)' },
      { transform: `scale(${scale}) rotate(${rot}deg)`, offset: 0.3 },
      { transform: 'scale(1) rotate(0deg)' },
    ],
    { duration: 260 / Math.sqrt(settings.speed), easing: 'cubic-bezier(.3,1.6,.5,1)', composite: 'add' },
  );
}

export function center(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** 数値を滑らかに変化させる。tick は描画ごとに呼ばれる */
export function tween(from: number, to: number, ms: number, onUpdate: (v: number) => void, ease = (t: number) => 1 - Math.pow(1 - t, 3)): Promise<void> {
  return new Promise((resolve) => {
    const start = performance.now();
    const dur = ms / settings.speed;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / dur);
      onUpdate(from + (to - from) * ease(t));
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
}
