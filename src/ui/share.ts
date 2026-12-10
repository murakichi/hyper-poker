import type { Big } from '../game/big';
import { fmt } from '../format';

export interface ShareInfo {
  stage: number;
  coins: Big;
  bestHandName: string | null;
  bestHandScore: Big;
  maxFever: number;
  itemIcons: string[];
  seed: string;
  gameOver: boolean;
  newRecord: boolean;
}

const W = 1200;
const H = 675;
const FONT = '"Hiragino Sans", "Noto Sans JP", "Yu Gothic", system-ui, sans-serif';

/** SNS 用の結果カード (16:9) をキャンバスで描画。DOM キャプチャより確実で見栄えも一定 */
export function renderShareCard(info: ShareInfo): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;

  // 背景
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0a0020');
  bg.addColorStop(0.55, '#2b0050');
  bg.addColorStop(1, '#05000f');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  // シンセウェーブの太陽
  const sx = 930, sy = 330, sr = 190;
  const sun = g.createLinearGradient(0, sy - sr, 0, sy + sr);
  sun.addColorStop(0, '#ffd34d');
  sun.addColorStop(0.5, '#ff6b3d');
  sun.addColorStop(1, '#ff2bd6');
  g.save();
  g.beginPath();
  g.arc(sx, sy, sr, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = sun;
  g.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
  g.fillStyle = '#2b0050';
  for (let i = 0; i < 8; i++) {
    const y = sy + 10 + i * 24;
    g.fillRect(sx - sr, y, sr * 2, 3 + i * 1.6);
  }
  g.restore();

  // 地平線グリッド
  const hy = 470;
  g.fillStyle = '#05000f';
  g.fillRect(0, hy, W, H - hy);
  g.strokeStyle = 'rgba(255, 43, 214, 0.55)';
  g.lineWidth = 2;
  for (let i = -20; i <= 20; i++) {
    g.beginPath();
    g.moveTo(W / 2 + i * 30, hy);
    g.lineTo(W / 2 + i * 260, H);
    g.stroke();
  }
  for (let i = 0; i < 9; i++) {
    const y = hy + Math.pow(i / 8, 2) * (H - hy);
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  g.fillStyle = 'rgba(5,0,15,0.35)';
  g.fillRect(0, 0, W, H);

  // ロゴ
  g.textBaseline = 'alphabetic';
  g.font = `900 italic 58px ${FONT}`;
  const lg = g.createLinearGradient(60, 0, 520, 0);
  lg.addColorStop(0, '#22e6ff');
  lg.addColorStop(1, '#ff2bd6');
  g.shadowColor = '#ff2bd6';
  g.shadowBlur = 24;
  g.fillStyle = lg;
  g.fillText('HYPER POKER', 60, 100);
  g.shadowBlur = 0;

  if (info.newRecord) {
    g.save();
    g.translate(1040, 80);
    g.rotate(0.12);
    g.fillStyle = '#ffd34d';
    g.fillRect(-120, -34, 240, 60);
    g.fillStyle = '#1a0033';
    g.font = `900 32px ${FONT}`;
    g.textAlign = 'center';
    g.fillText('NEW RECORD!', 0, 8);
    g.restore();
  }

  // ステージ
  g.textAlign = 'left';
  g.fillStyle = '#ffffffcc';
  g.font = `800 34px ${FONT}`;
  g.fillText(info.gameOver ? 'REACHED STAGE' : 'NOW AT STAGE', 64, 190);
  g.font = `900 180px ${FONT}`;
  const sg = g.createLinearGradient(0, 200, 0, 360);
  sg.addColorStop(0, '#fff6c2');
  sg.addColorStop(1, '#ffb300');
  g.fillStyle = sg;
  g.shadowColor = '#ffb300';
  g.shadowBlur = 40;
  g.fillText(String(info.stage), 56, 350);
  g.shadowBlur = 0;

  // コイン
  g.fillStyle = '#ffffffcc';
  g.font = `800 30px ${FONT}`;
  g.fillText('TOTAL COINS', 64, 420);
  g.font = `900 76px ${FONT}`;
  g.fillStyle = '#ffd34d';
  g.shadowColor = '#ff9d00';
  g.shadowBlur = 18;
  g.fillText(`🪙 ${fmt(info.coins)}`, 56, 500);
  g.shadowBlur = 0;

  // サブ統計
  g.font = `700 30px ${FONT}`;
  g.fillStyle = '#22e6ff';
  const best = info.bestHandName ? `${info.bestHandName}  ${fmt(info.bestHandScore)}` : '-';
  g.fillText(`最高ハンド  ${best}`, 64, 560);
  g.fillStyle = '#ff7be8';
  g.fillText(`最大フィーバー  ×${info.maxFever.toFixed(2)}`, 64, 604);

  // アイテム
  if (info.itemIcons.length) {
    g.font = `44px ${FONT}`;
    g.textAlign = 'right';
    const icons = info.itemIcons.slice(0, 12);
    const rows = [icons.slice(0, 6), icons.slice(6)];
    rows.forEach((row, r) => {
      if (row.length) g.fillText(row.join(' '), W - 60, 540 + r * 58);
    });
  }

  g.textAlign = 'right';
  g.font = `600 22px ${FONT}`;
  g.fillStyle = '#ffffff88';
  g.fillText(`SEED ${info.seed}  ·  #HyperPoker`, W - 60, H - 28);
  return cv;
}

export function shareText(info: ShareInfo): string {
  const head = info.gameOver ? `STAGE ${info.stage} まで到達!` : `STAGE ${info.stage} 挑戦中!`;
  const best = info.bestHandName ? ` / 最高ハンド ${info.bestHandName} ${fmt(info.bestHandScore)}` : '';
  return `HYPER POKER で${head} 累計 ${fmt(info.coins)} コイン🪙${best} ${info.newRecord ? '🏆自己ベスト更新! ' : ''}#HyperPoker`;
}

function canvasToBlob(cv: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
}

/** 共有モーダルを開く。閉じたら resolve */
export async function openShareModal(root: HTMLElement, info: ShareInfo, toast: (msg: string) => void): Promise<void> {
  const cv = renderShareCard(info);
  const blob = await canvasToBlob(cv);
  const file = new File([blob], `hyper-poker-stage${info.stage}.png`, { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  const text = shareText(info);
  const pageUrl = location.protocol.startsWith('http') ? location.href.split('#')[0] : '';
  const canNative = !!navigator.canShare?.({ files: [file] });
  const q = new URLSearchParams({ text });
  if (pageUrl) q.set('url', pageUrl);
  const intent = `https://x.com/intent/post?${q}`;

  const wrap = document.createElement('div');
  wrap.className = 'modal share-modal';
  wrap.innerHTML = `
    <div class="modal-box">
      <h3>📸 結果をシェア</h3>
      <img class="share-preview" alt="share card" src="${url}">
      <div class="share-btns">
        ${canNative ? '<button class="btn btn-play" data-act="native">シェアする</button>' : ''}
        <a class="btn btn-x" data-act="x" href="${intent}" target="_blank" rel="noopener">𝕏 にポスト</a>
        <button class="btn" data-act="copy">画像をコピー</button>
        <button class="btn" data-act="save">画像を保存</button>
      </div>
      <p class="share-note">${canNative ? '' : '𝕏 は投稿画面に画像を自動添付できないため、先に画像をコピーしてから貼り付けてください。'}</p>
      <button class="btn btn-ghost" data-act="close">閉じる</button>
    </div>`;
  root.appendChild(wrap);

  const copyImage = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('画像をクリップボードにコピーしました');
      return true;
    } catch {
      toast('この環境では画像コピーに未対応です。保存してから添付してください');
      return false;
    }
  };
  const save = () => {
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    toast('画像を保存しました');
  };

  return new Promise((resolve) => {
    wrap.addEventListener('click', async (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (!act && e.target !== wrap) return;
      switch (act) {
        case 'native':
          try {
            await navigator.share({ files: [file], text, ...(pageUrl ? { url: pageUrl } : {}) });
          } catch { /* キャンセル */ }
          break;
        case 'x':
          // リンク遷移はブラウザに任せ、その間に画像をクリップボードへ (貼り付けて添付できるように)
          void copyImage();
          break;
        case 'copy':
          await copyImage();
          break;
        case 'save':
          save();
          break;
        default:
          wrap.classList.add('closing');
          setTimeout(() => { wrap.remove(); URL.revokeObjectURL(url); resolve(); }, 200);
      }
    });
  });
}
