import type { ListItem, Parent, PhrasingContent, Root, RootContent, Table } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

/** Options controlling how Markdown is parsed into static blocks. */
export interface MarkdownParseOptions {
  /**
   * When true, interprets a safe subset of GitHub-flavored HTML (`<!-- comments -->`, `<details>`/`<summary>`,
   * `<sub>`, `<sup>`, `<kbd>`, `<br>`, `<hr>`, `<strong>`/`<b>`, `<em>`/`<i>`, `<del>`/`<s>`, `<code>`, `<a>`)
   * into typed AST nodes rendered via static Angular templates (never `innerHTML`).
   */
  readonly richHtml?: boolean;
}

/** A block of an Agent reply, ready for static Angular templates. */
export type MarkdownBlock =
  | { readonly type: 'paragraph'; readonly children: ReadonlyArray<MarkdownInline> }
  | {
      readonly type: 'heading';
      readonly depth: number;
      readonly children: ReadonlyArray<MarkdownInline>;
    }
  | { readonly type: 'code'; readonly value: string; readonly lang: string | null }
  | { readonly type: 'html'; readonly value: string; readonly block: true }
  | {
      readonly type: 'details';
      readonly open: boolean;
      readonly summary: ReadonlyArray<MarkdownInline>;
      readonly children: ReadonlyArray<MarkdownBlock>;
    }
  | { readonly type: 'blockquote'; readonly children: ReadonlyArray<MarkdownBlock> }
  | {
      readonly type: 'list';
      readonly ordered: boolean;
      readonly start: number | null;
      readonly items: ReadonlyArray<MarkdownListItem>;
    }
  | {
      readonly type: 'table';
      readonly align: ReadonlyArray<'left' | 'center' | 'right' | null>;
      readonly header: ReadonlyArray<ReadonlyArray<MarkdownInline>>;
      readonly rows: ReadonlyArray<ReadonlyArray<ReadonlyArray<MarkdownInline>>>;
    }
  | { readonly type: 'thematicBreak' }
  | { readonly type: 'unknown'; readonly children: ReadonlyArray<MarkdownBlock> };

/** A list entry; `checked` is null when it is not a task. */
export interface MarkdownListItem {
  readonly checked: boolean | null;
  readonly children: ReadonlyArray<MarkdownBlock>;
}

/** A run inside a paragraph, heading, table cell or link. */
export type MarkdownInline =
  | { readonly type: 'text'; readonly value: string }
  | {
      readonly type: 'emphasis' | 'strong' | 'delete' | 'sub' | 'sup' | 'kbd';
      readonly children: ReadonlyArray<MarkdownInline>;
    }
  | { readonly type: 'inlineCode'; readonly value: string }
  | { readonly type: 'break' }
  | {
      readonly type: 'link';
      readonly url: string;
      readonly children: ReadonlyArray<MarkdownInline>;
    }
  | { readonly type: 'image'; readonly url: string; readonly alt: string }
  | { readonly type: 'html'; readonly value: string; readonly block: false }
  | { readonly type: 'unknown'; readonly children: ReadonlyArray<MarkdownInline> };

const processor = unified().use(remarkParse).use(remarkGfm).freeze();

type Definitions = ReadonlyMap<string, string>;

const definitionsOf = (root: Root): Definitions => {
  const definitions = new Map<string, string>();
  for (const node of root.children) {
    if (node.type === 'definition') definitions.set(node.identifier, node.url);
  }
  return definitions;
};

const textOf = (node: PhrasingContent): string => ('value' in node ? node.value : '');

const unknownInline = (node: PhrasingContent, defs: Definitions): MarkdownInline => {
  const children = 'children' in node ? inlineChildren(node, defs) : [];
  if (children.length > 0) return { type: 'unknown', children };
  return { type: 'text', value: textOf(node) };
};

const resolveUrl = (node: { url?: string; identifier?: string }, defs: Definitions): string =>
  node.url ?? defs.get(node.identifier ?? '') ?? '';

