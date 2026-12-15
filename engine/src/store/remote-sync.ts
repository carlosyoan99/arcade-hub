/**
 * Contrato de sincronización remota. Oleada 0: solo local / no-op.
 *
 * Este módulo NO contiene código de red, NO importa `fetch` ni dependencias y
 * NUNCA es importado por `sim`/`game`/`ai` (regla del grafo de imports). La
 * metaprogresión vive en `store/`, fuera del hash de simulación.
 *
 * La integración real con Supabase requiere credenciales del proyecto (URL y
 * clave anon) y una decisión de esquema RLS por usuario: solo el servidor
 * debe ser autoritativo para recompensas online. Hasta entonces los guardados
 * son locales y el adaptador por defecto no hace nada.
 */

/** Identificador del formato exportado/empujado. Estable, versionado. */
export const REMOTE_SNAPSHOT_FORMAT = 'arcade-save-slots' as const;

/** Un slot tal como viaja hacia/desde el adaptador. Datos planos, sin secretos. */
export interface RemoteSlot {
  readonly slot: number;
  readonly key: string;
  readonly lastPlayed: number;
  readonly checksum: string;
  readonly data: unknown;
}

/** Instantánea portable de los slots de un juego. Nunca incluye credenciales. */
export interface RemoteSnapshot {
  readonly format: typeof REMOTE_SNAPSHOT_FORMAT;
  readonly version: number;
  readonly gameId: string;
  readonly slots: readonly RemoteSlot[];
}

/**
 * Adaptador inyectable. Las implementaciones reales se añadirán cuando haya
 * credenciales; por ahora basta con la implementación local/no-op.
 */
export interface RemoteSyncAdapter {
  /** Devuelve el id de usuario, o `null` si no hay sesión (modo local). */
  signIn(): Promise<string | null>;
  signOut(): Promise<void>;
  /** Devuelve `true` solo si el adaptador persistió realmente la instantánea. */
  push(snapshot: RemoteSnapshot): Promise<boolean>;
  /** Devuelve `null` si no hay copia remota o no hay sesión. */
  pull(userId: string): Promise<RemoteSnapshot | null>;
  /** Resolución pura y determinista; no debe lanzar ni depender de reloj/red. */
  resolveConflict(local: RemoteSnapshot, remote: RemoteSnapshot): RemoteSnapshot;
}

/**
 * Adaptador local: determinista, sin efectos y sin credenciales. Es el
 * predeterminado de `createSaveSlots`.
 */
export function createNoopRemoteSync(): RemoteSyncAdapter {
  return {
    async signIn(): Promise<string | null> {
      return null;
    },
    async signOut(): Promise<void> {
      // Sin sesión que cerrar.
    },
    async push(): Promise<boolean> {
      return false;
    },
    async pull(): Promise<RemoteSnapshot | null> {
      return null;
    },
    resolveConflict(local: RemoteSnapshot): RemoteSnapshot {
      return local;
    },
  };
}

/**
 * Configuración de un futuro adaptador Supabase. Solo datos: no abre conexión,
 * no valida contra el servidor y no ejecuta SQL. La clave anon se guarda aquí
 * (nunca en los guardados ni en `export()`) y RLS debe limitar cada fila al
 * `user_id` autenticado antes de habilitar la sincronización.
 */
export interface SupabaseSyncConfig {
  readonly kind: 'supabase';
  readonly url: string;
  readonly anonKey: string;
  readonly table: string;
}

export interface SupabaseSyncOptions {
  readonly url: string;
  readonly anonKey: string;
  readonly table: string;
}

/** Crea la configuración sin red ni dependencias. Los valores vacíos se rechazan. */
export function createSupabaseSyncConfig(options: SupabaseSyncOptions): SupabaseSyncConfig {
  const { url, anonKey, table } = options;
  if (
    typeof url !== 'string' ||
    url.trim().length === 0 ||
    typeof anonKey !== 'string' ||
    anonKey.trim().length === 0 ||
    typeof table !== 'string' ||
    table.trim().length === 0
  ) {
    throw new RangeError('createSupabaseSyncConfig: url, anonKey y table son obligatorios');
  }
  return { kind: 'supabase', url, anonKey, table };
}
