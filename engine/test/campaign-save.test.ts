import { describe, expect, it } from 'vitest';
import { createTetrisCampaign } from '../src/games/tetris/campaign.js';
import { CAMPAIGN_SAVE_VERSION, createCampaignSave } from '../src/store/campaign-save.js';
import { createStorage, memoryStorage } from '../src/store/storage.js';
import { campaignPanel } from '../src/ui/hub-model.js';

describe('persistencia de la campaña', () => {
  it('guarda y restaura progreso, misiones y monedero en un slot', () => {
    const storage = memoryStorage();
    const save = createCampaignSave({ gameId: 'tetris', store: createStorage(storage) });
    expect(save.available).toBe(true);
    expect(save.read()).toBeNull();

    const campaign = createTetrisCampaign();
    for (let i = 0; i < 3; i++) {
      campaign.record({ type: 'lineClear', payload: { cleared: 4, points: 400 } });
    }
    campaign.complete();
    const slot = save.save(campaign);
    expect(slot).not.toBeNull();
    expect(slot).toMatchObject({ slot: 1, gameId: 'tetris', version: CAMPAIGN_SAVE_VERSION });
    expect(slot?.checksum.length).toBeGreaterThan(0);
    expect(storage.get('arcade.saves.tetris.1')).not.toBeNull();

    const restored = createTetrisCampaign();
    expect(save.loadInto(restored)).toBe(true);
    expect(restored.state()).toEqual(campaign.state());
    expect(restored.state().completed).toEqual(['taller']);
    expect(restored.progress().next).toBe('fabrica');
    expect(restored.economy.state().balance).toBe(180);
  });

  it('ignora slots vacíos, corruptos o de otra campaña', () => {
    const storage = memoryStorage();
    const save = createCampaignSave({ gameId: 'tetris', store: createStorage(storage) });
    const campaign = createTetrisCampaign();
    expect(save.loadInto(campaign)).toBe(false);

    storage.set('arcade.saves.tetris.1', 'no-es-json');
    expect(save.read()).toBeNull();
    expect(save.loadInto(campaign)).toBe(false);

    save.save(campaign);
    const other = createCampaignSave({ gameId: 'pong', store: createStorage(storage) });
    expect(() => other.loadInto(campaign)).toThrow(/campaña distinta/);
    expect(() => other.save(campaign)).toThrow(/campaña distinta/);
  });

  it('clear() borra el slot y deja la campaña intacta', () => {
    const storage = memoryStorage();
    const save = createCampaignSave({ gameId: 'tetris', store: createStorage(storage) });
    const campaign = createTetrisCampaign();
    campaign.economy.earn(25);
    save.save(campaign);
    expect(save.read()?.economy.balance).toBe(25);
    save.clear();
    expect(save.read()).toBeNull();
    expect(campaign.economy.state().balance).toBe(25);
  });

  it('expone un panel puro con niveles, misiones y créditos', () => {
    const campaign = createTetrisCampaign();
    campaign.record({ type: 'lineClear', payload: { cleared: 4, points: 400 } });

    const initial = campaignPanel(campaign);
    expect(initial).toMatchObject({
      gameId: 'tetris',
      completed: 0,
      total: 3,
      nextId: 'taller',
      nextTitle: 'Taller de barrio',
      credits: 0,
    });
    expect(initial.levels.map((level) => level.id)).toEqual(['taller', 'fabrica', 'reactor']);
    expect(initial.levels[0]).toMatchObject({ unlocked: true, active: true, completed: false });
    expect(initial.levels[1]).toMatchObject({ unlocked: false, active: false });
    expect(initial.missions[0]).toMatchObject({ progress: 4, target: 10, completed: false });

    campaign.complete();
    const after = campaignPanel(campaign);
    expect(after).toMatchObject({
      completed: 1,
      nextId: 'fabrica',
      nextTitle: 'Fábrica de bloques',
      credits: 60,
    });
    expect(after.levels[0]).toMatchObject({ completed: true, unlocked: false, active: false });
    expect(after.levels[1]).toMatchObject({ unlocked: true, active: true });
  });
});
