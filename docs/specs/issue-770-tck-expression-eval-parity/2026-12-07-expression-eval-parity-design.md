# TCK Expression Evaluation Outcome Parity

**Issue:** casehubio/casehub-pages#770
**Parent:** casehubio/casehub-pages#669 — Playbook TS port parity
**Date:** 2026-12-07
**Gap:** H2 — expression evaluation outcome parity
**TCK level:** L1 (foundational) + L2 (basic-patterns)

---

## 1. Problem Statement

The TS port uses JavaScript expression evaluation (not MVEL/JQ) for conditions and parameters. TCK conformance requires that given the same inputs, both runtimes produce the same execution outcomes. This was reframed from XL mechanism-parity to M outcome-verification per parent design spec decision D6.

Two bugs prevent outcome parity:

1. `evaluateIfElse` calls `isTruthy(step.condition)` on the raw YAML string without variable resolution. A condition like `if: "${var.flag}"` passes the literal `"${var.flag}"` to `isTruthy()`, which throws instead of resolving the variable and branching.

2. `evaluateMatch` has the same bug in two places: the guard expression (`matchCase.guard`) and the scrutinee (`step.scrutinee`) are both raw YAML strings. `match: "${var.state}"` passes `"${var.state}"` to `matches()`, which always fails to match.

The `WhenDecorator` (decorator-chain.ts:49) and `LoopDecorator` (decorator-chain.ts:171) already resolve correctly via `context.resolver.resolveString()`. The structural evaluator is inconsistent with the decorator chain.

---

## 2. Design

### 2.1 Evaluator Fix

Add resolution calls at three points in `structural-evaluator.ts`:

**evaluateIfElse (line 199):**
```typescript
// Before:
const branch = isTruthy(step.condition) ? step.thenSteps : step.elseSteps;

// After:
const resolved = context.resolver.resolveString(step.condition, 'if-condition');
const branch = isTruthy(resolved) ? step.thenSteps : step.elseSteps;
```

**evaluateMatch scrutinee (line 210):**
```typescript
// Before:
if (matches(matchCase.pattern, step.scrutinee)) {

// After — resolve() not resolveString(), preserves type for pattern matching:
const resolvedScrutinee = context.resolver.resolve(step.scrutinee);
// ...
if (matches(matchCase.pattern, resolvedScrutinee)) {
```

The scrutinee uses `resolve()` instead of `resolveString()` because `matches(pattern, scrutinee)` accepts `unknown` and must preserve the original type. `resolveString()` would stringify objects, breaking structural pattern matching. `resolve()` returns the raw object when the entire string is a single `${...}` expression (via `resolveObjectValue` in variable-resolver.ts).

**evaluateMatch guard (line 211):**
```typescript
// Before:
if (matchCase.guard !== null && !isTruthy(matchCase.guard)) continue;

// After:
if (matchCase.guard !== null) {
  const resolvedGuard = context.resolver.resolveString(matchCase.guard, 'match-guard');
  if (!isTruthy(resolvedGuard)) continue;
}
```

### 2.2 Unit Tests

Add tests in `structural-evaluator.test.ts` for:

- `evaluateIfElse` with variable-reference condition (`condition: '${var.flag}'`)
- `evaluateIfElse` with resolved truthy and falsy values
- `evaluateMatch` with variable-reference scrutinee
- `evaluateMatch` with variable-reference guard

Existing tests only cover literal conditions (`condition: 'true'`, `condition: 'false'`).

### 2.3 TCK Fixtures

Five fixture files covering all expression evaluation surfaces. Two surfaces require the evaluator fix (if-else, match); three are regression tests for already-working paths (when/guard, loop-until, variable interpolation).

#### L1 — Foundational

**`if-else-conditions.test.yaml`** — Variable-driven if-else branching:
- Resolves `${var.flag}` to `"true"` → takes then branch
- Resolves `${var.flag}` to `"false"` → takes else branch
- Resolves with default value `${var.missing:-true}`
- Nested if-else with different variables
- Truthy/falsy edge cases: `"yes"`, `"no"`, `"1"`, `"0"`, `"on"`, `"off"`

**`match-expression.test.yaml`** — Variable-driven match dispatch:
- Resolves `${var.state}` as scrutinee, matches against literal patterns
- Guard expression with variable (`guard: "${var.allowed}"`)
- Default case reached when no pattern matches
- Variable scrutinee with multiple case branches

