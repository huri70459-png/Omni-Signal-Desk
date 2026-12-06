import type { Note } from "./types";
import { basename, importMarkdownFiles, isMarkdown, serialiseNote, type ImportResult, type RawFile } from "./markdown";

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
  | { path: string; status: "downloaded" };

export type ConnectedFolder = { name: string; fileCount: number };

const VAULT_KEY = "signal-desk.vault.v1";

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
      notes: parsed.notes,
      baseline: parsed.baseline ?? {},
      mtimes: parsed.mtimes ?? {},
      importedAt: typeof parsed.importedAt === "number" ? parsed.importedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function writeStoredVault(vault: StoredVault) {
  try {
    window.localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
  } catch {
    /* storage full or blocked: the imported vault lives in memory for this session */
  }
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
  const byPath = new Map(result.notes.map((note) => [note.path, note]));
  for (const file of files) {
    const note = byPath.get(file.path);
    baseline[file.path] = note ? serialiseNote(note, result.notes) : file.text;
    mtimes[file.path] = file.lastModified;
  }
  return {
    vault: { mode, name, notes: result.notes, baseline, mtimes, importedAt: now },
    result,
  };
}

/* ---------- write-back ---------- */

export async function writeNote(
  path: string,
  text: string,
  expectedMtime: number,
  options: { force?: boolean } = {},
): Promise<WriteOutcome> {
  if (!session) {
    downloadNote(path, text);
    return { path, status: "downloaded" };
  }
  const handle = session.handles.get(path);
  if (!handle) {
    try {
      const created = await session.root.getFileHandle(path.split("/").pop() ?? path, { create: true });
      await writeThrough(created, text);
      const file = await created.getFile();
      session.handles.set(path, created);
      return { path, status: "written", mtime: file.lastModified };
    } catch (error) {
      return { path, status: "failed", message: (error as Error).message };
    }
  }
  try {
    const current = await handle.getFile();
    if (!options.force && current.lastModified !== expectedMtime) {
      return { path, status: "conflict", diskText: await current.text(), diskMtime: current.lastModified };
    }
    await writeThrough(handle, text);
    const next = await handle.getFile();
    return { path, status: "written", mtime: next.lastModified };
  } catch (error) {
    return { path, status: "failed", message: (error as Error).message };
  }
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
