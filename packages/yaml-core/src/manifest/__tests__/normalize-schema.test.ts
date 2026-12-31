import { describe, it, expect } from 'vitest';
import { normalizeSchema } from '../normalize-schema.js';

describe('normalizeSchema', () => {
  describe('$ref inlining', () => {
    it('inlines a single $ref with its $defs definition', () => {
      const schema = {
        type: 'object',
        properties: { name: { $ref: '#/$defs/Name' } },
        $defs: { Name: { type: 'string' } },
      };
      const result = normalizeSchema(schema);
      expect(result).toEqual({
        properties: { name: { type: 'string' } },
        type: 'object',
      });
    });

    it('inlines nested $ref chains transitively', () => {
      const schema = {
        type: 'object',
        properties: { id: { $ref: '#/$defs/Id' } },
        $defs: {
          Id: { $ref: '#/$defs/StringType' },
          StringType: { type: 'string' },
        },
      };
      const result = normalizeSchema(schema);
      expect(result).toEqual({
        properties: { id: { type: 'string' } },
        type: 'object',
      });
    });

    it('throws on $ref to nonexistent $defs entry', () => {
      const schema = {
        properties: { x: { $ref: '#/$defs/Missing' } },
        $defs: {},
      };
      expect(() => normalizeSchema(schema)).toThrow(/Missing/);
    });
  });

  describe('key sorting', () => {
    it('sorts keys alphabetically at every nesting level', () => {
      const schema = { z: 1, a: { y: 2, b: 3 } };
      const result = normalizeSchema(schema);
      expect(Object.keys(result)).toEqual(['a', 'z']);
      expect(Object.keys(result['a'] as Record<string, unknown>)).toEqual(['b', 'y']);
    });
  });

  describe('nullability canonicalization', () => {
    it('preserves type array with null, sorted', () => {
      const schema = { type: ['string', 'null'] };
      const result = normalizeSchema(schema);
      expect(result).toEqual({ type: ['null', 'string'] });
    });

    it('converts nullable: true to type array form', () => {
      const schema = { type: 'object', nullable: true };
      const result = normalizeSchema(schema);
      expect(result).toEqual({ type: ['null', 'object'] });
    });

    it('does not double-wrap already-normalized nullable', () => {
      const schema = { type: ['null', 'string'] };
      const result = normalizeSchema(schema);
      expect(result).toEqual({ type: ['null', 'string'] });
    });
  });

  describe('metadata stripping', () => {
    it('strips $schema, $id, title, description from root', () => {
      const schema = { $schema: 'http://...', $id: 'test', title: 'T', description: 'D', type: 'object' };
      const result = normalizeSchema(schema);
      expect(result).toEqual({ type: 'object' });
    });

    it('strips metadata from inlined $defs entries', () => {
      const schema = {
        properties: { x: { $ref: '#/$defs/X' } },
        $defs: { X: { title: 'X Type', description: 'An X', type: 'string' } },
      };
      const result = normalizeSchema(schema);
      expect(result).toEqual({ properties: { x: { type: 'string' } } });
    });
  });

  describe('anyOf nullability canonicalization', () => {
    it('converts anyOf with null type and simple type to type array', () => {
      const schema = { anyOf: [{ type: 'null' }, { type: 'string' }] };
      const result = normalizeSchema(schema);
      expect(result).toEqual({ type: ['null', 'string'] });
    });

    it('converts anyOf with null type and object ref to nullable object', () => {
      const schema = {
        anyOf: [{ type: 'null' }, { $ref: '#/$defs/Foo' }],
        $defs: { Foo: { type: 'object', properties: { x: { type: 'string' } } } },
      };
      const result = normalizeSchema(schema);
      expect(result).toEqual({
        properties: { x: { type: 'string' } },
        type: ['null', 'object'],
      });
    });
  });

  describe('edge cases', () => {
    it('returns empty object for empty input', () => {
      expect(normalizeSchema({})).toEqual({});
    });

    it('is idempotent — normalizing twice gives same result', () => {
      const schema = {
        type: 'object',
        $schema: 'http://...',
        properties: { z: { type: 'string' }, a: { type: ['string', 'null'] } },
      };
      const once = normalizeSchema(schema);
      const twice = normalizeSchema(once);
      expect(twice).toEqual(once);
    });

    it('passes through a clean schema unchanged except metadata', () => {
      const schema = { properties: { a: { type: 'string' } }, type: 'object' };
      const result = normalizeSchema(schema);
      expect(result).toEqual({ properties: { a: { type: 'string' } }, type: 'object' });
    });
  });
});
