# Which editor gives an Idea stable passage ids in Angular under the app's CSP?

Research for [#381](https://github.com/ManuelUsoz/spence/issues/381), part of
[Ideas v1](https://github.com/ManuelUsoz/spence/issues/379). Researched 2026-12-10.

## Answer

**Tiptap 3 (on ProseMirror), used through its framework-free core in our own Angular component, with the MIT
`@tiptap/extension-unique-id` on block nodes and `injectCSS: false`.** It is the only candidate that ships stable,
deduplicated block ids today, it maps sub-passage anchors through every edit with ProseMirror's `Mapping`, it uses no
`eval`, and it is MIT throughout. Raw ProseMirror is the fallback if we want to own the id plugin (smaller, same
model). Lexical works but needs the id logic written by hand and has no position mapping. CodeMirror 6 is a text editor,
not a document editor. BlockNote needs React. Plain `contenteditable` gives us nothing to build on.

## The app's constraints

- CSP (`src/index.html`): `script-src 'self'`, so no `eval`, no `new Function`, no inline scripts.
  `style-src 'self' 'unsafe-inline'`, so injected `<style>` elements and `style=""` attributes are allowed today.
  `img-src 'self' data: blob:`, so inline Images must be `blob:`/`data:` or served from self (link-card thumbnails
  fetched by main must reach the renderer that way, not as remote URLs).
- Angular 22 renderer, Spartan/Tailwind 4; initial bundle budget 4.5 MB warn / 5 MB error (`angular.json`). The
  renderer was 1.80 MB after the Markdown parser landed (`docs/qualification/rich-chat-composer.md`).

## Comparison

|                                   | Tiptap 3 / ProseMirror                                                                          | Lexical                                                  | CodeMirror 6                                                        | BlockNote                                  | contenteditable           |
| --------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------ | ------------------------- |
| Stable block ids                  | Yes: `UniqueID` extension, dedupes on split/paste/drop                                          | Hand-written: `NodeState` + node transform + dedupe      | Hand-written: `StateField` of line markers                          | Yes, built in (it is Tiptap underneath)    | Hand-written over raw DOM |
| Anchor mapping through edits      | `Mapping` / `mapResult` with `deleted*` flags; `DecorationSet.map`                              | None: anchors are node key + offset                      | `ChangeDesc.mapPos`, `MapMode.TrackDel`, `RangeSet.map`             | Via ProseMirror                            | None                      |
| Markdown-like typing              | StarterKit input rules; `@tiptap/markdown` (MIT) for import/export                              | `@lexical/markdown` shortcuts + transformers             | You edit markdown source; `@codemirror/lang-markdown` highlights it | Built in                                   | Write it yourself         |
| Inline Images, link cards         | Atom nodes with NodeViews (can host an Angular component)                                       | `DecoratorNode`                                          | Block widget decorations (not part of the doc model)                | Built-in blocks                            | Write it yourself         |
| Angular                           | No official package; core is framework-free; `ngx-tiptap` 15 (MIT, Angular >= 22, Tiptap ^3.16) | No official package (React only); core is framework-free | Framework-free                                                      | React only                                 | n/a                       |
| `eval` / `new Function` in bundle | None found                                                                                      | None found                                               | None found                                                          | (Tiptap + React)                           | n/a                       |
| Injected `<style>`                | Yes, unless `injectCSS: false` (`injectNonce` exists)                                           | No                                                       | Yes, always (`style-mod`; `EditorView.cspNonce`)                    | Yes                                        | No                        |
| Min / gzip (measured, see below)  | PM: 211 / 66 kB; Tiptap: 404 / 129 kB                                                           | 295 / 97 kB                                              | 494 / 173 kB                                                        | larger than Tiptap + React                 | 0                         |
| Licence                           | MIT                                                                                             | MIT                                                      | MIT                                                                 | MPL-2.0 (core), XL packages commercial/GPL | n/a                       |

## Findings

### ProseMirror: why ids need help, and why anchors are easy

- Splitting a block copies it: `split()` builds the new node with `$pos.node(d).copy(after)` unless `typesAfter` is
  given ([prosemirror-transform `structure.ts`](https://github.com/ProseMirror/prosemirror-transform/blob/master/src/structure.ts)),
  and `Node.copy` is `new Node(this.type, this.attrs, content, this.marks)`
  ([prosemirror-model `node.ts`](https://github.com/ProseMirror/prosemirror-model/blob/master/src/node.ts)). So an
  `id` attr on a paragraph is duplicated on Enter. Raw ProseMirror therefore needs an `appendTransaction` plugin that
  reassigns duplicates; that is exactly what Tiptap's `UniqueID` is.
- Positions map through every change: each step yields a `StepMap`, a transaction collects them in `tr.mapping`, and
  `map(pos, bias)` picks a side for insertions at the position ([guide, mapping](https://prosemirror.net/docs/guide/#transform.mapping)).
  `mapResult` adds `deleted`, `deletedBefore`, `deletedAfter`, `deletedAcross`
  ([`map.ts`](https://github.com/ProseMirror/prosemirror-transform/blob/master/src/map.ts)), which is what a Side note
  needs to know that its passage was removed (feeds the open "stale notes" question in #379).
  `DecorationSet.map(tr.mapping, tr.doc)` keeps margin highlights in place cheaply (guide).
- So: a Side note anchors to the block id (survives typing, moves, reloads); an optional sub-passage range inside the
  block can be kept as decorations/positions mapped per transaction and stored as offsets relative to the block.

### Tiptap `UniqueID`

- Package `@tiptap/extension-unique-id`, v3.35.2 on npm, **MIT**, depends only on `uuid`
  ([package.json](https://github.com/ueberdosis/tiptap/blob/main/packages/extension-unique-id/package.json)). Older docs
  still show a `@tiptap-pro/` install line; the current open package is the MIT one.
- Options: `types` (node types or `'all'`), `attributeName` (rendered as `data-<name>`), `generateID({ node, pos })`,
  `filterTransaction`, `updateDocument` ([docs](https://tiptap.dev/docs/editor/extensions/functionality/uniqueid)).
- Mechanism ([source](https://github.com/ueberdosis/tiptap/blob/main/packages/extension-unique-id/src/unique-id.ts)):
  `appendTransaction` scans only changed ranges; a node is treated as new when `mapping.invert().mapResult(pos)` says it
  did not exist before, and a new node carrying a duplicated id gets a fresh one, so the original keeps its id. An
  empty block followed by content hands its id to the next node. Paste strips ids (`transformPasted`) and reassigns;
  drop from another editor or a copy-drag also strips; a move inside the same editor keeps ids.
- Gap to check in the spike: there is no composition/IME handling in the plugin. Merge (Backspace at block start)
  keeps the surviving block's id by construction; which id survives a merge is a product rule we should state
  (probably: the upper block keeps its id, notes on the lower one re-anchor to it or go stale).

### Lexical

- Node keys are ephemeral; the docs say apps needing stable ids should store their own value in `NodeState`
  (v0.26+), which is serialized to JSON and round-tripped by `afterCloneFrom`/`updateFromJSON`
  ([NodeState](https://lexical.dev/docs/concepts/node-state)).
- Enter calls `insertParagraph()` -> `block.insertNewAfter()`, which for paragraphs is a fresh `$createParagraphNode()`
  (lexical 0.54 `LexicalSelection.ts`, `LexicalParagraphNode.ts`), so the new tail block has no id, while paths that
  use `$copyNode` (structure/split utilities) copy NodeState and duplicate it. Both need a node transform we write.
- No equivalent of ProseMirror's `Mapping`; sub-block anchors would be ours to maintain.
- No Angular binding (official bindings are React); the vanilla core (`createEditor`, `setRootElement`) works.

### CodeMirror 6

- Excellent mapping primitives (`ChangeDesc.mapPos`, `MapMode.TrackDel` returns null on deletion, `RangeSet.map`)
  ([reference](https://codemirror.net/docs/ref/)), but the document is a string: "passages" would be our own markers on
  lines, Images and link cards would be widget decorations outside the document model, and the user types markdown
  source rather than writing rich text. Fits a markdown source view, not the Write artboard.
- Always injects styles: `style-mod` uses `adoptedStyleSheets` only when the root has no `head`, so in a normal
  document it inserts a `<style>` element, nonce only via `cspNonce`
  ([style-mod](https://github.com/marijnh/style-mod/blob/master/src/style-mod.js)). Allowed by today's
  `'unsafe-inline'`, but it ties us to that.

### BlockNote

- Built on ProseMirror/Tiptap with block ids built in, but `@blocknote/react` peers on React 18/19 and core is
  MPL-2.0 (npm metadata; [about](https://www.blocknotejs.org/about)). Shipping React inside the Angular renderer for
  one view is not worth it; take its idea (Tiptap + UniqueID), not the package.

### Plain contenteditable

- No document model, no undo grouping, no mapping; browsers clone the split block element (attributes included) on
  Enter, so ids would need the same dedupe pass plus everything else ProseMirror already does. Rejected.

## CSP and bundle measurements

Measured locally with esbuild (`--bundle --minify`, `conditions: ['production']`, `NODE_ENV=production`), minimal
setups: ProseMirror (state, view, basic schema + lists, keymap, commands, history, input rules); Tiptap (core,
StarterKit, UniqueID, Image); Lexical 0.54 (core, rich-text, markdown, history, list, link); CodeMirror (view, state,
commands, lang-markdown). Versions: Tiptap 3.35.2, prosemirror-view 1.44.3, Lexical 0.54.0, @codemirror/view 6.44.2.

| Setup       | min      | gzip     | `eval(` / `new Function(` | `createElement("style")` |
| ----------- | -------- | -------- | ------------------------- | ------------------------ |
| ProseMirror | 210.6 kB | 66.4 kB  | 0                         | 0                        |
| Tiptap      | 404.4 kB | 129.3 kB | 0                         | 1 (`injectCSS`)          |
| Lexical     | 294.5 kB | 96.6 kB  | 0                         | 0                        |
| CodeMirror  | 493.6 kB | 172.8 kB | 0                         | 1 (`style-mod`)          |

All fit the budget; the editor should be lazy-loaded with the Ideas route so it stays out of the initial bundle. With
`injectCSS: false`, Tiptap's needed rules (`prosemirror-view/style/prosemirror.css` plus our Tailwind) ship as a
static stylesheet, so the editor would not depend on `style-src 'unsafe-inline'` if that is ever tightened.

## Angular integration shape

Wrap `new Editor({ element, extensions, injectCSS: false })` in one standalone `OnPush` component in
`src/app/features/ideas/`, `destroy()` on teardown, push transactions out as signals. Image and link-card nodes use
ProseMirror NodeViews whose `dom` hosts an Angular component (`createComponent` with `hostElement`); `ngx-tiptap`
(MIT, Angular >= 22) shows the pattern but adds a dependency for little. Per the repo rule, Tiptap/ProseMirror imports
would live behind our own component the way Spartan lives in `src/app/ui`.

## Open points before deciding

- Spike to prove: ids survive typing, Enter mid-block, Enter at start/end, Backspace merge, paste, drag, undo/redo and
  IME composition, and that a Side note's anchor reports `deleted` correctly. These are cheap to test with
  `@effect/vitest`/jsdom against `EditorState` without a view.
- Product rule for merges: which id survives, and what happens to the notes of the block that disappears (ties into
  "Chat vs. Side notes over time" in #379).
- Storage format: ProseMirror JSON (with ids) in the Store; markdown export later via `@tiptap/markdown`, which will
  drop ids, so markdown must not be the source of truth.
