import { describe, it, expect } from 'vitest';
import { RecoveryState } from './recovery.js';

describe('RecoveryState', () => {
  it('initial state has depth 0 and empty chain', () => {
    const state = RecoveryState.initial(3);
    expect(state.depth).toBe(0);
    expect(state.maxDepth).toBe(3);
    expect(state.chain.size).toBe(0);
  });

  it('descend increments depth and adds to chain', () => {
    const state = RecoveryState.initial(3).descend('setup-a.yaml');
    expect(state.depth).toBe(1);
    expect(state.chain.has('setup-a.yaml')).toBe(true);
  });

  it('isAtLimit returns true when depth equals maxDepth', () => {
    const state = RecoveryState.initial(2)
      .descend('a.yaml')
      .descend('b.yaml');
    expect(state.isAtLimit()).toBe(true);
  });

  it('wouldCycle detects path already in chain', () => {
    const state = RecoveryState.initial(5)
      .descend('a.yaml')
      .descend('b.yaml');
    expect(state.wouldCycle('a.yaml')).toBe(true);
    expect(state.wouldCycle('c.yaml')).toBe(false);
  });

  it('descend does not mutate original', () => {
    const original = RecoveryState.initial(3);
    const descended = original.descend('a.yaml');
    expect(original.depth).toBe(0);
    expect(original.chain.size).toBe(0);
    expect(descended.depth).toBe(1);
  });

  it('isAtLimit returns false when below maxDepth', () => {
    const state = RecoveryState.initial(5).descend('a.yaml');
    expect(state.isAtLimit()).toBe(false);
  });
});
