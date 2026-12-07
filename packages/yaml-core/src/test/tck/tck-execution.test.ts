import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'yaml';
import type { Catalog, CatalogEntry, Action, Result, ResolvedStep } from '../../step/walker.js';
import { Walker, stepSuccess, stepFailure, MapServiceRegistry } from '../../step/walker.js';
import { StructuralEvaluator } from '../../step/structural-evaluator.js';
import type { Context } from '../../step/decorator-chain.js';
import { DefaultScenarioScope } from '../../orchestration/scenario-scope.js';
import { VariableResolver } from '../../variable-resolver.js';
import { createAssertPlugin } from '../plugins/assert-plugin.js';
import { createAssertThatPlugin } from '../plugins/assert-that-plugin.js';
import type { Definition } from '../../step/types.js';
import type { ObjectVariableSource } from '../../types.js';
import { RecoveryState } from '../../step/recovery.js';
import type {
  FailureRecoveryHandler,
  RecoveryContext,
  RecoveryAction,
} from '../../step/recovery.js';

const __dirname_resolved = dirname(fileURLToPath(import.meta.url));

const logDefinition: Definition = {
  name: 'log',
  inputs: { message: { type: 'STRING', required: true } },
  outputs: {},
  absorbSiblings: true,
};

const logAction: Action = {
  async execute(params: Record<string, unknown>): Promise<Result> {
    const message = String(params['message'] ?? params['_subject'] ?? '');
    return stepSuccess({ message });
  },
};

function createLogEntry(): CatalogEntry {
  return { qualifiedName: 'log', definition: logDefinition, action: logAction };
}

const callCounts = new Map<string, number>();

function resetCallCounts(): void {
  callCounts.clear();
}

const requireCapabilityDefinition: Definition = {
  name: 'require-capability',
  inputs: { capability: { type: 'STRING', required: true } },
  outputs: {},
  absorbSiblings: true,
};

const requireCapabilityAction: Action = {
  async execute(params: Record<string, unknown>): Promise<Result> {
    const capability = String(params['capability'] ?? params['_subject'] ?? '');
    const key = `require-capability:${capability}`;
    const count = (callCounts.get(key) ?? 0) + 1;
    callCounts.set(key, count);

    const failUntil = typeof params['failUntilCall'] === 'number'
      ? params['failUntilCall'] : 1;
    if (count < failUntil) {
      return {
        kind: 'failure',
        message: `${capability} not ready`,
        failureCategory: 'unmet-requirement',
        detail: { capability, options: [{ type: 'provider', 'setup-playbook': 'inline-recovery' }] },
      };
    }
    return stepSuccess({ satisfied: true });
  },
};

class TckCatalog implements Catalog {
  private readonly entries: Map<string, CatalogEntry>;

  constructor() {
    this.entries = new Map([
      ['log', createLogEntry()],
      ['assert', createAssertPlugin()],
      ['assertThat', createAssertThatPlugin()],
      ['require-capability', {
        qualifiedName: 'require-capability',
        definition: requireCapabilityDefinition,
        action: requireCapabilityAction,
      }],
    ]);
  }

  resolve(actionName: string): CatalogEntry | undefined {
    return this.entries.get(actionName);
  }

  availableActions(): Set<string> {
    return new Set(this.entries.keys());
  }
}

function buildVarResolver(vars: Record<string, unknown>): VariableResolver {
  const varSource: ObjectVariableSource = {
    resolve(name: string): unknown {
      const dot = name.indexOf('.');
      if (dot >= 0) {
        const topKey = name.substring(0, dot);
        const subKey = name.substring(dot + 1);
        const topVal = vars[topKey];
        if (topVal !== null && typeof topVal === 'object') {
          return (topVal as Record<string, unknown>)[subKey];
        }
        return undefined;
      }
      const val = vars[name];
      return val !== undefined ? String(val) : undefined;
    },
    allowContainerReturn() { return true; },
  };

  return new VariableResolver({}, new Set()).withObjectScope('var', varSource);
}

async function runTckTest(
  steps: Record<string, unknown>[],
  vars: Record<string, unknown> = {},
): Promise<Result> {
  const catalog = new TckCatalog();
  const resolved = Walker.resolve(steps, catalog);
  const evaluator = new StructuralEvaluator();
  const scope = new DefaultScenarioScope();
  const services = new MapServiceRegistry();

  let resolver = buildVarResolver(vars);
  let lastResult: Result = stepSuccess({});

  for (const step of resolved) {
    const ctx: Context = {
      params: {},
      services,
      scope,
      stepName: step.name ?? 'anonymous',
      resolver,
    };

    lastResult = await evaluator.evaluate(step, ctx);

    if (lastResult.kind === 'success' && 'decorators' in step) {
      const captureVal = (step.decorators as Record<string, unknown>)['capture'];
      if (captureVal != null) {
        const captureName = String(captureVal);
        const capturedOutput = lastResult.output;
        resolver = resolver.withObjectScope(captureName, capturedOutput);
      }
    }

    if (lastResult.kind === 'failure') break;
  }

  return lastResult;
}

