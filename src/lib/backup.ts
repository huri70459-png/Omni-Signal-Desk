/** `signal-desk-backup-2026-12-06.json` — one file per day, UTC, no clock in the name. */
export function backupFilename(now = Date.now()): string {
  return `signal-desk-backup-${new Date(now).toISOString().slice(0, 10)}.json`;
}

/** Save an export through a temporary anchor; the object URL is released after the click. */
export function downloadBackup(json: string, name = backupFilename()): void {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
