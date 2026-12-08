import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'yaml';
import type { Catalog, CatalogEntry, Action, Result, ResolvedStep } from '../../step/walker.js';
import { Walker, stepSuccess, MapServiceRegistry } from '../../step/walker.js';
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
  UserInputProvider,
  WaitProvider,
  WaitRequest,
  WaitResult,
} from '../../step/recovery.js';
import { ModuleNotFoundError } from '../../module-loader.js';
import { createFileSystemModuleLoader } from '../../node/file-system-module-loader.js';
import type { StepExecutionListener } from '../../step/step-execution-listener.js';
import { CompositeStepExecutionListener } from '../../step/step-execution-listener.js';
import type { PluginStep } from '../../step/walker.js';
import { OTelStepExecutionListener } from '../../step/otel-step-execution-listener.js';
import { SpanStatusCode } from '@opentelemetry/api';
import type { Tracer, Span, SpanOptions } from '@opentelemetry/api';
import { InMemoryTemplateRegistry } from '../../step/template-registry.js';
import type { UnifiedTemplateRegistry } from '../../step/template-registry.js';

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
        detail: {
          capability,
          options: [
            { type: 'provider', 'setup-playbook': 'inline-recovery' },
            { type: 'manual', capability, promptText: `Enter ${capability} value`, variableName: capability },
          ],
        },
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

function createTckTemplateRegistry(): UnifiedTemplateRegistry {
  const reg = new InMemoryTemplateRegistry();
  reg.register({
    name: 'test-greetings',
    templates: {
      greet: { name: 'greet', patterns: ['hello ${name}', 'hi ${name}'], variables: {} },
      farewell: { name: 'farewell', patterns: ['goodbye ${name}'], variables: {} },
    },
    language: 'en',
    version: 0,
  });
  return reg;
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
  waitProvider?: WaitProvider,
  listener?: StepExecutionListener,
): Promise<Result> {
  const catalog = new TckCatalog();
  const resolved = Walker.resolve(steps, catalog);
  const evaluator = new StructuralEvaluator([], listener, createTckTemplateRegistry());
  const scope = new DefaultScenarioScope();
  const services = new MapServiceRegistry();
  if (waitProvider) {
    services.register({ name: 'WaitProvider' }, waitProvider);
  }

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

class PromptUserTestHandler implements FailureRecoveryHandler {
  canRecover(failure: { message: string; failureCategory?: string }): boolean {
    return failure.failureCategory === 'unmet-requirement';
  }

  diagnose(
    failure: { message: string; failureCategory?: string; detail?: Record<string, unknown> },
    _context: RecoveryContext,
  ): RecoveryAction {
    const detail = failure.detail ?? {};
    const options = (detail['options'] as Array<Record<string, unknown>>) ?? [];
    const manualOption = options.find(o => o['type'] === 'manual') ?? {};
    return {
      kind: 'prompt-user',
      promptText: String(manualOption['promptText'] ?? 'Enter value'),
      variableName: String(manualOption['variableName'] ?? 'input'),
      capability: String(detail['capability'] ?? ''),
      metadata: {},
    };
  }
}

const TEST_HANDLERS: Record<string, FailureRecoveryHandler> = {
  'unmet-requirement': new UnmetRequirementTestHandler(),
  'always-resolve': new AlwaysResolveHandler(),
  'always-unrecoverable': new AlwaysUnrecoverableHandler(),
  'prompt-user': new PromptUserTestHandler(),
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
  userInputProvider?: UserInputProvider,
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

      case 'prompt-user': {
        if (!userInputProvider) {
          return { recovered: false };
        }
        const promptCtx: Record<string, unknown> = {
          capability: action.capability,
          variableName: action.variableName,
          ...action.metadata,
        };
        const input = userInputProvider(action.promptText, promptCtx);
        if (input === null) {
          return { recovered: false };
        }
        return { recovered: true, outputVars: { [action.variableName]: input } };
      }
    }
  }

  return { recovered: false };
}

