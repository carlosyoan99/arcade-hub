/**
 * Persistencia de una campaña en un slot versionado.
 *
 * Une el runtime de `game/campaign.ts` con `store/save-slots.ts`: valida el
 * snapshot al leer, comprueba que la campaña guardada es la misma y no toca red
 * ni reloj. El HUB lo usa para conservar progreso, misiones y monedero.
 */

import { isCampaignSnapshot, type Campaign, type CampaignSnapshot } from '../game/campaign.js';
import { createSaveSlots, type SaveSlot, type SaveSlots } from './save-slots.js';
import { createStorage, type Store } from './storage.js';

/** Versión de los datos de campaña guardados (independiente del contenedor). */
export const CAMPAIGN_SAVE_VERSION = 1;

export interface CampaignSaveOptions {
  readonly gameId: string;
  readonly store?: Store;
  /** Slot 1..N donde vive la campaña; por defecto 1. */
  readonly slot?: number;
}

export interface CampaignSave {
  readonly gameId: string;
  readonly slot: number;
  readonly available: boolean;
  readonly slots: SaveSlots<CampaignSnapshot>;
  read(): CampaignSnapshot | null;
  /** Restaura el slot en la campaña; `false` si no hay guardado válido. */
  loadInto(campaign: Campaign): boolean;
  save(campaign: Campaign): SaveSlot<CampaignSnapshot> | null;
  clear(): void;
}

export function createCampaignSave(options: CampaignSaveOptions): CampaignSave {
  if (typeof options.gameId !== 'string' || options.gameId.trim().length === 0) {
    throw new RangeError('createCampaignSave: gameId es obligatorio');
  }
  const slot = options.slot ?? 1;
  if (!Number.isInteger(slot) || slot < 1) {
    throw new RangeError('createCampaignSave: slot debe ser un entero >= 1');
  }
  const store = options.store ?? createStorage();
  const slots = createSaveSlots<CampaignSnapshot>({
    gameId: options.gameId,
    slots: slot,
    version: CAMPAIGN_SAVE_VERSION,
    validate: isCampaignSnapshot,
    store,
  });

  function read(): CampaignSnapshot | null {
    return slots.read(slot)?.data ?? null;
  }

  return {
    gameId: options.gameId,
    slot,
    get available(): boolean {
      return store.available;
    },
    slots,
    read,
    loadInto(campaign: Campaign): boolean {
      if (campaign.gameId !== options.gameId) {
        throw new RangeError(
          `createCampaignSave: campaña distinta (${campaign.gameId} ≠ ${options.gameId})`,
        );
      }
      const data = read();
      if (data === null) return false;
      try {
        campaign.restore(data);
        return true;
      } catch {
        return false;
      }
    },
    save(campaign: Campaign): SaveSlot<CampaignSnapshot> | null {
      if (campaign.gameId !== options.gameId) {
        throw new RangeError(
          `createCampaignSave: campaña distinta (${campaign.gameId} ≠ ${options.gameId})`,
        );
      }
      return slots.write(slot, campaign.snapshot());
    },
    clear(): void {
      slots.remove(slot);
    },
  };
}