const inlineOf = (node: PhrasingContent, defs: Definitions): MarkdownInline => {
  switch (node.type) {
    case 'text':
      return { type: 'text', value: node.value };
    case 'emphasis':
    case 'strong':
    case 'delete':
      return { type: node.type, children: inlineChildren(node, defs) };
    case 'inlineCode':
      return { type: 'inlineCode', value: node.value };
    case 'break':
      return { type: 'break' };
    case 'link':
      return { type: 'link', url: node.url, children: inlineChildren(node, defs) };
    case 'linkReference':
      return {
        type: 'link',
        url: resolveUrl(node, defs),
        children: inlineChildren(node, defs),
      };
    case 'image':
      return { type: 'image', url: node.url, alt: node.alt ?? '' };
    case 'imageReference':
      return {
        type: 'image',
        url: resolveUrl(node, defs),
        alt: node.alt ?? '',
      };
    case 'html':
      return { type: 'html', value: node.value, block: false };
    case 'footnoteReference':
      return { type: 'text', value: `[${node.label ?? node.identifier}]` };
    default:
      return unknownInline(node, defs);
  }
};

const inlineChildren = (parent: Parent, defs: Definitions): ReadonlyArray<MarkdownInline> =>
  parent.children.map((child) => inlineOf(child as PhrasingContent, defs));

const listItemOf = (item: ListItem, defs: Definitions): MarkdownListItem => ({
  checked: typeof item.checked === 'boolean' ? item.checked : null,
  children: blockChildren(item, defs),
});

const tableOf = (node: Table, defs: Definitions) => {
  const cells = (row: Table['children'][number]) =>
    row.children.map((cell) => inlineChildren(cell, defs));
  const [header, ...rows] = node.children;
  return {
    type: 'table' as const,
    align: node.align ?? [],
    header: header === undefined ? [] : cells(header),
    rows: rows.map(cells),
  };
};

const blockOf = (node: RootContent, defs: Definitions): MarkdownBlock | null => {
  if (node.type === 'paragraph') {
    return { type: 'paragraph', children: inlineChildren(node, defs) };
  }
  if (node.type === 'heading') {
    return { type: 'heading', depth: node.depth, children: inlineChildren(node, defs) };
  }
  if (node.type === 'code') {
    return {
      type: 'code',
      value: node.value,
      lang: typeof node.lang === 'string' && node.lang.trim() !== '' ? node.lang.trim() : null,
    };
  }
  if (node.type === 'html') return { type: 'html', value: node.value, block: true };
  if (node.type === 'blockquote') {
    return { type: 'blockquote', children: blockChildren(node, defs) };
  }
  if (node.type === 'list') {
    return {
      type: 'list',
      ordered: node.ordered === true,
      start: node.start ?? null,
      items: node.children.map((item) => listItemOf(item, defs)),
    };
  }
  if (node.type === 'table') return tableOf(node, defs);
  if (node.type === 'thematicBreak') return { type: 'thematicBreak' };
  if (node.type === 'definition') return null;
  if ('children' in node) return { type: 'unknown', children: blockChildren(node, defs) };
  return 'value' in node
    ? { type: 'paragraph', children: [{ type: 'text', value: node.value }] }
    : null;
};

const blockChildren = (parent: Parent, defs: Definitions): ReadonlyArray<MarkdownBlock> =>
  parent.children
    .map((child) => blockOf(child, defs))
    .filter((child): child is MarkdownBlock => child !== null);

const stripHtmlComments = (value: string): string => value.replace(/<!--[\s\S]*?-->/g, '');

type SafeInlineTag = 'strong' | 'emphasis' | 'delete' | 'sub' | 'sup' | 'kbd' | 'code' | 'link';

const INLINE_OPEN_TAG = /^<([a-zA-Z][a-zA-Z0-9]*)(?:\s+([^>]*))?>$/;
const INLINE_CLOSE_TAG = /^<\/([a-zA-Z][a-zA-Z0-9]*)\s*>$/;
const BR_TAG = /^<br\s*\/?>$/i;
const HR_TAG = /^<hr\s*\/?>$/i;
const WRAPPER_TAG = /^<\/?(?:div|p|span|section|article|header|footer)(?:\s+[^>]*)?>$/i;
const HREF_ATTR = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

