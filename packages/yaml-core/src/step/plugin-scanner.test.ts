import { describe, it, expect } from 'vitest';
import { toKebabCase, scanPlugin } from './plugin-scanner.js';
import type { PluginMeta } from './plugin-scanner.js';
import type { CatalogEntry } from './walker.js';

describe('toKebabCase', () => {
  it('converts simple camelCase', () => {
    expect(toKebabCase('camelCase')).toBe('camel-case');
  });

  it('converts multiple humps', () => {
    expect(toKebabCase('myLongVariableName')).toBe('my-long-variable-name');
  });

  it('preserves all-lowercase', () => {
    expect(toKebabCase('lowercase')).toBe('lowercase');
  });

  it('handles single character', () => {
    expect(toKebabCase('x')).toBe('x');
  });

  it('handles empty string', () => {
    expect(toKebabCase('')).toBe('');
  });

  it('preserves leading uppercase without hyphen', () => {
    expect(toKebabCase('Message')).toBe('Message');
  });

  it('splits consecutive uppercase letters individually (parity with Java)', () => {
    expect(toKebabCase('myHTTPServer')).toBe('my-h-t-t-p-server');
  });

  it('handles single-letter words', () => {
    expect(toKebabCase('aB')).toBe('a-b');
  });

  it('handles trailing uppercase', () => {
    expect(toKebabCase('valueA')).toBe('value-a');
  });

  it('preserves already-kebab-case', () => {
    expect(toKebabCase('already-kebab')).toBe('already-kebab');
  });

  it('preserves underscores', () => {
    expect(toKebabCase('snake_case')).toBe('snake_case');
  });

  it('handles numbers in names', () => {
    expect(toKebabCase('value2Name')).toBe('value2-name');
  });
});

describe('scanPlugin', () => {
  it('converts camelCase input keys to kebab-case', () => {
    const meta: PluginMeta = {
      name: 'test-action',
      inputs: {
        myField: { type: 'STRING', required: true },
        someValue: { type: 'INTEGER', required: false },
      },
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(Object.keys(entry.definition.inputs)).toEqual(['my-field', 'some-value']);
  });

  it('preserves parameter type and required flag', () => {
    const meta: PluginMeta = {
      name: 'typed',
      inputs: {
        required: { type: 'STRING', required: true },
        optional: { type: 'NUMBER', required: false },
      },
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.inputs['required']).toEqual({ type: 'STRING', required: true });
    expect(entry.definition.inputs['optional']).toEqual({ type: 'NUMBER', required: false });
  });

  it('defaults required to true when omitted', () => {
    const meta: PluginMeta = {
      name: 'defaults',
      inputs: {
        field: { type: 'STRING' },
      },
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.inputs['field']!.required).toBe(true);
  });

  it('sets portability to ts by default', () => {
    const meta: PluginMeta = {
      name: 'portable',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.portability).toBe('ts');
  });

  it('respects explicit portability', () => {
    const meta: PluginMeta = {
      name: 'universal',
      portability: 'universal',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.portability).toBe('universal');
  });

  it('sets description when provided', () => {
    const meta: PluginMeta = {
      name: 'described',
      description: 'A test plugin',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.description).toBe('A test plugin');
  });

  it('omits description when not provided', () => {
    const meta: PluginMeta = {
      name: 'no-desc',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.description).toBeUndefined();
  });

  it('sets capability when provided', () => {
    const meta: PluginMeta = {
      name: 'capable',
      capability: 'data-processing',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.capability).toBe('data-processing');
  });

  it('defaults capability to steps', () => {
    const meta: PluginMeta = {
      name: 'default-cap',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.capability).toBe('steps');
  });

  it('sets absorbSiblings when provided', () => {
    const meta: PluginMeta = {
      name: 'absorber',
      absorbSiblings: true,
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.absorbSiblings).toBe(true);
  });

  it('sets qualifiedName to the plugin name', () => {
    const meta: PluginMeta = {
      name: 'my-plugin',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.qualifiedName).toBe('my-plugin');
  });

  it('converts output keys to kebab-case', () => {
    const meta: PluginMeta = {
      name: 'with-outputs',
      inputs: {},
      outputs: {
        resultValue: { type: 'STRING', required: false },
      },
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(Object.keys(entry.definition.outputs)).toEqual(['result-value']);
  });

  it('defaults outputs to empty when not provided', () => {
    const meta: PluginMeta = {
      name: 'no-outputs',
      inputs: {},
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.outputs).toEqual({});
  });

  it('execute receives kebab-case params from YAML', async () => {
    const received: Record<string, unknown>[] = [];
    const meta: PluginMeta = {
      name: 'echo',
      inputs: {
        myInput: { type: 'STRING', required: true },
      },
      execute: async (params) => {
        received.push(params);
        return { kind: 'success', output: {}, executionMetadata: {} };
      },
    };
    const entry = scanPlugin(meta);
    const services = { lookup: () => { throw new Error('no services'); } };
    await entry.action.execute({ 'my-input': 'hello' }, services);
    expect(received[0]).toEqual({ 'my-input': 'hello' });
  });

  it('builds streaming type info when streaming is true', () => {
    const meta: PluginMeta = {
      name: 'streamer',
      streaming: true,
      inputs: {
        data: { type: 'STRING', required: true },
      },
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.streamingType).toBeDefined();
    expect(entry.definition.streamingType!.inputKey).toBe('data');
  });

  it('uses _value as streaming input key when no required input', () => {
    const meta: PluginMeta = {
      name: 'streamer-default',
      streaming: true,
      inputs: {
        config: { type: 'STRING', required: false },
      },
      execute: async () => ({ kind: 'success', output: {}, executionMetadata: {} }),
    };
    const entry = scanPlugin(meta);
    expect(entry.definition.streamingType!.inputKey).toBe('_value');
  });
});
