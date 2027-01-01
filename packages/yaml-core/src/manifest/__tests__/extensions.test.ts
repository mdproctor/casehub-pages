import { describe, it, expect } from 'vitest';
import {
  PlaybookExtensionSchema, TutorialExtensionSchema,
  getPlaybookExtension, getTutorialExtension,
} from '../extensions.js';
import type { PluginManifest } from '../schema.js';

const BASE_MANIFEST: PluginManifest = {
  identity: { name: 'test', version: '1', coordinates: null },
  capabilities: { provides: [], requires: [] },
  discoverability: { description: null, intentPatterns: [], tags: [], inputSchema: null, outputSchema: null },
  content: { mode: 'REFERENCED', format: 'yaml-playbook', location: null },
  lifecycle: { status: 'ACTIVE', supersededBy: null },
};

describe('PlaybookExtensionSchema', () => {
  it('parses full playbook extension', () => {
    const result = PlaybookExtensionSchema.safeParse({
      displayName: 'Flash Crash Response', category: 'operational',
      triggerType: 'VOICE', estimated: '5 min',
      hero: { title: 'Flash Crash', subtitle: 'Emergency', icon: '⚡' },
    });
    expect(result.success).toBe(true);
  });

  it('parses minimal playbook extension', () => {
    const result = PlaybookExtensionSchema.safeParse({
      displayName: 'Test', category: 'ops',
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing displayName', () => {
    const result = PlaybookExtensionSchema.safeParse({ category: 'ops' });
    expect(result.success).toBe(false);
  });

  it('rejects missing category', () => {
    const result = PlaybookExtensionSchema.safeParse({ displayName: 'T' });
    expect(result.success).toBe(false);
  });

  it('rejects invalid triggerType', () => {
    const result = PlaybookExtensionSchema.safeParse({
      displayName: 'T', category: 'ops', triggerType: 'INVALID',
    });
    expect(result.success).toBe(false);
  });

  it('parses hero with title only', () => {
    const result = PlaybookExtensionSchema.safeParse({
      displayName: 'T', category: 'ops', hero: { title: 'Title' },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.hero?.title).toBe('Title');
      expect(result.data.hero?.subtitle).toBeUndefined();
    }
  });
});

describe('TutorialExtensionSchema', () => {
  it('parses full tutorial extension', () => {
    const result = TutorialExtensionSchema.safeParse({
      difficulty: 'beginner', area: 'architecture',
      estimated: '15min', contentType: 'hands-on',
    });
    expect(result.success).toBe(true);
  });

  it('parses without difficulty and estimated', () => {
    const result = TutorialExtensionSchema.safeParse({
      area: 'architecture', contentType: 'slides-only',
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing area', () => {
    const result = TutorialExtensionSchema.safeParse({ contentType: 'hands-on' });
    expect(result.success).toBe(false);
  });

  it('rejects missing contentType', () => {
    const result = TutorialExtensionSchema.safeParse({ area: 'arch' });
    expect(result.success).toBe(false);
  });

  it('rejects invalid contentType', () => {
    const result = TutorialExtensionSchema.safeParse({
      area: 'arch', contentType: 'invalid',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid difficulty enum', () => {
    const result = TutorialExtensionSchema.safeParse({
      area: 'arch', contentType: 'hands-on', difficulty: 'expert',
    });
    expect(result.success).toBe(false);
  });
});

describe('getPlaybookExtension', () => {
  it('returns typed object for valid extension', () => {
    const m: PluginManifest = {
      ...BASE_MANIFEST,
      extensions: { playbook: { displayName: 'Test', category: 'ops' } },
    };
    const ext = getPlaybookExtension(m);
    expect(ext).not.toBeNull();
    expect(ext!.displayName).toBe('Test');
    expect(ext!.category).toBe('ops');
  });

  it('returns null when extensions undefined', () => {
    expect(getPlaybookExtension(BASE_MANIFEST)).toBeNull();
  });

  it('returns null when playbook key missing', () => {
    const m: PluginManifest = { ...BASE_MANIFEST, extensions: { tutorial: { area: 'a', contentType: 'hands-on' } } };
    expect(getPlaybookExtension(m)).toBeNull();
  });

  it('returns null for invalid data (safeParse)', () => {
    const m: PluginManifest = { ...BASE_MANIFEST, extensions: { playbook: { wrong: true } } };
    expect(getPlaybookExtension(m)).toBeNull();
  });
});

describe('getTutorialExtension', () => {
  it('returns typed object for valid extension', () => {
    const m: PluginManifest = {
      ...BASE_MANIFEST,
      extensions: { tutorial: { area: 'arch', contentType: 'hands-on' } },
    };
    const ext = getTutorialExtension(m);
    expect(ext).not.toBeNull();
    expect(ext!.area).toBe('arch');
    expect(ext!.contentType).toBe('hands-on');
  });

  it('returns null when extensions undefined', () => {
    expect(getTutorialExtension(BASE_MANIFEST)).toBeNull();
  });

  it('returns null when tutorial key missing', () => {
    const m: PluginManifest = { ...BASE_MANIFEST, extensions: { playbook: { displayName: 'T', category: 'ops' } } };
    expect(getTutorialExtension(m)).toBeNull();
  });

  it('returns null for invalid data (safeParse)', () => {
    const m: PluginManifest = { ...BASE_MANIFEST, extensions: { tutorial: { wrong: true } } };
    expect(getTutorialExtension(m)).toBeNull();
  });

  it('both accessors work on same manifest', () => {
    const m: PluginManifest = {
      ...BASE_MANIFEST,
      extensions: {
        playbook: { displayName: 'Tut', category: 'tutorials' },
        tutorial: { area: 'arch', contentType: 'hands-on' },
      },
    };
    expect(getPlaybookExtension(m)).not.toBeNull();
    expect(getTutorialExtension(m)).not.toBeNull();
    expect(getPlaybookExtension(m)!.displayName).toBe('Tut');
    expect(getTutorialExtension(m)!.area).toBe('arch');
  });
});