const mapSafeInlineTag = (tagName: string): SafeInlineTag | null => {
  switch (tagName.toLowerCase()) {
    case 'strong':
    case 'b':
      return 'strong';
    case 'em':
    case 'i':
      return 'emphasis';
    case 'del':
    case 's':
    case 'strike':
      return 'delete';
    case 'sub':
      return 'sub';
    case 'sup':
      return 'sup';
    case 'kbd':
      return 'kbd';
    case 'code':
      return 'code';
    case 'a':
      return 'link';
    default:
      return null;
  }
};

const plainTextOfInlines = (nodes: ReadonlyArray<MarkdownInline>): string =>
  nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'inlineCode':
        case 'html':
          return node.value;
        case 'break':
          return '\n';
        case 'image':
          return node.alt;
        case 'emphasis':
        case 'strong':
        case 'delete':
        case 'sub':
        case 'sup':
        case 'kbd':
        case 'link':
        case 'unknown':
          return plainTextOfInlines(node.children);
      }
    })
    .join('');

interface InlineFrame {
  readonly kind: SafeInlineTag;
  readonly url?: string;
  readonly children: Array<MarkdownInline>;
}

const buildInlineFrameNode = (frame: InlineFrame): MarkdownInline => {
  if (frame.kind === 'code') {
    return { type: 'inlineCode', value: plainTextOfInlines(frame.children) };
  }
  if (frame.kind === 'link') {
    return { type: 'link', url: frame.url ?? '', children: frame.children };
  }
  return { type: frame.kind, children: frame.children };
};

const transformInlinesRichHtml = (
  nodes: ReadonlyArray<MarkdownInline>,
): ReadonlyArray<MarkdownInline> => {
  const root: Array<MarkdownInline> = [];
  const stack: Array<InlineFrame> = [];

  const target = (): Array<MarkdownInline> => stack.at(-1)?.children ?? root;

  for (const node of nodes) {
    if (node.type === 'html') {
      const cleaned = stripHtmlComments(node.value).trim();
      if (cleaned === '') continue;
      if (BR_TAG.test(cleaned)) {
        target().push({ type: 'break' });
        continue;
      }
      const openMatch = INLINE_OPEN_TAG.exec(cleaned);
      if (openMatch !== null) {
        const tag = openMatch[1];
        const attrs = openMatch[2] ?? '';
        const mapped = tag === undefined ? null : mapSafeInlineTag(tag);
        if (mapped !== null) {
          if (mapped === 'link') {
            const hrefMatch = HREF_ATTR.exec(attrs);
            const url = hrefMatch?.[1] ?? hrefMatch?.[2] ?? '';
            stack.push({ kind: 'link', url, children: [] });
          } else {
            stack.push({ kind: mapped, children: [] });
          }
          continue;
        }
        if (WRAPPER_TAG.test(cleaned)) continue;
      }
      const closeMatch = INLINE_CLOSE_TAG.exec(cleaned);
      if (closeMatch !== null) {
        const tag = closeMatch[1];
        const mapped = tag === undefined ? null : mapSafeInlineTag(tag);
        if (mapped !== null) {
          let matchIndex = -1;
          for (let i = stack.length - 1; i >= 0; i--) {
            if (stack[i]?.kind === mapped) {
              matchIndex = i;
              break;
            }
          }
          if (matchIndex !== -1) {
            while (stack.length > matchIndex) {
              const popped = stack.pop();
              if (popped !== undefined) {
                target().push(buildInlineFrameNode(popped));
              }
            }
          }
          continue;
        }
        if (WRAPPER_TAG.test(cleaned)) continue;
      }
      target().push({ type: 'html', value: cleaned, block: false });
      continue;
    }

    switch (node.type) {
      case 'emphasis':
      case 'strong':
      case 'delete':
      case 'sub':
      case 'sup':
      case 'kbd':
      case 'unknown':
        target().push({ ...node, children: transformInlinesRichHtml(node.children) });
        break;
      case 'link':
        target().push({ ...node, children: transformInlinesRichHtml(node.children) });
        break;
      case 'text':
      case 'inlineCode':
      case 'break':
      case 'image':
        target().push(node);
        break;
    }
  }

  while (stack.length > 0) {
    const popped = stack.pop();
    if (popped !== undefined) {
      target().push(buildInlineFrameNode(popped));
    }
  }

  return root;
};

