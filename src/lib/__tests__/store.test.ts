import { afterEach, describe, expect, it } from "vitest";
import { exportDesk, importDesk, onStorageError, readJson, STORE_KEYS, writeJson } from "../store";

const realLocalStorage = globalThis.localStorage;

function fakeStorage(options: { fail?: boolean } = {}) {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (options.fail) throw new DOMException("Quota exceeded", "QuotaExceededError");
      data.set(key, value);
    },
    removeItem: (key: string) => data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

afterEach(() => {
  Object.defineProperty(globalThis, "localStorage", { value: realLocalStorage, configurable: true });
});

describe("P0-06 storage results", () => {
  it("returns ok on a successful write and reads the value back", () => {
    Object.defineProperty(globalThis, "localStorage", { value: fakeStorage(), configurable: true });
    expect(writeJson("k", { a: 1 })).toEqual({ ok: true });
    expect(readJson("k", null)).toEqual({ a: 1 });
  });

  it("surfaces a quota failure with a reason and notifies subscribers", () => {
    Object.defineProperty(globalThis, "localStorage", { value: fakeStorage({ fail: true }), configurable: true });
    const seen: string[] = [];
    const off = onStorageError((message) => seen.push(message));
    const result = writeJson("k", { a: 1 });
    off();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/quota|storage/i);
    expect(seen).toHaveLength(1);
  });

  it("returns the fallback for unreadable JSON instead of throwing", () => {
    const storage = fakeStorage();
    storage.setItem("bad", "{");
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
    expect(readJson("bad", { safe: true })).toEqual({ safe: true });
  });
});

describe("P4-01 export and import", () => {
  it("restores notes, threads, review and memory, and reports unknown keys", () => {
    Object.defineProperty(globalThis, "localStorage", { value: fakeStorage(), configurable: true });
    writeJson(STORE_KEYS.notes, [{ id: "a" }]);
    writeJson(STORE_KEYS.threads, [{ id: "t", items: ["a"] }]);
    writeJson(STORE_KEYS.review, { a: { due: 2 } });
    writeJson(STORE_KEYS.memory, { a: { pinned: true } });

    const exported = exportDesk(0);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.keys.sort()).toEqual(["memory", "notes", "review", "threads"]);

    const payload = JSON.parse(exported.json) as { data: Record<string, unknown> };
    payload.data["signal-desk.from-a-later-build"] = { keep: true };
    localStorage.clear();
    Object.defineProperty(globalThis, "localStorage", { value: fakeStorage(), configurable: true });

    const imported = importDesk(JSON.stringify(payload));
    expect(imported).toEqual({
      ok: true,
      restored: ["notes", "threads", "review", "memory"],
      ignored: ["signal-desk.from-a-later-build"],
    });
    expect(readJson(STORE_KEYS.notes, [])).toEqual([{ id: "a" }]);
    expect(readJson(STORE_KEYS.threads, [])).toEqual([{ id: "t", items: ["a"] }]);
    expect(readJson(STORE_KEYS.review, {})).toEqual({ a: { due: 2 } });
    expect(readJson(STORE_KEYS.memory, {})).toEqual({ a: { pinned: true } });
  });

  it("refuses a file that is not a Signal Desk export", () => {
    expect(importDesk("{")).toEqual({ ok: false, error: "That file is not valid JSON." });
    expect(importDesk(JSON.stringify({ format: "other", data: {} }))).toEqual({
      ok: false,
      error: "That file is not a Signal Desk export.",
    });
  });
});
