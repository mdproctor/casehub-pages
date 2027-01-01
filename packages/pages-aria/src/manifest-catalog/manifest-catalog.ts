import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { property, state } from 'lit/decorators.js';
import type { PluginManifest } from '@casehubio/yaml-core/manifest';
import { getPlaybookExtension, getTutorialExtension } from '@casehubio/yaml-core/manifest';

interface GroupSummary {
  group: string;
  count: number;
  badges: string[];
}

export class PagesManifestCatalog extends LitElement {
  static override styles = css`
    :host {
      display: block;
      font-family: var(--pages-font-family, system-ui, sans-serif);
      font-size: var(--pages-font-size-base, 14px);
      color: var(--pages-neutral-12, #1a1a1a);
    }
    .header {
      display: flex; align-items: center; justify-content: space-between;
      padding: var(--pages-space-3, 12px) var(--pages-space-4, 16px);
      border-bottom: 1px solid var(--pages-neutral-4, #e5e5e5);
    }
    .header h2 { margin: 0; font-size: 1.25em; font-weight: 600; }
    .breadcrumb {
      font-size: var(--pages-font-size-sm, 12px);
      color: var(--pages-neutral-8, #999);
      padding: var(--pages-space-2, 8px) var(--pages-space-4, 16px);
    }
    .breadcrumb a {
      color: var(--pages-accent-9, #2563eb); cursor: pointer; text-decoration: none;
    }
    .breadcrumb a:hover { text-decoration: underline; }
    .mode-toggle {
      display: flex; border: 1px solid var(--pages-neutral-5, #d4d4d4);
      border-radius: var(--pages-radius-sm, 4px); overflow: hidden;
    }
    .mode-toggle button {
      background: none; border: none; padding: 4px 10px;
      font-size: var(--pages-font-size-sm, 12px); cursor: pointer;
      color: var(--pages-neutral-9, #737373);
    }
    .mode-toggle button.active {
      background: var(--pages-accent-3, #e8eaf6);
      color: var(--pages-accent-9, #2563eb); font-weight: 600;
    }
    .grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
      gap: var(--pages-space-4, 16px); padding: var(--pages-space-4, 16px);
    }
    .group-card, .manifest-card {
      background: var(--pages-neutral-2, #fafafa);
      border: 1px solid var(--pages-neutral-4, #e5e5e5);
      border-radius: var(--pages-radius-lg, 8px);
      padding: var(--pages-space-4, 16px); cursor: pointer;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    .group-card:hover, .manifest-card:hover {
      border-color: var(--pages-accent-6, #818cf8);
      box-shadow: 0 2px 8px rgba(0,0,0,0.08);
    }
    .group-card .group-name { font-size: 1.1em; font-weight: 600; margin-bottom: 4px; }
    .group-card .group-count {
      font-size: var(--pages-font-size-sm, 12px); color: var(--pages-neutral-8, #999);
    }
    .manifest-card .hero-icon { font-size: 24px; margin-bottom: 8px; }
    .manifest-card .title { font-weight: 600; margin-bottom: 4px; }
    .manifest-card .description {
      font-size: var(--pages-font-size-sm, 12px); color: var(--pages-neutral-9, #737373);
      margin-bottom: 8px;
    }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip {
      font-size: 10px; padding: 2px 8px;
      border-radius: 10px; white-space: nowrap;
      background: var(--pages-neutral-3, #f5f5f5);
      color: var(--pages-neutral-9, #737373);
    }
    .chip.trigger-voice { background: rgba(139,92,246,0.15); color: #7c3aed; }
    .chip.trigger-event { background: rgba(245,158,11,0.15); color: #d97706; }
    .chip.trigger-schedule { background: rgba(59,130,246,0.15); color: #2563eb; }
    .chip.trigger-manual { background: rgba(107,114,128,0.15); color: #4b5563; }
    .chip.difficulty-beginner { background: rgba(34,197,94,0.15); color: #16a34a; }
    .chip.difficulty-intermediate { background: rgba(245,158,11,0.15); color: #d97706; }
    .chip.difficulty-advanced { background: rgba(239,68,68,0.15); color: #dc2626; }
    .chip.content-type { background: rgba(59,130,246,0.15); color: #2563eb; }
    .chip.status-active { background: rgba(34,197,94,0.15); color: #16a34a; }
    .chip.status-completed { background: rgba(107,114,128,0.15); color: #6b7280; }
    .voice-commands {
      font-size: 10px; color: var(--pages-neutral-8, #999); margin-top: 8px;
      font-style: italic;
    }
    .estimated {
      font-size: 10px; color: var(--pages-neutral-8, #999); margin-top: 8px;
    }
    .filter-bar {
      display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
      padding: var(--pages-space-2, 8px) var(--pages-space-4, 16px);
      border-bottom: 1px solid var(--pages-neutral-4, #e5e5e5);
    }
    .filter-bar input {
      flex: 1; min-width: 120px; padding: 4px 8px;
      border: 1px solid var(--pages-neutral-5, #d4d4d4);
      border-radius: var(--pages-radius-sm, 4px);
      background: var(--pages-neutral-1, #fff);
      color: var(--pages-neutral-12, #1a1a1a);
      font-size: var(--pages-font-size-sm, 12px);
    }
    .list { padding: var(--pages-space-4, 16px); }
    .manifest-row {
      display: flex; align-items: center; gap: var(--pages-space-3, 12px);
      padding: var(--pages-space-2, 8px) 0;
      border-bottom: 1px solid var(--pages-neutral-3, #f5f5f5);
      cursor: pointer;
    }
    .manifest-row:hover { background: var(--pages-neutral-2, #fafafa); }
    .manifest-row .title { font-weight: 500; flex: 1; }
    .manifest-row .group-badge {
      font-size: 10px; padding: 2px 8px; border-radius: 10px;
      background: var(--pages-neutral-3, #f5f5f5);
      color: var(--pages-neutral-8, #999);
    }
    .empty {
      padding: var(--pages-space-8, 32px);
      text-align: center; color: var(--pages-neutral-8, #999);
      font-style: italic;
    }
  `;

