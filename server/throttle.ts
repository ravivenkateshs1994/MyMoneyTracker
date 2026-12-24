import { deleteThrottle, readThrottle, writeThrottle, type ThrottleRow } from "./db";

export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

export interface ThrottleStore {
  read(key: string): Promise<ThrottleRow | null>;
  write(row: ThrottleRow): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Per-process fallback. On Vercel each instance has its own copy, so it is weaker than the table. */
export function memoryThrottleStore(): ThrottleStore {
  const rows = new Map<string, ThrottleRow>();
  return {
    async read(key) {
      return rows.get(key) ?? null;
    },
    async write(row) {
      rows.set(row.key, row);
    },
    async remove(key) {
      rows.delete(key);
    },
  };
}

const memory = memoryThrottleStore();
let warned = false;

/** Uses the Supabase table, falling back to memory if the table has not been created yet. */
const supabaseStore: ThrottleStore = {
  async read(key) {
    try {
      return await readThrottle(key);
    } catch (error) {
      fallbackWarning(error);
      return memory.read(key);
    }
  },
  async write(row) {
    try {
      await writeThrottle(row);
    } catch (error) {
      fallbackWarning(error);
      await memory.write(row);
    }
  },
  async remove(key) {
    try {
      await deleteThrottle(key);
    } catch (error) {
      fallbackWarning(error);
    }
    await memory.remove(key);
  },
};

function fallbackWarning(error: unknown): void {
  if (warned) return;
  warned = true;
  process.stderr.write(
    `Sign-in lockouts are using memory only. Run supabase/schema.sql to create mymoneytracker_auth_throttle. (${
      error instanceof Error ? error.message : error
    })\n`,
  );
}

export class AuthThrottle {
  constructor(private readonly store: ThrottleStore = supabaseStore, private readonly clock: () => number = Date.now) {}

  /** Milliseconds until the key may try again; 0 when it is not locked. */
  async lockedForMs(key: string): Promise<number> {
    const row = await this.store.read(key);
    if (!row?.locked_until) return 0;
    return Math.max(0, Date.parse(row.locked_until) - this.clock());
  }

  async recordFailure(key: string): Promise<void> {
    const now = this.clock();
    const row = await this.store.read(key);
    const stale = !row || now - Date.parse(row.updated_at) > LOCK_MS;
    const failures = (stale ? 0 : row.failures) + 1;
    await this.store.write({
      key,
      failures: failures >= MAX_FAILURES ? 0 : failures,
      locked_until: failures >= MAX_FAILURES ? new Date(now + LOCK_MS).toISOString() : (row?.locked_until ?? null),
      updated_at: new Date(now).toISOString(),
    });
  }

  async clear(key: string): Promise<void> {
    await this.store.remove(key);
  }
}

export function lockedMessage(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
