import type { Note } from "./types";
import { migrateNotes } from "./migrate";
import { basename, importMarkdownFiles, isMarkdown, type ImportResult, type RawFile } from "./markdown";
import { STORE_KEYS, writeJson, type StoreResult } from "./store";

export type VaultMode = "seed" | "folder" | "download";

export type StoredVault = {
  mode: Exclude<VaultMode, "seed">;
  name: string;
  notes: Note[];
  baseline: Record<string, string>;
  mtimes: Record<string, number>;
  importedAt: number;
};

export type WriteOutcome =
  | { path: string; status: "written"; mtime: number }
  | { path: string; status: "conflict"; diskText: string; diskMtime: number }
  | { path: string; status: "failed"; message: string }
  | { path: string; status: "restored"; message: string }
  | { path: string; status: "downloaded" };

export type VaultFile = { text: string; mtime: number };

export type VaultAdapter = {
  read: (path: string) => Promise<VaultFile | null>;
  write: (path: string, text: string) => Promise<{ mtime: number }>;
  remove?: (path: string) => Promise<void>;
};

export type ConnectedFolder = { name: string; fileCount: number };

const VAULT_KEY = STORE_KEYS.vault;

/* ---------- persistence of an imported vault ---------- */

export function readStoredVault(): StoredVault | null {
  try {
    const raw = window.localStorage.getItem(VAULT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredVault;
    if (!parsed || !Array.isArray(parsed.notes) || parsed.notes.length === 0) return null;
    return {
      mode: parsed.mode === "download" ? "download" : "folder",
      name: typeof parsed.name === "string" ? parsed.name : "Vault",
      notes: migrateNotes(parsed.notes),
      baseline: parsed.baseline ?? {},
      mtimes: parsed.mtimes ?? {},
      importedAt: typeof parsed.importedAt === "number" ? parsed.importedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function writeStoredVault(vault: StoredVault): StoreResult {
  return writeJson(VAULT_KEY, vault);
}

export function clearStoredVault() {
  try {
    window.localStorage.removeItem(VAULT_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------- minimal File System Access types ---------- */

type PermissionStateName = "granted" | "denied" | "prompt";

type FsWritable = { write: (data: string) => Promise<void>; close: () => Promise<void> };

type FsFileHandle = {
  kind: "file";
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<FsWritable>;
};

type FsDirectoryHandle = {
  kind: "directory";
  name: string;
  values: () => AsyncIterable<FsFileHandle | FsDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
  getDirectoryHandle?: (name: string, options?: { create?: boolean }) => Promise<FsDirectoryHandle>;
  removeEntry?: (name: string, options?: { recursive?: boolean }) => Promise<void>;
  queryPermission?: (options: { mode: "readwrite" }) => Promise<PermissionStateName>;
  requestPermission?: (options: { mode: "readwrite" }) => Promise<PermissionStateName>;
};

type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FsDirectoryHandle>;
};

export function supportsFolderAccess(): boolean {
  return typeof (window as PickerWindow).showDirectoryPicker === "function";
}

/* ---------- the connected folder for this session ---------- */

let session: { root: FsDirectoryHandle; handles: Map<string, FsFileHandle>; name: string } | null = null;

export function connectedFolder(): ConnectedFolder | null {
  return session ? { name: session.name, fileCount: session.handles.size } : null;
}

export function disconnectFolder() {
  session = null;
}

const SKIP_FOLDERS = new Set(["node_modules", "dist", "build", ".git", ".obsidian", ".trash"]);

async function* walk(
  directory: FsDirectoryHandle,
  prefix = "",
): AsyncGenerator<{ path: string; handle: FsFileHandle; file: File }> {
  for await (const entry of directory.values()) {
    if (entry.name.startsWith(".") || SKIP_FOLDERS.has(entry.name)) continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "directory") {
      yield* walk(entry, path);
    } else if (isMarkdown(entry.name)) {
      yield { path, handle: entry, file: await entry.getFile() };
    }
  }
}

export async function connectFolder(): Promise<{ name: string; files: RawFile[] }> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) {
    throw new Error("This browser can’t open a folder. Use Import folder or Import files instead.");
  }
  const root = await picker({ mode: "readwrite" });
  if (root.requestPermission) {
    const state = await root.requestPermission({ mode: "readwrite" });
    if (state !== "granted") {
      throw new Error("Write permission was declined. Import still works read-only via Import folder.");
    }
  }
  const handles = new Map<string, FsFileHandle>();
  const files: RawFile[] = [];
  for await (const entry of walk(root)) {
    files.push({ path: entry.path, text: await entry.file.text(), lastModified: entry.file.lastModified });
    handles.set(entry.path, entry.handle);
  }
  session = { root, handles, name: root.name };
  return { name: root.name, files };
}

export async function readFileList(files: File[]): Promise<RawFile[]> {
  const raw: RawFile[] = [];
  for (const file of files) {
    const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    if (!isMarkdown(path)) continue;
    raw.push({ path, text: await file.text(), lastModified: file.lastModified });
  }
  return raw;
}

/* ---------- importing ---------- */

export function buildVault(
  files: RawFile[],
  name: string,
  mode: Exclude<VaultMode, "seed">,
  now = Date.now(),
): { vault: StoredVault; result: ImportResult } {
  const result = importMarkdownFiles(files, now);
  const baseline: Record<string, string> = {};
  const mtimes: Record<string, number> = {};
  for (const file of files) {
    baseline[file.path] = file.text;
    mtimes[file.path] = file.lastModified;
  }
  return {
    vault: { mode, name, notes: result.notes, baseline, mtimes, importedAt: now },
    result,
  };
}

/* ---------- adapters ---------- */

export function folderAdapter(root: FsDirectoryHandle, handles: Map<string, FsFileHandle>): VaultAdapter {
  const resolve = async (path: string, create: boolean): Promise<FsFileHandle | null> => {
    const known = handles.get(path);
    if (known) return known;
    const parts = path.split("/");
    const file = parts.pop();
    if (!file) return null;
    let directory = root;
    for (const part of parts) {
      if (!directory.getDirectoryHandle) return null;
      try {
        directory = await directory.getDirectoryHandle(part, { create });
      } catch {
        if (!create) return null;
        throw new Error(`Could not create the folder ${part}.`);
      }
    }
    try {
      const handle = await directory.getFileHandle(file, { create });
      handles.set(path, handle);
      return handle;
    } catch {
      return null;
    }
  };
  return {
    read: async (path) => {
      const handle = await resolve(path, false);
      if (!handle) return null;
      const file = await handle.getFile();
      return { text: await file.text(), mtime: file.lastModified };
    },
    write: async (path, text) => {
      const handle = await resolve(path, true);
      if (!handle) throw new Error(`Could not open ${path}.`);
      await writeThrough(handle, text);
      const file = await handle.getFile();
      return { mtime: file.lastModified };
    },
    remove: async (path) => {
      const parts = path.split("/");
      const file = parts.pop();
      if (!file || !root.removeEntry) return;
      let directory = root;
      for (const part of parts) {
        if (!directory.getDirectoryHandle) return;
        directory = await directory.getDirectoryHandle(part, { create: false });
      }
      await directory.removeEntry?.(file);
      handles.delete(path);
    },
  };
}

export type MemoryVaultAdapter = VaultAdapter & {
  snapshot: () => Record<string, string>;
  corrupt: boolean;
};

export function memoryAdapter(initial: Record<string, string> | Map<string, string>): MemoryVaultAdapter {
  const files = new Map<string, { text: string; mtime: number }>();
  const source = initial instanceof Map ? initial.entries() : Object.entries(initial);
  let clock = 0;
  for (const [path, text] of source) files.set(path, { text, mtime: (clock += 1) });
  const adapter: MemoryVaultAdapter = {
    corrupt: false,
    read: async (path) => {
      const entry = files.get(path);
      return entry ? { text: entry.text, mtime: entry.mtime } : null;
    },
    write: async (path, text) => {
      clock += 1;
      const flip = adapter.corrupt && !path.startsWith(".signal/");
      if (flip) adapter.corrupt = false;
      files.set(path, { text: flip ? text.split("").reverse().join("") : text, mtime: clock });
      return { mtime: clock };
    },
    remove: async (path) => {
      files.delete(path);
    },
    snapshot: () => Object.fromEntries(Array.from(files, ([path, entry]) => [path, entry.text])),
  };
  return adapter;
}

export function sessionAdapter(): VaultAdapter | null {
  return session ? folderAdapter(session.root, session.handles) : null;
}

export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

let backupClock = 0;

/* ---------- write-back ---------- */

export async function writeNote(
  path: string,
  text: string,
  expectedMtime: number,
  options: { force?: boolean; adapter?: VaultAdapter } = {},
): Promise<WriteOutcome> {
  const adapter = options.adapter ?? sessionAdapter();
  if (!adapter) {
    downloadNote(path, text);
    return { path, status: "downloaded" };
  }
  try {
    const current = await adapter.read(path);
    if (!options.force) {
      if (current && current.mtime !== expectedMtime) {
        return { path, status: "conflict", diskText: current.text, diskMtime: current.mtime };
      }
      if (!current && expectedMtime !== 0) {
        return { path, status: "conflict", diskText: "", diskMtime: 0 };
      }
    }
    if (current) {
      backupClock += 1;
      const stamp = `${new Date().toISOString().replace(/[:.]/g, "-")}-${backupClock}`;
      try {
        await adapter.write(`.signal/backups/${stamp}/${path}`, current.text);
      } catch {
        /* a backup failure must not block the edit, the read-back still guards it */
      }
    }
    await adapter.write(path, text);
    const after = await adapter.read(path);
    if (!after || after.text !== text) {
      if (current) {
        await adapter.write(path, current.text);
        return { path, status: "restored", message: "The write did not verify, so the previous file was restored." };
      }
      await adapter.remove?.(path);
      return { path, status: "failed", message: "The write did not verify and no previous file existed." };
    }
    return { path, status: "written", mtime: after.mtime };
  } catch (error) {
    return { path, status: "failed", message: (error as Error).message };
  }
}

export function pendingWrites(vault: StoredVault | null, notes: Note[]): { note: Note; text: string }[] {
  if (!vault) return [];
  return notes
    .filter((note) => typeof vault.baseline[note.path] === "string")
    .filter((note) => typeof note.raw === "string" && note.raw !== vault.baseline[note.path])
    .map((note) => ({ note, text: note.raw as string }));
}

async function writeThrough(handle: FsFileHandle, text: string) {
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

export function downloadNote(path: string, text: string) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = basename(path);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}
