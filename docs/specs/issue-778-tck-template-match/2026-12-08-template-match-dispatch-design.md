# Template Match Dispatch — N9 Parity Design

**Issue:** casehubio/casehub-pages#778
**Parent:** casehubio/casehub-pages#669
**Date:** 2026-12-08
**TCK Level:** L1
**Effort:** L

---

## Context

The Java platform (origin/main) has extended the `match` step with a **template mode** alongside the existing value mode. Template mode allows matching free-text input against regex-compiled patterns registered in named namespaces, dispatching to per-template handler step lists with scoped variable binding.

The TS yaml-core has complete value-mode match support (MatchPattern, Walker parsing, StructuralEvaluator dispatch) but no template mode. Additionally, value-mode match is missing `${match}` context binding — Java pushes a scope allowing `${match}` and `${match.fieldName}` inside case bodies; TS does not.

## What Changes

### 1. Core Types (`yaml-core/src/step/template-registry.ts`)

**VariableConstraint** — discriminated union:
```typescript
type VariableConstraint =
  | { kind: 'string'; required: boolean }
  | { kind: 'enum'; values: Set<string>; required: boolean };
```

**TemplateDefinition**:
```typescript
interface TemplateDefinition {
  name: string;
  patterns: string[];        // at least one
  variables: Record<string, VariableConstraint>;
}
```

**TemplateNamespace**:
```typescript
interface TemplateNamespace {
  name: string;
  templates: Record<string, TemplateDefinition>;
  language: string;          // default 'en'
  version: number;
}
```

**TemplateMatch** — discriminated union:
```typescript
type TemplateMatch =
  | { kind: 'matched'; namespace: string; templateName: string;
      patternIndex: number; fields: Record<string, string>;
      score: number; version: number }
  | { kind: 'near-miss'; namespace: string; input: string;
      suggestedTemplate: string; suggestedFormat: string }
  | { kind: 'unmatched'; input: string };
```

**UnifiedTemplateRegistry** — interface:
```typescript
interface UnifiedTemplateRegistry {
  register(namespace: TemplateNamespace): void;
  deregister(namespaceName: string): void;
  match(input: string): TemplateMatch;
  match(namespaceName: string, input: string): TemplateMatch;
  namespaces(): Set<string>;
}
```

**InMemoryTemplateRegistry** — class implementing the interface. On `register()`, compiles all patterns via `RegexTemplateCompiler`. On `match()`, iterates namespaces/templates/compiled patterns; first regex match with passing constraints wins (score=1.0). Uses a plain Map (no snapshot CAS — TS is single-threaded).

### 2. Regex Template Compiler (`yaml-core/src/step/regex-template-compiler.ts`)

**`RegexTemplateCompiler.compile(pattern: string): CompiledTemplate`**

