import { describe, expect, it } from 'vitest';
import { Game } from './game';
import { CONFIG } from './config';
import { getItemDef } from './items';

describe('item slots', () => {
  it('caps at itemSlots and replaces on request', () => {
    const g = new Game(1);
    const def = getItemDef('lucky7');
    for (let i = 0; i < CONFIG.itemSlots; i++) g.acquire(def);
    expect(g.slotsFull).toBe(true);
    expect(() => g.acquire(def)).toThrow();
    const first = g.items[0].uid;
    g.acquire(getItemDef('goldenX'), first);
    expect(g.items).toHaveLength(CONFIG.itemSlots);
    expect(g.items.some((i) => i.uid === first)).toBe(false);
    expect(g.items.at(-1)!.defId).toBe('goldenX');
  });

  it('game over only when games run out below quota', () => {
    const g = new Game(2);
    g.startStage();
    g.draw();
    for (let i = 0; i < CONFIG.handsPerStage; i++) {
      expect(g.isOver).toBe(false);
      g.coins = 0;
      g.play([g.hand[0].id]);
      g.coins = 0;
      g.draw();
    }
    expect(g.isOver).toBe(true);
  });
});
