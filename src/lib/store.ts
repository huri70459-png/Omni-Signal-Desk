export type StoreResult = { ok: true } | { ok: false; error: string };

/**
 * Every persisted key, in one place. Values are the on-disk strings and must
 * never change: existing installs read them.
 */
export const STORE_KEYS = {
  notes: "signal-desk.v1",
  vault: "signal-desk.vault.v1",
  threads: "signal-desk.threads.v1",
  review: "signal-desk.review.v1",
  memory: "signal-desk.memory.v1",
  ledger: "signal-desk.ledger.v1",
  searchLog: "signal-desk.search.log.v1",
} as const;

export type StoreKey = keyof typeof STORE_KEYS;

const KEY_BY_VALUE = new Map<string, StoreKey>(
  (Object.entries(STORE_KEYS) as [StoreKey, string][]).map(([name, value]) => [value, name]),
);

type Listener = (message: string) => void;

const listeners = new Set<Listener>();

export function onStorageError(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): StoreResult {
  try {
    const target = storage();
    if (!target) throw new Error("local storage is unavailable");
    target.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch (error) {
    const detail = error instanceof Error && error.message ? error.message : String(error);
    const error_ = `Could not save to local storage (${detail}). New changes are in memory only until you retry.`;
    for (const listener of listeners) listener(error_);
    return { ok: false, error: error_ };
  }
}

export function readJson<T>(key: string, fallback: T): T {
  try {
    const target = storage();
    if (!target) return fallback;
    const raw = target.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function removeKey(key: string): StoreResult {
  try {
    const target = storage();
    if (!target) return { ok: true };
    target.removeItem(key);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function stringify(value: unknown): string {
  return JSON.stringify(value);
}

/** Write one piece of desk state through the registry, so every key reports the same way. */
export function persist<T>(name: StoreKey, value: T): StoreResult {
  return writeJson(STORE_KEYS[name], value);
}

export type DeskExport = {
  format: "signal-desk.export";
  version: 1;
  exportedAt: string;
  data: Record<string, unknown>;
};

export type ExportResult = { ok: true; json: string; keys: StoreKey[] } | { ok: false; error: string };
export type ImportResult = { ok: true; restored: StoreKey[]; ignored: string[] } | { ok: false; error: string };

/** Everything a person would want back after a wiped browser profile. */
export function exportDesk(now = Date.now()): ExportResult {
  try {
    const data: Record<string, unknown> = {};
    const keys: StoreKey[] = [];
    for (const name of Object.keys(STORE_KEYS) as StoreKey[]) {
      const value = readJson<unknown>(STORE_KEYS[name], undefined);
      if (value === undefined) continue;
      data[STORE_KEYS[name]] = value;
      keys.push(name);
    }
    const payload: DeskExport = { format: "signal-desk.export", version: 1, exportedAt: new Date(now).toISOString(), data };
    return { ok: true, json: JSON.stringify(payload), keys };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Restore an export. Known keys are written; keys this build does not know are
 * reported in `ignored` and left untouched in storage rather than deleted.
 */
export function importDesk(json: string): ImportResult {
  let parsed: Partial<DeskExport>;
  try {
    parsed = JSON.parse(json) as Partial<DeskExport>;
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!parsed || parsed.format !== "signal-desk.export" || typeof parsed.data !== "object" || parsed.data === null) {
    return { ok: false, error: "That file is not a Signal Desk export." };
  }
  const restored: StoreKey[] = [];
  const ignored: string[] = [];
  for (const [key, value] of Object.entries(parsed.data as Record<string, unknown>)) {
    const name = KEY_BY_VALUE.get(key);
    if (!name) {
      ignored.push(key);
      continue;
    }
    const result = writeJson(key, value);
    if (!result.ok) return result;
    restored.push(name);
  }
  return { ok: true, restored, ignored };
}
