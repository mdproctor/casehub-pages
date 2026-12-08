import type {
  ResolvedStep, Result, PluginStep, BlockStep, ParallelStep,
  IfElseStep, MatchStep, TryCatchFinallyStep, SelectStep,
  BarrierStep, QuorumStep, InvokeStep, DelayStep, RaceStep,
  EmitEventStep, ControlStep, FusedPipelineStep, AwaitStep,
} from './walker.js';
import { stepSuccess, stepFailure, stepFailureWithCategory } from './walker.js';
import { mergeAbortSignals } from './abort-utils.js';
import { ParallelCompletionTracker } from './parallel-completion-tracker.js';
import type { Context } from './decorator-chain.js';
import { DecoratorChain } from './decorator-chain.js';
import { isTruthy } from '../truthiness.js';
import { matches } from '../match.js';
import type { InvokeHandler } from './invoke/invoke-handler.js';
import type { EventEmitter } from './emit-event-emitter.js';
import { DefinitionParser } from './definition-parser.js';
import type { ObjectVariableSource } from '../types.js';
import { InjectionResolver } from '../annotation/injection-resolver.js';
import type { Annotation } from '../annotation/annotation-map.js';
import { hasExpressionParams, resolvePluginParams } from './expression-resolver.js';
import type { StepExecutionListener } from './step-execution-listener.js';
import type { ExpressionEngineRegistry } from '../expression/expression-engine-registry.js';

export class StructuralEvaluator {
  private readonly invokeHandlers: InvokeHandler[];
  private readonly listener?: StepExecutionListener;
  private readonly templateRegistry?: import('./template-registry.js').UnifiedTemplateRegistry;

  constructor(invokeHandlers: InvokeHandler[] = [], listener?: StepExecutionListener, templateRegistry?: import('./template-registry.js').UnifiedTemplateRegistry) {
    this.invokeHandlers = invokeHandlers;
    this.listener = listener;
    this.templateRegistry = templateRegistry;
  }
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

  private async dispatch(step: ResolvedStep, context: Context): Promise<Result> {
    switch (step.kind) {
      case 'plugin': return this.evaluatePlugin(step, context);
      case 'invoke': return this.evaluateInvoke(step, context);
      case 'block': return this.evaluateBlock(step, context);
      case 'parallel': return this.evaluateParallel(step, context);
      case 'if-else': return this.evaluateIfElse(step, context);
      case 'match': return this.evaluateMatch(step, context);
      case 'try-catch-finally': return this.evaluateTryCatchFinally(step, context);
      case 'select': return this.evaluateSelect(step, context);
      case 'barrier': return this.evaluateBarrier(step, context);
      case 'quorum': return this.evaluateQuorum(step, context);
      case 'delay': return this.evaluateDelay(step);
      case 'race': return this.evaluateRace(step, context);
      case 'emit-event': return this.evaluateEmitEvent(step, context);
      case 'control': return this.evaluateControl(step, context);
      case 'fused-pipeline': return this.evaluateFusedPipeline(step, context);
      case 'await': return this.evaluateAwait(step, context);
    }
  }

  private async evaluatePlugin(step: PluginStep, context: Context): Promise<Result> {
    let resolvedParams: Record<string, unknown>;
    const declaredInputs = step.entry.definition?.inputs;
    if (declaredInputs && hasExpressionParams(declaredInputs)) {
      const registry = context.services.lookup({ name: 'ExpressionEngineRegistry' }) as ExpressionEngineRegistry | undefined;
      if (!registry) {
        return stepFailure(`Plugin '${step.name ?? 'anonymous'}': ExpressionEngineRegistry not registered in ServiceRegistry`);
      }
      resolvedParams = resolvePluginParams(step.params, declaredInputs, context.resolver, registry);
    } else {
      resolvedParams = context.resolver.resolveMap(step.params, step.name ?? 'anonymous');
    }
    const chain = DecoratorChain.build(step.decorators, step.entry.action);
    return chain.execute({ ...context, params: resolvedParams, stepName: step.name ?? 'anonymous' });
  }

