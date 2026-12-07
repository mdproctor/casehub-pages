# Design: StepExecutionListener + CompositeStepExecutionListener

**Issue:** casehubio/casehub-pages#775 — TCK CompositeStepExecutionListener parity (N5)
**TCK Level:** L1
**Effort:** S

## 1. Problem

The Java platform has a `StepExecutionListener` SPI that allows observing step execution (before/after hooks, background failure notification). `CompositeStepExecutionListener` composes multiple listeners with failure isolation. The TS port has no equivalent — this is gap N5 in the TCK parity audit.

## 2. Interface

New file: `packages/yaml-core/src/step/step-execution-listener.ts`

```typescript
import type { ResolvedStep, Result } from './walker.js';

export interface StepExecutionListener {
  beforeStep(step: ResolvedStep): void;
  afterStep(step: ResolvedStep, result: Result, detail: Record<string, unknown>): void;
  onBackgroundFailure?(stepName: string, result: Result): void;
}
```

Mirrors the Java contract. `onBackgroundFailure` is optional (Java uses a default no-op method). All methods are synchronous — listeners observe execution, they do not delay or modify it.

## 3. CompositeStepExecutionListener

Same file. Wraps N listeners, iterates in registration order. Each delegation call is isolated in try/catch — a throwing listener logs a warning and does not prevent other listeners from running.

```typescript
export class CompositeStepExecutionListener implements StepExecutionListener {
  private readonly listeners: readonly StepExecutionListener[];

  constructor(...listeners: StepExecutionListener[]) {
    this.listeners = Object.freeze([...listeners]);
  }

  beforeStep(step: ResolvedStep): void { /* iterate with isolation */ }
  afterStep(step: ResolvedStep, result: Result, detail: Record<string, unknown>): void { /* iterate with isolation */ }
  onBackgroundFailure(stepName: string, result: Result): void { /* iterate with isolation, skip if not defined on listener */ }
}
```

Empty composite (zero listeners) is a safe no-op for all three methods.

## 4. StructuralEvaluator Integration

Modify `packages/yaml-core/src/step/structural-evaluator.ts`:

- Add optional `listener?: StepExecutionListener` field to constructor (second parameter after `invokeHandlers`)
- In `evaluate()`, call `this.listener?.beforeStep(step)` before `this.dispatch()` and `this.listener?.afterStep(step, result, {})` after dispatch
- Listener calls wrap the full evaluate method (after annotation injection, before result store recording) — matching the Java placement in `evaluateInternal()`

No `withListener()` builder needed — the constructor parameter is sufficient for the TS port. Existing callers pass no listener and are unaffected (optional parameter).

## 5. TCK Fixtures

New fixture: `packages/yaml-core/src/test/tck/level-1-foundational/composite-listener.test.yaml`

The fixture format declares a `listener` config section (similar to existing `recovery` config). Tests:

1. **Single listener receives calls** — log two steps, assert listener saw beforeStep/afterStep for each
2. **Multiple listeners in order** — two listeners, assert both called and in registration order
3. **Listener failure isolation** — first listener throws in beforeStep, second still receives the call, step still executes

The TCK test runner (`tck-execution.test.ts`) gains:
- A recording listener class that captures `{event, stepName}` tuples
- A throwing listener class for isolation tests
- A `resolveListeners()` function to build listener config from fixture YAML, following the existing `resolveHandlers()` pattern
- Updated `runTckTest()` / `runTckTestWithRecovery()` to accept an optional listener and pass it to the evaluator

## 6. Unit Tests

New file: `packages/yaml-core/src/step/step-execution-listener.test.ts`

Direct tests for `CompositeStepExecutionListener` (mirroring the 5 Java tests):

1. `delegates beforeStep to all listeners` — 2 listeners, assert order
2. `delegates afterStep to all listeners` — same pattern
3. `delegates onBackgroundFailure to all listeners` — same pattern
4. `empty composite does nothing` — zero listeners, all three methods callable without error
5. `isolates listener failures` — first listener throws, second still receives calls

## 7. Exports

Modify `packages/yaml-core/src/step/index.ts` to re-export `StepExecutionListener` and `CompositeStepExecutionListener`.

## 8. Files

| File | Change |
|------|--------|
| `packages/yaml-core/src/step/step-execution-listener.ts` | **New** — interface + composite |
| `packages/yaml-core/src/step/step-execution-listener.test.ts` | **New** — unit tests |
| `packages/yaml-core/src/step/structural-evaluator.ts` | **Modified** — add listener field + before/after calls |
| `packages/yaml-core/src/test/tck/level-1-foundational/composite-listener.test.yaml` | **New** — L1 fixture |
| `packages/yaml-core/src/test/tck/tck-execution.test.ts` | **Modified** — listener wiring |
| `packages/yaml-core/src/step/index.ts` | **Modified** — re-export |

## References

- Java `StepExecutionListener` — `yaml-step-runtime/.../eval/StepExecutionListener.java`
- Java `CompositeStepExecutionListener` — `yaml-step-runtime/.../eval/CompositeStepExecutionListener.java`
- Java `StructuralStepEvaluator.evaluateInternal()` — listener call sites
- Java `CompositeStepExecutionListenerTest` — 5 unit tests (delegation order, empty, isolation)
- TS `structural-evaluator.ts:29-49` — `evaluate()` method (integration point)
- TS `tck-execution.test.ts` — existing TCK test runner patterns
- Design spec `2026-12-06-playbook-tck-design.md` — gap N5 in §5.2
