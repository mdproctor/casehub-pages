# TCK FailureRecoveryHandler SPI Parity (N1)

**Issue:** casehubio/casehub-pages#771
**Parent:** casehubio/casehub-pages#669
**Date:** 2026-12-07
**TCK level:** L2 (Basic Patterns)
**Effort:** M

---

## 1. Problem Statement

The Java runtime (`PlaybookRunnerCore`) supports a failure recovery SPI: when a step fails, registered `FailureRecoveryHandler` instances can diagnose the failure and prescribe a recovery action (run a sub-playbook, mark as resolved, declare unrecoverable, or prompt the user). Recovery produces a `RECOVERED` trace outcome instead of `FAILED`.

The TS port has zero recovery infrastructure. This gap means:
- No `FailureRecoveryHandler` interface or implementations
- No `RecoveryState` for depth/cycle tracking
- No `RECOVERED` outcome in the step outcome model
- No TCK fixtures verifying recovery behaviour

---

## 2. Scope

### In scope
- TS runtime types: `FailureRecoveryHandler`, `RecoveryAction` (all 4 variants), `RecoveryState`, `RecoveryContext`, `RecoveryOutcome`
- TCK runner extension: recovery loop wrapper around `StructuralEvaluator.evaluate()`
- L2 YAML fixtures for declarative recovery scenarios
- Integration tests (`.test.ts`) for complex interaction scenarios
- Conformance declaration update