const parseInlineRichHtml = (raw: string): ReadonlyArray<MarkdownInline> => {
  const trimmed = raw.trim();
  if (trimmed === '') return [];
  const blocks = parseMarkdown(trimmed, { richHtml: true });
  const inlines: Array<MarkdownInline> = [];
  for (const block of blocks) {
    if (block.type === 'paragraph' || block.type === 'heading') {
      inlines.push(...block.children);
    } else if (block.type === 'html') {
      inlines.push({ type: 'text', value: block.value });
    }
  }
  return inlines;
};

interface DetailsFrame {
  readonly open: boolean;
  summary: ReadonlyArray<MarkdownInline>;
  readonly children: Array<MarkdownBlock>;
}

const DETAILS_OPEN = /^<details(?:\s+([^>]*))?>/i;
const DETAILS_CLOSE = /<\/details\s*>/i;
const SUMMARY_BLOCK = /<summary(?:\s+[^>]*)?>([\s\S]*?)<\/summary\s*>/i;

const transformBlocksRichHtml = (
  blocks: ReadonlyArray<MarkdownBlock>,
): ReadonlyArray<MarkdownBlock> => {
  const root: Array<MarkdownBlock> = [];
  const detailsStack: Array<DetailsFrame> = [];

  const target = (): Array<MarkdownBlock> => detailsStack.at(-1)?.children ?? root;

  for (const block of blocks) {
    if (block.type === 'html') {
      const cleaned = stripHtmlComments(block.value).trim();
      if (cleaned === '') continue;
      if (HR_TAG.test(cleaned)) {
        target().push({ type: 'thematicBreak' });
        continue;
      }
      if (BR_TAG.test(cleaned) || WRAPPER_TAG.test(cleaned)) {
        continue;
      }

      const openMatch = DETAILS_OPEN.exec(cleaned);
      if (openMatch !== null) {
        const attrs = openMatch[1] ?? '';
        const open = /\bopen\b/i.test(attrs);
        let rest = cleaned.slice(openMatch[0].length);
        let summary: ReadonlyArray<MarkdownInline> = [];
        const summaryMatch = SUMMARY_BLOCK.exec(rest);
        if (summaryMatch !== null) {
          summary = parseInlineRichHtml(summaryMatch[1] ?? '');
          rest = rest.slice(summaryMatch.index + summaryMatch[0].length);
        }
        const closeMatch = DETAILS_CLOSE.exec(rest);
        if (closeMatch !== null) {
          const innerRaw = rest.slice(0, closeMatch.index).trim();
          const children = innerRaw === '' ? [] : parseMarkdown(innerRaw, { richHtml: true });
          target().push({ type: 'details', open, summary, children });
          const trailing = rest.slice(closeMatch.index + closeMatch[0].length).trim();
          if (trailing !== '') {
            target().push(...parseMarkdown(trailing, { richHtml: true }));
          }
          continue;
        }
        const frame: DetailsFrame = { open, summary, children: [] };
        detailsStack.push(frame);
        const leadingInner = rest.trim();
        if (leadingInner !== '') {
          frame.children.push(...parseMarkdown(leadingInner, { richHtml: true }));
        }
        continue;
      }

      const currentFrame = detailsStack.at(-1);
      if (currentFrame !== undefined && currentFrame.summary.length === 0) {
        const summaryMatch = SUMMARY_BLOCK.exec(cleaned);
        if (summaryMatch !== null && summaryMatch.index === 0) {
          currentFrame.summary = parseInlineRichHtml(summaryMatch[1] ?? '');
          const afterSummary = cleaned.slice(summaryMatch[0].length).trim();
          if (afterSummary !== '') {
            if (DETAILS_CLOSE.test(afterSummary)) {
              const popped = detailsStack.pop();
              if (popped !== undefined) {
                target().push({
                  type: 'details',
                  open: popped.open,
                  summary: popped.summary,
                  children: popped.children,
                });
              }
            } else {
              currentFrame.children.push(...parseMarkdown(afterSummary, { richHtml: true }));
            }
          }
          continue;
        }
      }

      if (DETAILS_CLOSE.test(cleaned)) {
        const closeMatch = DETAILS_CLOSE.exec(cleaned);
        const beforeClose = closeMatch === null ? '' : cleaned.slice(0, closeMatch.index).trim();
        const afterClose =
          closeMatch === null ? '' : cleaned.slice(closeMatch.index + closeMatch[0].length).trim();
        if (beforeClose !== '' && currentFrame !== undefined) {
          currentFrame.children.push(...parseMarkdown(beforeClose, { richHtml: true }));
        }
        const popped = detailsStack.pop();
        if (popped !== undefined) {
          target().push({
            type: 'details',
            open: popped.open,
            summary: popped.summary,
            children: popped.children,
          });
        }
        if (afterClose !== '') {
          target().push(...parseMarkdown(afterClose, { richHtml: true }));
        }
        continue;
      }

      target().push({ type: 'html', value: cleaned, block: true });
      continue;
    }

    switch (block.type) {
      case 'paragraph': {
        const children = transformInlinesRichHtml(block.children);
        if (children.length > 0) target().push({ type: 'paragraph', children });
        break;
      }
      case 'heading': {
        const children = transformInlinesRichHtml(block.children);
        if (children.length > 0) target().push({ ...block, children });
        break;
      }
      case 'blockquote':
        target().push({ type: 'blockquote', children: transformBlocksRichHtml(block.children) });
        break;
      case 'list':
        target().push({
          ...block,
          items: block.items.map((item) => ({
            ...item,
            children: transformBlocksRichHtml(item.children),
          })),
        });
        break;
      case 'table':
        target().push({
          ...block,
          header: block.header.map((cell) => transformInlinesRichHtml(cell)),
          rows: block.rows.map((row) => row.map((cell) => transformInlinesRichHtml(cell))),
        });
        break;
      case 'details':
        target().push({
          ...block,
          summary: transformInlinesRichHtml(block.summary),
          children: transformBlocksRichHtml(block.children),
        });
        break;
      case 'unknown':
        target().push({ type: 'unknown', children: transformBlocksRichHtml(block.children) });
        break;
      case 'code':
      case 'thematicBreak':
        target().push(block);
        break;
    }
  }

  while (detailsStack.length > 0) {
    const popped = detailsStack.pop();
    if (popped !== undefined) {
      target().push({
        type: 'details',
        open: popped.open,
        summary: popped.summary,
        children: popped.children,
      });
    }
  }

  return root;
};

