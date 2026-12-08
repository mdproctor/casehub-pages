import { describe, it, expect } from 'vitest';
import type { ResolvedStep, PluginStep, CatalogEntry, Action, Result } from '../../../step/walker.js';
import { Walker, stepSuccess } from '../../../step/walker.js';
import type { DomainAnnotationHandler, AnnotationContext } from '../../../step/domain-annotation-handler.js';
import { UNKNOWN_ANNOTATION_CONTEXT } from '../../../step/domain-annotation-handler.js';
import type { Definition } from '../../../step/types.js';

const logDefinition: Definition = {
  name: 'log',
  inputs: { message: { type: 'STRING', required: true } },
  outputs: {},
  absorbSiblings: true,
};

const logAction: Action = {
  async execute(params: Record<string, unknown>): Promise<Result> {
    return stepSuccess({ message: String(params['message'] ?? '') });
  },
};

function createLogEntry(): CatalogEntry {
  return { qualifiedName: 'log', definition: logDefinition, action: logAction };
}

function createCatalog(): { resolve: (name: string) => CatalogEntry | undefined; availableActions: () => Set<string> } {
  const entries = new Map<string, CatalogEntry>([['log', createLogEntry()]]);
  return {
    resolve: (name: string) => entries.get(name),
    availableActions: () => new Set(entries.keys()),
  };
}

function pluginStep(message: string, annotations: unknown[] = []): PluginStep {
  return {
    kind: 'plugin',
    name: null,
    entry: createLogEntry(),
    params: { message },
    decorators: {},
    annotations,
  };
}

