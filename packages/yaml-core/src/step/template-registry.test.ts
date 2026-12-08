import { describe, it, expect } from 'vitest';
import { InMemoryTemplateRegistry } from './template-registry.js';
import type { TemplateNamespace } from './template-registry.js';

function greetNamespace(): TemplateNamespace {
  return {
    name: 'greetings',
    templates: {
      greet: {
        name: 'greet',
        patterns: ['hello ${name}', 'hi ${name}'],
        variables: {},
      },
      farewell: {
        name: 'farewell',
        patterns: ['goodbye ${name}'],
        variables: {},
      },
    },
    language: 'en',
    version: 0,
  };
}

describe('InMemoryTemplateRegistry', () => {
  it('registers namespace and matches input', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    const result = reg.match('greetings', 'hello Alice');
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.templateName).toBe('greet');
      expect(result.fields).toEqual({ name: 'Alice' });
      expect(result.namespace).toBe('greetings');
      expect(result.score).toBe(1.0);
    }
  });

  it('matches second pattern of a template', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    const result = reg.match('greetings', 'hi Bob');
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.templateName).toBe('greet');
      expect(result.patternIndex).toBe(1);
    }
  });

  it('matches across templates in a namespace', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    const result = reg.match('greetings', 'goodbye Charlie');
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.templateName).toBe('farewell');
    }
  });

  it('returns unmatched when no pattern matches', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    const result = reg.match('greetings', 'unknown input');
    expect(result.kind).toBe('unmatched');
  });

  it('throws on unknown namespace', () => {
    const reg = new InMemoryTemplateRegistry();
    expect(() => reg.match('missing', 'hello')).toThrow('Unknown namespace');
  });

  it('throws on duplicate namespace registration', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    expect(() => reg.register(greetNamespace())).toThrow('already registered');
  });

  it('deregisters namespace', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    reg.deregister('greetings');
    expect(() => reg.match('greetings', 'hello')).toThrow('Unknown namespace');
  });

  it('replaceOrRegister replaces existing namespace', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    const updated: TemplateNamespace = {
      ...greetNamespace(),
      templates: {
        greet: { name: 'greet', patterns: ['hey ${name}'], variables: {} },
      },
    };
    reg.replaceOrRegister(updated);
    expect(reg.match('greetings', 'hey Dana').kind).toBe('matched');
    expect(reg.match('greetings', 'hello Dana').kind).toBe('unmatched');
  });

  it('match without namespace searches all namespaces', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    const result = reg.match('hello Eve');
    expect(result.kind).toBe('matched');
  });

  it('reports registered namespace names', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register(greetNamespace());
    expect(reg.namespaces()).toEqual(new Set(['greetings']));
  });

  it('validates constraints during matching', () => {
    const reg = new InMemoryTemplateRegistry();
    reg.register({
      name: 'constrained',
      templates: {
        status: {
          name: 'status',
          patterns: ['set ${state}'],
          variables: { state: { kind: 'enum', values: new Set(['on', 'off']), required: true } },
        },
      },
      language: 'en',
      version: 0,
    });
    expect(reg.match('constrained', 'set on').kind).toBe('matched');
    expect(reg.match('constrained', 'set maybe').kind).toBe('unmatched');
  });
});