  @property({ attribute: false }) manifests: PluginManifest[] = [];
  @property({ type: String }) mode: 'tiles' | 'list' = 'tiles';
  @property({ type: String }) group: string | null = null;
  @property({ attribute: false }) statusMap: Record<string, string> = {};

  @state() private _searchText = '';

  private _getDisplayName(m: PluginManifest): string {
    return getPlaybookExtension(m)?.displayName ?? m.identity.name;
  }

  private _getGroup(m: PluginManifest): string | null {
    return getTutorialExtension(m)?.area ?? getPlaybookExtension(m)?.category ?? null;
  }

  private _getGroups(): GroupSummary[] {
    const map = new Map<string, { count: number; badges: Set<string> }>();
    for (const m of this._filteredManifests()) {
      const g = this._getGroup(m);
      if (!g) continue;
      const entry = map.get(g) ?? { count: 0, badges: new Set<string>() };
      entry.count++;
      const pb = getPlaybookExtension(m);
      if (pb?.triggerType) entry.badges.add(pb.triggerType);
      const tut = getTutorialExtension(m);
      if (tut?.contentType) entry.badges.add(tut.contentType);
      map.set(g, entry);
    }
    return Array.from(map.entries()).map(([group, v]) => ({
      group, count: v.count, badges: Array.from(v.badges),
    }));
  }

  private _filteredManifests(): PluginManifest[] {
    let result = this.manifests;
    if (this.group) {
      result = result.filter(m => this._getGroup(m) === this.group);
    }
    if (this._searchText) {
      const q = this._searchText.toLowerCase();
      result = result.filter(m => {
        if (this._getDisplayName(m).toLowerCase().includes(q)) return true;
        if (m.identity.name.toLowerCase().includes(q)) return true;
        if ((m.discoverability.description ?? '').toLowerCase().includes(q)) return true;
        if (m.discoverability.intentPatterns.some(p => p.toLowerCase().includes(q))) return true;
        if (m.discoverability.tags.some(t => t.toLowerCase().includes(q))) return true;
        return false;
      });
    }
    return result;
  }

  private _triggerClass(type: string): string {
    return `trigger-${type.toLowerCase()}`;
  }

  private _fireSelect(name: string): void {
    this.dispatchEvent(new CustomEvent('manifest-select', {
      detail: { name }, bubbles: true, composed: true,
    }));
  }

  private _fireGroupSelect(group: string): void {
    this.group = group;
    this.dispatchEvent(new CustomEvent('group-select', {
      detail: { group }, bubbles: true, composed: true,
    }));
  }

  override render(): TemplateResult {
    return html`
      <div class="header">
        <h2>Playbooks</h2>
        <div class="mode-toggle">
          <button class=${this.mode === 'tiles' ? 'active' : ''}
                  @click=${() => { this.mode = 'tiles'; }}
                  aria-label="Tile view">▦</button>
          <button class=${this.mode === 'list' ? 'active' : ''}
                  @click=${() => { this.mode = 'list'; }}
                  aria-label="List view">☰</button>
        </div>
      </div>
      ${this.group ? html`
        <div class="breadcrumb">
          <a @click=${() => { this.group = null; }}>All Playbooks</a> › ${this.group}
        </div>
      ` : nothing}
      ${this._renderFilterBar()}
      ${this.mode === 'tiles' ? this._renderTiles() : this._renderList()}
    `;
  }

