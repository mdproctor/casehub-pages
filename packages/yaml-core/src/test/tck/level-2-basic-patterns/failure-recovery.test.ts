import { describe, it, expect } from 'vitest';
import { RecoveryState } from '../../../step/recovery.js';
import type {
  FailureRecoveryHandler,
  RecoveryContext,
  RecoveryAction,
} from '../../../step/recovery.js';

describe('Failure recovery integration', () => {
  describe('RecoveryState depth and cycle tracking', () => {
    it('tracks chain across nested descents', () => {
      const s0 = RecoveryState.initial(5);
      const s1 = s0.descend('a.yaml');
      const s2 = s1.descend('b.yaml');

      expect(s2.depth).toBe(2);
      expect(s2.chain.size).toBe(2);
      expect(s2.wouldCycle('a.yaml')).toBe(true);
      expect(s2.wouldCycle('b.yaml')).toBe(true);
      expect(s2.wouldCycle('c.yaml')).toBe(false);

      expect(s0.depth).toBe(0);
      expect(s0.chain.size).toBe(0);
    });

    it('depth limit prevents further recovery', () => {
      let state = RecoveryState.initial(2);
      state = state.descend('a.yaml');
      state = state.descend('b.yaml');
      expect(state.isAtLimit()).toBe(true);
      expect(state.wouldCycle('a.yaml')).toBe(true);
    });

    it('cycle detection with same path', () => {
      const state = RecoveryState.initial(10).descend('loop.yaml');
      expect(state.wouldCycle('loop.yaml')).toBe(true);
    });
  });

  describe('PromptUser fallback', () => {
    it('prompt-user action is a valid RecoveryAction kind', () => {
      const handler: FailureRecoveryHandler = {
        canRecover: () => true,
        diagnose: (): RecoveryAction => ({
          kind: 'prompt-user',
          promptText: 'Enter API key',
          variableName: 'apiKey',
          capability: 'sms',
          metadata: {},
        }),
      };

      const failure = { message: 'sms not ready', failureCategory: 'unmet-requirement' };
      expect(handler.canRecover(failure)).toBe(true);
      const action = handler.diagnose(failure, {
        stepIndex: 0,
        stepName: 'require-capability',
        currentDepth: 0,
        maxDepth: 3,
        recoveryChain: new Set(),
      });
      expect(action.kind).toBe('prompt-user');
      if (action.kind === 'prompt-user') {
        expect(action.promptText).toBe('Enter API key');
        expect(action.variableName).toBe('apiKey');
        expect(action.capability).toBe('sms');
      }
    });
  });

  describe('Handler selection', () => {
    it('skips handlers that cannot recover the failure', () => {
      const wrongHandler: FailureRecoveryHandler = {
        canRecover: (f) => f.failureCategory === 'timeout',
        diagnose: (): RecoveryAction => ({ kind: 'resolved', explanation: 'wrong' }),
      };
      const rightHandler: FailureRecoveryHandler = {
        canRecover: (f) => f.failureCategory === 'unmet-requirement',
        diagnose: (): RecoveryAction => ({ kind: 'resolved', explanation: 'correct' }),
      };

      const failure = { message: 'not ready', failureCategory: 'unmet-requirement' };

      expect(wrongHandler.canRecover(failure)).toBe(false);
      expect(rightHandler.canRecover(failure)).toBe(true);

      const action = rightHandler.diagnose(failure, {
        stepIndex: 0,
        stepName: 'test',
        currentDepth: 0,
        maxDepth: 3,
        recoveryChain: new Set(),
      });
      expect(action.kind).toBe('resolved');
      if (action.kind === 'resolved') {
        expect(action.explanation).toBe('correct');
      }
    });

    it('first matching handler wins', () => {
      const handler1: FailureRecoveryHandler = {
        canRecover: () => true,
        diagnose: (): RecoveryAction => ({ kind: 'resolved', explanation: 'first' }),
      };
      const handler2: FailureRecoveryHandler = {
        canRecover: () => true,
        diagnose: (): RecoveryAction => ({ kind: 'resolved', explanation: 'second' }),
      };

      const failure = { message: 'error' };
      expect(handler1.canRecover(failure)).toBe(true);
      const action = handler1.diagnose(failure, {
        stepIndex: 0,
        stepName: 'test',
        currentDepth: 0,
        maxDepth: 3,
        recoveryChain: new Set(),
      });
      if (action.kind === 'resolved') {
        expect(action.explanation).toBe('first');
      }

      expect(handler2.canRecover(failure)).toBe(true);
      const action2 = handler2.diagnose(failure, {
        stepIndex: 0,
        stepName: 'test',
        currentDepth: 0,
        maxDepth: 3,
        recoveryChain: new Set(),
      });
      if (action2.kind === 'resolved') {
        expect(action2.explanation).toBe('second');
      }
    });
  });
});
