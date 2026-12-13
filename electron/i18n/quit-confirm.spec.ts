import { describe, expect, it } from 'vitest';
import { quitConfirm } from './quit-confirm';

describe('quitConfirm', () => {
  it('asks nothing when no Turn runs, even with Remote devices connected', () => {
    expect(quitConfirm('en', { working: 0, viewers: 0 })).toBeNull();
    expect(quitConfirm('es', { working: 0, viewers: 2 })).toBeNull();
  });
});
