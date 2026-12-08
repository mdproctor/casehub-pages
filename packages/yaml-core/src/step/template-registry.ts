import { RegexTemplateCompiler, CompiledTemplate } from './regex-template-compiler.js';
import type { VariableConstraint } from './regex-template-compiler.js';

export type { VariableConstraint } from './regex-template-compiler.js';

export interface TemplateDefinition {
  name: string;
  patterns: string[];
  variables: Record<string, VariableConstraint>;
}

export interface TemplateNamespace {
  name: string;
  templates: Record<string, TemplateDefinition>;
  language: string;
  version: number;
}

export type TemplateMatch =
  | { kind: 'matched'; namespace: string; templateName: string; patternIndex: number; fields: Record<string, string>; score: number; version: number }
  | { kind: 'near-miss'; namespace: string; input: string; suggestedTemplate: string; suggestedFormat: string }
  | { kind: 'unmatched'; input: string };

export interface UnifiedTemplateRegistry {
  register(namespace: TemplateNamespace): void;
  deregister(namespaceName: string): void;
  replaceOrRegister(namespace: TemplateNamespace): void;
  match(input: string): TemplateMatch;
  match(namespaceName: string, input: string): TemplateMatch;
  namespaces(): Set<string>;
}

export interface TemplateMatchSpec {
  namespace: string;
  inputExpression: string;
  handlers: Record<string, import('./walker.js').ResolvedStep[]>;
  unmatchedHandler: import('./walker.js').ResolvedStep[];
}

export class InMemoryTemplateRegistry implements UnifiedTemplateRegistry {
  private readonly nsMap = new Map<string, TemplateNamespace>();
  private readonly compiled = new Map<string, CompiledTemplate[]>();

  register(namespace: TemplateNamespace): void {
    if (this.nsMap.has(namespace.name)) {
      throw new Error(`Namespace already registered: ${namespace.name}`);
    }
    this.addNamespace(namespace);
  }

  deregister(namespaceName: string): void {
    const ns = this.nsMap.get(namespaceName);
    if (ns) {
      for (const tName of Object.keys(ns.templates)) {
        this.compiled.delete(`${namespaceName}:${tName}`);
      }
      this.nsMap.delete(namespaceName);
    }
  }

  replaceOrRegister(namespace: TemplateNamespace): void {
    this.deregister(namespace.name);
    this.addNamespace(namespace);
  }

  match(inputOrNamespace: string, input?: string): TemplateMatch {
    if (input !== undefined) {
      return this.matchInNamespace(inputOrNamespace, input);
    }
    for (const [nsName, ns] of this.nsMap) {
      const result = this.matchInNs(nsName, ns, inputOrNamespace);
      if (result.kind === 'matched') return result;
    }
    return { kind: 'unmatched', input: inputOrNamespace };
  }

  namespaces(): Set<string> {
    return new Set(this.nsMap.keys());
  }

  private matchInNamespace(namespaceName: string, input: string): TemplateMatch {
    const ns = this.nsMap.get(namespaceName);
    if (!ns) throw new Error(`Unknown namespace: ${namespaceName}`);
    return this.matchInNs(namespaceName, ns, input);
  }

  private matchInNs(namespaceName: string, ns: TemplateNamespace, input: string): TemplateMatch {
    for (const def of Object.values(ns.templates)) {
      const compiledList = this.compiled.get(`${namespaceName}:${def.name}`);
      if (!compiledList) continue;
      for (let i = 0; i < compiledList.length; i++) {
        const result = compiledList[i]!.extract(input, def.variables);
        if (result !== null) {
          return { kind: 'matched', namespace: namespaceName, templateName: def.name, patternIndex: i, fields: result, score: 1.0, version: ns.version };
        }
      }
    }
    return { kind: 'unmatched', input };
  }

  private addNamespace(namespace: TemplateNamespace): void {
    this.nsMap.set(namespace.name, namespace);
    for (const def of Object.values(namespace.templates)) {
      const templates = def.patterns.map(p => RegexTemplateCompiler.compile(p));
      this.compiled.set(`${namespace.name}:${def.name}`, templates);
    }
  }
}
