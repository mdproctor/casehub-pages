import { describe, it, expect } from 'vitest';
import {
  CapabilitySchema,
  ConflictKindSchema,
  ConflictSchema,
  ContentModeSchema,
  LifecycleStatusSchema,
  PluginCapabilitiesSchema,
  PluginContentSchema,
  PluginDiscoverabilitySchema,
  PluginIdentitySchema,
  PluginLifecycleSchema,
  PluginManifestSchema,
} from '../schema.js';
import type { PluginManifest } from '../schema.js';

const IDENTITY = { name: 'casehub-monitoring', version: '1.0', coordinates: null };
const CAPABILITY = { namespace: 'step.primitive', name: 'rest-call', constraint: null };

const FULL_MANIFEST = {
  identity: {
    name: 'casehub-monitoring',
    version: '1.0',
    coordinates: { groupId: 'io.casehub.plugins', artifactId: 'monitoring', version: '1.0' },
  },
  capabilities: { provides: [CAPABILITY], requires: [] },
  discoverability: {
    description: 'Monitoring plugin',
    intentPatterns: ['monitor'],
    tags: ['ops'],
    inputSchema: null,
    outputSchema: null,
  },
  content: { mode: 'REFERENCED' as const, format: 'java-plugin', location: null },
  lifecycle: { status: 'ACTIVE' as const, supersededBy: null },
};

describe('PluginManifestSchema', () => {
  it('parses a fully populated manifest', () => {
    const result = PluginManifestSchema.safeParse(FULL_MANIFEST);
    expect(result.success).toBe(true);
  });

  it('rejects manifest missing required identity', () => {
    const { identity: _, ...noIdentity } = FULL_MANIFEST;
    const result = PluginManifestSchema.safeParse(noIdentity);
    expect(result.success).toBe(false);
  });
});

describe('CapabilitySchema', () => {
  it('accepts constraint as null', () => {
    expect(CapabilitySchema.safeParse(CAPABILITY).success).toBe(true);
  });

  it('accepts constraint as a version string', () => {
    expect(CapabilitySchema.safeParse({ ...CAPABILITY, constraint: '[1.0,2.0)' }).success).toBe(true);
  });

  it('rejects missing namespace', () => {
    expect(CapabilitySchema.safeParse({ name: 'rest-call', constraint: null }).success).toBe(false);
  });

  it('rejects missing name', () => {
    expect(CapabilitySchema.safeParse({ namespace: 'step.primitive', constraint: null }).success).toBe(false);
  });
});

describe('Enum schemas', () => {
  it('ConflictKind accepts each enum value', () => {
    expect(ConflictKindSchema.safeParse('DUPLICATE_PROVIDER').success).toBe(true);
    expect(ConflictKindSchema.safeParse('VERSION_INCOMPATIBILITY').success).toBe(true);
  });

  it('ConflictKind rejects invalid string', () => {
    expect(ConflictKindSchema.safeParse('UNKNOWN').success).toBe(false);
  });

  it('ContentMode accepts REFERENCED and STORED', () => {
    expect(ContentModeSchema.safeParse('REFERENCED').success).toBe(true);
    expect(ContentModeSchema.safeParse('STORED').success).toBe(true);
  });

  it('ContentMode rejects INLINE', () => {
    expect(ContentModeSchema.safeParse('INLINE').success).toBe(false);
  });

  it('LifecycleStatus accepts ACTIVE, DEPRECATED, SUPERSEDED', () => {
    expect(LifecycleStatusSchema.safeParse('ACTIVE').success).toBe(true);
    expect(LifecycleStatusSchema.safeParse('DEPRECATED').success).toBe(true);
    expect(LifecycleStatusSchema.safeParse('SUPERSEDED').success).toBe(true);
  });
});

describe('PluginCapabilitiesSchema', () => {
  it('accepts empty arrays', () => {
    expect(PluginCapabilitiesSchema.safeParse({ provides: [], requires: [] }).success).toBe(true);
  });

  it('accepts multiple capabilities', () => {
    const caps = {
      provides: [CAPABILITY, { namespace: 'resource.type', name: 'monitoring-endpoint', constraint: '2.1' }],
      requires: [{ namespace: 'runtime', name: 'casehub', constraint: '[0.2,1.0)' }],
    };
    expect(PluginCapabilitiesSchema.safeParse(caps).success).toBe(true);
  });
});

