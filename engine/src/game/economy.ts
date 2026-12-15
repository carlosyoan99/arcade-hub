/**
 * Economía y desbloqueos de la metaprogresión: datos puros y deterministas.
 *
 * Vive fuera de la run (el host la persiste con `store/save-slots.ts`) y entra
 * al juego solo a través de `runConfig`. No hay reloj, azar ni red aquí.
 */

export interface EconomyItem {
  readonly id: string;
  /** Coste en la moneda de la economía. */
  readonly cost: number;
  /** Items que deben estar desbloqueados antes de comprar este. */
  readonly requires?: readonly string[];
}

export interface EconomyConfig {
  readonly currency?: string;
  readonly items?: readonly EconomyItem[];
  readonly startingBalance?: number;
}

export interface EconomyState {
  readonly balance: number;
  readonly earned: number;
  readonly spent: number;
  /** Ids desbloqueados, ordenados. */
  readonly unlocked: readonly string[];
}

export interface Economy {
  readonly currency: string;
  state(): EconomyState;
  snapshot(): EconomyState;
  restore(state: EconomyState): void;
  canAfford(amount: number): boolean;
  /** Suma créditos; `false` si el importe no es válido. */
  earn(amount: number): boolean;
  /** Resta créditos; `false` si el importe no es válido o no alcanza. */
  spend(amount: number): boolean;
  price(id: string): number | undefined;
  owns(id: string): boolean;
  /** Desbloqueo gratuito (recompensa de misión). `false` si ya lo tenía. */
  unlock(id: string): boolean;
  /** Compra un item del catálogo con sus prerrequisitos. */
  buy(id: string): boolean;
  items(): readonly EconomyItem[];
  /** Items comprables ahora (no poseídos y con prerrequisitos). */
  available(): readonly EconomyItem[];
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Valida un estado ya serializado (slots, snapshots remotos). */
export function isEconomyState(value: unknown): value is EconomyState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (!isNonNegative(candidate.balance)) return false;
  if (!isNonNegative(candidate.earned)) return false;
  if (!isNonNegative(candidate.spent)) return false;
  if (!Array.isArray(candidate.unlocked)) return false;
  if (candidate.unlocked.some((id) => !isNonEmptyString(id))) return false;
  return new Set(candidate.unlocked).size === candidate.unlocked.length;
}

export function createEconomy(config: EconomyConfig = {}): Economy {
  const currency = config.currency ?? 'credits';
  if (!isNonEmptyString(currency)) throw new RangeError('createEconomy: currency inválido');
  const startingBalance = config.startingBalance ?? 0;
  if (!isNonNegative(startingBalance)) {
    throw new RangeError('createEconomy: startingBalance inválido');
  }

  const items = [...(config.items ?? [])].sort((a, b) => a.id.localeCompare(b.id));
  const byId = new Map<string, EconomyItem>();
  for (const item of items) {
    if (!isNonEmptyString(item.id)) throw new RangeError('createEconomy: item sin id');
    if (byId.has(item.id)) throw new RangeError(`createEconomy: item duplicado ${item.id}`);
    if (!isNonNegative(item.cost)) {
      throw new RangeError(`createEconomy: coste inválido en ${item.id}`);
    }
    byId.set(item.id, item);
  }
  for (const item of items) {
    for (const requirement of item.requires ?? []) {
      if (!byId.has(requirement)) {
        throw new RangeError(`createEconomy: ${item.id} requiere "${requirement}", que no existe`);
      }
    }
  }

  let balance = startingBalance;
  let earned = 0;
  let spent = 0;
  const unlocked = new Set<string>();

  function state(): EconomyState {
    return {
      balance,
      earned,
      spent,
      unlocked: [...unlocked].sort((a, b) => a.localeCompare(b)),
    };
  }

  return {
    currency,
    state,
    snapshot(): EconomyState {
      return state();
    },
    restore(snapshot: EconomyState): void {
      if (!isEconomyState(snapshot)) throw new RangeError('restore: estado de economía inválido');
      balance = snapshot.balance;
      earned = snapshot.earned;
      spent = snapshot.spent;
      unlocked.clear();
      for (const id of snapshot.unlocked) unlocked.add(id);
    },
    canAfford(amount: number): boolean {
      return isNonNegative(amount) && balance >= amount;
    },
    earn(amount: number): boolean {
      if (!isNonNegative(amount)) return false;
      balance += amount;
      earned += amount;
      return true;
    },
    spend(amount: number): boolean {
      if (!isNonNegative(amount) || balance < amount) return false;
      balance -= amount;
      spent += amount;
      return true;
    },
    price(id: string): number | undefined {
      return byId.get(id)?.cost;
    },
    owns(id: string): boolean {
      return unlocked.has(id);
    },
    unlock(id: string): boolean {
      if (!isNonEmptyString(id) || unlocked.has(id)) return false;
      unlocked.add(id);
      return true;
    },
    buy(id: string): boolean {
      const item = byId.get(id);
      if (item === undefined || unlocked.has(id)) return false;
      if (!(item.requires ?? []).every((requirement) => unlocked.has(requirement))) return false;
      if (balance < item.cost) return false;
      balance -= item.cost;
      spent += item.cost;
      unlocked.add(id);
      return true;
    },
    items(): readonly EconomyItem[] {
      return items.map((item) => item);
    },
    available(): readonly EconomyItem[] {
      return items.filter(
        (item) =>
          !unlocked.has(item.id) &&
          (item.requires ?? []).every((requirement) => unlocked.has(requirement)),
      );
    },
  };
}
