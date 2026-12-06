export type DiffKind = "same" | "add" | "remove";

export type DiffRow = {
  kind: DiffKind;
  text: string;
  left: number | null;
  right: number | null;
};

export type DiffGap = { kind: "gap"; count: number };
export type DiffItem = DiffRow | DiffGap;

function splitLines(text: string): string[] {
  const normalised = text.replace(/\r\n?/g, "\n");
  if (normalised === "") return [];
  const lines = normalised.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Line diff with an LCS table, bounded so a huge file cannot lock the UI. */
export function diffLines(before: string, after: string): DiffRow[] {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length * b.length > 1_200_000) {
    return [
      ...a.map((text, i) => ({ kind: "remove" as const, text, left: i + 1, right: null })),
      ...b.map((text, i) => ({ kind: "add" as const, text, left: null, right: i + 1 })),
    ];
  }

  const rows = a.length;
  const cols = b.length;
  const table: number[][] = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const out: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i], left: i + 1, right: j + 1 });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      out.push({ kind: "remove", text: a[i], left: i + 1, right: null });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j], left: null, right: j + 1 });
      j += 1;
    }
  }
  while (i < rows) {
    out.push({ kind: "remove", text: a[i], left: i + 1, right: null });
    i += 1;
  }
  while (j < cols) {
    out.push({ kind: "add", text: b[j], left: null, right: j + 1 });
    j += 1;
  }
  return out;
}

/** Hide unchanged runs longer than `context` lines so the change stays in view. */
export function collapseDiff(rows: DiffRow[], context = 2): DiffItem[] {
  if (!rows.some((row) => row.kind !== "same")) return rows;
  const keep = new Array<boolean>(rows.length).fill(false);
  rows.forEach((row, index) => {
    if (row.kind === "same") return;
    for (let d = -context; d <= context; d += 1) {
      const target = index + d;
      if (target >= 0 && target < rows.length) keep[target] = true;
    }
  });

  const out: DiffItem[] = [];
  let hidden = 0;
  rows.forEach((row, index) => {
    if (keep[index]) {
      if (hidden > 0) {
        out.push({ kind: "gap", count: hidden });
        hidden = 0;
      }
      out.push(row);
    } else {
      hidden += 1;
    }
  });
  if (hidden > 0) out.push({ kind: "gap", count: hidden });
  return out;
}

export function diffCounts(rows: DiffRow[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const row of rows) {
    if (row.kind === "add") added += 1;
    if (row.kind === "remove") removed += 1;
  }
  return { added, removed };
}