/** Parses accumulated Message text into a typed tree; no HTML is compiled or injected. */
export const parseMarkdown = (
  text: string,
  options?: MarkdownParseOptions,
): ReadonlyArray<MarkdownBlock> => {
  if (text === '') return [];
  const root = processor.parse(text);
  const defs = definitionsOf(root);
  const blocks = blockChildren(root, defs);
  return options?.richHtml === true ? transformBlocksRichHtml(blocks) : blocks;
};

/** Parsed settled replies, keyed by their exact text, so scrolling and re-rendering do not parse again. */
const settled = new Map<string, ReadonlyArray<MarkdownBlock>>();
const SETTLED_CACHE_LIMIT = 256;

/** Cached stable prefixes for actively streaming replies so only the trailing block is reparsed. */
const streamPrefixCache = new Map<string, ReadonlyArray<MarkdownBlock>>();
const STREAM_PREFIX_CACHE_LIMIT = 32;

const REFERENCE_DEFINITION = /^[ \t]{0,3}\[[^\]]+\]:/m;
const FENCE_LINE = /^[ \t]{0,3}(`{3,}|~{3,})/;

const splitStableMarkdownPrefix = (
  text: string,
  richHtml: boolean,
): { readonly prefix: string; readonly tail: string } => {
  if (text.length < 128 || REFERENCE_DEFINITION.test(text)) {
    return { prefix: '', tail: text };
  }

  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let detailsDepth = 0;
  let lastSafeSplit = -1;
  let offset = 0;

  while (offset < text.length) {
    const nl = text.indexOf('\n', offset);
    const lineEnd = nl === -1 ? text.length : nl;
    const line = text.slice(offset, lineEnd);
    const trimmed = line.trim();

    if (fenceChar !== null) {
      const closeMatch = FENCE_LINE.exec(line);
      if (
        closeMatch !== null &&
        closeMatch[1] !== undefined &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLen &&
        line.slice(closeMatch[0].length).trim() === ''
      ) {
        fenceChar = null;
        fenceLen = 0;
      }
    } else {
      const openMatch = FENCE_LINE.exec(line);
      if (openMatch !== null && openMatch[1] !== undefined) {
        const ch = openMatch[1][0];
        if (ch === '`' || ch === '~') {
          fenceChar = ch;
          fenceLen = openMatch[1].length;
        }
      } else if (richHtml) {
        if (/<details(?:\s+[^>]*)?>/i.test(trimmed)) detailsDepth += 1;
        if (/<\/details\s*>/i.test(trimmed)) detailsDepth = Math.max(0, detailsDepth - 1);
      }

      if (trimmed === '' && fenceChar === null && detailsDepth === 0 && nl !== -1) {
        const nextOffset = nl + 1;
        if (nextOffset < text.length) {
          const nextChar = text[nextOffset];
          // Avoid splitting right before indented continuations (lists/code) or blank runs.
          if (nextChar !== ' ' && nextChar !== '\t' && nextChar !== '\n' && nextChar !== '\r') {
            lastSafeSplit = nextOffset;
          }
        }
      }
    }

    if (nl === -1) break;
    offset = nl + 1;
  }

  if (lastSafeSplit <= 0) return { prefix: '', tail: text };
  return { prefix: text.slice(0, lastSafeSplit), tail: text.slice(lastSafeSplit) };
};