  private async evaluateInvoke(step: InvokeStep, context: Context): Promise<Result> {
    let binding;
    try {
      binding = DefinitionParser.parseInvoke(step.invokeSpec);
    } catch {
      return stepFailure(`Invoke step '${step.name ?? 'anonymous'}': invalid binding spec`);
    }

    const handler = this.invokeHandlers.find(h => h.supports(binding));
    if (!handler) {
      return stepFailure(`Invoke step '${step.name ?? 'anonymous'}' requires a runtime invoke handler for '${binding.kind}'`);
    }

    const definition = { name: step.name ?? 'anonymous', inputs: {}, outputs: {} };
    const action = handler.create(definition, binding);
    return action.execute({}, context.services);
  }

  private async evaluateBlock(step: BlockStep, context: Context): Promise<Result> {
    let lastResult: Result = stepSuccess({});
    for (const child of step.steps) {
      lastResult = await this.evaluate(child, context);
      if (lastResult.kind === 'failure') return lastResult;
    }
    return lastResult;
  }

  private async evaluateParallel(step: ParallelStep, context: Context): Promise<Result> {
    if (step.advanceAfter) {
      return this.evaluateParallelDiscriminator(step, context);
    }
    const limit = step.concurrency && step.concurrency > 0 ? step.concurrency : 0;
    const evaluate = (child: ResolvedStep) => this.evaluate(child, context);

    const results = limit > 0
      ? await this.evaluateWithConcurrencyLimit(step.steps, limit, evaluate)
      : await Promise.allSettled(step.steps.map(evaluate));

    const outputs: Record<string, unknown> = {};
    for (const result of results) {
      if (result.status === 'rejected') {
        return stepFailure(result.reason instanceof Error ? result.reason.message : String(result.reason));
      }
      if (result.value.kind === 'failure') {
        return result.value;
      }
      Object.assign(outputs, result.value.output);
    }
    return stepSuccess(outputs);
  }

  private async evaluateWithConcurrencyLimit(
    steps: ResolvedStep[],
    limit: number,
    evaluate: (step: ResolvedStep) => Promise<Result>,
  ): Promise<PromiseSettledResult<Result>[]> {
    const results: PromiseSettledResult<Result>[] = new Array(steps.length);
    let running = 0;
    let next = 0;
    return new Promise(resolve => {
      const launch = () => {
        while (running < limit && next < steps.length) {
          const idx = next++;
          running++;
          evaluate(steps[idx]!)
            .then(value => { results[idx] = { status: 'fulfilled', value }; })
            .catch(reason => { results[idx] = { status: 'rejected', reason }; })
            .finally(() => { running--; launch(); });
        }
        if (running === 0 && next >= steps.length) resolve(results);
      };
      launch();
    });
  }

  private async evaluateParallelDiscriminator(step: ParallelStep, context: Context): Promise<Result> {
    const branchSteps = step.branches
      ? step.branches.map(b => ({ name: b.name, steps: b.steps }))
      : step.steps.map((s, i) => ({ name: s.name ?? `branch-${i}`, steps: [s] }));

    const tracker = new ParallelCompletionTracker(
      branchSteps.length,
      step.advanceAfter!,
      step.cancelRemaining ?? false,
    );

    const outputs: Record<string, unknown> = {};
    const promises = branchSteps.map(async (branch, i) => {
      const branchCtx: Context = {
        ...context,
        signal: mergeAbortSignals(context.signal, tracker.signalFor(i)),
      };
      for (const child of branch.steps) {
        const result = await this.evaluate(child, branchCtx);
        if (result.kind === 'success') {
          Object.assign(outputs, result.output);
        }
      }
      tracker.branchDone(i);
    });

    void Promise.allSettled(promises);
    await tracker.awaitAdvancement();

    if (step.collectionTimeout) {
      await new Promise(resolve => setTimeout(resolve, step.collectionTimeout));
    }

    return stepSuccess(outputs);
  }

  private async evaluateIfElse(step: IfElseStep, context: Context): Promise<Result> {
    const resolved = context.resolver.resolveString(step.condition, 'if-condition');
    const branch = isTruthy(resolved) ? step.thenSteps : step.elseSteps;
    let lastResult: Result = stepSuccess({});
    for (const child of branch) {
      lastResult = await this.evaluate(child, context);
      if (lastResult.kind === 'failure') return lastResult;
    }
    return lastResult;
  }

