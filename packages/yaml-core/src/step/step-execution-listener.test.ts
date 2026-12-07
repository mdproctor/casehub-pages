import { describe, it, expect } from 'vitest';
import type { StepExecutionListener } from './step-execution-listener.js';
import { CompositeStepExecutionListener } from './step-execution-listener.js';
import type { ResolvedStep, Result } from './walker.js';
import { stepSuccess } from './walker.js';

function makeStep(name: string): ResolvedStep {
  return {
    kind: 'plugin',
    name,
    params: {},
    decorators: {},
    entry: {
      qualifiedName: name,
      definition: { name, inputs: {}, outputs: {} },
      action: { async execute() { return stepSuccess({}); } },
    },
    annotations: [],
  } as unknown as ResolvedStep;
}

describe('CompositeStepExecutionListener', () => {
  it('delegates beforeStep to all listeners in order', () => {
    const calls: string[] = [];
    const l1: StepExecutionListener = {
      beforeStep() { calls.push('l1:before'); },
      afterStep() {},
    };
    const l2: StepExecutionListener = {
      beforeStep() { calls.push('l2:before'); },
      afterStep() {},
    };
    const composite = new CompositeStepExecutionListener(l1, l2);
    composite.beforeStep(makeStep('test'));
    expect(calls).toEqual(['l1:before', 'l2:before']);
  });

  it('delegates afterStep to all listeners in order', () => {
    const calls: string[] = [];
    const result = stepSuccess({ x: 1 });
    const l1: StepExecutionListener = {
      beforeStep() {},
      afterStep() { calls.push('l1:after'); },
    };
    const l2: StepExecutionListener = {
      beforeStep() {},
      afterStep() { calls.push('l2:after'); },
    };
    const composite = new CompositeStepExecutionListener(l1, l2);
    composite.afterStep(makeStep('test'), result, {});
    expect(calls).toEqual(['l1:after', 'l2:after']);
  });

  it('delegates onBackgroundFailure to all listeners', () => {
    const calls: string[] = [];
    const result: Result = { kind: 'failure', message: 'bg fail' };
    const l1: StepExecutionListener = {
      beforeStep() {},
      afterStep() {},
      onBackgroundFailure() { calls.push('l1:bgfail'); },
    };
    const l2: StepExecutionListener = {
      beforeStep() {},
      afterStep() {},
      onBackgroundFailure() { calls.push('l2:bgfail'); },
    };
    const composite = new CompositeStepExecutionListener(l1, l2);
    composite.onBackgroundFailure('step-x', result);
    expect(calls).toEqual(['l1:bgfail', 'l2:bgfail']);
  });

  it('empty composite does nothing', () => {
    const composite = new CompositeStepExecutionListener();
    const step = makeStep('test');
    const result = stepSuccess({});
    composite.beforeStep(step);
    composite.afterStep(step, result, {});
    composite.onBackgroundFailure('test', result);
  });

  it('isolates listener failures', () => {
    const calls: string[] = [];
    const thrower: StepExecutionListener = {
      beforeStep() { throw new Error('boom'); },
      afterStep() { throw new Error('boom'); },
      onBackgroundFailure() { throw new Error('boom'); },
    };
    const recorder: StepExecutionListener = {
      beforeStep() { calls.push('before'); },
      afterStep() { calls.push('after'); },
      onBackgroundFailure() { calls.push('bgfail'); },
    };
    const composite = new CompositeStepExecutionListener(thrower, recorder);
    const step = makeStep('test');
    const result = stepSuccess({});
    composite.beforeStep(step);
    composite.afterStep(step, result, {});
    composite.onBackgroundFailure('test', result);
    expect(calls).toEqual(['before', 'after', 'bgfail']);
  });

  it('skips onBackgroundFailure for listeners that do not define it', () => {
    const calls: string[] = [];
    const minimal: StepExecutionListener = {
      beforeStep() {},
      afterStep() {},
    };
    const full: StepExecutionListener = {
      beforeStep() {},
      afterStep() {},
      onBackgroundFailure() { calls.push('bgfail'); },
    };
    const composite = new CompositeStepExecutionListener(minimal, full);
    composite.onBackgroundFailure('test', stepSuccess({}));
    expect(calls).toEqual(['bgfail']);
  });
});
