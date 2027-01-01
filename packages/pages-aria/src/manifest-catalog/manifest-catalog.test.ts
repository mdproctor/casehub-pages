import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { PluginManifest } from '@casehubio/yaml-core/manifest';
import './manifest-catalog.js';
import type { PagesManifestCatalog } from './manifest-catalog.js';

const PLAYBOOK_OPS_1: PluginManifest = {
  identity: { name: 'flash-crash-response', version: '1', coordinates: null },
  capabilities: { provides: [{ namespace: 'playbook', name: 'flash-crash-response', constraint: null }], requires: [] },
  discoverability: {
    description: 'Automated response to flash crash events',
    intentPatterns: ['handle the flash crash', 'execute flash crash protocol'],
    tags: ['critical'], inputSchema: null, outputSchema: null,
  },
  content: { mode: 'REFERENCED', format: 'yaml-playbook', location: 'playbooks/flash-crash-response.yaml' },
  lifecycle: { status: 'ACTIVE', supersededBy: null },
  extensions: {
    playbook: {
      displayName: 'Flash Crash Response', category: 'operational',
      triggerType: 'VOICE',
      hero: { title: 'Flash Crash', subtitle: 'Emergency response', icon: '⚡' },
    },
  },
};

const PLAYBOOK_OPS_2: PluginManifest = {
  identity: { name: 'risk-escalation', version: '1', coordinates: null },
  capabilities: { provides: [{ namespace: 'playbook', name: 'risk-escalation', constraint: null }], requires: [] },
  discoverability: {
    description: 'Escalate risk limit breach to desk',
    intentPatterns: [], tags: ['risk'], inputSchema: null, outputSchema: null,
  },
  content: { mode: 'REFERENCED', format: 'yaml-playbook', location: 'playbooks/risk-escalation.yaml' },
  lifecycle: { status: 'ACTIVE', supersededBy: null },
  extensions: {
    playbook: {
      displayName: 'Risk Escalation', category: 'operational', triggerType: 'EVENT',
    },
  },
};

const PLAYBOOK_SCHED: PluginManifest = {
  identity: { name: 'strategy-evaluation', version: '1', coordinates: null },
  capabilities: { provides: [{ namespace: 'playbook', name: 'strategy-evaluation', constraint: null }], requires: [] },
  discoverability: {
    description: 'Scheduled strategy performance evaluation',
    intentPatterns: [], tags: ['evaluation'], inputSchema: null, outputSchema: null,
  },
  content: { mode: 'REFERENCED', format: 'yaml-playbook', location: 'playbooks/strategy-eval.yaml' },
  lifecycle: { status: 'ACTIVE', supersededBy: null },
  extensions: {
    playbook: {
      displayName: 'Strategy Evaluation Cycle', category: 'scheduled', triggerType: 'SCHEDULE',
    },
  },
};

const TUTORIAL: PluginManifest = {
  identity: { name: 'arch-tutorial', version: '1', coordinates: null },
  capabilities: {
    provides: [{ namespace: 'playbook', name: 'arch-tutorial', constraint: null }],
    requires: [],
  },
  discoverability: {
    description: 'Learn platform architecture',
    intentPatterns: [], tags: ['target:builder-shell'], inputSchema: null, outputSchema: null,
  },
  content: { mode: 'REFERENCED', format: 'yaml-playbook', location: 'tutorials/arch.yaml' },
  lifecycle: { status: 'ACTIVE', supersededBy: null },
  extensions: {
    playbook: {
      displayName: 'Architecture Tutorial', category: 'tutorials',
      hero: { title: 'Architecture', icon: '🏗' },
    },
    tutorial: {
      difficulty: 'beginner', area: 'architecture',
      estimated: '15min', contentType: 'hands-on' as const,
    },
  },
};

const ALL_MANIFESTS = [PLAYBOOK_OPS_1, PLAYBOOK_OPS_2, PLAYBOOK_SCHED, TUTORIAL];

