import { describe, it, expect } from 'vitest';
import { RegexTemplateCompiler } from './regex-template-compiler.js';
import type { VariableConstraint } from './regex-template-compiler.js';

describe('RegexTemplateCompiler', () => {
  describe('compile and extract', () => {
    it('extracts single variable', () => {
      const compiled = RegexTemplateCompiler.compile('hello ${name}');
      expect(compiled.extract('hello world')).toEqual({ name: 'world' });
    });

    it('extracts multiple variables', () => {
      const compiled = RegexTemplateCompiler.compile('${greeting} ${name}');
      expect(compiled.extract('hello world')).toEqual({ greeting: 'hello', name: 'world' });
    });

    it('returns null on no match', () => {
      const compiled = RegexTemplateCompiler.compile('hello ${name}');
      expect(compiled.extract('goodbye world')).toBeNull();
    });

    it('handles literal-only pattern', () => {
      const compiled = RegexTemplateCompiler.compile('exact text');
      expect(compiled.extract('exact text')).toEqual({});
      expect(compiled.extract('other text')).toBeNull();
    });

    it('escapes regex special characters in literals', () => {
      const compiled = RegexTemplateCompiler.compile('price is $${amount} (USD)');
      expect(compiled.extract('price is $50 (USD)')).toEqual({ amount: '50' });
    });

    it('extracts with greedy last variable', () => {
      const compiled = RegexTemplateCompiler.compile('say ${message}');
      expect(compiled.extract('say hello beautiful world')).toEqual({ message: 'hello beautiful world' });
    });

    it('handles optional segments', () => {
      const compiled = RegexTemplateCompiler.compile('hello ${name}[ from ${city}]');
      expect(compiled.extract('hello Alice from London')).toEqual({ name: 'Alice', city: 'London' });
      expect(compiled.extract('hello Alice')).toEqual({ name: 'Alice' });
    });

    it('rejects nested optional segments', () => {
      expect(() => RegexTemplateCompiler.compile('a [b [c]]')).toThrow('Nested optional');
    });

    it('rejects unclosed optional segment', () => {
      expect(() => RegexTemplateCompiler.compile('a [b')).toThrow('Unclosed');
    });

    it('rejects duplicate variable names', () => {
      expect(() => RegexTemplateCompiler.compile('${x} and ${x}')).toThrow('Duplicate');
    });

    it('reports variable names', () => {
      const compiled = RegexTemplateCompiler.compile('${a} to ${b}');
      expect(compiled.variableNames).toEqual(['a', 'b']);
    });
  });

  describe('constraint validation', () => {
    it('rejects when required variable is empty', () => {
      const compiled = RegexTemplateCompiler.compile('v=${val} end');
      const constraints: Record<string, VariableConstraint> = {
        val: { kind: 'string', required: true },
      };
      expect(compiled.extract('v= end', constraints)).toBeNull();
    });

    it('passes when optional variable is empty', () => {
      const compiled = RegexTemplateCompiler.compile('v=${val} end');
      const constraints: Record<string, VariableConstraint> = {
        val: { kind: 'string', required: false },
      };
      expect(compiled.extract('v= end', constraints)).toEqual({ val: '' });
    });

    it('rejects enum value not in allowed set', () => {
      const compiled = RegexTemplateCompiler.compile('status: ${status}');
      const constraints: Record<string, VariableConstraint> = {
        status: { kind: 'enum', values: new Set(['open', 'closed']), required: true },
      };
      expect(compiled.extract('status: pending', constraints)).toBeNull();
    });

    it('accepts enum value in allowed set (case-insensitive)', () => {
      const compiled = RegexTemplateCompiler.compile('status: ${status}');
      const constraints: Record<string, VariableConstraint> = {
        status: { kind: 'enum', values: new Set(['open', 'closed']), required: true },
      };
      expect(compiled.extract('status: Open', constraints)).toEqual({ status: 'Open' });
    });
  });

  describe('variable name sanitisation', () => {
    it('handles dots in variable names', () => {
      const compiled = RegexTemplateCompiler.compile('${user.name} logged in');
      expect(compiled.extract('Alice logged in')).toEqual({ 'user.name': 'Alice' });
    });

    it('handles hyphens in variable names', () => {
      const compiled = RegexTemplateCompiler.compile('${first-name} ${last-name}');
      expect(compiled.extract('Jane Doe')).toEqual({ 'first-name': 'Jane', 'last-name': 'Doe' });
    });
  });
});