const getOrParseStreamPrefix = (
  prefix: string,
  options?: MarkdownParseOptions,
): ReadonlyArray<MarkdownBlock> => {
  const key = `${options?.richHtml === true ? '1:' : '0:'}${prefix}`;
  const cached = streamPrefixCache.get(key);
  if (cached !== undefined) {
    streamPrefixCache.delete(key);
    streamPrefixCache.set(key, cached);
    return cached;
  }
  const blocks = parseMarkdown(prefix, options);
  streamPrefixCache.set(key, blocks);
  if (streamPrefixCache.size > STREAM_PREFIX_CACHE_LIMIT) {
    const oldest = streamPrefixCache.keys().next().value;
    if (oldest !== undefined) streamPrefixCache.delete(oldest);
  }
  return blocks;
};

/** The tree for a reply; settled replies are LRU-cached, and streaming replies reuse stable prefix blocks. */
export const markdownBlocks = (
  text: string,
  isSettled: boolean,
  options?: MarkdownParseOptions,
): ReadonlyArray<MarkdownBlock> => {
  if (!isSettled) {
    const { prefix, tail } = splitStableMarkdownPrefix(text, options?.richHtml === true);
    if (prefix === '') return parseMarkdown(text, options);
    const prefixBlocks = getOrParseStreamPrefix(prefix, options);
    if (tail === '') return prefixBlocks;
    const tailBlocks = parseMarkdown(tail, options);
    return [...prefixBlocks, ...tailBlocks];
  }
  const key = `${options?.richHtml === true ? '1:' : '0:'}${text}`;
  const cached = settled.get(key);
  if (cached !== undefined) {
    settled.delete(key);
    settled.set(key, cached);
    return cached;
  }
  const blocks = parseMarkdown(text, options);
  settled.set(key, blocks);
  if (settled.size > SETTLED_CACHE_LIMIT) {
    const oldest = settled.keys().next().value;
    if (oldest !== undefined) settled.delete(oldest);
  }
  return blocks;
};

/** Clears the settled-reply and streaming-prefix caches (tests). */
export const clearMarkdownCache = (): void => {
  settled.clear();
  streamPrefixCache.clear();
};