async function runTckTestWithRecovery(
  steps: Record<string, unknown>[],
  vars: Record<string, unknown> = {},
  handlers: FailureRecoveryHandler[] = [],
  maxDepth: number = DEFAULT_MAX_RECOVERY_DEPTH,
  userInputProvider?: UserInputProvider,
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
  const manualAccumulator: Record<string, unknown> = {};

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
      const recoveryResult = attemptRecovery(failure, step, handlers, recoveryState, userInputProvider);

      if (recoveryResult.recovered) {
        outcomes.push({ stepName: step.name ?? 'anonymous', outcome: 'recovered' });

        if (recoveryResult.outputVars) {
          Object.assign(manualAccumulator, recoveryResult.outputVars);
          resolver = resolver.withObjectScope('manual', manualAccumulator);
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
  3: 'level-3-intermediate',
  5: 'level-5-expert',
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

function resolveProvider(config?: { provider?: { response?: string | null } }): UserInputProvider | undefined {
  if (!config?.provider) return undefined;
  const response = config.provider.response;
  return (_promptText: string, _context: Record<string, unknown>) =>
    response !== undefined && response !== null ? response : null;
}

function resolveWaitProvider(test: Record<string, unknown>): WaitProvider | undefined {
  const awaitConfig = test['await'] as { provider?: { kind: string; payload?: Record<string, unknown>; reason?: string } } | undefined;
  if (!awaitConfig?.provider) return undefined;
  const providerConfig = awaitConfig.provider;
  return (_request: WaitRequest): WaitResult => {
    switch (providerConfig.kind) {
      case 'completed':
        return { kind: 'completed', payload: providerConfig.payload ?? {} };
      case 'timed-out':
        return { kind: 'timed-out', name: _request.name };
      case 'cancelled':
        return { kind: 'cancelled', name: _request.name, reason: providerConfig.reason ?? 'cancelled' };
      default:
        throw new Error(`Unknown wait provider kind: ${providerConfig.kind}`);
    }
  };
}

class ThrowingListener implements StepExecutionListener {
  beforeStep(): void { throw new Error('listener boom'); }
  afterStep(): void { throw new Error('listener boom'); }
}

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

interface TckMockSpan {
  name: string;
  attributes: Map<string, string>;
  status: { code: number; message?: string } | null;
  ended: boolean;
  end(): void;
  setAttribute(key: string, value: string): TckMockSpan;
  setStatus(s: { code: number; message?: string }): TckMockSpan;
}

function createTckMockTracer(): { tracer: Tracer; spans: TckMockSpan[] } {
  const spans: TckMockSpan[] = [];
  const tracer = {
    startSpan(name: string, _options?: SpanOptions): Span {
      const span: TckMockSpan = {
        name,
        attributes: new Map(),
        status: null,
        ended: false,
        end() { this.ended = true; },
        setAttribute(key: string, value: string) { this.attributes.set(key, value); return this; },
        setStatus(s: { code: number; message?: string }) { this.status = s; return this; },
      };
      spans.push(span);
      return span as unknown as Span;
    },
    startActiveSpan: undefined as unknown,
  } as unknown as Tracer;
  return { tracer, spans };
}

function resolveOtelListener(config?: Record<string, unknown>):
  { listener: OTelStepExecutionListener | undefined; spans: TckMockSpan[] } {
  if (!config?.otel) return { listener: undefined, spans: [] };
  const { tracer, spans } = createTckMockTracer();
  return { listener: new OTelStepExecutionListener(tracer), spans };
}

describe('TCK execution', () => {
  const fixtures = discoverFixtures(5);

  for (const fixture of fixtures) {
    describe(`L${fixture.level}: ${fixture.name}`, () => {
      const content = readFileSync(fixture.path, 'utf-8');
      const doc = parse(content);

      for (const test of doc.tests ?? []) {
        it(test.name, async () => {
          const { listener: compositeListener, calls: listenerCalls } = resolveListeners(test.listener);
          const { listener: otelListener, spans: otelSpans } = resolveOtelListener(test);
          const activeListener = otelListener ?? compositeListener;
          const handlers = resolveHandlers(test.recovery);
          if (handlers.length > 0) {
            const provider = resolveProvider(test.recovery);
            const { result } = await runTckTestWithRecovery(test.steps, doc.vars ?? {}, handlers, DEFAULT_MAX_RECOVERY_DEPTH, provider);
            if (test.expectFailure) {
              expect(result.kind).toBe('failure');
            } else {
              expect(result.kind).toBe('success');
            }
          } else {
            const waitProv = resolveWaitProvider(test);
            const result = await runTckTest(test.steps, test.vars ?? doc.vars ?? {}, waitProv, activeListener);
            if (test.expectFailure) {
              expect(result.kind).toBe('failure');
            } else {
              expect(result.kind).toBe('success');
            }
          }

          if (test.expectListenerCalls) {
            expect(listenerCalls).toEqual(test.expectListenerCalls);
          }

          if (test.expectSpans) {
            const expected = test.expectSpans as Array<{
              name: string;
              attributes?: Record<string, string>;
              status?: string;
            }>;
            const endedSpans = otelSpans.filter(s => s.ended);
            expect(endedSpans).toHaveLength(expected.length);
            for (let i = 0; i < expected.length; i++) {
              const exp = expected[i]!;
              const actual = endedSpans[i]!;
              expect(actual.name).toBe(exp.name);
              if (exp.attributes) {
                for (const [key, value] of Object.entries(exp.attributes)) {
                  expect(actual.attributes.get(key)).toBe(String(value));
                }
              }
              if (exp.status === 'ERROR') {
                expect(actual.status?.code).toBe(SpanStatusCode.ERROR);
              }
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

  it('prompt-user injects variable into manual scope', async () => {
    resetCallCounts();
    const provider: UserInputProvider = (_promptText, _context) => '+1234567890';
    const { result, outcomes } = await runTckTestWithRecovery(
      [
        { 'require-capability': { capability: 'sms', failUntilCall: 999 }, capture: 'output' },
        { assertThat: '${manual.sms}', equals: '+1234567890' },
      ],
      {},
      [new PromptUserTestHandler()],
      DEFAULT_MAX_RECOVERY_DEPTH,
      provider,
    );
    expect(result.kind).toBe('success');
    expect(outcomes[0].outcome).toBe('recovered');
  });

  it('prompt-user without provider stays failed', async () => {
    resetCallCounts();
    const { result, outcomes } = await runTckTestWithRecovery(
      [
        { 'require-capability': { capability: 'sms', failUntilCall: 999 } },
      ],
      {},
      [new PromptUserTestHandler()],
    );
    expect(result.kind).toBe('failure');
    expect(outcomes[0].outcome).toBe('failure');
  });

  it('prompt-user cancelled by provider returning null', async () => {
    resetCallCounts();
    const provider: UserInputProvider = () => null;
    const { result, outcomes } = await runTckTestWithRecovery(
      [
        { 'require-capability': { capability: 'sms', failUntilCall: 999 } },
      ],
      {},
      [new PromptUserTestHandler()],
      DEFAULT_MAX_RECOVERY_DEPTH,
      provider,
    );
    expect(result.kind).toBe('failure');
    expect(outcomes[0].outcome).toBe('failure');
  });
});

describe('AwaitStep walker parsing', () => {
  it('parses await with intervention sub-key', () => {
    const catalog = new TckCatalog();
    const steps = Walker.resolve([
      { await: { intervention: 'approval-required', description: 'Waiting for approval', context: { requestId: '123' } } },
    ], catalog);
    expect(steps).toHaveLength(1);
    const step = steps[0]!;
    expect(step.kind).toBe('await');
    if (step.kind === 'await') {
      expect(step.interventionName).toBe('approval-required');
      expect(step.description).toBe('Waiting for approval');
      expect(step.context['requestId']).toBe('123');
    }
  });

  it('await requires intervention key', () => {
    const catalog = new TckCatalog();
    expect(() => Walker.resolve([
      { await: { description: 'no intervention' } },
    ], catalog)).toThrow('intervention');
  });

  it('await with name', () => {
    const catalog = new TckCatalog();
    const steps = Walker.resolve([
      { name: 'wait-for-approval', await: { intervention: 'mgr-approval' } },
    ], catalog);
    expect(steps).toHaveLength(1);
    const step = steps[0]!;
    expect(step.kind).toBe('await');
    if (step.kind === 'await') {
      expect(step.name).toBe('wait-for-approval');
      expect(step.interventionName).toBe('mgr-approval');
    }
  });

  it('await defaults context to empty object and description to null', () => {
    const catalog = new TckCatalog();
    const steps = Walker.resolve([
      { await: { intervention: 'simple-wait' } },
    ], catalog);
    const step = steps[0]!;
    if (step.kind === 'await') {
      expect(step.context).toEqual({});
      expect(step.description).toBeNull();
    }
  });
});

describe('AwaitStep evaluation', () => {
  it('await-completed returns payload as success output', async () => {
    const provider: WaitProvider = (_req: WaitRequest): WaitResult => {
      return { kind: 'completed', payload: { approved: true, approver: 'manager' } };
    };
    const catalog = new TckCatalog();
    const resolved = Walker.resolve([
      { await: { intervention: 'approval', description: 'Wait for approval', context: { id: '42' } }, capture: 'result' },
      { assertThat: '${result.approved}', equals: 'true' },
    ], catalog);
    const evaluator = new StructuralEvaluator();
    const scope = new DefaultScenarioScope();
    const services = new MapServiceRegistry();
    services.register({ name: 'WaitProvider' }, provider);
    let resolver = buildVarResolver({});
    let lastResult: Result = stepSuccess({});
    for (const step of resolved) {
      const ctx: Context = { params: {}, services, scope, stepName: step.name ?? 'anonymous', resolver };
      lastResult = await evaluator.evaluate(step, ctx);
      if (lastResult.kind === 'success' && 'decorators' in step) {
        const captureVal = (step.decorators as Record<string, unknown>)['capture'];
        if (captureVal != null) {
          resolver = resolver.withObjectScope(String(captureVal), lastResult.output);
        }
      }
      if (lastResult.kind === 'failure') break;
    }
    expect(lastResult.kind).toBe('success');
  });

  it('await-timed-out returns failure', async () => {
    const provider: WaitProvider = (_req: WaitRequest): WaitResult => {
      return { kind: 'timed-out', name: 'approval' };
    };
    const catalog = new TckCatalog();
    const resolved = Walker.resolve([
      { await: { intervention: 'approval' } },
    ], catalog);
    const evaluator = new StructuralEvaluator();
    const scope = new DefaultScenarioScope();
    const services = new MapServiceRegistry();
    services.register({ name: 'WaitProvider' }, provider);
    const resolver = buildVarResolver({});
    const ctx: Context = { params: {}, services, scope, stepName: 'anonymous', resolver };
    const result = await evaluator.evaluate(resolved[0]!, ctx);
    expect(result.kind).toBe('failure');
    if (result.kind === 'failure') {
      expect(result.message).toContain('timed out');
    }
  });

  it('await-cancelled returns failure with reason', async () => {
    const provider: WaitProvider = (_req: WaitRequest): WaitResult => {
      return { kind: 'cancelled', name: 'approval', reason: 'user declined' };
    };
    const catalog = new TckCatalog();
    const resolved = Walker.resolve([
      { await: { intervention: 'approval' } },
    ], catalog);
    const evaluator = new StructuralEvaluator();
    const scope = new DefaultScenarioScope();
    const services = new MapServiceRegistry();
    services.register({ name: 'WaitProvider' }, provider);
    const resolver = buildVarResolver({});
    const ctx: Context = { params: {}, services, scope, stepName: 'anonymous', resolver };
    const result = await evaluator.evaluate(resolved[0]!, ctx);
    expect(result.kind).toBe('failure');
    if (result.kind === 'failure') {
      expect(result.message).toContain('cancelled');
      expect(result.message).toContain('user declined');
    }
  });

  it('await-no-provider fails closed', async () => {
    const catalog = new TckCatalog();
    const resolved = Walker.resolve([
      { await: { intervention: 'approval' } },
    ], catalog);
    const evaluator = new StructuralEvaluator();
    const scope = new DefaultScenarioScope();
    const services = new MapServiceRegistry();
    const resolver = buildVarResolver({});
    const ctx: Context = { params: {}, services, scope, stepName: 'anonymous', resolver };
    const result = await evaluator.evaluate(resolved[0]!, ctx);
    expect(result.kind).toBe('failure');
    if (result.kind === 'failure') {
      expect(result.message).toContain('WaitProvider');
    }
  });

  it('await resolves variables in description and context', async () => {
    let capturedRequest: WaitRequest | null = null;
    const provider: WaitProvider = (req: WaitRequest): WaitResult => {
      capturedRequest = req;
      return { kind: 'completed', payload: {} };
    };
    const catalog = new TckCatalog();
    const resolved = Walker.resolve([
      { await: { intervention: 'approval', description: 'Approval for ${var.item}', context: { owner: '${var.user}' } } },
    ], catalog);
    const evaluator = new StructuralEvaluator();
    const scope = new DefaultScenarioScope();
    const services = new MapServiceRegistry();
    services.register({ name: 'WaitProvider' }, provider);
    const resolver = buildVarResolver({ item: 'invoice-99', user: 'alice' });
    const ctx: Context = { params: {}, services, scope, stepName: 'anonymous', resolver };
    await evaluator.evaluate(resolved[0]!, ctx);
    expect(capturedRequest).not.toBeNull();
    expect(capturedRequest!.description).toBe('Approval for invoice-99');
    expect(capturedRequest!.context['owner']).toBe('alice');
  });
});

describe('L3: Module loading', () => {
  it('loads single module from modules directory', () => {
    const loader = createFileSystemModuleLoader();
    const fixtureDir = join(__dirname_resolved, 'level-3-intermediate');
    const result = loader(
      [{ module: 'greeting', as: 'g', parameters: { name: 'world' } }],
      fixtureDir,
    );
    expect(result['greeting']).toBeDefined();
    expect(result['greeting'].name).toBe('greeting');
    expect(result['greeting'].sections['components']['greeting-card']).toBeDefined();
  });

  it('loads module with extension chain', () => {
    const loader = createFileSystemModuleLoader();
    const fixtureDir = join(__dirname_resolved, 'level-3-intermediate');
    const result = loader(
      [
        { module: 'base-layout', as: 'base', parameters: { title: 'Dashboard' } },
        { module: 'extended-layout', as: 'ext', parameters: { title: 'Dashboard', footer: 'Copyright' } },
      ],
      fixtureDir,
    );
    expect(result['extended-layout']).toBeDefined();
    expect(result['extended-layout'].parameters['title']).toBeDefined();
    expect(result['extended-layout'].parameters['footer']).toBeDefined();
    expect(result['extended-layout'].sections['components']['header']).toBeDefined();
    expect(result['extended-layout'].sections['components']['footer-bar']).toBeDefined();
  });

  it('module not found throws ModuleNotFoundError', () => {
    const loader = createFileSystemModuleLoader();
    const fixtureDir = join(__dirname_resolved, 'level-3-intermediate');
    expect(() => loader(
      [{ module: 'nonexistent', as: 'x', parameters: {} }],
      fixtureDir,
    )).toThrow(ModuleNotFoundError);
  });

  it('path traversal is rejected', () => {
    const loader = createFileSystemModuleLoader();
    const fixtureDir = join(__dirname_resolved, 'level-3-intermediate');
    expect(() => loader(
      [{ module: '../tck-execution.test', as: 'x', parameters: {} }],
      fixtureDir,
    )).toThrow('path traversal');
  });
});
