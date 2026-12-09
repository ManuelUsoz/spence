import { Schema } from 'effect';

/** How a Project's Sessions are grouped in the sidebar. */
export const SidebarGroupingMode = Schema.Literals([
  'time',
  'flat',
  'worktree',
  'agent',
  'status',
  'custom',
]).annotate({ identifier: 'SidebarGroupingMode' });
export type SidebarGroupingMode = typeof SidebarGroupingMode.Type;

export const DEFAULT_SIDEBAR_GROUPING: SidebarGroupingMode = 'time';