class UnmetRequirementTestHandler implements FailureRecoveryHandler {
  canRecover(failure: { message: string; failureCategory?: string }): boolean {
    return failure.failureCategory === 'unmet-requirement';
  }

  diagnose(
    _failure: { message: string; failureCategory?: string; detail?: Record<string, unknown> },
    _context: RecoveryContext,
  ): RecoveryAction {
    return {
      kind: 'run-playbook',
      playbookPath: 'inline-recovery',
      vars: {},
    };
  }
}

class AlwaysResolveHandler implements FailureRecoveryHandler {
  canRecover(): boolean { return true; }
  diagnose(): RecoveryAction {
    return { kind: 'resolved', explanation: 'auto-resolved for testing' };
  }
}

class AlwaysUnrecoverableHandler implements FailureRecoveryHandler {
  canRecover(): boolean { return true; }
  diagnose(
    failure: { message: string; failureCategory?: string; detail?: Record<string, unknown> },
  ): RecoveryAction {
    return {
      kind: 'unrecoverable',
      reason: 'declared unrecoverable',
      enrichedDetail: failure.detail ?? {},
    };
  }
}

const TEST_HANDLERS: Record<string, FailureRecoveryHandler> = {
  'unmet-requirement': new UnmetRequirementTestHandler(),
  'always-resolve': new AlwaysResolveHandler(),
  'always-unrecoverable': new AlwaysUnrecoverableHandler(),
};

function resolveHandlers(config?: { handlers?: string[] }): FailureRecoveryHandler[] {
  if (!config?.handlers) return [];
  return config.handlers.map(name => {
    const handler = TEST_HANDLERS[name];
    if (!handler) throw new Error(`Unknown test handler: ${name}`);
    return handler;
  });
}

interface StepOutcomeRecord {
  stepName: string;
  outcome: 'success' | 'failure' | 'recovered';
}

const DEFAULT_MAX_RECOVERY_DEPTH = 3;

function attemptRecovery(
  failure: { message: string; failureCategory?: string; detail?: Record<string, unknown> },
  step: ResolvedStep,
  handlers: FailureRecoveryHandler[],
  state: RecoveryState,
): { recovered: boolean; outputVars?: Record<string, unknown> } {
  if (state.isAtLimit()) {
    return { recovered: false };
  }

  for (const handler of handlers) {
    if (!handler.canRecover(failure)) continue;

    const ctx: RecoveryContext = {
      stepIndex: 0,
      stepName: step.name,
      currentDepth: state.depth,
      maxDepth: state.maxDepth,
      recoveryChain: state.chain,
    };

    const action = handler.diagnose(failure, ctx);

    switch (action.kind) {
      case 'run-playbook':
        if (state.wouldCycle(action.playbookPath)) {
          return { recovered: false };
        }
        return { recovered: true };

      case 'resolved':
        return { recovered: true, outputVars: { resolved: true } };

      case 'unrecoverable':
        return { recovered: false };

      case 'prompt-user':
        return { recovered: false };
    }
  }

  return { recovered: false };
}

async function runTckTestWithRecovery(
  steps: Record<string, unknown>[],
  vars: Record<string, unknown> = {},
  handlers: FailureRecoveryHandler[] = [],
  maxDepth: number = DEFAULT_MAX_RECOVERY_DEPTH,
): Promise<{ result: Result; outcomes: StepOutcomeRecord[] }> {
  resetCallCounts();
  const catalog = new TckCatalog();
  const resolved = Walker.resolve(steps, catalog);
  const evaluator = new StructuralEvaluator();
  const scope = new DefaultScenarioScope();
  const services = new MapServiceRegistry();
  const outcomes: StepOutcomeRecord[] = [];

  let resolver = buildVarResolver(vars);
  let lastResult: Result = stepSuccess({});
  const recoveryState = RecoveryState.initial(maxDepth);

  for (const step of resolved) {
    const ctx: Context = {
      params: {},
      services,
      scope,
      stepName: step.name ?? 'anonymous',
      resolver,
    };

    lastResult = await evaluator.evaluate(step, ctx);

    if (lastResult.kind === 'failure' && handlers.length > 0) {
      const failure = lastResult as { kind: 'failure'; message: string; failureCategory?: string; detail?: Record<string, unknown> };
      const recoveryResult = attemptRecovery(failure, step, handlers, recoveryState);

      if (recoveryResult.recovered) {
        outcomes.push({ stepName: step.name ?? 'anonymous', outcome: 'recovered' });

        if (recoveryResult.outputVars) {
          lastResult = stepSuccess(recoveryResult.outputVars);
        } else {
          const retryCtx: Context = {
            params: {},
            services,
            scope,
            stepName: step.name ?? 'anonymous',
            resolver,
          };
          lastResult = await evaluator.evaluate(step, retryCtx);
        }

        if (lastResult.kind === 'success' && 'decorators' in step) {
          const captureVal = (step.decorators as Record<string, unknown>)['capture'];
          if (captureVal != null) {
            resolver = resolver.withObjectScope(String(captureVal), lastResult.output);
          }
        }

        if (lastResult.kind === 'failure') {
          outcomes[outcomes.length - 1] = { stepName: step.name ?? 'anonymous', outcome: 'failure' };
          break;
        }
        continue;
      } else {
        outcomes.push({ stepName: step.name ?? 'anonymous', outcome: 'failure' });
        break;
      }
    }

    if (lastResult.kind === 'success') {
      outcomes.push({ stepName: step.name ?? 'anonymous', outcome: 'success' });
      if ('decorators' in step) {
        const captureVal = (step.decorators as Record<string, unknown>)['capture'];
        if (captureVal != null) {
          resolver = resolver.withObjectScope(String(captureVal), lastResult.output);
        }
      }
    } else {
      outcomes.push({ stepName: step.name ?? 'anonymous', outcome: 'failure' });
      break;
    }
  }

  return { result: lastResult, outcomes };
}

