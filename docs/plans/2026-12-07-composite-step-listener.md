# StepExecutionListener + CompositeStepExecutionListener Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use
> subagent-driven-development (recommended) or executing-plans to
> implement this plan task-by-task. Each task follows TDD
> (test-driven-development) and uses ide-tooling for structural
> editing. Steps use checkbox (`- [ ]`) syntax for tracking.

**Focal issue:** #775 — TCK CompositeStepExecutionListener parity (N5)
**Issue group:** #775

**Goal:** Port the Java `StepExecutionListener` interface and `CompositeStepExecutionListener` to TypeScript, wire into `StructuralEvaluator`, and add L1 TCK fixtures.

**Architecture:** Listener is a field on `StructuralEvaluator` (mirrors Java). `CompositeStepExecutionListener` wraps N listeners with failure isolation. TCK fixtures exercise multi-listener composition via the existing test runner infrastructure.

**Tech Stack:** TypeScript, Vitest

## Global Constraints

- Follow existing `yaml-core` patterns for interfaces and exports
- Listener methods are synchronous (observe, don't delay)
- `onBackgroundFailure` is optional on the interface (Java uses default no-op)
- Empty composite is a safe no-op

---

## Batch 1: StepExecutionListener interface and CompositeStepExecutionListener

### Task 1: StepExecutionListener interface and CompositeStepExecutionListener class

**Files:**
- Create: `packages/yaml-core/src/step/step-execution-listener.ts`
- Test: `packages/yaml-core/src/step/step-execution-listener.test.ts`
- Modify: `packages/yaml-core/src/step/index.ts` (add re-exports)

**Interfaces:**
- Consumes: `ResolvedStep`, `Result` from `./walker.js`
- Produces: `StepExecutionListener` interface, `CompositeStepExecutionListener` class — used by Task 2 (StructuralEvaluator integration) and Task 3 (TCK fixtures)

- [ ] **Step 1: Write failing test — delegates beforeStep to all listeners in order**

Create `packages/yaml-core/src/step/step-execution-listener.test.ts`:

```typescript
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
    entry: { qualifiedName: name, definition: { name, inputs: {}, outputs: {} }, action: { async execute() { return stepSuccess({}); } } },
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
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/yaml-core/src/step/step-execution-listener.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Write minimal implementation — interface + CompositeStepExecutionListener**

Create `packages/yaml-core/src/step/step-execution-listener.ts`:

```typescript
import type { ResolvedStep, Result } from './walker.js';

export interface StepExecutionListener {
  beforeStep(step: ResolvedStep): void;
  afterStep(step: ResolvedStep, result: Result, detail: Record<string, unknown>): void;
  onBackgroundFailure?(stepName: string, result: Result): void;
}

export class CompositeStepExecutionListener implements StepExecutionListener {
  private readonly listeners: readonly StepExecutionListener[];

  constructor(...listeners: StepExecutionListener[]) {
    this.listeners = Object.freeze([...listeners]);
  }

  beforeStep(step: ResolvedStep): void {
    for (const listener of this.listeners) {
      try {
        listener.beforeStep(step);
      } catch (e) {
        console.warn('StepExecutionListener.beforeStep failed:', e instanceof Error ? e.message : String(e));
      }
    }
  }

  afterStep(step: ResolvedStep, result: Result, detail: Record<string, unknown>): void {
    for (const listener of this.listeners) {
      try {
        listener.afterStep(step, result, detail);
      } catch (e) {
        console.warn('StepExecutionListener.afterStep failed:', e instanceof Error ? e.message : String(e));
      }
    }
  }

  onBackgroundFailure(stepName: string, result: Result): void {
    for (const listener of this.listeners) {
      try {
        listener.onBackgroundFailure?.(stepName, result);
      } catch (e) {
        console.warn('StepExecutionListener.onBackgroundFailure failed:', e instanceof Error ? e.message : String(e));
      }
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/yaml-core/src/step/step-execution-listener.test.ts`
Expected: PASS

- [ ] **Step 5: Add remaining tests — afterStep, onBackgroundFailure, empty, isolation**

Append to the `describe` block in `step-execution-listener.test.ts`:

```typescript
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
```

- [ ] **Step 6: Run all tests to verify they pass**

Run: `npx vitest run packages/yaml-core/src/step/step-execution-listener.test.ts`
Expected: 6 tests PASS

- [ ] **Step 7: Add re-exports to index.ts**

Add to `packages/yaml-core/src/step/index.ts` after the `StructuralEvaluator` export (line 48):

```typescript
export type { StepExecutionListener } from './step-execution-listener.js';
export { CompositeStepExecutionListener } from './step-execution-listener.js';
```

- [ ] **Step 8: Commit**

```bash
git add packages/yaml-core/src/step/step-execution-listener.ts packages/yaml-core/src/step/step-execution-listener.test.ts packages/yaml-core/src/step/index.ts
git commit -m "feat(#775): add StepExecutionListener interface and CompositeStepExecutionListener"
```

---

## Batch 2: StructuralEvaluator integration and TCK fixtures

### Task 2: Wire listener into StructuralEvaluator

**Files:**
- Modify: `packages/yaml-core/src/step/structural-evaluator.ts:23-49` (constructor + evaluate method)

**Interfaces:**
- Consumes: `StepExecutionListener` from `./step-execution-listener.js` (Task 1)
- Produces: `StructuralEvaluator` constructor now accepts optional `listener` parameter — used by Task 3 (TCK fixtures)

- [ ] **Step 1: Write failing test — evaluator calls listener beforeStep and afterStep**

Add a new `describe` block at the end of `packages/yaml-core/src/step/structural-evaluator.test.ts`:

```typescript
import type { StepExecutionListener } from './step-execution-listener.js';

describe('StepExecutionListener integration', () => {
  it('calls listener beforeStep and afterStep around dispatch', async () => {
    const calls: string[] = [];
    const listener: StepExecutionListener = {
      beforeStep(step) { calls.push(`before:${step.name}`); },
      afterStep(step, result) { calls.push(`after:${step.name}:${result.kind}`); },
    };
    const evaluator = new StructuralEvaluator([], listener);
    const step: PluginStep = {
      kind: 'plugin',
      name: 'test-step',
      params: {},
      decorators: {},
      entry: {
        qualifiedName: 'test',
        definition: { name: 'test', inputs: {}, outputs: {} },
        action: { async execute() { return stepSuccess({ done: true }); } },
      },
      annotations: [],
    };
    const ctx: Context = {
      params: {},
      services: new MapServiceRegistry(),
      scope: new DefaultScenarioScope(),
      stepName: 'test-step',
      resolver: new VariableResolver({}, new Set()),
    };
    await evaluator.evaluate(step, ctx);
    expect(calls).toEqual(['before:test-step', 'after:test-step:success']);
  });

  it('works without listener (backward compatible)', async () => {
    const evaluator = new StructuralEvaluator();
    const step: PluginStep = {
      kind: 'plugin',
      name: 'compat-test',
      params: {},
      decorators: {},
      entry: {
        qualifiedName: 'test',
        definition: { name: 'test', inputs: {}, outputs: {} },
        action: { async execute() { return stepSuccess({ ok: true }); } },
      },
      annotations: [],
    };
    const ctx: Context = {
      params: {},
      services: new MapServiceRegistry(),
      scope: new DefaultScenarioScope(),
      stepName: 'compat-test',
      resolver: new VariableResolver({}, new Set()),
    };
    const result = await evaluator.evaluate(step, ctx);
    expect(result.kind).toBe('success');
  });
});
```

Note: the test file already imports `PluginStep`, `Context`, `MapServiceRegistry`, `stepSuccess`. Add imports for `DefaultScenarioScope` from `../orchestration/scenario-scope.js`, `VariableResolver` from `../variable-resolver.js`, and `StepExecutionListener` from `./step-execution-listener.js` at the top of the file.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/yaml-core/src/step/structural-evaluator.test.ts -t "StepExecutionListener integration"`
Expected: FAIL — `StructuralEvaluator` constructor doesn't accept second argument

- [ ] **Step 3: Modify StructuralEvaluator — add listener field and calls**

In `packages/yaml-core/src/step/structural-evaluator.ts`:

Add import at the top:
```typescript
import type { StepExecutionListener } from './step-execution-listener.js';
```

Modify the class:
- Add field: `private readonly listener?: StepExecutionListener;`
- Modify constructor to accept second parameter: `constructor(invokeHandlers: InvokeHandler[] = [], listener?: StepExecutionListener)`
- Store: `this.listener = listener;`
- In `evaluate()`, add `this.listener?.beforeStep(step);` before the `dispatch()` call (before line 38 `const result = await this.dispatch(processedStep, context);`)
- In `evaluate()`, add `this.listener?.afterStep(step, result, {});` after the dispatch call, before the result-store recording (before line 39 `if (step.name && result.kind === 'success')`)

The modified `evaluate` method:

```typescript
async evaluate(step: ResolvedStep, context: Context): Promise<Result> {
  let processedStep = step;
  if (step.annotations?.length > 0 && 'params' in step) {
    const anns = step.annotations as Annotation[];
    if (anns.some(a => a.name === 'Inject')) {
      const augmented = InjectionResolver.resolve(anns, (step as { params: Record<string, unknown> }).params, context.services);
      processedStep = { ...step, params: augmented } as ResolvedStep;
    }
  }
  this.listener?.beforeStep(step);
  const result = await this.dispatch(processedStep, context);
  this.listener?.afterStep(step, result, {});
  if (step.name && result.kind === 'success') {
    context.scope.resultStore().recordSuccess(step.name, result.output);
  } else if (step.name && result.kind === 'failure') {
    context.scope.resultStore().recordFailure(step.name, {
      message: result.message,
      exceptionClass: 'StepFailure',
      stackTrace: '',
    });
  }
  return result;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/yaml-core/src/step/structural-evaluator.test.ts -t "StepExecutionListener integration"`
Expected: 2 tests PASS

- [ ] **Step 5: Run full structural-evaluator test suite for regression**

Run: `npx vitest run packages/yaml-core/src/step/structural-evaluator.test.ts`
Expected: all existing tests PASS (constructor change is backward-compatible)

- [ ] **Step 6: Commit**

```bash
git add packages/yaml-core/src/step/structural-evaluator.ts packages/yaml-core/src/step/structural-evaluator.test.ts
git commit -m "feat(#775): wire StepExecutionListener into StructuralEvaluator"
```

### Task 3: TCK fixtures and test runner wiring for composite listener

**Files:**
- Create: `packages/yaml-core/src/test/tck/level-1-foundational/composite-listener.test.yaml`
- Modify: `packages/yaml-core/src/test/tck/tck-execution.test.ts` (listener wiring)

**Interfaces:**
- Consumes: `StepExecutionListener` from Task 1, `StructuralEvaluator` with listener param from Task 2

- [ ] **Step 1: Create L1 TCK fixture**

Create `packages/yaml-core/src/test/tck/level-1-foundational/composite-listener.test.yaml`:

```yaml
name: "L1 — composite step execution listener"
tests:
  - name: "single listener receives before/after for each step"
    listener:
      count: 1
    steps:
      - log: "first"
        capture: a
      - log: "second"
        capture: b
      - assertThat: "${a.message}"
        equals: "first"
    expectListenerCalls:
      - "l0:before:log"
      - "l0:after:log:success"
      - "l0:before:log"
      - "l0:after:log:success"
      - "l0:before:assertThat"
      - "l0:after:assertThat:success"

  - name: "multiple listeners called in registration order"
    listener:
      count: 2
    steps:
      - log: "hello"
    expectListenerCalls:
      - "l0:before:log"
      - "l1:before:log"
      - "l0:after:log:success"
      - "l1:after:log:success"

  - name: "listener failure does not prevent step execution"
    listener:
      count: 2
      throwAt: 0
    steps:
      - log: "still works"
        capture: out
      - assertThat: "${out.message}"
        equals: "still works"
    expectListenerCalls:
      - "l1:before:log"
      - "l1:after:log:success"
      - "l1:before:assertThat"
      - "l1:after:assertThat:success"
```

- [ ] **Step 2: Write test runner wiring for listener fixtures**

In `packages/yaml-core/src/test/tck/tck-execution.test.ts`, add:

A recording listener factory:
```typescript
import type { StepExecutionListener } from '../../step/step-execution-listener.js';
import { CompositeStepExecutionListener } from '../../step/step-execution-listener.js';

class RecordingListener implements StepExecutionListener {
  readonly calls: string[] = [];
  constructor(private readonly prefix: string) {}

  beforeStep(step: ResolvedStep): void {
    const actionName = step.kind === 'plugin' ? step.entry.qualifiedName : step.kind;
    this.calls.push(`${this.prefix}:before:${actionName}`);
  }

  afterStep(step: ResolvedStep, result: Result): void {
    const actionName = step.kind === 'plugin' ? step.entry.qualifiedName : step.kind;
    this.calls.push(`${this.prefix}:after:${actionName}:${result.kind}`);
  }
}

class ThrowingListener implements StepExecutionListener {
  beforeStep(): void { throw new Error('listener boom'); }
  afterStep(): void { throw new Error('listener boom'); }
}
```

A `resolveListeners` function:
```typescript
function resolveListeners(config?: { count?: number; throwAt?: number }):
  { listener: StepExecutionListener | undefined; recorders: RecordingListener[] } {
  if (!config || !config.count) return { listener: undefined, recorders: [] };

  const recorders: RecordingListener[] = [];
  const all: StepExecutionListener[] = [];

  for (let i = 0; i < config.count; i++) {
    if (config.throwAt === i) {
      all.push(new ThrowingListener());
    } else {
      const rec = new RecordingListener(`l${i}`);
      recorders.push(rec);
      all.push(rec);
    }
  }

  return {
    listener: all.length === 1 ? all[0]! : new CompositeStepExecutionListener(...all),
    recorders,
  };
}
```

An updated `runTckTest` that accepts an optional listener:
```typescript
async function runTckTest(
  steps: Record<string, unknown>[],
  vars: Record<string, unknown> = {},
  waitProvider?: WaitProvider,
  listener?: StepExecutionListener,
): Promise<Result> {
  const catalog = new TckCatalog();
  const resolved = Walker.resolve(steps, catalog);
  const evaluator = new StructuralEvaluator([], listener);
  // ... rest unchanged
}
```

Update the fixture runner loop in `describe('TCK execution', ...)` to handle `listener` and `expectListenerCalls`:
```typescript
for (const test of doc.tests ?? []) {
  it(test.name, async () => {
    const { listener, recorders } = resolveListeners(test.listener);
    const handlers = resolveHandlers(test.recovery);
    if (handlers.length > 0) {
      // ... existing recovery path (unchanged)
    } else {
      const waitProv = resolveWaitProvider(test);
      const result = await runTckTest(test.steps, test.vars ?? doc.vars ?? {}, waitProv, listener);
      if (test.expectFailure) {
        expect(result.kind).toBe('failure');
      } else {
        expect(result.kind).toBe('success');
      }
    }

    if (test.expectListenerCalls) {
      const allCalls = recorders.flatMap(r => r.calls);
      // Interleave: for N recorders, calls arrive before0, before1, ..., after0, after1, ...
      // The fixture's expectListenerCalls is the exact expected sequence
      // But calls are recorded per-recorder. Reconstruct interleaved order:
      // For composite, beforeStep iterates l0 then l1; afterStep iterates l0 then l1.
      // So for each step: [l0:before, l1:before, l0:after, l1:after]
      // The recorders record their own calls in order. We need step-interleaved order.
      // Simplest: collect from composite order by tracking call index.
      expect(allCalls).toEqual(test.expectListenerCalls);
    }
  });
}
```

Wait — the interleaving approach above won't work because each `RecordingListener` records its own calls independently. For multi-listener cases, we need a shared call log. Let me revise:

Replace separate `RecordingListener` instances with a shared log:

```typescript
function resolveListeners(config?: { count?: number; throwAt?: number }):
  { listener: StepExecutionListener | undefined; calls: string[] } {
  if (!config || !config.count) return { listener: undefined, calls: [] };

  const calls: string[] = [];
  const all: StepExecutionListener[] = [];

  for (let i = 0; i < config.count; i++) {
    if (config.throwAt === i) {
      all.push(new ThrowingListener());
    } else {
      const prefix = `l${i}`;
      all.push({
        beforeStep(step: ResolvedStep) {
          const actionName = step.kind === 'plugin'
            ? (step as PluginStep).entry.qualifiedName : step.kind;
          calls.push(`${prefix}:before:${actionName}`);
        },
        afterStep(step: ResolvedStep, result: Result) {
          const actionName = step.kind === 'plugin'
            ? (step as PluginStep).entry.qualifiedName : step.kind;
          calls.push(`${prefix}:after:${actionName}:${result.kind}`);
        },
      });
    }
  }

  return {
    listener: all.length === 1 ? all[0]! : new CompositeStepExecutionListener(...all),
    calls,
  };
}
```

Then the assertion is simply:
```typescript
if (test.expectListenerCalls) {
  expect(calls).toEqual(test.expectListenerCalls);
}
```

- [ ] **Step 3: Run the TCK fixture tests**

Run: `npx vitest run packages/yaml-core/src/test/tck/tck-execution.test.ts`
Expected: all tests PASS, including the 3 new composite-listener tests

- [ ] **Step 4: Run full yaml-core test suite for regression**

Run: `npx vitest run packages/yaml-core/`
Expected: all tests PASS

- [ ] **Step 5: Commit**

```bash
git add packages/yaml-core/src/test/tck/level-1-foundational/composite-listener.test.yaml packages/yaml-core/src/test/tck/tck-execution.test.ts
git commit -m "feat(#775): add L1 TCK fixtures for CompositeStepExecutionListener"
```

---

## References

- [2026-12-07-composite-step-listener-design.md] — design spec this plan implements
- [packages/yaml-core/src/step/structural-evaluator.ts:23-49] — StructuralEvaluator class and evaluate method
- [packages/yaml-core/src/step/walker.ts:22-55] — Result type, ServiceRegistry, MapServiceRegistry
- [packages/yaml-core/src/step/index.ts] — package re-exports
- [packages/yaml-core/src/test/tck/tck-execution.test.ts] — TCK test runner
- [packages/yaml-core/src/test/tck/level-1-foundational/linear-execution.test.yaml] — existing L1 fixture format
- Java `StepExecutionListener.java` — interface contract (3 methods)
- Java `CompositeStepExecutionListener.java` — composition pattern (try/catch isolation)
- Java `CompositeStepExecutionListenerTest.java` — 5 unit tests
- [GitHub #775] — focal issue