Converts `${varName}` patterns into `RegExp` with named capture groups. Algorithm (porting Java's `RegexTemplateCompiler`):

1. Parse segments: split on `[...]` for optional segments (non-nested)
2. For each segment, find `${varName}` placeholders
3. Sanitise variable names for JS named groups (`DOT`, `HYPHEN`, `US` replacements)
4. Build regex: literal text becomes `RegExp`-escaped, variables become `(?<groupName>.+?)` (lazy) or `(?<groupName>.+)` (greedy for last variable in last segment)
5. Optional segments become `(?:...)?`

**`CompiledTemplate.extract(input: string, constraints?: Record<string, VariableConstraint>): Record<string, string> | null`**

Runs the compiled regex against input, extracts named groups, validates constraints (required check, enum membership). Returns extracted fields or null.

### 3. Walker Integration (modify `walker.ts`)

**Detection**: When `match:` value is an object containing `namespace`, set structural type to `'match-template'`.

**Parsing** (new block after `"match"` structural type):
- Read `namespace` (string, required)
- Read `input` (expression string, required)
- Read `on` (map of templateName → step list, required, non-empty)
- Read `unmatched` (optional step list)
- Resolve child steps in each handler
- Produce `TemplateMatchSpec`

**TemplateMatchSpec**:
```typescript
interface TemplateMatchSpec {
  namespace: string;
  inputExpression: string;
  handlers: Record<string, ResolvedStep[]>;
  unmatchedHandler: ResolvedStep[];
}
```

**MatchStep** becomes dual-mode:
```typescript
interface MatchStep {
  kind: 'match';
  name: string | null;
  scrutinee: string;              // value mode
  cases: ResolvedMatchCase[];     // value mode
  templateSpec?: TemplateMatchSpec; // template mode
  decorators: Record<string, unknown>;
  annotations: unknown[];
}
```

Add `isTemplateMode()` helper (checks `templateSpec !== undefined`).

### 4. Evaluator Integration (modify `structural-evaluator.ts`)

**Constructor** accepts optional `UnifiedTemplateRegistry`.

**`evaluateMatch`** — template mode check first:
```
if (step.templateSpec) → evaluateTemplateMatch(step.templateSpec, context)
```

**`evaluateTemplateMatch`**:
1. Resolve `inputExpression` → string
2. Call `templateRegistry.match(namespace, input)`
3. If `Matched`: look up handler by `templateName`, push two scopes:
   - `${templateName.fieldName}` → matched fields
   - `${_tmatch.namespace}`, `${_tmatch.template}`, `${_tmatch.score}`, `${_tmatch.version}`
4. If no handler for matched template → fall through to unmatched
5. If `NearMiss` → log, fall through to unmatched
6. If `Unmatched` → execute unmatched handler with `${_tmatch.input}`, `${_tmatch.namespace}`, `${_tmatch.nearMiss}`, `${_tmatch.suggestedFormat}`

**Value-mode fix**: Add `${match}` context binding:
```typescript
const matchCtx = context.withResolver(
  context.resolver.withObjectScope('match', scrutineeValue));
```

### 5. TCK Fixtures

**L1 template-mode fixture** (`level-1-foundational/match-template.test.yaml`):
- Template namespace with two templates (e.g. `greet` with pattern `hello ${name}`, `farewell` with pattern `goodbye ${name}`)
- Tests: matched handler receives extracted fields, unmatched fallback executes, handler not found falls to unmatched

**L1 value-mode match context fixture** (`level-1-foundational/match-context.test.yaml`):
- Tests: `${match}` resolves to scrutinee value inside case body, `${match.fieldName}` drills into map scrutinee

### 6. Exports

Add to `yaml-core/src/step/index.ts`:
- Types: `VariableConstraint`, `TemplateDefinition`, `TemplateNamespace`, `TemplateMatch`, `UnifiedTemplateRegistry`, `TemplateMatchSpec`
- Classes: `InMemoryTemplateRegistry`
- Functions: `RegexTemplateCompiler.compile` (or class export)

## Not In Scope

- NLP matching tier (OpenNLP) — Java-specific extension
- LLM matching tier — Java-specific extension
- JPA persistence — Java-specific extension
- MF2 message format — Java-specific extension
- Versioned matching / history ring buffer — can be added later if needed
- `matchWithTrace` / diagnostics — developer tooling, not runtime parity
- `generate()` / `schema()` — introspection APIs, not runtime parity

## Test Strategy

1. **Unit tests** for `RegexTemplateCompiler`: pattern compilation, variable extraction, optional segments, constraint validation, error cases
2. **Unit tests** for `InMemoryTemplateRegistry`: register/deregister, match in namespace, match across namespaces, unknown namespace error
3. **Walker unit tests**: template-mode detection, parsing validation (missing namespace, missing input, missing on, empty on)
4. **TCK fixtures**: template-mode dispatch, value-mode match context binding
5. **Regression**: all existing TCK tests continue to pass

## References

- Java `UnifiedTemplateRegistry` interface — `template-registry-api` (origin/main)
- Java `RegexTemplateCompiler` — `template-registry-api` (origin/main)
- Java `InMemoryTemplateRegistry` — `template-registry-api` (origin/main)
- Java `TemplateMatchSpec` — `yaml-step-runtime` (origin/main)
- Java Walker diff — template-mode match parsing (origin/main)
- Java `StructuralStepEvaluator.evaluateTemplateMatch` (origin/main)
- TS `VariableResolver.withObjectScope` — `yaml-core/src/variable-resolver.ts:57`
- TS `StructuralEvaluator.evaluateMatch` — `yaml-core/src/step/structural-evaluator.ts:215`
- TS `MatchStep` — `yaml-core/src/step/walker.ts:128-136`
- Parity audit — `docs/specs/2026-11-07-ts-platform-parity-audit.md`