**`variable-interpolation-params.test.yaml`** — Variable embedding in step parameters (regression):
- Embedded interpolation: `log: "Hello ${var.name}"`
- Nested object access: `${var.user.name}`
- Multiple interpolations in one string
- Default value fallback: `${var.missing:-default}`

#### L2 — Basic Patterns

**`when-guard-expression.test.yaml`** — Decorator guard with variable conditions (regression):
- `when: "${var.enabled}"` resolves to `"true"` → step executes
- `when: "${var.enabled}"` resolves to `"false"` → step skipped
- Guard on `if` decorator key (same WhenDecorator): `if: "${var.flag}"`

**`loop-until-expression.test.yaml`** — Loop termination via variable conditions (regression):
- `loop: { count: 3, until: "${var.done}" }` with done=`"true"` → exits first iteration
- Loop count with no until condition → executes all iterations

### 2.4 TCK Runner Considerations

The existing `tck-execution.test.ts` runner handles these fixtures without structural changes:

- `Walker.resolve()` already resolves structural steps (if-else, match) into typed `ResolvedStep` objects
- `StructuralEvaluator.evaluate()` dispatches structural steps via the `dispatch()` method
- The `Context` already carries a `VariableResolver`
- After the evaluator fix (§2.1), conditions and scrutinees are resolved at evaluation time

The runner may need minor adjustments to pass test-level `vars` into the resolver correctly, but no architectural changes.

---

## 3. Known Limitations

**isTruthy value set:** The TS port's `isTruthy()` only handles boolean strings (`true/false/yes/no/on/off/y/n/1/0`). Platform's MVEL evaluates arbitrary expressions and treats non-zero numbers as truthy. After this fix, a condition like `if: "${var.count}"` where count resolves to `"5"` will throw on the TS port but succeed on platform. TCK fixtures use only boolean-string values to stay within the M-scope (outcome-verification, not mechanism-parity).

**Expression-based conditions:** Conditions like `if: "count > 0"` (no `${...}` syntax) are not variable references and pass through `resolveString()` unchanged. `isTruthy("count > 0")` throws. Supporting these requires integrating the expression engine with the condition evaluation path — a future enhancement beyond the M-scope reframe.

---

## 4. Deliverables

| Deliverable | Location |
|------------|----------|
| Evaluator fix | `packages/yaml-core/src/step/structural-evaluator.ts` |
| Unit tests | `packages/yaml-core/src/step/structural-evaluator.test.ts` |
| L1 fixture: if-else-conditions | `packages/yaml-core/src/test/tck/level-1-foundational/if-else-conditions.test.yaml` |
| L1 fixture: match-expression | `packages/yaml-core/src/test/tck/level-1-foundational/match-expression.test.yaml` |
| L1 fixture: variable-interpolation-params | `packages/yaml-core/src/test/tck/level-1-foundational/variable-interpolation-params.test.yaml` |
| L2 fixture: when-guard-expression | `packages/yaml-core/src/test/tck/level-2-basic-patterns/when-guard-expression.test.yaml` |
| L2 fixture: loop-until-expression | `packages/yaml-core/src/test/tck/level-2-basic-patterns/loop-until-expression.test.yaml` |
| Conformance update | `docs/conformance.md` — update H2 status |

---

## References

- `packages/yaml-core/src/step/structural-evaluator.ts:198-221` — evaluateIfElse and evaluateMatch (the bug)
- `packages/yaml-core/src/step/decorator-chain.ts:43-55` — WhenDecorator (the correct pattern)
- `packages/yaml-core/src/step/decorator-chain.ts:144-177` — LoopDecorator (the correct pattern)
- `packages/yaml-core/src/step/walker.ts:514-554` — Walker constructs raw conditions/scrutinees
- `packages/yaml-core/src/variable-resolver.ts:103-116` — resolveObjectValue preserves type
- `packages/yaml-core/src/truthiness.ts` — isTruthy limited value set
- `packages/yaml-core/src/test/tck/tck-execution.test.ts` — TCK runner
- `docs/specs/issue-669-playbook-ts-port-parity/2026-12-06-playbook-tck-design.md` — parent TCK design (D6, D10)
- `docs/conformance.md` — conformance declaration
- casehubio/casehub-pages#770 — this issue
- casehubio/casehub-pages#669 — parent issue
