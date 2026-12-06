export type PatchSpan = { start: number; end: number; oldEnd: number };
export type PatchResult = { text: string; span: PatchSpan };

const FENCE = /^\s*(```|~~~)/;
const H1 = /^#\s+(.*)$/;
const H2 = /^##\s+/;

export function newlineOf(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

type Line = { start: number; end: number; next: number; text: string };

function lines(text: string): Line[] {
  const out: Line[] = [];
  let pos = 0;
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? text.length : nl;
    const next = nl === -1 ? text.length + 1 : nl + 1;
    out.push({ start: pos, end, next, text: text.slice(pos, end).replace(/\r$/, "") });
    if (nl === -1) break;
    pos = nl + 1;
  }
  return out;
}

type Frontmatter = {
  closeLineStart: number;
  closeLineEnd: number;
  contentStart: number;
  contentEnd: number;
};

function frontmatter(text: string): Frontmatter | null {
  const all = lines(text);
  if (all.length === 0) return null;
  const opening = all[0].text.trim();
  if (!/^-{3,}$/.test(opening)) return null;
  const close = all.findIndex((line, index) => index > 0 && (line.text.trim() === opening || line.text.trim() === "..."));
  if (close === -1) return null;
  return {
    contentStart: all[0].next,
    contentEnd: all[close].start,
    closeLineStart: all[close].start,
    closeLineEnd: all[close].end,
  };
}

function afterFrontmatter(text: string): number {
  const fm = frontmatter(text);
  if (!fm) return 0;
  const all = lines(text);
  const close = all.find((line) => line.start === fm.closeLineStart);
  return close ? Math.min(close.next, text.length) : fm.closeLineEnd;
}

function yamlValue(value: string): string {
  if (value === "" || /[:#]|^\s|\s$|^[-[\]{}&*!|>'"%@`]/.test(value)) return JSON.stringify(value);
  return value;
}

function replaceSpan(text: string, start: number, end: number, replacement: string): PatchResult {
  return { text: text.slice(0, start) + replacement + text.slice(end), span: { start, end: start + replacement.length, oldEnd: end } };
}