describe('pages-manifest-catalog', () => {
  let el: PagesManifestCatalog;

  beforeEach(async () => {
    el = document.createElement('pages-manifest-catalog') as PagesManifestCatalog;
    el.manifests = ALL_MANIFESTS;
    document.body.appendChild(el);
    await el.updateComplete;
  });

  afterEach(() => {
    document.body.removeChild(el);
  });

  it('renders group cards in tiles mode', () => {
    const cards = el.shadowRoot?.querySelectorAll('.group-card');
    expect(cards?.length).toBeGreaterThanOrEqual(2);
  });

  it('drills into group and shows manifest cards', async () => {
    el.group = 'operational';
    await el.updateComplete;
    const cards = el.shadowRoot?.querySelectorAll('.manifest-card');
    expect(cards?.length).toBe(2);
  });

  it('renders trigger type badges', async () => {
    el.group = 'operational';
    await el.updateComplete;
    const voiceChips = el.shadowRoot?.querySelectorAll('.chip.trigger-voice');
    expect(voiceChips?.length).toBeGreaterThan(0);
  });

  it('renders difficulty badges for tutorial manifests', async () => {
    el.group = 'architecture';
    await el.updateComplete;
    const diffChips = el.shadowRoot?.querySelectorAll('.chip.difficulty-beginner');
    expect(diffChips?.length).toBe(1);
  });

  it('displays voice commands from intentPatterns', async () => {
    el.group = 'operational';
    await el.updateComplete;
    const voiceCommands = el.shadowRoot?.querySelectorAll('.voice-commands');
    expect(voiceCommands?.length).toBe(1);
    expect(voiceCommands?.[0]?.textContent).toContain('handle the flash crash');
  });

  it('renders hero icon and title', async () => {
    el.group = 'operational';
    await el.updateComplete;
    const heroIcons = el.shadowRoot?.querySelectorAll('.hero-icon');
    expect(heroIcons?.length).toBeGreaterThan(0);
  });

  it('filters by search text', async () => {
    el.group = 'operational';
    await el.updateComplete;
    const input = el.shadowRoot?.querySelector('input') as HTMLInputElement;
    input.value = 'flash crash';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;
    const cards = el.shadowRoot?.querySelectorAll('.manifest-card');
    expect(cards?.length).toBe(1);
  });

  it('shows empty state when no manifests', async () => {
    el.manifests = [];
    await el.updateComplete;
    const empty = el.shadowRoot?.querySelector('.empty');
    expect(empty).not.toBeNull();
  });

  it('renders list mode', async () => {
    el.mode = 'list';
    await el.updateComplete;
    const rows = el.shadowRoot?.querySelectorAll('.manifest-row');
    expect(rows?.length).toBe(4);
  });

  it('fires manifest-select on card click', async () => {
    el.group = 'operational';
    await el.updateComplete;
    const promise = new Promise<string>(resolve => {
      el.addEventListener('manifest-select', (e: Event) => {
        resolve((e as CustomEvent).detail.name);
      });
    });
    const card = el.shadowRoot?.querySelector('.manifest-card') as HTMLElement;
    card?.click();
    const name = await promise;
    expect(['flash-crash-response', 'risk-escalation']).toContain(name);
  });

  it('manifests without playbook extension use identity.name fallback', async () => {
    const bare: PluginManifest = {
      identity: { name: 'bare-plugin', version: '1', coordinates: null },
      capabilities: { provides: [], requires: [] },
      discoverability: { description: 'No extensions', intentPatterns: [], tags: [], inputSchema: null, outputSchema: null },
      content: { mode: 'REFERENCED', format: 'java-plugin', location: null },
      lifecycle: { status: 'ACTIVE', supersededBy: null },
    };
    el.manifests = [bare];
    el.mode = 'list';
    await el.updateComplete;
    const rows = el.shadowRoot?.querySelectorAll('.manifest-row');
    expect(rows?.length).toBe(1);
    expect(rows?.[0]?.textContent).toContain('bare-plugin');
  });

  it('mixed playbook and tutorial manifests render together', async () => {
    el.mode = 'list';
    await el.updateComplete;
    const rows = el.shadowRoot?.querySelectorAll('.manifest-row');
    expect(rows?.length).toBe(4);
  });
});