describe('DomainAnnotationHandler SPI', () => {
  it('handler receives annotated plugin step with context', () => {
    const steps: ResolvedStep[] = [
      pluginStep('hello', [{ name: 'audit', args: { '0': 'PII' } }]),
    ];

    const received: { step: ResolvedStep; context: AnnotationContext }[] = [];
    const handler: DomainAnnotationHandler = (step, context) => {
      received.push({ step, context });
    };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: { name: 'test' } });

    expect(received).toHaveLength(1);
    expect(received[0]!.step.kind).toBe('plugin');
    expect(received[0]!.context.documentType).toBe('playbook');
    expect(received[0]!.context.metadata).toEqual({ name: 'test' });
  });

  it('callHandlers without context passes UNKNOWN', () => {
    const steps: ResolvedStep[] = [
      pluginStep('hello', [{ name: 'audit', args: { '0': 'PII' } }]),
    ];

    const received: AnnotationContext[] = [];
    const handler: DomainAnnotationHandler = (_step, context) => {
      received.push(context);
    };

    Walker.callHandlers(steps, [handler]);

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(UNKNOWN_ANNOTATION_CONTEXT);
    expect(received[0]!.documentType).toBe('unknown');
    expect(received[0]!.metadata).toEqual({});
  });

  it('does not call handler for unannotated steps', () => {
    const steps: ResolvedStep[] = [pluginStep('hello')];

    const received: ResolvedStep[] = [];
    const handler: DomainAnnotationHandler = (step) => {
      received.push(step);
    };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(received).toHaveLength(0);
  });

  it('handler reaches annotated step inside block', () => {
    const steps: ResolvedStep[] = [{
      kind: 'block' as const,
      name: 'myBlock',
      steps: [pluginStep('inside', [{ name: 'audit', args: { '0': 'PII' } }])],
      decorators: {},
      annotations: [],
    }];

    const received: ResolvedStep[] = [];
    const handler: DomainAnnotationHandler = (step) => {
      received.push(step);
    };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(received).toHaveLength(1);
    expect(received[0]!.kind).toBe('plugin');
  });

  it('handler reaches annotated steps in try and catch', () => {
    const steps: ResolvedStep[] = [{
      kind: 'try-catch-finally' as const,
      name: null,
      trySteps: [pluginStep('in try', [{ name: 'audit', args: { '0': 'PII' } }])],
      catchSteps: [pluginStep('in catch', [{ name: 'fallback', args: { '0': 'default' } }])],
      finallySteps: [],
      decorators: {},
      annotations: [],
    }];

    let count = 0;
    const handler: DomainAnnotationHandler = () => { count++; };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(count).toBe(2);
  });

  it('handler reaches annotated steps in match cases', () => {
    const steps: ResolvedStep[] = [{
      kind: 'match' as const,
      name: null,
      scrutinee: '${type}',
      cases: [
        { pattern: { type: 'value', value: 'a' }, guard: null, steps: [pluginStep('case a', [{ name: 'tag', args: {} }])] },
        { pattern: { type: 'default' }, guard: null, steps: [pluginStep('default')] },
      ],
      decorators: {},
      annotations: [],
    }];

    let count = 0;
    const handler: DomainAnnotationHandler = () => { count++; };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(count).toBe(1);
  });

  it('handler reaches annotated step inside parallel', () => {
    const steps: ResolvedStep[] = [{
      kind: 'parallel' as const,
      name: null,
      steps: [pluginStep('inside', [{ name: 'audit', args: { '0': 'PII' } }])],
      decorators: {},
      annotations: [],
    }];

    const received: ResolvedStep[] = [];
    const handler: DomainAnnotationHandler = (step) => { received.push(step); };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(received).toHaveLength(1);
    expect(received[0]!.kind).toBe('plugin');
  });

  it('handler reaches annotated step inside race', () => {
    const steps: ResolvedStep[] = [{
      kind: 'race' as const,
      name: null,
      steps: [
        pluginStep('branch1', [{ name: 'fast', args: {} }]),
        pluginStep('branch2'),
      ],
      decorators: {},
      annotations: [],
    }];

    let count = 0;
    const handler: DomainAnnotationHandler = () => { count++; };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(count).toBe(1);
  });

  it('handler reaches annotated step inside if-else', () => {
    const steps: ResolvedStep[] = [{
      kind: 'if-else' as const,
      name: null,
      condition: '${flag}',
      thenSteps: [pluginStep('then-branch', [{ name: 'audit', args: {} }])],
      elseSteps: [pluginStep('else-branch', [{ name: 'fallback', args: {} }])],
      decorators: {},
      annotations: [],
    }];

    let count = 0;
    const handler: DomainAnnotationHandler = () => { count++; };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(count).toBe(2);
  });

  it('handler reaches annotated step inside select', () => {
    const steps: ResolvedStep[] = [{
      kind: 'select' as const,
      name: null,
      branches: [
        { type: 'subscribe' as const, name: 'ch1', steps: [pluginStep('sub', [{ name: 'tag', args: {} }])] },
        { type: 'wait' as const, name: 'timeout', steps: [pluginStep('wait')] },
      ],
      decorators: {},
      annotations: [],
    }];

    let count = 0;
    const handler: DomainAnnotationHandler = () => { count++; };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(count).toBe(1);
  });

  it('all registered handlers are called for each annotated step', () => {
    const steps: ResolvedStep[] = [
      pluginStep('hello', [{ name: 'audit', args: { '0': 'PII' } }]),
    ];

    let count1 = 0;
    let count2 = 0;
    const handler1: DomainAnnotationHandler = () => { count1++; };
    const handler2: DomainAnnotationHandler = () => { count2++; };

    Walker.callHandlers(steps, [handler1, handler2], { documentType: 'playbook', metadata: {} });

    expect(count1).toBe(1);
    expect(count2).toBe(1);
  });

  it('handler receives annotations via Walker.resolve with rawYaml', () => {
    const yaml = `- log: first\n#@audit(PII)\n- log: second`;
    const steps = Walker.resolve([{ log: 'first' }, { log: 'second' }], createCatalog(), yaml);

    const received: ResolvedStep[] = [];
    const handler: DomainAnnotationHandler = (step) => {
      received.push(step);
    };

    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(received).toHaveLength(1);
    expect(received[0]!.kind).toBe('plugin');
    expect((received[0]! as PluginStep).annotations).toHaveLength(1);
  });

  it('annotation on parallel step itself survives resolve (#786)', () => {
    const yaml = `- log: first\n#@audit(PII)\n- parallel:\n  - log: a\n  - log: b`;
    const steps = Walker.resolve([{ log: 'first' }, { parallel: [{ log: 'a' }, { log: 'b' }] }], createCatalog(), yaml);

    expect(steps).toHaveLength(2);
    expect(steps[1]!.kind).toBe('parallel');
    expect(steps[1]!.annotations).toHaveLength(1);
    expect(steps[1]!.annotations[0]!.name).toBe('audit');

    const received: ResolvedStep[] = [];
    const handler: DomainAnnotationHandler = (step) => { received.push(step); };
    Walker.callHandlers(steps, [handler], { documentType: 'playbook', metadata: {} });

    expect(received.some(s => s.kind === 'parallel')).toBe(true);
  });
});
