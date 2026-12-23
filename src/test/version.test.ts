import { describe, expect, it } from 'vitest';
import { evaluateVersionPoll } from '../lib/version';

describe('evaluateVersionPoll — deploy-version baseline logic', () => {
  it('first observation becomes the baseline without marking stale', () => {
    expect(evaluateVersionPoll(null, 'abc123')).toEqual({ baseline: 'abc123', stale: false });
  });

  it('same SHA as the baseline is not stale', () => {
    expect(evaluateVersionPoll('abc123', 'abc123')).toEqual({ baseline: 'abc123', stale: false });
  });

  it('a different SHA marks the tab stale and keeps the original baseline', () => {
    expect(evaluateVersionPoll('abc123', 'def456')).toEqual({ baseline: 'abc123', stale: true });
  });

  it('missing/empty remote SHA never marks stale and keeps the baseline', () => {
    expect(evaluateVersionPoll('abc123', null)).toEqual({ baseline: 'abc123', stale: false });
    expect(evaluateVersionPoll('abc123', '')).toEqual({ baseline: 'abc123', stale: false });
    expect(evaluateVersionPoll(null, null)).toEqual({ baseline: null, stale: false });
  });
});