export function patchFrontmatter(raw: string, key: string, value: string): PatchResult {
  const nl = newlineOf(raw);
  const rendered = yamlValue(value);
  const fm = frontmatter(raw);
  if (!fm) {
    const header = `---${nl}${key}: ${rendered}${nl}---${nl}${nl}`;
    return { text: header + raw, span: { start: 0, end: header.length, oldEnd: 0 } };
  }
  const keyRe = new RegExp(`^(\\s*)(${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(\\s*:\\s*)(.*)$`);
  for (const line of lines(raw)) {
    if (line.start < fm.contentStart || line.start >= fm.contentEnd) continue;
    const match = keyRe.exec(line.text);
    if (!match) continue;
    const prefix = match[1] + match[2] + match[3];
    const oldValue = match[4];
    const commentAt = oldValue.search(/\s+#/);
    const comment = commentAt === -1 ? "" : oldValue.slice(commentAt);
    const start = line.start + prefix.length;
    const end = line.start + prefix.length + (commentAt === -1 ? oldValue.length : commentAt);
    return replaceSpan(raw, start, end, rendered + comment);
  }
  const insertion = `${key}: ${rendered}${nl}`;
  return {
    text: raw.slice(0, fm.contentEnd) + insertion + raw.slice(fm.contentEnd),
    span: { start: fm.contentEnd, end: fm.contentEnd + insertion.length, oldEnd: fm.contentEnd },
  };
}

export function patchTitle(raw: string, title: string): PatchResult {
  const nl = newlineOf(raw);
  let inFence = false;
  for (const line of lines(raw)) {
    if (FENCE.test(line.text)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = H1.exec(line.text);
    if (!match) continue;
    const prefixLength = line.text.indexOf(match[1]);
    const start = line.start + prefixLength;
    return replaceSpan(raw, start, start + match[1].length, title);
  }
  const at = afterFrontmatter(raw);
  const insertAt = at > 0 ? at : 0;
  const lead = raw.slice(insertAt).startsWith(nl) || insertAt === 0 ? "" : nl;
  const insertion = `${lead}# ${title}${nl}${nl}`;
  return {
    text: raw.slice(0, insertAt) + insertion + raw.slice(insertAt),
    span: { start: insertAt, end: insertAt + insertion.length, oldEnd: insertAt },
  };
}

type Block = { start: number; end: number };

function bodyBlocks(raw: string): Block[] {
  const bodyStart = afterFrontmatter(raw);
  const blocks: Block[] = [];
  let inFence = false;
  let blockStart = -1;
  let blockEnd = -1;
  for (const line of lines(raw)) {
    if (line.start < bodyStart) continue;
    const blank = line.text.trim() === "";
    if (FENCE.test(line.text)) inFence = !inFence;
    if (!inFence && blank) {
      if (blockStart !== -1) {
        blocks.push({ start: blockStart, end: blockEnd });
        blockStart = -1;
      }
      continue;
    }
    if (blockStart === -1) blockStart = line.start;
    blockEnd = line.start + line.text.length;
  }
  if (blockStart !== -1) blocks.push({ start: blockStart, end: blockEnd });
  return blocks;
}

export function patchParagraph(raw: string, index: number, text: string): PatchResult {
  const blocks = bodyBlocks(raw).filter((block) => !H1.test(raw.slice(block.start, block.end)));
  if (index < 0 || index >= blocks.length) {
    const nl = newlineOf(raw);
    if (raw.trim() === "") return { text, span: { start: 0, end: text.length, oldEnd: raw.length } };
    const separator = raw.endsWith("\n") ? nl : `${nl}${nl}`;
    const insertion = `${separator}${text}`;
    return {
      text: raw + insertion,
      span: { start: raw.length, end: raw.length + insertion.length, oldEnd: raw.length },
    };
  }
  const block = blocks[index];
  return replaceSpan(raw, block.start, block.end, text);
}

export function appendLink(raw: string, title: string): PatchResult {
  const nl = newlineOf(raw);
  const all = lines(raw);
  let heading: Line | null = null;
  let inFence = false;
  for (const line of all) {
    if (FENCE.test(line.text)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && /^##\s+links\s*$/i.test(line.text)) {
      heading = line;
      break;
    }
  }
  const exists = (start: number, end: number) =>
    lines(raw.slice(start, end)).some((line) => {
      const match = /^\s*[-*]\s+\[\[([^\]]+)\]\]\s*$/.exec(line.text);
      return Boolean(match && match[1].trim().toLowerCase() === title.trim().toLowerCase());
    });
  if (heading) {
    const afterHeading = heading.next;
    const endLine = all.find((line) => line.start >= afterHeading && H2.test(line.text));
    const sectionEnd = endLine ? endLine.start : raw.length;
    if (exists(afterHeading, sectionEnd)) return { text: raw, span: { start: 0, end: 0, oldEnd: 0 } };
    let insertAt = sectionEnd;
    while (insertAt > afterHeading && /\s/.test(raw[insertAt - 1])) insertAt -= 1;
    const needsNewline = insertAt > 0 && raw[insertAt - 1] !== "\n";
    const trailingNewline = raw.endsWith("\n");
    const entry = `${needsNewline || insertAt === afterHeading ? nl : ""}- [[${title}]]`;
    const insertion = trailingNewline ? `${entry}${nl}` : entry;
    return {
      text: raw.slice(0, insertAt) + insertion + raw.slice(insertAt),
      span: { start: insertAt, end: insertAt + insertion.length, oldEnd: insertAt },
    };
  }
  const trailingNewline = raw.endsWith("\n");
  const section = `${raw.trim() === "" ? "" : nl + nl}## Links${nl}- [[${title}]]`;
  const insertion = trailingNewline ? section + nl : section;
  return {
    text: raw + insertion,
    span: { start: raw.length, end: raw.length + insertion.length, oldEnd: raw.length },
  };
}
