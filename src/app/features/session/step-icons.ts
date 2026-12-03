import {
  phosphorBrain,
  phosphorFileText,
  phosphorGlobe,
  phosphorCircleNotch,
  phosphorArrowsOutCardinal,
  phosphorPencilSimple,
  phosphorMagnifyingGlass,
  phosphorTerminal,
  phosphorTrash,
  phosphorWrench,
} from '@ng-icons/phosphor-icons/regular';
import type { StepKind } from '../../../shared/sessions/sessions.rpc';
import type { TurnActivity } from './thread';

export const stepIconName = (kind: StepKind): string => {
  switch (kind) {
    case 'read':
      return 'phosphorFileText';
    case 'edit':
      return 'phosphorPencilSimple';
    case 'delete':
      return 'phosphorTrash';
    case 'move':
      return 'phosphorArrowsOutCardinal';
    case 'search':
      return 'phosphorMagnifyingGlass';
    case 'execute':
      return 'phosphorTerminal';
    case 'fetch':
      return 'phosphorGlobe';
    case 'other':
      return 'phosphorWrench';
  }
};

export const activityIconName = (activity: TurnActivity): string | null => {
  switch (activity) {
    case 'starting':
      return null;
    case 'thinking':
      return 'phosphorBrain';
    case 'step':
      return null;
    case 'writing':
      return 'phosphorPencilSimple';
  }
};

export const threadIcons = {
  phosphorBrain,
  phosphorFileText,
  phosphorGlobe,
  phosphorCircleNotch,
  phosphorArrowsOutCardinal,
  phosphorPencilSimple,
  phosphorMagnifyingGlass,
  phosphorTerminal,
  phosphorTrash,
  phosphorWrench,
};
