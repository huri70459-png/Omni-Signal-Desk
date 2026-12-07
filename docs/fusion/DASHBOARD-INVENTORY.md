# Dashboard copies: inventory of the four deleted decks

Owner-approved deletion in F0-R1, branch `feat/f0-r1-gaps`, baseline `f7d98e9`.

## Deleted paths

| Path | blob at `f7d98e9` | bytes |
|---|---|---|
| `Dashboard/CORTEX-ULTRON.html` | `2c731d2a87f70e6c14dd200b8126075df2a80f5e` | 191,270 |
| `Dashboard/preview/index.html` | `2c731d2a87f70e6c14dd200b8126075df2a80f5e` | 191,270 |
| `Dashboard/repo/public/assets/aistudio/Dashboard_qwen_3463e073.html` | `2c731d2a87f70e6c14dd200b8126075df2a80f5e` | 191,270 |
| `Dashboard/uploads/Dashboard qwen.html` | `8ff286b5d7702f672beefe4f53d60d142a20e8a1` | 102,294 |

The first three are byte-identical: they share one blob object, so the same
content appears under three names. The fourth is an earlier, shorter draft.

The deck the app actually serves is `public/CORTEX-ULTRON.html`
(`342417d5a7d3809b577a3830cfe89ba43025cf74`), which is untouched — the same
rev-parse value before and after the deletion, and the file
`src/lib/__tests__/deckBridge.test.ts` reads it through `?raw`, unedited.

## These copies never received the message-bridge hardening

`65d95b4` (the commit that added the `fromParent` guard to the served deck)
touched no path under `Dashboard/`:

```
$ git show --name-only --format= 65d95b4 -- Dashboard | wc -l
0
```

Greps run against the four files before deletion:

```
$ git grep -c "fromParent" -- <the four paths>
(no output, exit 1)
```

```
$ git grep -n "innerHTML" -- Dashboard/CORTEX-ULTRON.html | head
Dashboard/CORTEX-ULTRON.html:1067:function soundIcon(){$('soundBtn').innerHTML=S.muted
Dashboard/CORTEX-ULTRON.html:1078: t.innerHTML='<span>'+msg+'</span>'+(undo?'<button>Undo</button>':'');
Dashboard/CORTEX-ULTRON.html:1092:function showTip(html,x,y){tip.innerHTML=html;tip.classList.add('on');
Dashboard/CORTEX-ULTRON.html:1207: el.innerHTML=s;
Dashboard/CORTEX-ULTRON.html:1215: el.innerHTML=(fill?'<path d="'+d+'" ...':'')+'<path d="'+d+'" .../>';
```

Strings reach `innerHTML` by concatenation with no escaping step (line 1078 is
the clearest case: `msg` is interpolated raw), and nothing checks a message's
origin. They are stale, unhardened copies, not a second deck.

## Reference check before deletion

`git grep -n "Dashboard" -- . ':!Dashboard'` returns one tracked hit; the
untracked `implementation__blueprint.md` (a tree sketch, not code) adds one more:

```
implementation__blueprint.md:1173:│   ├── OmniCommandDeck.tsx           ← Dashboard toggle
public/CORTEX-ULTRON.html:596:  <button class="tab on" data-sec="overview">…</svg>Dashboard</button>
```

Both are benign, and neither is a live reference: line 596 is the "Dashboard"
tab label in the served deck's own markup, and the blueprint line is a file-tree
sketch inside an untracked planning document. Neither was edited. The blueprint
line is now a stale mention; it is left as recorded here.

No other hit exists outside `Dashboard/`, so nothing imports or links to the
four deleted paths.

## Kept

- `Dashboard/repo/` — a Next.js app scaffold (`"name": "ai-studio-applet"`,
  its own `package.json`, `next dev` / `next build`) deferred to F3. It sits
  outside this project's Vite build (`vite.config.ts` builds the root
  `index.html` → `src/main.tsx`) and outside `tsc` (`tsconfig.app.json` has
  `"include": ["src"]`), so it is inert here.
- `Dashboard/uploads/*.txt` — three text uploads, not approved for deletion.
