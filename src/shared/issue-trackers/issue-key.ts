import { Schema } from 'effect';

/** A tracker-native Issue key; its Project supplies the tracker binding. */
export const IssueKey = Schema.String.pipe(Schema.brand('IssueKey')).annotate({
  identifier: 'IssueKey',
});
export type IssueKey = typeof IssueKey.Type;