describe('PluginDiscoverabilitySchema', () => {
  it('accepts inputSchema as null', () => {
    const d = { description: null, intentPatterns: [], tags: [], inputSchema: null, outputSchema: null };
    expect(PluginDiscoverabilitySchema.safeParse(d).success).toBe(true);
  });

  it('accepts inputSchema as an arbitrary object', () => {
    const d = {
      description: null,
      intentPatterns: [],
      tags: [],
      inputSchema: { type: 'object', properties: {} },
      outputSchema: null,
    };
    expect(PluginDiscoverabilitySchema.safeParse(d).success).toBe(true);
  });

  it('accepts outputSchema as null', () => {
    const d = { description: 'desc', intentPatterns: [], tags: [], inputSchema: null, outputSchema: null };
    expect(PluginDiscoverabilitySchema.safeParse(d).success).toBe(true);
  });
});

describe('PluginLifecycleSchema', () => {
  it('accepts supersededBy as null', () => {
    expect(PluginLifecycleSchema.safeParse({ status: 'ACTIVE', supersededBy: null }).success).toBe(true);
  });

  it('accepts supersededBy as a full PluginIdentity', () => {
    expect(PluginLifecycleSchema.safeParse({ status: 'SUPERSEDED', supersededBy: IDENTITY }).success).toBe(true);
  });
});

describe('PluginContentSchema', () => {
  it('accepts location as null', () => {
    expect(PluginContentSchema.safeParse({ mode: 'REFERENCED', format: 'java-plugin', location: null }).success).toBe(
      true,
    );
  });

  it('rejects missing mode', () => {
    expect(PluginContentSchema.safeParse({ format: 'java-plugin', location: null }).success).toBe(false);
  });

  it('rejects missing format', () => {
    expect(PluginContentSchema.safeParse({ mode: 'REFERENCED', location: null }).success).toBe(false);
  });
});

describe('PluginIdentitySchema', () => {
  it('accepts coordinates as null', () => {
    expect(PluginIdentitySchema.safeParse(IDENTITY).success).toBe(true);
  });

  it('rejects missing name', () => {
    expect(PluginIdentitySchema.safeParse({ version: '1.0', coordinates: null }).success).toBe(false);
  });
});

describe('ConflictSchema', () => {
  it('parses a full conflict', () => {
    const conflict = {
      provider1: IDENTITY,
      provider2: { name: 'other-plugin', version: '2.0', coordinates: null },
      contested: CAPABILITY,
      kind: 'DUPLICATE_PROVIDER' as const,
    };
    expect(ConflictSchema.safeParse(conflict).success).toBe(true);
  });
});

describe('PluginManifest extensions', () => {
  it('passes without extensions', () => {
    expect(PluginManifestSchema.safeParse(FULL_MANIFEST).success).toBe(true);
  });

  it('passes with empty extensions', () => {
    expect(PluginManifestSchema.safeParse({ ...FULL_MANIFEST, extensions: {} }).success).toBe(true);
  });

  it('passes with unknown extension name (open-world)', () => {
    const m = PluginManifestSchema.parse({ ...FULL_MANIFEST, extensions: { custom: { key: 'val' } } });
    expect(m.extensions?.custom).toEqual({ key: 'val' });
  });

  it('passes with playbook extension data', () => {
    const m = PluginManifestSchema.parse({
      ...FULL_MANIFEST,
      extensions: { playbook: { displayName: 'Test', category: 'ops' } },
    });
    expect(m.extensions?.playbook).toBeDefined();
  });

  it('extensions round-trips through JSON', () => {
    const input = { ...FULL_MANIFEST, extensions: { playbook: { displayName: 'Test', category: 'ops' } } };
    const parsed = PluginManifestSchema.parse(input);
    const reparsed = PluginManifestSchema.parse(JSON.parse(JSON.stringify(parsed)));
    expect(reparsed.extensions).toEqual(parsed.extensions);
  });
});

describe('Type inference', () => {
  it('inferred PluginManifest type has expected shape', () => {
    const manifest: PluginManifest = FULL_MANIFEST;
    const _check: string = manifest.identity.name;
    expect(_check).toBe('casehub-monitoring');
  });
});