  private async evaluateMatch(step: MatchStep, context: Context): Promise<Result> {
    if (step.templateSpec) {
      return this.evaluateTemplateMatch(step.templateSpec, context);
    }
    const resolvedScrutinee = context.resolver.resolve(step.scrutinee);
    for (const matchCase of step.cases) {
      if (matches(matchCase.pattern, resolvedScrutinee)) {
        if (matchCase.guard !== null) {
          const resolvedGuard = context.resolver.resolveString(matchCase.guard, 'match-guard');
          if (!isTruthy(resolvedGuard)) continue;
        }
        const matchResolver = typeof resolvedScrutinee === 'object' && resolvedScrutinee !== null && !Array.isArray(resolvedScrutinee)
          ? context.resolver.withObjectScope('match', resolvedScrutinee as Record<string, unknown>)
          : context.resolver.withObjectScope('match', { '': resolvedScrutinee });
        const matchContext = { ...context, resolver: matchResolver };
        let lastResult: Result = stepSuccess({});
        for (const child of matchCase.steps) {
          lastResult = await this.evaluate(child, matchContext);
          if (lastResult.kind === 'failure') return lastResult;
        }
        return lastResult;
      }
    }
    return stepSuccess({});
  }

  private async evaluateTemplateMatch(spec: import('./template-registry.js').TemplateMatchSpec, context: Context): Promise<Result> {
    const inputValue = context.resolver.resolve(spec.inputExpression);
    const input = String(inputValue);

    if (!this.templateRegistry) {
      return stepFailure('Template matching requires a UnifiedTemplateRegistry but none is configured');
    }

    const result = this.templateRegistry.match(spec.namespace, input);

    if (result.kind === 'matched') {
      const handler = spec.handlers[result.templateName];
      if (!handler) {
        return this.evaluateUnmatchedTemplate(spec, input, null, context);
      }
      let enriched = context.resolver.withObjectScope(result.templateName, result.fields);
      enriched = enriched.withObjectScope('_tmatch', {
        namespace: result.namespace,
        template: result.templateName,
        score: String(result.score),
        version: String(result.version),
      });
      const handlerCtx = { ...context, resolver: enriched };
      let lastResult: Result = stepSuccess({});
      for (const child of handler) {
        lastResult = await this.evaluate(child, handlerCtx);
        if (lastResult.kind === 'failure') return lastResult;
      }
      return lastResult;
    }

    return this.evaluateUnmatchedTemplate(spec, input, result.kind === 'near-miss' ? result : null, context);
  }

  private async evaluateUnmatchedTemplate(
    spec: import('./template-registry.js').TemplateMatchSpec, input: string,
    nearMiss: { suggestedTemplate: string; suggestedFormat: string } | null,
    context: Context,
  ): Promise<Result> {
    if (spec.unmatchedHandler.length === 0) return stepSuccess({});
    const enriched = context.resolver.withObjectScope('_tmatch', {
      input,
      namespace: spec.namespace,
      nearMiss: nearMiss?.suggestedTemplate ?? null,
      suggestedFormat: nearMiss?.suggestedFormat ?? null,
    });
    const unmatchedCtx = { ...context, resolver: enriched };
    let lastResult: Result = stepSuccess({});
    for (const child of spec.unmatchedHandler) {
      lastResult = await this.evaluate(child, unmatchedCtx);
      if (lastResult.kind === 'failure') return lastResult;
    }
    return lastResult;
  }

