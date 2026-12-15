/**
 * Registro de entidades con ids estables y componentes como datos planos.
 *
 * Es la base de `sim/world.ts`: no conoce render, ni audio, ni store. El orden
 * de iteración siempre es por id ascendente (nunca por orden de inserción del
 * `Map`), de modo que `snapshot()`/`restore()` y el hash son deterministas.
 */

export type EntityId = number;

/** Componentes de una entidad: datos serializables, sin funciones. */
export interface EntityComponents {
  readonly [name: string]: unknown;
}

export interface EntityRecord {
  readonly id: EntityId;
  readonly components: EntityComponents;
}

export interface EntityRegistrySnapshot {
  readonly nextId: number;
  readonly entities: readonly EntityRecord[];
}

export interface EntityView<T> {
  readonly id: EntityId;
  readonly value: T;
}

export interface EntityRegistry {
  /** Cambia con cada mutación; permite invalidar índices derivados. */
  readonly revision: number;
  /** Próximo id libre (los ids no se reutilizan tras `destroy`). */
  readonly nextId: number;
  create(components?: EntityComponents): EntityId;
  destroy(id: EntityId): boolean;
  has(id: EntityId): boolean;
  size(): number;
  /** Ids vivos, ascendente. */
  ids(): readonly EntityId[];
  get<T = unknown>(id: EntityId, name: string): T | undefined;
  set(id: EntityId, name: string, value: unknown): void;
  removeComponent(id: EntityId, name: string): boolean;
  /** Copia plana de todos los componentes de la entidad. */
  components(id: EntityId): EntityComponents | undefined;
  /** Entidades que tienen el componente, ordenadas por id. */
  view<T = unknown>(name: string): readonly EntityView<T>[];
  clear(): void;
  snapshot(): EntityRegistrySnapshot;
  restore(snapshot: EntityRegistrySnapshot): void;
}

function checkId(id: EntityId): void {
  if (!Number.isInteger(id) || id < 1) {
    throw new TypeError(`id de entidad inválido: ${String(id)}`);
  }
}

function checkName(name: string): void {
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new TypeError('el nombre del componente debe ser una cadena no vacía');
  }
}

/** Los componentes deben ser datos planos: ni funciones ni `undefined`. */
function checkComponent(name: string, value: unknown): void {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    throw new TypeError(`componente "${name}": se esperaban datos planos (valor ${typeof value})`);
  }
}

/** Clona objetos/arrays; los primitivos se devuelven tal cual. */
function cloneComponent<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createEntityRegistry(): EntityRegistry {
  const componentsById = new Map<EntityId, Map<string, unknown>>();
  let next = 1;
  let revision = 0;

  function require(id: EntityId): Map<string, unknown> {
    const components = componentsById.get(id);
    if (components === undefined) throw new RangeError(`entidad ${id} inexistente`);
    return components;
  }

  function idsOf(): EntityId[] {
    return [...componentsById.keys()].sort((a, b) => a - b);
  }

  function componentsOf(id: EntityId): EntityComponents | undefined {
    const components = componentsById.get(id);
    if (components === undefined) return undefined;
    const plain: Record<string, unknown> = {};
    for (const name of [...components.keys()].sort((a, b) => a.localeCompare(b))) {
      plain[name] = cloneComponent(components.get(name));
    }
    return plain;
  }

  return {
    get revision(): number {
      return revision;
    },
    get nextId(): number {
      return next;
    },
    create(initial: EntityComponents = {}): EntityId {
      const id = next;
      next += 1;
      const components = new Map<string, unknown>();
      for (const [name, value] of Object.entries(initial).sort((a, b) => a[0].localeCompare(b[0]))) {
        checkName(name);
        checkComponent(name, value);
        components.set(name, cloneComponent(value));
      }
      componentsById.set(id, components);
      revision += 1;
      return id;
    },
    destroy(id: EntityId): boolean {
      checkId(id);
      const removed = componentsById.delete(id);
      if (removed) revision += 1;
      return removed;
    },
    has(id: EntityId): boolean {
      return componentsById.has(id);
    },
    size(): number {
      return componentsById.size;
    },
    ids(): readonly EntityId[] {
      return idsOf();
    },
    get<T = unknown>(id: EntityId, name: string): T | undefined {
      checkName(name);
      const components = componentsById.get(id);
      if (components === undefined) return undefined;
      const value = components.get(name);
      // Nunca se expone la referencia interna: mutarla saltaría `revision` y
      // dejaría el índice espacial del mundo desactualizado.
      return value === undefined ? undefined : (cloneComponent(value) as T);
    },
    set(id: EntityId, name: string, value: unknown): void {
      checkName(name);
      checkComponent(name, value);
      require(id).set(name, cloneComponent(value));
      revision += 1;
    },
    removeComponent(id: EntityId, name: string): boolean {
      checkName(name);
      const components = componentsById.get(id);
      if (components === undefined) return false;
      const removed = components.delete(name);
      if (removed) revision += 1;
      return removed;
    },
    components(id: EntityId): EntityComponents | undefined {
      return componentsOf(id);
    },
    view<T = unknown>(name: string): readonly EntityView<T>[] {
      checkName(name);
      const result: EntityView<T>[] = [];
      for (const id of idsOf()) {
        const components = componentsById.get(id);
        if (components === undefined || !components.has(name)) continue;
        result.push({ id, value: components.get(name) as T });
      }
      return result;
    },
    clear(): void {
      componentsById.clear();
      revision += 1;
    },
    snapshot(): EntityRegistrySnapshot {
      return {
        nextId: next,
        entities: idsOf().map((id) => ({ id, components: componentsOf(id) ?? {} })),
      };
    },
    restore(snapshot: EntityRegistrySnapshot): void {
      if (!Number.isInteger(snapshot.nextId) || snapshot.nextId < 1) {
        throw new RangeError('restore: nextId inválido');
      }
      const seen = new Set<EntityId>();
      const restored = new Map<EntityId, Map<string, unknown>>();
      for (const record of snapshot.entities) {
        checkId(record.id);
        if (seen.has(record.id)) throw new RangeError(`restore: id duplicado ${record.id}`);
        if (record.id >= snapshot.nextId) {
          throw new RangeError(`restore: id ${record.id} fuera del rango de nextId`);
        }
        seen.add(record.id);
        const components = new Map<string, unknown>();
        for (const [name, value] of Object.entries(record.components)) {
          checkName(name);
          checkComponent(name, value);
          components.set(name, cloneComponent(value));
        }
        restored.set(record.id, components);
      }
      componentsById.clear();
      for (const [id, components] of restored) componentsById.set(id, components);
      next = snapshot.nextId;
      revision += 1;
    },
  };
}
