import type { RawFile } from "../markdown";

export const VAULT_CORPUS: RawFile[] = [
  {
    path: "clients/acme.md",
    lastModified: 1_700_000_000_000,
    text: [
      "---",
      "# owner note: keep this comment",
      "title: Acme",
      "type: client",
      "owner: Dana",
      "custom: kept",
      "---",
      "",
      "# Acme",
      "",
      "**Bold** and _italic_ copy.",
      "",
      "| stage | owner |",
      "| --- | --- |",
      "| pilot | Dana |",
      "",
      "```ts",
      "const retainer = 12_000;",
      "```",
      "",
      "See [[Scope]] and [[Delivery]].",
      "",
    ].join("\n"),
  },
  {
    path: "decisions/scope.md",
    lastModified: 1_700_000_000_000,
    text: "# Scope\n\nKeep the first release narrow.\n\n## Links\n- [[Acme]]\n",
  },
  {
    path: "clients/delivery.md",
    lastModified: 1_700_000_000_000,
    text: "---\r\ntitle: Delivery\r\ntype: client\r\n---\r\n\r\n# Delivery\r\n\r\nCRLF file.\r\n\r\n| a | b |\r\n| - | - |\r\n| 1 | 2 |",
  },
  {
    path: "notes/no-frontmatter.md",
    lastModified: 1_700_000_000_000,
    text: "# No frontmatter\n\nOne paragraph without a trailing newline.",
  },
  {
    path: "notes/unicode.md",
    lastModified: 1_700_000_000_000,
    text: "# Rédaction\n\nCafé, naïve, 日本語 and Rabatt.\n\n## Links\n- [[Acme]]\n",
  },
  {
    path: "notes/scope.md",
    lastModified: 1_700_000_000_000,
    text: "# Scope\n\nA second note with a duplicate title.\n",
  },
];
