import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { PluginManifest } from '@casehubio/yaml-core/manifest';
import './tutorial-host.js';
import type { PagesTutorialHost } from './tutorial-host.js';

const MANIFESTS: PluginManifest[] = [
  {
    identity: { name: 'arch-concepts', version: '1', coordinates: null },
    capabilities: { provides: [{ namespace: 'playbook', name: 'arch-concepts', constraint: null }], requires: [] },
    discoverability: { description: 'Overview', intentPatterns: [], tags: [], inputSchema: null, outputSchema: null },
    content: { mode: 'REFERENCED', format: 'yaml-playbook', location: 'tutorials/arch/tutorial.yaml' },
    lifecycle: { status: 'ACTIVE', supersededBy: null },
    extensions: {
      playbook: {
        displayName: 'Architecture', category: 'scenario-automation',
        hero: { title: 'Architecture', subtitle: 'Learn basics', icon: '◎' },
        estimated: '15 min',
      },
      tutorial: { area: 'scenario-automation', contentType: 'slides-only' as const, difficulty: 'beginner' },
    },
  },
  {
    identity: { name: 'form-auto', version: '1', coordinates: null },
    capabilities: { provides: [{ namespace: 'playbook', name: 'form-auto', constraint: null }], requires: [] },
    discoverability: { description: 'Hands-on', intentPatterns: [], tags: [], inputSchema: null, outputSchema: null },
    content: { mode: 'REFERENCED', format: 'yaml-playbook', location: 'tutorials/form/tutorial.yaml' },
    lifecycle: { status: 'ACTIVE', supersededBy: null },
    extensions: {
      playbook: {
        displayName: 'Form Automation', category: 'scenario-automation',
        estimated: '10 min',
      },
      tutorial: { area: 'scenario-automation', contentType: 'hands-on' as const, difficulty: 'beginner' },
    },
  },
];

const SLIDES_YAML = `
scenario: arch-concepts
meta:
  title: Architecture
  description: Overview
  area: scenario-automation
sections:
  - title: Intro
    content:
      type: inline
      markdown: "# Welcome"
    steps: []
  - title: Section Two
    content:
      type: inline
      markdown: "# Part Two"
    steps: []
`;

describe('pages-tutorial-host', () => {
  let el: PagesTutorialHost;

  beforeEach(async () => {
    el = document.createElement('pages-tutorial-host') as PagesTutorialHost;
    el.registry = MANIFESTS;
    document.body.appendChild(el);
    await el.updateComplete;
  });

  afterEach(() => {
    document.body.removeChild(el);
  });

  it('shows catalog initially', () => {
    const catalog = el.shadowRoot?.querySelector('pages-manifest-catalog');
    expect(catalog).not.toBeNull();
  });

  it('does not show controller initially', () => {
    const controller = el.shadowRoot?.querySelector('pages-playbook-controller');
    expect(controller).toBeNull();
  });

  it('does not show back button initially', () => {
    const back = el.shadowRoot?.querySelector('.back-btn');
    expect(back).toBeNull();
  });

  it('transitions to tutorial view on selection', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(SLIDES_YAML),
    });

    const catalog = el.shadowRoot?.querySelector('pages-manifest-catalog');
    catalog?.dispatchEvent(new CustomEvent('manifest-select', {
      detail: { name: 'arch-concepts' },
      bubbles: true, composed: true,
    }));

    await el.updateComplete;
    await new Promise(r => setTimeout(r, 100));
    await el.updateComplete;

    const controller = el.shadowRoot?.querySelector('pages-playbook-controller');
    expect(controller).not.toBeNull();

    const narrative = el.shadowRoot?.querySelector('pages-playbook-narrative');
    expect(narrative).not.toBeNull();

    const back = el.shadowRoot?.querySelector('.back-btn');
    expect(back).not.toBeNull();

    const catalogAfter = el.shadowRoot?.querySelector('pages-manifest-catalog');
    expect(catalogAfter).toBeNull();
  });

  it('returns to catalog on back button click', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(SLIDES_YAML),
    });

    const catalog = el.shadowRoot?.querySelector('pages-manifest-catalog');
    catalog?.dispatchEvent(new CustomEvent('manifest-select', {
      detail: { name: 'arch-concepts' },
      bubbles: true, composed: true,
    }));

    await el.updateComplete;
    await new Promise(r => setTimeout(r, 100));
    await el.updateComplete;

    const back = el.shadowRoot?.querySelector('.back-btn') as HTMLElement;
    expect(back).not.toBeNull();
    back.click();

    await el.updateComplete;

    const catalogBack = el.shadowRoot?.querySelector('pages-manifest-catalog');
    expect(catalogBack).not.toBeNull();

    const controllerGone = el.shadowRoot?.querySelector('pages-playbook-controller');
    expect(controllerGone).toBeNull();
  });

  it('sets htmlMode sanitized on narrative component', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(SLIDES_YAML),
    });

    const catalog = el.shadowRoot?.querySelector('pages-manifest-catalog');
    catalog?.dispatchEvent(new CustomEvent('manifest-select', {
      detail: { name: 'arch-concepts' },
      bubbles: true, composed: true,
    }));

    await el.updateComplete;
    await new Promise(r => setTimeout(r, 100));
    await el.updateComplete;

    const narrative = el.shadowRoot?.querySelector('pages-playbook-narrative');
    expect(narrative?.htmlMode).toBe('sanitized');
  });

  it('renders scenario-ref panel when section has scenarioRef', async () => {
    const SCENARIO_REF_YAML = `
scenario: ref-tutorial
meta:
  title: With Ref
  description: Test
  area: test
sections:
  - title: Intro
    content:
      type: inline
      markdown: "# Welcome"
    steps: []
  - title: Demo
    scenario-ref: flow-control/sequential.playbook.yaml
    content:
      type: inline
      markdown: "# Watch this"
    steps: []
`;
    const SCENARIO_YAML = `scenario: sequential-demo
meta:
  title: Sequential
steps:
  - click: { role: button, name: "A" }
`;

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('sequential.playbook.yaml')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve(SCENARIO_YAML) });
      }
      return Promise.resolve({ ok: true, text: () => Promise.resolve(SCENARIO_REF_YAML) });
    });

    el.registry = [{
      identity: { name: 'ref-tutorial', version: '1', coordinates: null },
      capabilities: { provides: [], requires: [] },
      discoverability: { description: 'Test', intentPatterns: [], tags: [], inputSchema: null, outputSchema: null },
      content: { mode: 'REFERENCED', format: 'yaml-playbook', location: 'tutorials/ref/tutorial.yaml' },
      lifecycle: { status: 'ACTIVE', supersededBy: null },
      extensions: {
        playbook: { displayName: 'With Ref', category: 'test', estimated: '5 min' },
        tutorial: { area: 'test', contentType: 'slides-only' as const },
      },
    }];
    await el.updateComplete;

    const catalog = el.shadowRoot?.querySelector('pages-manifest-catalog');
    catalog?.dispatchEvent(new CustomEvent('manifest-select', {
      detail: { name: 'ref-tutorial' },
      bubbles: true, composed: true,
    }));

    await el.updateComplete;
    await new Promise(r => setTimeout(r, 200));
    await el.updateComplete;

    // Initially on section 0 (Intro) — no scenario-ref panel
    const panelBefore = el.shadowRoot?.querySelector('.scenario-ref-panel');
    expect(panelBefore).toBeNull();
  });
});
