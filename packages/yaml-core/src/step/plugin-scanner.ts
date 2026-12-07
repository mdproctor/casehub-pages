import type { Definition, Parameter } from './types.js';
import type { Portability } from './portability.js';
import type { StreamingTypeInfo } from './streaming-types.js';
import type { ParameterType } from '../types.js';
import type { CatalogEntry, Action } from './walker.js';

export interface PluginInputSpec {
  type: ParameterType;
  required?: boolean;
}

export interface PluginMeta {
  name: string;
  description?: string;
  portability?: Portability;
  capability?: string;
  streaming?: boolean;
  absorbSiblings?: boolean;
  inputs: Record<string, PluginInputSpec>;
  outputs?: Record<string, PluginInputSpec>;
  execute: Action['execute'];
}

export function toKebabCase(camelCase: string): string {
  let result = '';
  for (let i = 0; i < camelCase.length; i++) {
    const c = camelCase[i];
    if (c >= 'A' && c <= 'Z' && i > 0) {
      result += '-' + c.toLowerCase();
    } else {
      result += c;
    }
  }
  return result;
}

function convertInputs(specs: Record<string, PluginInputSpec>): Record<string, Parameter> {
  const params: Record<string, Parameter> = {};
  for (const [key, spec] of Object.entries(specs)) {
    params[toKebabCase(key)] = {
      type: spec.type,
      required: spec.required ?? true,
    };
  }
  return params;
}

function primaryInputKey(inputs: Record<string, Parameter>): string | null {
  for (const [key, param] of Object.entries(inputs)) {
    if (param.required) return key;
  }
  return null;
}

export function scanPlugin(meta: PluginMeta): CatalogEntry {
  const inputs = convertInputs(meta.inputs);
  const outputs = meta.outputs ? convertInputs(meta.outputs) : {};

  let streamingType: StreamingTypeInfo | undefined;
  if (meta.streaming) {
    const inputKey = primaryInputKey(inputs) ?? '_value';
    streamingType = {
      inputType: 'unknown',
      outputType: 'unknown',
      inputKey,
      factory: async function* (params, input, services) {
        for await (const item of input) {
          const result = await meta.execute({ ...params, [inputKey]: item }, services);
          if (result.kind === 'success') yield result.output;
        }
      },
    };
  }

  const definition: Definition = {
    name: meta.name,
    ...(meta.description !== undefined ? { description: meta.description } : {}),
    inputs,
    outputs,
    portability: meta.portability ?? 'ts',
    capability: meta.capability ?? 'steps',
    ...(meta.absorbSiblings !== undefined ? { absorbSiblings: meta.absorbSiblings } : {}),
    ...(streamingType !== undefined ? { streamingType } : {}),
  };

  const action: Action = { execute: meta.execute };

  return { qualifiedName: meta.name, definition, action };
}