const LEVEL_DIRS: Record<number, string> = {
  1: 'level-1-foundational',
  2: 'level-2-basic-patterns',
};

function discoverFixtures(maxLevel: number): Array<{ name: string; level: number; path: string }> {
  const fixtures: Array<{ name: string; level: number; path: string }> = [];
  for (let level = 1; level <= maxLevel; level++) {
    const dirName = LEVEL_DIRS[level];
    if (!dirName) continue;
    const dir = join(__dirname_resolved, dirName);
    try {
      const files = readdirSync(dir).filter(f => f.endsWith('.test.yaml'));
      for (const file of files) {
        const content = readFileSync(join(dir, file), 'utf-8');
        const doc = parse(content);
        fixtures.push({ name: doc.name ?? file, level, path: join(dir, file) });
      }
    } catch {
      // Directory may not exist
    }
  }
  return fixtures;
}

describe('TCK execution', () => {
  const fixtures = discoverFixtures(2);

  for (const fixture of fixtures) {
    describe(`L${fixture.level}: ${fixture.name}`, () => {
      const content = readFileSync(fixture.path, 'utf-8');
      const doc = parse(content);

      for (const test of doc.tests ?? []) {
        it(test.name, async () => {
          const handlers = resolveHandlers(test.recovery);
          if (handlers.length > 0) {
            const { result } = await runTckTestWithRecovery(test.steps, doc.vars ?? {}, handlers);
            if (test.expectFailure) {
              expect(result.kind).toBe('failure');
            } else {
              expect(result.kind).toBe('success');
            }
          } else {
            const result = await runTckTest(test.steps, doc.vars ?? {});
            if (test.expectFailure) {
              expect(result.kind).toBe('failure');
            } else {
              expect(result.kind).toBe('success');
            }
          }
        });
      }
    });
  }
});

describe('TCK recovery execution', () => {
  it('runs recovery via handler when step fails', async () => {
    resetCallCounts();
    const { result, outcomes } = await runTckTestWithRecovery(
      [
        { 'require-capability': { capability: 'sms', failUntilCall: 2 }, capture: 'output' },
        { assertThat: '${output.satisfied}', equals: 'true' },
      ],
      {},
      [new UnmetRequirementTestHandler()],
    );
    expect(result.kind).toBe('success');
    expect(outcomes[0].outcome).toBe('recovered');
    expect(outcomes[1].outcome).toBe('success');
  });

  it('fails when no handler can recover', async () => {
    resetCallCounts();
    const { result, outcomes } = await runTckTestWithRecovery(
      [
        { 'require-capability': { capability: 'sms', failUntilCall: 999 } },
      ],
      {},
      [],
    );
    expect(result.kind).toBe('failure');
    expect(outcomes[0].outcome).toBe('failure');
  });

  it('resolved action marks step recovered without re-run', async () => {
    resetCallCounts();
    const { result, outcomes } = await runTckTestWithRecovery(
      [
        { 'require-capability': { capability: 'sms', failUntilCall: 999 }, capture: 'output' },
        { assertThat: '${output.resolved}', equals: 'true' },
      ],
      {},
      [new AlwaysResolveHandler()],
    );
    expect(result.kind).toBe('success');
    expect(outcomes[0].outcome).toBe('recovered');
  });

  it('unrecoverable action stays failed', async () => {
    resetCallCounts();
    const { result, outcomes } = await runTckTestWithRecovery(
      [
        { 'require-capability': { capability: 'sms', failUntilCall: 999 } },
      ],
      {},
      [new AlwaysUnrecoverableHandler()],
    );
    expect(result.kind).toBe('failure');
    expect(outcomes[0].outcome).toBe('failure');
  });
});
