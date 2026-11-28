import {
  composerQuoteKey,
  MAX_COMPOSER_QUOTES,
  MessageId,
  type ComposerQuote,
  type QuotePart,
} from '../../../shared/sessions/sessions.rpc';

export interface AgentSelection {
  readonly text: string;
  readonly messageId: MessageId;
  readonly rect: DOMRect;
}

export interface RectBounds {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface PopoverSize {
  readonly width: number;
  readonly height: number;
}

export interface PopoverPosition {
  readonly top: number;
  readonly left: number;
}

export type AddQuoteStatus = 'added' | 'duplicate' | 'limit' | 'empty';

/** Adds a trimmed quote to the composer list, enforcing deduplication and `MAX_COMPOSER_QUOTES`. */
export const addComposerQuote = (
  list: ReadonlyArray<ComposerQuote>,
  quote: ComposerQuote,
): { readonly quotes: ReadonlyArray<ComposerQuote>; readonly status: AddQuoteStatus } => {
  const text = quote.text.trim();
  if (text === '') {
    return { quotes: list, status: 'empty' };
  }
  const normalized: ComposerQuote = {
    text,
    ...(quote.messageId === undefined ? {} : { messageId: quote.messageId }),
  };
  const key = composerQuoteKey(normalized);
  if (list.some((existing) => composerQuoteKey(existing) === key)) {
    return { quotes: list, status: 'duplicate' };
  }
  if (list.length >= MAX_COMPOSER_QUOTES) {
    return { quotes: list, status: 'limit' };
  }
  return { quotes: [...list, normalized], status: 'added' };
};

/** Removes the quote matching `key` from the composer list. */
export const removeComposerQuote = (
  list: ReadonlyArray<ComposerQuote>,
  key: string,
): ReadonlyArray<ComposerQuote> => list.filter((item) => composerQuoteKey(item) !== key);

/** Converts attached composer quotes into `QuotePart`s for `MessagePart` payloads. */
export const quoteParts = (list: ReadonlyArray<ComposerQuote>): ReadonlyArray<QuotePart> =>
  list.map((quote) => ({
    _tag: 'quote',
    text: quote.text,
    ...(quote.messageId === undefined ? {} : { messageId: quote.messageId }),
  }));

const closestAgentMessage = (node: Node): HTMLElement | null => {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest<HTMLElement>('[data-testid="message-agent"]') ?? null;
};

/** Extracts a non-empty text selection contained within a single Agent response inside `root`. */
export const extractAgentSelection = (
  selection: Selection | null,
  root: HTMLElement,
): AgentSelection | null => {
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const startAgent = closestAgentMessage(range.startContainer);
  const endAgent = closestAgentMessage(range.endContainer);
  if (
    startAgent === null ||
    endAgent === null ||
    startAgent !== endAgent ||
    !root.contains(startAgent)
  ) {
    return null;
  }
  const rawId = startAgent.getAttribute('data-message-id');
  if (rawId === null || rawId === '') {
    return null;
  }
  const text = selection.toString().trim();
  if (text === '') {
    return null;
  }
  const bounding = range.getBoundingClientRect();
  const rect = bounding.width === 0 && bounding.height === 0 ? range.getClientRects()[0] : bounding;
  if (rect === undefined) {
    return null;
  }
  return {
    text,
    messageId: MessageId.make(rawId),
    rect,
  };
};

const POPOVER_MARGIN = 8;

/** Computes clamped coordinates for a floating selection popover relative to `containerRect`. */
export const computeSelectionPopoverPosition = (
  selectionRect: RectBounds,
  containerRect: RectBounds,
  popoverSize: PopoverSize,
): PopoverPosition => {
  const maxLeft = Math.max(
    POPOVER_MARGIN,
    containerRect.width - popoverSize.width - POPOVER_MARGIN,
  );
  const centeredLeft =
    selectionRect.left - containerRect.left + selectionRect.width / 2 - popoverSize.width / 2;
  const left = Math.min(maxLeft, Math.max(POPOVER_MARGIN, centeredLeft));

  const aboveTop = selectionRect.top - containerRect.top - popoverSize.height - POPOVER_MARGIN;
  const rawTop =
    aboveTop >= POPOVER_MARGIN
      ? aboveTop
      : selectionRect.bottom - containerRect.top + POPOVER_MARGIN;
  const maxTop = Math.max(
    POPOVER_MARGIN,
    containerRect.height - popoverSize.height - POPOVER_MARGIN,
  );
  const top = Math.min(maxTop, Math.max(POPOVER_MARGIN, rawTop));

  return { top, left };
};
