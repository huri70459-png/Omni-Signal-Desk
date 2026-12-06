import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Database,
  Download,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import type { ImportResult } from "../lib/markdown";
import {
  buildVault,
  clearStoredVault,
  connectFolder,
  connectedFolder,
  disconnectFolder,
  pendingWrites,
  readFileList,
  supportsFolderAccess,
  writeNote,
  type StoredVault,
  type WriteOutcome,
} from "../lib/vault";
import { backupFilename, downloadBackup } from "../lib/backup";
import { exportDesk, importDesk } from "../lib/store";
import type { Note } from "../lib/types";
import type { ToastTone } from "./Toasts";

type VaultDialogProps = {
  open: boolean;
  onClose: () => void;
  vault: StoredVault | null;
  notes: Note[];
  onImport: (vault: StoredVault, result: ImportResult) => void;
  onWritten: (written: { path: string; text: string; mtime: number }[]) => void;
  onAdoptDisk: (path: string, text: string, mtime: number) => void;
  onReset: () => void;
  onToast: (tone: ToastTone, title: string, description?: string) => void;
};

type Conflict = { path: string; diskText: string; diskMtime: number };

export function VaultDialog({
  open,
  onClose,
  vault,
  notes,
  onImport,
  onWritten,
  onAdoptDisk,
  onReset,
  onToast,
}: VaultDialogProps) {
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<ImportResult | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [failures, setFailures] = useState<{ path: string; message: string }[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [folder, setFolder] = useState(() => connectedFolder());
  const backupInput = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<{ ok: boolean; message: string; reload: boolean } | null>(null);

  useEffect(() => {
    if (!open) return;
    setReport(null);
    setConflicts([]);
    setFailures([]);
    setConfirmReset(false);
    setFolder(connectedFolder());
    setBackup(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  const dirty = useMemo(() => pendingWrites(vault, notes), [notes, vault]);

  const newNotes = useMemo(() => {
    if (!vault) return 0;
    return notes.filter((note) => typeof vault.baseline[note.path] !== "string").length;
  }, [notes, vault]);

  const saveBackup = () => {
    const result = exportDesk();
    if (!result.ok) {
      setBackup({ ok: false, message: result.error, reload: false });
      onToast("error", "Backup failed", result.error);
      return;
    }
    const name = backupFilename();
    downloadBackup(result.json, name);
    setBackup({ ok: true, reload: false, message: `${result.keys.length} keys saved to ${name}` });
    onToast("success", "Backup downloaded", `${result.keys.length} keys · ${name}`);
  };

  const restore = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setBusy("Reading backup…");
    try {
      const result = importDesk(await file.text());
      if (!result.ok) {
        setBackup({ ok: false, message: result.error, reload: false });
        onToast("error", "Restore failed", result.error);
        return;
      }
      setBackup({
        ok: true,
        reload: true,
        message: `${result.restored.length} keys restored${result.ignored.length ? ` · ${result.ignored.length} unknown key${result.ignored.length === 1 ? "" : "s"} left alone` : ""}`,
      });
      onToast("success", "Backup restored", "Reload to open the restored desk.");
    } catch (error) {
      onToast("error", "Restore failed", (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!open) return null;

  const adopt = async (files: FileList | null, source: "folder" | "files") => {
    if (!files || files.length === 0) return;
    setBusy("Reading files…");
    try {
      const raw = await readFileList(Array.from(files));
      if (raw.length === 0) {
        onToast("error", "No markdown found", "That selection had no .md files.");
        return;
      }
      const firstPath = raw[0].path;
      const name =
        source === "folder" && firstPath.includes("/") ? firstPath.split("/")[0] : "Imported files";
      const { vault: next, result } = buildVault(raw, name, "download");
      onImport(next, result);
      setReport(result);
      onToast(
        "success",
        "Vault imported",
        `${result.files} notes · ${result.unresolved.length} unresolved links`,
      );
    } catch (error) {
      onToast("error", "Import failed", (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    setBusy("Reading folder…");
    try {
      const { name, files } = await connectFolder();
      if (files.length === 0) throw new Error("That folder has no markdown files.");
      const { vault: next, result } = buildVault(files, name, "folder");
      onImport(next, result);
      setReport(result);
      setFolder(connectedFolder());
      onToast("success", "Folder connected", `${result.files} files · write-back is on`);
    } catch (error) {
      const name = (error as Error).name;
      if (name !== "AbortError") onToast("error", "Folder not connected", (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const writeChanges = async () => {
    if (!vault || dirty.length === 0) return;
    setBusy("Writing files…");
    try {
      const outcomes: WriteOutcome[] = [];
      for (const { note, text } of dirty) {
        outcomes.push(await writeNote(note.path, text, vault.mtimes[note.path] ?? 0));
      }
      const written = outcomes.filter((outcome) => outcome.status === "written");
      const downloaded = outcomes.filter((outcome) => outcome.status === "downloaded");
      const conflicted = outcomes.filter((outcome) => outcome.status === "conflict");
      const failed = outcomes.filter(
        (outcome) => outcome.status === "failed" || outcome.status === "restored",
      );
      const writtenPaths = new Map(written.map((outcome) => [outcome.path, outcome]));
      onWritten(
        dirty
          .filter((entry) => writtenPaths.has(entry.note.path))
          .map((entry) => {
            const outcome = writtenPaths.get(entry.note.path);
            return { path: entry.note.path, text: entry.text, mtime: outcome?.status === "written" ? outcome.mtime : 0 };
          }),
      );
      setConflicts(
        conflicted.flatMap((outcome) =>
          outcome.status === "conflict"
            ? [{ path: outcome.path, diskText: outcome.diskText, diskMtime: outcome.diskMtime }]
            : [],
        ),
      );
      setFailures(
        failed.flatMap((outcome) =>
          outcome.status === "failed" || outcome.status === "restored"
            ? [{ path: outcome.path, message: outcome.message }]
            : [],
        ),
      );
      if (downloaded.length > 0) {
        onToast("success", "Files downloaded", `${downloaded.length} markdown files — replace the originals.`);
      } else if (written.length > 0) {
        onToast("success", "Written to disk", `${written.length} ${written.length === 1 ? "file" : "files"} updated.`);
      }
      if (conflicted.length > 0) {
        onToast("info", "Conflicts found", `${conflicted.length} files changed on disk since import.`);
      }
    } finally {
      setBusy(null);
    }
  };

  const overwrite = async (conflict: Conflict) => {
    setBusy(`Overwriting ${conflict.path}…`);
    try {
      const note = notes.find((candidate) => candidate.path === conflict.path);
      if (!note) return;
      const text = note.raw;
      if (typeof text !== "string") {
        onToast("error", "Nothing to write", `${conflict.path} has no source text.`);
        return;
      }
      const outcome = await writeNote(note.path, text, conflict.diskMtime, { force: true });
      if (outcome.status === "written") {
        onWritten([{ path: outcome.path, text, mtime: outcome.mtime }]);
        setConflicts((prev) => prev.filter((entry) => entry.path !== conflict.path));
        onToast("success", "Disk overwritten", conflict.path);
      }
    } finally {
      setBusy(null);
    }
  };

  const keepDisk = (conflict: Conflict) => {
    onAdoptDisk(conflict.path, conflict.diskText, conflict.diskMtime);
    setConflicts((prev) => prev.filter((entry) => entry.path !== conflict.path));
    onToast("info", "Kept the disk version", conflict.path);
  };

  const reset = () => {
    disconnectFolder();
    clearStoredVault();
    onReset();
    setReport(null);
    setConflicts([]);
    setFolder(null);
    onToast("info", "Back to the seed vault", "Your imported files were not touched.");
  };

  const canPick = supportsFolderAccess();

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[6vh] sm:px-4 sm:pt-[9vh]">
      <button
        type="button"
        aria-label="Close vault panel"
        tabIndex={-1}
        className="absolute inset-0 animate-fade bg-black/65 backdrop-blur-sm"
        onClick={busy ? undefined : onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vault-heading"
        className="animate-in relative flex max-h-[86vh] w-full max-w-[560px] flex-col overflow-hidden rounded-xl border border-line-strong bg-[#101a1d] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
      >
        <div className="flex items-start justify-between border-b border-line px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span className="eyebrow text-accent/90">Vault files</span>
            </div>
            <h2 id="vault-heading" className="mt-1 text-[17px] font-semibold tracking-[-0.02em]">
              Markdown on disk, not just in a tab.
            </h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              {vault
                ? `${vault.name} · ${vault.notes.length} notes imported ${new Date(vault.importedAt).toLocaleDateString()}`
                : "Seed vault loaded from brain.json. Import a folder to work on real files."}
            </p>
          </div>
          <button type="button" className="icon-btn h-8 w-8" onClick={onClose} aria-label="Close vault panel">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => folderInput.current?.click()} disabled={Boolean(busy)}>
              <FolderOpen size={13} aria-hidden="true" />
              Import folder
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileInput.current?.click()} disabled={Boolean(busy)}>
              <Upload size={13} aria-hidden="true" />
              Import files
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={connect} disabled={Boolean(busy) || !canPick}>
              <HardDriveDownload size={13} aria-hidden="true" />
              {folder ? "Reconnect folder" : "Connect folder"}
            </button>
            <input
              ref={folderInput}
              type="file"
              multiple
              className="hidden"
              aria-label="Import a folder of markdown files"
              onChange={(event) => {
                void adopt(event.target.files, "folder");
                event.target.value = "";
              }}
              {...({ webkitdirectory: "true", directory: "true" } as Record<string, string>)}
            />
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".md,.markdown,text/markdown"
              className="hidden"
              aria-label="Import markdown files"
              onChange={(event) => {
                void adopt(event.target.files, "files");
                event.target.value = "";
              }}
            />
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-faint">
            {canPick
              ? "Chrome and Edge can write straight back to the folder. Safari and Firefox fall back to downloading the changed files."
              : "This browser can’t hold a folder open, so write-back downloads the changed files for you to replace."}
          </p>

          {busy ? (
            <p className="mono mt-3 flex items-center gap-2 text-[11px] text-accent">
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              {busy}
            </p>
          ) : null}

          {report ? (
            <section className="mt-4 rounded-[9px] border border-line bg-raised/60 p-3">
              <h3 className="eyebrow">Import report</h3>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11.5px]">
                <Stat label="Files read" value={report.files} />
                <Stat label="Notes" value={report.notes.length} />
                <Stat label="Links resolved" value={report.notes.reduce((sum, note) => sum + note.links.length, 0)} />
                <Stat label="Unresolved" value={report.unresolved.length} />
              </dl>
              {report.issues.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {report.issues.slice(0, 3).map((issue) => (
                    <li key={issue.path} className="mono text-[10px] text-amber">
                      {issue.path} — {issue.message}
                    </li>
                  ))}
                </ul>
              ) : null}
              {report.unresolved.length > 0 ? (
                <p className="mono mt-2 text-[10px] leading-relaxed text-faint">
                  dangling: {report.unresolved.slice(0, 3).map((entry) => `[[${entry.target}]]`).join(" ")}
                </p>
              ) : null}
            </section>
          ) : null}

          {vault ? (
            <>
              <section className="mt-4">
                <div className="flex items-center justify-between">
                  <h3 className="eyebrow">Write-back</h3>
                  <span className="mono text-[10px] text-faint">
                    {folder ? `${folder.name} · ${folder.fileCount} files` : vault.mode === "folder" ? "folder not connected this session" : "download mode"}
                  </span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
                  {dirty.length === 0
                    ? "Every edited note matches the file it came from."
                    : `${dirty.length} ${dirty.length === 1 ? "note differs" : "notes differ"} from disk. ${
                        folder ? "Writing normalises the file to frontmatter, body and a Links section." : "Each changed note downloads as a .md file."
                      }`}
                </p>
                {newNotes > 0 ? (
                  <p className="mono mt-1 text-[10px] text-faint">
                    {newNotes} new {newNotes === 1 ? "note" : "notes"} not on disk yet — they stay local until filed into the folder.
                  </p>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={writeChanges}
                    disabled={Boolean(busy) || dirty.length === 0}
                  >
                    {folder ? <RefreshCw size={12} aria-hidden="true" /> : <Download size={12} aria-hidden="true" />}
                    {folder ? `Write ${dirty.length} files` : `Download ${dirty.length} files`}
                  </button>
                  {!folder && canPick ? (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={connect} disabled={Boolean(busy)}>
                      Connect folder
                    </button>
                  ) : null}
                </div>
              </section>

              {conflicts.length > 0 ? (
                <section className="mt-4 rounded-[9px] border border-amber/40 bg-amber/[0.06] p-3">
                  <h3 className="eyebrow flex items-center gap-1.5 text-amber">
                    <AlertTriangle size={11} aria-hidden="true" />
                    Changed on disk
                  </h3>
                  {conflicts.map((conflict) => (
                    <div key={conflict.path} className="mt-2 border-t border-line pt-2 first:border-0 first:pt-0">
                      <p className="mono text-[10.5px] text-ink">{conflict.path}</p>
                      <p className="mt-1 line-clamp-2 text-[11px] text-muted">
                        Disk now says: “{conflict.diskText.replace(/\s+/g, " ").slice(0, 160)}”
                      </p>
                      <div className="mt-1.5 flex gap-1.5">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => keepDisk(conflict)}>
                          Keep disk
                        </button>
                        <button type="button" className="btn btn-quiet btn-sm" onClick={() => void overwrite(conflict)}>
                          Overwrite disk
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}

              {failures.length > 0 ? (
                <section className="mt-3 rounded-[9px] border border-coral/40 bg-coral/[0.06] p-3">
                  <h3 className="eyebrow text-coral">Could not write</h3>
                  <ul className="mt-1 space-y-1">
                    {failures.map((failure) => (
                      <li key={failure.path} className="mono text-[10px] text-coral/90">
                        {failure.path} — {failure.message}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <section className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                <span className="mono text-[10px] text-faint">{vault.mode === "folder" ? "folder adapter" : "download adapter"}</span>
                {confirmReset ? (
                  <span className="flex items-center gap-1.5">
                    <button type="button" className="btn btn-sm border border-coral/40 bg-coral/10 text-coral" onClick={reset}>
                      Reset to seed
                    </button>
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirmReset(false)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => setConfirmReset(true)}>
                    Reset to seed vault
                  </button>
                )}
              </section>
            </>
          ) : (
            <section className="mt-4 rounded-[9px] border border-dashed border-line p-3">
              <p className="text-[11.5px] leading-relaxed text-muted">
                Importing replaces the seeded desk with your own notes: titles from the H1 or frontmatter, types
                from the folder (<span className="mono text-[10px] text-ink">clients/</span>,{" "}
                <span className="mono text-[10px] text-ink">decisions/</span>, …) and links from{" "}
                <span className="mono text-[10px] text-ink">[[wiki-links]]</span>. Nothing is uploaded.
              </p>
              <p className="mono mt-2 text-[10px] text-faint">
                import → triage → write the changed files back
              </p>
            </section>
          )}

          <section className="mt-5 border-t border-line pt-4" aria-labelledby="backup-heading">
            <div className="flex items-center justify-between gap-2">
              <h3 id="backup-heading" className="eyebrow">
                Backup &amp; restore
              </h3>
              <span className="mono text-[10px] text-faint">one JSON file</span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
              Notes, vault baseline, review schedule, threads, memory, librarian ledger and search log, saved
              together. Restoring writes over this browser’s copy; nothing leaves the machine unless you send the
              file.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn btn-secondary btn-sm" onClick={saveBackup} disabled={Boolean(busy)}>
                <Download size={13} aria-hidden="true" />
                Download backup
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => backupInput.current?.click()}
                disabled={Boolean(busy)}
              >
                <Upload size={13} aria-hidden="true" />
                Restore backup
              </button>
              <input
                ref={backupInput}
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label="Restore a Signal Desk backup"
                onChange={(event) => {
                  void restore(event.target.files);
                  event.target.value = "";
                }}
              />
            </div>
            {backup ? (
              <p
                role="status"
                className={`mono mt-2 flex flex-wrap items-center gap-2 text-[10.5px] leading-relaxed ${backup.ok ? "text-accent" : "text-coral"}`}
              >
                {backup.message}
                {backup.reload ? (
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => window.location.reload()}>
                    <RefreshCw size={11} aria-hidden="true" />
                    Reload now
                  </button>
                ) : null}
              </p>
            ) : null}
          </section>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <p className="mono text-[9.5px] text-faint">local only · no account</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={Boolean(busy)}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className="mono text-[11.5px] text-ink">{value}</dd>
    </div>
  );
}