### Out of scope
- Production `PlaybookRunner` class (future work)
- `UserInputProvider` SPI wiring (N2/#772 — `PromptUser` type exists but always fails without provider)
- `UnmetRequirementHandler` TS implementation (domain-specific, not needed for TCK)
- Changes to `StructuralEvaluator` itself

---

## 3. Design

### 3.1 Runtime Types (`packages/yaml-core/src/step/recovery.ts`)

Port the Java SPI types as idiomatic TS equivalents.

#### RecoveryAction (discriminated union)

```typescript
export type RecoveryAction =
  | { kind: 'run-playbook'; playbookPath: string; vars: Record<string, unknown> }
  | { kind: 'resolved'; explanation: string }
  | { kind: 'unrecoverable'; reason: string; enrichedDetail: Record<string, unknown> }
  | { kind: 'prompt-user'; promptText: string; variableName: string;
      capability: string; metadata: Record<string, unknown> };
```

Mirrors Java's sealed `RecoveryAction` interface with 4 record subtypes. TS discriminated unions are the natural equivalent of Java sealed interfaces with record variants.

#### RecoveryContext (readonly interface)

```typescript
export interface RecoveryContext {
  readonly stepIndex: number;
  readonly stepName: string | undefined;
  readonly currentDepth: number;
  readonly maxDepth: number;
  readonly recoveryChain: ReadonlySet<string>;
}
```

#### RecoveryState (class)

```typescript
export class RecoveryState {
  readonly depth: number;
  readonly maxDepth: number;
  readonly chain: ReadonlySet<string>;

  private constructor(depth: number, maxDepth: number, chain: ReadonlySet<string>);

  static initial(maxDepth: number): RecoveryState;
  descend(playbookPath: string): RecoveryState;
  isAtLimit(): boolean;
  wouldCycle(path: string): boolean;
}
```

Immutable value type. `descend()` returns a new instance with incremented depth and expanded chain. Matches Java's `RecoveryState` record semantics exactly.

#### FailureRecoveryHandler (interface)

```typescript
export interface FailureRecoveryHandler {
  canRecover(failure: { message: string; failureCategory?: string; detail?: Record<string, unknown> }): boolean;
  diagnose(failure: { message: string; failureCategory?: string; detail?: Record<string, unknown> },
           context: RecoveryContext): RecoveryAction;
}
```

The failure parameter matches the `failure` case of the existing `Result` type in `walker.ts`, keeping the two modules loosely coupled without a direct import dependency on `Result`.

#### RecoveryOutcome (internal type)

```typescript
export type RecoveryOutcome =
  | { recovered: true; subResult?: { success: boolean; trace?: unknown } | undefined;
      outputVars: Record<string, unknown> }
  | { recovered: false; terminalFailure: { message: string; failureCategory?: string;
      detail?: Record<string, unknown> } };
```

Internal to the recovery loop — not exported from the package API.

### 3.2 TCK Runner Extension

The recovery loop wraps the existing step evaluation in `tck-execution.test.ts`. The current `runTckTest()` function evaluates steps linearly. The extended version adds an optional `handlers` parameter:

```typescript
async function runTckTest(
  steps: Record<string, unknown>[],
  vars: Record<string, unknown> = {},
  handlers: FailureRecoveryHandler[] = [],
): Promise<Result>
```

When handlers are present and a step fails:
1. Check `recoveryState.isAtLimit()` — if at limit, fail
2. Iterate handlers: find one where `canRecover(failure)` returns true
3. Call `diagnose(failure, context)` to get a `RecoveryAction`
4. Execute the action:
   - `run-playbook`: resolve path, check `wouldCycle()`, run sub-steps, re-evaluate original step on success
   - `resolved`: mark step as recovered, continue
   - `unrecoverable`: fail with enriched detail
   - `prompt-user`: fail (no provider in TCK runner)
5. Track outcome as `'recovered'` or `'failure'`

The runner also needs a `runTckTestWithOutcome()` variant that returns structured outcome information (not just the final `Result`) for tests that assert on trace structure.

### 3.3 YAML Fixtures (`level-2-basic-patterns/failure-recovery.test.yaml`)

Declarative test cases using a `config` section:

```yaml
name: "L2 — failure recovery"
config:
  recovery:
    handlers:
      - type: "unmet-requirement"
    actions:
      setup:
        steps:
          - log: "recovery ran"
tests:
  - name: "recovery via setup playbook succeeds"
    steps:
      - require-capability:
          capability: sms
          failUntilCall: 2
        capture: output
      - assertThat: "${output.satisfied}"
        equals: "true"
```

The `config.recovery` section tells the runner to:
- Register an `unmet-requirement` handler (built-in test handler that maps `failureCategory: 'unmet-requirement'` to a `run-playbook` action)
- Define inline sub-playbook steps under `config.recovery.actions` — the runner resolves `setup-playbook` references against these inline definitions (not the filesystem), making fixtures self-contained and portable
- `failUntilCall: N` on a step means the action fails on calls 1..N-1 and succeeds on call N (the runner tracks per-action call counts)

Planned test cases:
1. **recovery-succeeds**: step fails → handler prescribes setup playbook → re-run succeeds
2. **recovery-no-handler**: step fails → no matching handler → stays failed
3. **recovery-unrecoverable**: step fails → handler returns unrecoverable → enriched failure
4. **recovery-depth-limit**: nested recovery hits max depth → fails
5. **recovery-cycle-detection**: recovery playbook refers back → cycle error

### 3.4 Integration Tests (`level-2-basic-patterns/failure-recovery.test.ts`)

Vitest tests for scenarios that need programmatic setup:

1. **recovered step produces RECOVERED outcome**: assert the step outcome entry has `result: 'recovered'` (not `'success'` or `'failure'`)
2. **multi-step with recovery**: one step recovers, next step executes normally — assert both outcomes
3. **recovery with sub-playbook trace**: assert the trace tree structure (RECOVERED node with sub-playbook child)
4. **PromptUser without provider**: handler returns `prompt-user` → fails gracefully with descriptive error
5. **RecoveryState chain tracking**: verify chain grows across nested recoveries and resets correctly
6. **Resolved action**: handler returns `resolved` → step marked RECOVERED without re-run

### 3.5 Outcome Model Extension

The existing `StepOutcomeEntry.result` field supports `'success' | 'failure' | 'skipped'`. Add `'recovered'` to this union:

```typescript
readonly result: 'success' | 'failure' | 'skipped' | 'recovered';
```

This is the TS equivalent of adding `RECOVERED` to Java's `StepOutcome` enum.

### 3.6 Exports

Add to `packages/yaml-core/src/step/index.ts`:
- `FailureRecoveryHandler`, `RecoveryAction`, `RecoveryState`, `RecoveryContext` (public API)
- `RecoveryOutcome` stays internal (not exported)

---

## 4. Implementation Sequence

### Batch 1: Runtime types
- Create `recovery.ts` with all types
- Add `'recovered'` to `StepOutcomeEntry.result` union
- Export from `index.ts`
- Unit tests for `RecoveryState` (initial, descend, isAtLimit, wouldCycle, immutability)

### Batch 2: TCK runner extension
- Add recovery loop to `tck-execution.test.ts` (`runTckTest` with handlers param)
- Add `runTckTestWithOutcome()` for trace assertions
- Built-in test handler for `unmet-requirement` pattern

### Batch 3: YAML fixtures + integration tests
- Write `failure-recovery.test.yaml` with 5 declarative test cases
- Write `failure-recovery.test.ts` with 6 integration tests

### Batch 4: Conformance
- Update `docs/conformance.md`: move N1 from open to closed
- Update TCK test count

---

## 5. Testing Strategy

| Test type | Location | What it verifies |
|-----------|----------|-----------------|
| Unit | `recovery.test.ts` | RecoveryState immutability, depth tracking, cycle detection |
| TCK YAML | `failure-recovery.test.yaml` | Declarative recovery scenarios (portable across runtimes) |
| Integration | `failure-recovery.test.ts` | Trace structure, outcome model, PromptUser fallback, multi-step |

---

## References

- `PlaybookRunnerCore.java:340-510` — Java recovery loop implementation
- `FailureRecoveryHandler.java` — Java SPI interface
- `RecoveryAction.java` — Java sealed interface with 4 variants
- `RecoveryState.java` — Java immutable state tracker
- `RecoveryContext.java` — Java context record
- `RecoveryOutcome.java` — Java internal outcome record
- `UnmetRequirementHandler.java` — Java concrete handler (reference, not ported)
- `PlaybookRecoveryTest.java` — Java integration tests (reference for TS tests)
- `tck-execution.test.ts` — existing TCK runner to extend
- `walker.ts:22-24` — existing `Result` type (failure case matches handler parameter)
- `outcome.ts:10` — existing `StepOutcomeEntry.result` union to extend
- `docs/specs/issue-669-playbook-ts-port-parity/2026-12-06-playbook-tck-design.md:365` — N1 gap definition
- `docs/conformance.md` — conformance declaration to update