  private async evaluateTryCatchFinally(step: TryCatchFinallyStep, context: Context): Promise<Result> {
    let tryResult: Result = stepSuccess({});
    let lastFailedStepName: string | null = null;

    for (let i = 0; i < step.trySteps.length; i++) {
      const child = step.trySteps[i]!;
      tryResult = await this.evaluate(child, context);
      if (tryResult.kind === 'failure') {
        lastFailedStepName = child.name ?? `root → Step ${i}`;
        break;
      }
    }

    if (tryResult.kind === 'failure' && step.catchSteps.length > 0) {
      const failureResult = tryResult;
      const errorSource: ObjectVariableSource = {
        resolve(name: string): unknown {
          if (name === 'type') return failureResult.failureCategory ?? 'UNKNOWN';
          if (name === 'message') return failureResult.message;
          if (name === 'step') return lastFailedStepName;
          if (name.startsWith('detail.') && failureResult.detail) {
            const field = name.substring(7);
            return (failureResult.detail as Record<string, unknown>)[field];
          }
          if (name === 'detail') return failureResult.detail ? JSON.stringify(failureResult.detail) : '';
          return undefined;
        },
        allowContainerReturn() { return false; },
      };
      const scopedResolver = context.resolver.withObjectScope('error', errorSource);
      const catchContext: Context = { ...context, resolver: scopedResolver };

      let catchResult: Result = stepSuccess({});
      for (const child of step.catchSteps) {
        catchResult = await this.evaluate(child, catchContext);
        if (catchResult.kind === 'failure') break;
      }
      tryResult = catchResult;
    }

    for (const child of step.finallySteps) {
      await this.evaluate(child, context);
    }

    return tryResult;
  }

  private async evaluateSelect(step: SelectStep, context: Context): Promise<Result> {
    const promises = step.branches.map(async (branch) => {
      if (branch.type === 'wait') {
        const sig = context.scope.signal(branch.name);
        await sig.await();
      }
      let lastResult: Result = stepSuccess({});
      for (const child of branch.steps) {
        lastResult = await this.evaluate(child, context);
        if (lastResult.kind === 'failure') return lastResult;
      }
      return lastResult;
    });

    return Promise.race(promises);
  }

  private async evaluateBarrier(step: BarrierStep, _context: Context): Promise<Result> {
    const store = _context.scope.resultStore();
    const allCompleted = step.awaitSteps.every((name) => store.hasCompleted(name));
    if (allCompleted) return stepSuccess({});
    const missing = step.awaitSteps.filter((name) => !store.hasCompleted(name));
    return stepFailure(`Barrier: waiting on steps [${missing.join(', ')}]`);
  }

  private async evaluateQuorum(step: QuorumStep, context: Context): Promise<Result> {
    const store = context.scope.resultStore();
    const completed = step.ofSteps.filter((name) => store.hasCompleted(name));
    if (completed.length >= step.required) return stepSuccess({});
    return stepFailure(`Quorum: ${completed.length}/${step.required} of [${step.ofSteps.join(', ')}] completed`);
  }

  private async evaluateDelay(step: DelayStep): Promise<Result> {
    await new Promise(resolve => setTimeout(resolve, step.duration));
    return stepSuccess({});
  }

  private async evaluateEmitEvent(step: EmitEventStep, context: Context): Promise<Result> {
    let emitter: EventEmitter;
    try {
      emitter = context.services.lookup({ name: 'EventEmitter' });
    } catch {
      return stepFailure(`emit-event '${step.name ?? 'anonymous'}': EventEmitter service not registered`);
    }

    const resolved = step.events.map(e => emitter.emit(e));

    if (step.emitTo === 'scope' || step.emitTo === 'both') {
      try {
        const routers = context.services.lookup<Array<{ fire(event: unknown, context?: unknown): boolean }>>({ name: 'EventRouterRegistry' });
        for (const event of resolved) {
          for (const router of routers) {
            router.fire(event.type, event);
          }
        }
      } catch {
        // No EventRouterRegistry — emit to log only
      }
    }

    if (step.emitTo === 'pages-event' || step.emitTo === 'both') {
      try {
        const dispatch = context.services.lookup<(topic: string, payload: unknown) => void>({ name: 'PagesEventDispatch' });
        for (const event of resolved) {
          const topic = event.type.replace(/\./g, ':');
          dispatch(topic, event);
        }
      } catch {
        if (step.emitTo === 'pages-event') {
          return stepFailure(`emit-event '${step.name ?? 'anonymous'}': pages-event dispatch not available (no DOM host)`);
        }
      }
    }

    return stepSuccess({
      emittedCount: resolved.length,
      emittedIds: resolved.map(e => e.id),
      emittedTypes: resolved.map(e => e.type),
    });
  }

