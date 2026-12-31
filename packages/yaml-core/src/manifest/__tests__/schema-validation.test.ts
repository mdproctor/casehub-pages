import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { toJSONSchema } from 'zod';
import { PluginManifestSchema, ConflictSchema } from '../schema.js';
import { normalizeSchema } from '../normalize-schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, '..', 'plugin-manifest.schema.json');

function loadCommittedSchema(): Record<string, unknown> {
  const raw = readFileSync(SCHEMA_PATH, 'utf-8');
  return JSON.parse(raw) as Record<string, unknown>;
}

function normalizedZodSchema(zodSchema: Parameters<typeof toJSONSchema>[0]): Record<string, unknown> {
  const generated = toJSONSchema(zodSchema) as Record<string, unknown>;
  return normalizeSchema(generated);
}

function normalizedCommittedManifestSchema(): Record<string, unknown> {
  return normalizeSchema(loadCommittedSchema());
}

function normalizedCommittedConflictSchema(): Record<string, unknown> {
  const committed = loadCommittedSchema();
  const defs = committed['$defs'] as Record<string, unknown> | undefined;
  if (!defs || !defs['Conflict']) throw new Error('Committed schema missing $defs.Conflict');
  const conflictWithDefs = { ...(defs['Conflict'] as Record<string, unknown>) };
  const conflictDefs = (conflictWithDefs['$defs'] as Record<string, unknown>) ?? {};
  const rootDefs = { ...defs, ...conflictDefs };
  conflictWithDefs['$defs'] = rootDefs;
  return normalizeSchema(conflictWithDefs as Record<string, unknown>);
}

describe('Schema validation — drift detection', () => {
  it('PluginManifest Zod schema matches committed JSON Schema', () => {
    const zodNormalized = normalizedZodSchema(PluginManifestSchema);
    const committedNormalized = normalizedCommittedManifestSchema();
    expect(zodNormalized).toEqual(committedNormalized);
  });

  it('Conflict Zod schema matches committed JSON Schema', () => {
    const zodNormalized = normalizedZodSchema(ConflictSchema);
    const committedNormalized = normalizedCommittedConflictSchema();
    expect(zodNormalized).toEqual(committedNormalized);
  });
});

describe('Deliberate mismatch — proves the gate catches drift', () => {
  it('removing a property from committed schema causes failure', () => {
    const committed = loadCommittedSchema();
    const modified = JSON.parse(JSON.stringify(committed)) as Record<string, unknown>;
    const props = (modified as Record<string, Record<string, unknown>>)['properties'];
    if (props) delete props['content'];
    const normalizedModified = normalizeSchema(modified);
    const zodNormalized = normalizedZodSchema(PluginManifestSchema);
    expect(zodNormalized).not.toEqual(normalizedModified);
  });

  it('adding an extra property to committed schema causes failure', () => {
    const committed = loadCommittedSchema();
    const modified = JSON.parse(JSON.stringify(committed)) as Record<string, unknown>;
    const props = (modified as Record<string, Record<string, Record<string, unknown>>>)['properties'];
    if (props) props['phantom'] = { type: 'boolean' };
    const normalizedModified = normalizeSchema(modified);
    const zodNormalized = normalizedZodSchema(PluginManifestSchema);
    expect(zodNormalized).not.toEqual(normalizedModified);
  });

  it('changing a field type causes failure', () => {
    const committed = loadCommittedSchema();
    const modified = JSON.parse(JSON.stringify(committed)) as Record<string, unknown>;
    const defs = modified['$defs'] as Record<string, Record<string, Record<string, Record<string, unknown>>>>;
    if (defs?.['Capability']?.['properties']?.['name']) {
      defs['Capability']['properties']['name'] = { type: 'number' } as Record<string, unknown>;
    }
    const normalizedModified = normalizeSchema(modified);
    const zodNormalized = normalizedZodSchema(PluginManifestSchema);
    expect(zodNormalized).not.toEqual(normalizedModified);
  });

  it('changing nullability causes failure', () => {
    const committed = loadCommittedSchema();
    const modified = JSON.parse(JSON.stringify(committed)) as Record<string, unknown>;
    const defs = modified['$defs'] as Record<string, Record<string, Record<string, Record<string, unknown>>>>;
    if (defs?.['Capability']?.['properties']?.['constraint']) {
      defs['Capability']['properties']['constraint'] = { type: 'string' } as Record<string, unknown>;
    }
    const normalizedModified = normalizeSchema(modified);
    const zodNormalized = normalizedZodSchema(PluginManifestSchema);
    expect(zodNormalized).not.toEqual(normalizedModified);
  });
});
