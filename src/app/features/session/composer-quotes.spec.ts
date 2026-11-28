import { describe, expect, it } from 'vitest';
import {
  composerQuoteKey,
  MAX_COMPOSER_QUOTES,
  MessageId,
  type ComposerQuote,
} from '../../../shared/sessions/sessions.rpc';
import {
  addComposerQuote,
  computeSelectionPopoverPosition,
  extractAgentSelection,
  quoteParts,
  removeComposerQuote,
} from './composer-quotes';

const msg1 = MessageId.make('msg-1');
const msg2 = MessageId.make('msg-2');

const makeRect = (top: number, left: number, width: number, height: number): DOMRect => ({
  top,
  left,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  toJSON: () => ({}),
});

describe('composer-quotes', () => {
  describe('addComposerQuote', () => {
    it('trims text and adds a valid quote', () => {
      const res = addComposerQuote([], { text: '  hello world  ', messageId: msg1 });
      expect(res.status).toBe('added');
      expect(res.quotes).toEqual([{ text: 'hello world', messageId: msg1 }]);
    });

    it('rejects empty or whitespace-only quotes', () => {
      const res = addComposerQuote([], { text: '   \n\t  ', messageId: msg1 });
      expect(res.status).toBe('empty');
      expect(res.quotes).toEqual([]);
    });

    it('ignores duplicate quotes from the same message but allows identical text from another message', () => {
      const first = addComposerQuote([], { text: 'same phrase', messageId: msg1 });
      const dup = addComposerQuote(first.quotes, { text: ' same phrase ', messageId: msg1 });
      expect(dup.status).toBe('duplicate');
      expect(dup.quotes).toHaveLength(1);

      const other = addComposerQuote(dup.quotes, { text: 'same phrase', messageId: msg2 });
      expect(other.status).toBe('added');
      expect(other.quotes).toHaveLength(2);
    });

    it('enforces MAX_COMPOSER_QUOTES', () => {
      let list: ReadonlyArray<ComposerQuote> = [];
      for (let i = 0; i < MAX_COMPOSER_QUOTES; i++) {
        const res = addComposerQuote(list, { text: `quote-${i}`, messageId: msg1 });
        expect(res.status).toBe('added');
        list = res.quotes;
      }
      const over = addComposerQuote(list, { text: 'one-too-many', messageId: msg1 });
      expect(over.status).toBe('limit');
      expect(over.quotes).toHaveLength(MAX_COMPOSER_QUOTES);
    });
  });

  describe('removeComposerQuote & quoteParts', () => {
    it('removes by composerQuoteKey and maps to QuotePart[]', () => {
      const list: ReadonlyArray<ComposerQuote> = [
        { text: 'first', messageId: msg1 },
        { text: 'second', messageId: msg2 },
      ];
      const remaining = removeComposerQuote(
        list,
        composerQuoteKey({ text: 'first', messageId: msg1 }),
      );
      expect(remaining).toEqual([{ text: 'second', messageId: msg2 }]);
      expect(quoteParts(remaining)).toEqual([{ _tag: 'quote', text: 'second', messageId: msg2 }]);
    });
  });

  describe('extractAgentSelection', () => {
    it('extracts a non-empty selection inside a single agent response', () => {
      const root = document.createElement('div');
      const agent = document.createElement('div');
      agent.setAttribute('data-testid', 'message-agent');
      agent.setAttribute('data-message-id', msg1);
      const p = document.createElement('p');
      p.textContent = 'Use Effect.fn for tracing.';
      agent.appendChild(p);
      root.appendChild(agent);
      document.body.appendChild(root);

      const textNode = p.firstChild;
      expect(textNode).not.toBeNull();
      if (textNode === null) return;
      const range = document.createRange();
      range.setStart(textNode, 4);
      range.setEnd(textNode, 13);
      range.getBoundingClientRect = () => makeRect(100, 50, 80, 18);

      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);

      const extracted = extractAgentSelection(selection, root);
      expect(extracted).not.toBeNull();
      expect(extracted?.text).toBe('Effect.fn');
      expect(extracted?.messageId).toBe(msg1);

      selection?.removeAllRanges();
      root.remove();
    });

    it('rejects selections in user messages, cross-message selections, and collapsed selections', () => {
      const root = document.createElement('div');
      const user = document.createElement('div');
      user.setAttribute('data-testid', 'message-user');
      user.textContent = 'User prompt';
      const agent1 = document.createElement('div');
      agent1.setAttribute('data-testid', 'message-agent');
      agent1.setAttribute('data-message-id', msg1);
      agent1.textContent = 'First agent reply';
      const agent2 = document.createElement('div');
      agent2.setAttribute('data-testid', 'message-agent');
      agent2.setAttribute('data-message-id', msg2);
      agent2.textContent = 'Second agent reply';
      root.append(user, agent1, agent2);
      document.body.appendChild(root);

      const selection = window.getSelection();

      // User message selection -> null
      const userRange = document.createRange();
      if (user.firstChild !== null) {
        userRange.setStart(user.firstChild, 0);
        userRange.setEnd(user.firstChild, 4);
        userRange.getBoundingClientRect = () => makeRect(20, 20, 40, 16);
        selection?.removeAllRanges();
        selection?.addRange(userRange);
        expect(extractAgentSelection(selection, root)).toBeNull();
      }

      // Cross-message selection -> null
      const crossRange = document.createRange();
      if (agent1.firstChild !== null && agent2.firstChild !== null) {
        crossRange.setStart(agent1.firstChild, 0);
        crossRange.setEnd(agent2.firstChild, 6);
        crossRange.getBoundingClientRect = () => makeRect(50, 20, 80, 40);
        selection?.removeAllRanges();
        selection?.addRange(crossRange);
        expect(extractAgentSelection(selection, root)).toBeNull();
      }

      // Collapsed selection -> null
      const collapsed = document.createRange();
      if (agent1.firstChild !== null) {
        collapsed.setStart(agent1.firstChild, 2);
        collapsed.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(collapsed);
        expect(extractAgentSelection(selection, root)).toBeNull();
      }

      selection?.removeAllRanges();
      root.remove();
    });
  });

  describe('computeSelectionPopoverPosition', () => {
    it('places popover above selection when room exists', () => {
      const pos = computeSelectionPopoverPosition(
        makeRect(150, 200, 100, 20),
        makeRect(0, 0, 600, 500),
        { width: 120, height: 28 },
      );
      expect(pos).toEqual({ top: 114, left: 190 });
    });

    it('flips below selection when too close to top edge and clamps horizontally', () => {
      const pos = computeSelectionPopoverPosition(
        makeRect(10, 5, 40, 20),
        makeRect(0, 0, 300, 400),
        { width: 120, height: 28 },
      );
      expect(pos).toEqual({ top: 38, left: 8 });
    });
  });
});