  private async evaluateRace(step: RaceStep, context: Context): Promise<Result> {
    const controllers = step.steps.map(() => new AbortController());
    const promises = step.steps.map((child, i) => {
      const branchCtx: Context = {
        ...context,
        signal: mergeAbortSignals(context.signal, controllers[i]!.signal),
      };
      return this.evaluate(child, branchCtx)
        .then(result => ({ index: i, result }))
        .catch(err => ({
          index: i,
          result: stepFailure(err instanceof Error ? err.message : String(err)),
        }));
    });

    const winner = await Promise.race(promises);
    for (let i = 0; i < controllers.length; i++) {
      if (i !== winner.index) controllers[i]!.abort();
    }
    return winner.result;
  }

  private async evaluateControl(step: ControlStep, context: Context): Promise<Result> {
    const handle = context.scope.consumer(step.target);
    if (step.control === 'pause') {
      handle.pause();
    } else {
      handle.resume();
    }
    return stepSuccess({ control: step.control, target: step.target });
  }

  private async evaluateFusedPipeline(step: FusedPipelineStep, context: Context): Promise<Result> {
    const emptyIterable: AsyncIterable<unknown> = { async *[Symbol.asyncIterator]() {} };
    let currentIterable: AsyncIterable<unknown> = emptyIterable;

    try {
      for (const stage of step.stages) {
        const resolvedParams = context.resolver.resolveMap(stage.params, stage.stepName ?? 'anonymous');
        currentIterable = stage.factory(resolvedParams, currentIterable, context.services);
      }

      const outputs: unknown[] = [];
      for await (const value of currentIterable) {
        outputs.push(value);
      }

      const output = outputs.length === 1 && typeof outputs[0] === 'object' && outputs[0] !== null
        ? outputs[0] as Record<string, unknown>
        : { values: outputs };

      return stepSuccess(output);
    } catch (err) {
      return stepFailure(
        `Fused pipeline '${step.name ?? 'anonymous'}' failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async evaluateAwait(step: AwaitStep, context: Context): Promise<Result> {
    let provider: import('./recovery.js').WaitProvider;
    try {
      provider = context.services.lookup({ name: 'WaitProvider' });
    } catch {
      return stepFailureWithCategory(`Intervention '${step.interventionName}' requires a WaitProvider but none is configured`, 'no-provider');
    }
    let resolvedDescription = step.description;
    if (resolvedDescription !== null) {
      resolvedDescription = context.resolver.resolveString(resolvedDescription, (step.name ?? 'await') + '.description');
    }
    const resolvedContext: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(step.context)) {
      if (typeof value === 'string') {
        resolvedContext[key] = context.resolver.resolveString(value, (step.name ?? 'await') + '.context.' + key);
      } else {
        resolvedContext[key] = value;
      }
    }
    let timeout: number | undefined;
    const timeoutVal = step.decorators['timeout'];
    if (timeoutVal !== undefined) {
      if (typeof timeoutVal === 'number') {
        timeout = timeoutVal;
      } else {
        const str = String(timeoutVal);
        const m = str.match(/^(\d+)(ms|s|m|h)$/);
        if (m) {
          const n = parseInt(m[1]!, 10);
          timeout = m[2] === 'ms' ? n : m[2] === 's' ? n * 1000 : m[2] === 'm' ? n * 60000 : n * 3600000;
        } else {
          timeout = parseInt(str, 10);
        }
      }
    }
    const request: import('./recovery.js').WaitRequest = {
      name: step.interventionName,
      description: resolvedDescription,
      context: resolvedContext,
      ...(timeout !== undefined ? { timeout } : {}),
    };
    let result: import('./recovery.js').WaitResult;
    try {
      result = provider(request);
    } catch (e) {
      return stepFailureWithCategory(`Intervention '${step.interventionName}' provider failed: ${e instanceof Error ? e.message : String(e)}`, 'provider-error');
    }
    switch (result.kind) {
      case 'completed':
        return stepSuccess(result.payload);
      case 'timed-out':
        return stepFailureWithCategory(`Intervention '${result.name}' timed out`, 'timeout');
      case 'cancelled':
        return stepFailureWithCategory(`Intervention '${result.name}' cancelled: ${result.reason}`, 'cancelled');
    }
  }
}