  private _renderFilterBar(): TemplateResult {
    return html`
      <div class="filter-bar">
        <input type="text" placeholder="Search playbooks..."
               .value=${this._searchText}
               @input=${(e: Event) => { this._searchText = (e.target as HTMLInputElement).value; }}
               aria-label="Search playbooks" />
      </div>
    `;
  }

  private _renderTiles(): TemplateResult {
    if (!this.group) {
      const groups = this._getGroups();
      if (groups.length === 0) return html`<div class="empty">No playbooks available</div>`;
      return html`<div class="grid">${groups.map(g => this._renderGroupCard(g))}</div>`;
    }
    const entries = this._filteredManifests();
    if (entries.length === 0) return html`<div class="empty">No playbooks in this group</div>`;
    return html`<div class="grid">${entries.map(m => this._renderManifestCard(m))}</div>`;
  }

  private _renderGroupCard(g: GroupSummary): TemplateResult {
    return html`
      <div class="group-card" @click=${() => { this._fireGroupSelect(g.group); }}
           role="button" tabindex="0" aria-label="${g.group}">
        <div class="group-name">${g.group}</div>
        <div class="group-count">${g.count} playbook${g.count !== 1 ? 's' : ''}</div>
        <div class="chips" style="margin-top: 8px">
          ${g.badges.map(b => html`<span class="chip">${b}</span>`)}
        </div>
      </div>
    `;
  }

  private _renderManifestCard(m: PluginManifest): TemplateResult {
    const pb = getPlaybookExtension(m);
    const tut = getTutorialExtension(m);
    const status = this.statusMap[m.identity.name];
    return html`
      <div class="manifest-card" @click=${() => { this._fireSelect(m.identity.name); }}
           role="button" tabindex="0" aria-label="${this._getDisplayName(m)}">
        ${pb?.hero?.icon ? html`<div class="hero-icon">${pb.hero.icon}</div>` : nothing}
        <div class="title">${pb?.hero?.title ?? this._getDisplayName(m)}</div>
        <div class="description">${pb?.hero?.subtitle ?? m.discoverability.description ?? ''}</div>
        <div class="chips">
          ${pb?.triggerType ? html`<span class="chip ${this._triggerClass(pb.triggerType)}">${pb.triggerType}</span>` : nothing}
          ${tut?.difficulty ? html`<span class="chip difficulty-${tut.difficulty}">${tut.difficulty}</span>` : nothing}
          ${tut?.contentType ? html`<span class="chip content-type">${tut.contentType}</span>` : nothing}
          ${status && status !== 'idle' ? html`<span class="chip status-${status}">${status}</span>` : nothing}
        </div>
        ${m.discoverability.intentPatterns.length > 0 ? html`
          <div class="voice-commands">"${m.discoverability.intentPatterns[0]}"</div>
        ` : nothing}
        ${pb?.estimated ? html`<div class="estimated">${pb.estimated}</div>` : nothing}
      </div>
    `;
  }

  private _renderList(): TemplateResult {
    const entries = this._filteredManifests();
    if (entries.length === 0) return html`<div class="empty">No playbooks match your filters</div>`;
    return html`
      <div class="list">
        ${entries.map(m => this._renderManifestRow(m))}
      </div>
    `;
  }

  private _renderManifestRow(m: PluginManifest): TemplateResult {
    const pb = getPlaybookExtension(m);
    const tut = getTutorialExtension(m);
    const group = this._getGroup(m);
    const status = this.statusMap[m.identity.name];
    return html`
      <div class="manifest-row" @click=${() => { this._fireSelect(m.identity.name); }}
           role="button" tabindex="0" aria-label="${this._getDisplayName(m)}">
        <span class="title">${this._getDisplayName(m)}</span>
        ${group ? html`<span class="group-badge">${group}</span>` : nothing}
        ${pb?.triggerType ? html`<span class="chip ${this._triggerClass(pb.triggerType)}">${pb.triggerType}</span>` : nothing}
        ${tut?.difficulty ? html`<span class="chip difficulty-${tut.difficulty}">${tut.difficulty}</span>` : nothing}
        ${status && status !== 'idle' ? html`<span class="chip status-${status}">${status}</span>` : nothing}
      </div>
    `;
  }
}

if (!customElements.get('pages-manifest-catalog')) {
  customElements.define('pages-manifest-catalog', PagesManifestCatalog);
}
