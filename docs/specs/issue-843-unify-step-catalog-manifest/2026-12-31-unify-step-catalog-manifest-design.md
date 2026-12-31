# Unify Step Catalog with PluginManifest Model

**Issue:** casehubio/casehub-pages#843
**Scale:** M | **Complexity:** Med
**Repos:** pages (yaml-core, pages-aria, backend)
**Blocked by:** #842 (TS manifest types — completed)

## Problem

Pages has two parallel step catalog representations: a flat model (`CatalogActionSummary` with `name`, `description`, `invokeKind`, `source`, `portability`, `inputCount`, `outputCount`) and the new `PluginManifest` model from #309 (namespaced capabilities, version constraints, lifecycle status, content mode, discoverability with intent patterns and tags). The flat model cannot express namespace filtering, capability search, or version tracking.

## Architecture

Manifest-first model. `PluginManifest` becomes the primary data type flowing through all three catalog paths. Existing flat fields are preserved as computed properties for backward compat.

```
Definition ──toManifest()──▶ PluginManifest ──▶ CatalogActionSummary.manifest
                                                       │
                                               PagesActionCatalog reads manifest for:
                                                 ├── namespace badges
                                                 ├── namespace filter chips
                                                 ├── capability search
                                                 └── version display
```

Three data paths all produce manifest data:

| Path | Source | Mapping |
|------|--------|---------|
| GraphQL backend | YAML definition files | `StepCatalogService` constructs manifest (Java-side mapping) |
| REST backend | `/api/catalog/actions` | Backend constructs manifest (same mapping) |
| Client-side | `PluginRegistry` | `RegistryCatalogSource` uses `toManifest(def)` (TS-side mapping) |

## yaml-core/manifest — Mapping Function

### `to-manifest.ts`

New file: `toManifest(def: Definition): PluginManifest`

Mapping rules (from #309 spec §StepCapabilityPublisher):

| Definition field | PluginManifest field | Mapping |
|---|---|---|
| `def.name` | `identity.name` | Direct |
| (none) | `identity.version` | `"0"` (sentinel for unversioned step primitives) |
| (none) | `identity.coordinates` | `null` (TS step plugins have no Maven coordinates) |
| `def.description` | `discoverability.description` | Direct, nullable |
| `def.inputs` | `discoverability.inputSchema` | Convert `Record<string, Parameter>` to JSON Schema object |
| `def.outputs` | `discoverability.outputSchema` | Same conversion |
| `def.capability` | `discoverability.tags` | `"capability:<value>"` (when present) |
| `def.domain` | `discoverability.tags` | `"domain:<value>"` (when present) |
| (none) | `discoverability.intentPatterns` | `[]` (no NLP patterns for step primitives yet) |
| `def.name` | `capabilities.provides` | `[{ namespace: "step.primitive", name: def.name, constraint: null }]` |
| (none) | `capabilities.requires` | `[]` |
| (none) | `content.mode` | `"REFERENCED"` |
| (none) | `content.format` | `"java-plugin"` |
| (none) | `content.location` | `null` |
| (none) | `lifecycle.status` | `"ACTIVE"` |
| (none) | `lifecycle.supersededBy` | `null` |

### Parameter → JSON Schema conversion

`Definition.inputs` and `Definition.outputs` are `Record<string, Parameter>`. Each `Parameter` has `type`, `required`, `defaultValue`, `allowedValues`, `format`, `description`. Convert to a JSON Schema properties object:

```typescript
function parametersToSchema(params: Record<string, Parameter>): Record<string, unknown> | null {
  if (!params || Object.keys(params).length === 0) return null;
  const properties: Record<string, unknown> = {};
  for (const [name, param] of Object.entries(params)) {
    properties[name] = {
      type: parameterTypeToJsonSchemaType(param.type),
      ...(param.description ? { description: param.description } : {}),
    };
  }
  return { type: 'object', properties };
}
```

## yaml-core/step — CatalogEntry Enhancement

`CatalogEntry` (in `walker.ts`) gains an optional `manifest` field:

```typescript
interface CatalogEntry {
  qualifiedName: string;
  definition: Definition;
  action: Action;
  manifest?: PluginManifest;
}
```

No changes to `CompositeCatalog`, `CatalogSource`, or `Catalog` interface. The `manifest` field is populated by sources that have manifest data — existing code that doesn't set it continues to work.

## pages-aria — TS Interfaces

### CatalogActionSummary

```typescript
interface CatalogActionSummary {
  name: string;
  description: string | null;
  invokeKind: string | null;
  source: string;
  portability: string | null;
  inputCount: number;
  outputCount: number;
  manifest: PluginManifest;
}
```

The `manifest` field is the primary data source. The flat fields (`name`, `description`, etc.) are populated from the manifest by each `CatalogDataSource` implementation.

### CatalogActionDetail

Same addition — gains `manifest: PluginManifest` alongside existing fields.

### RegistryCatalogSource

Uses `toManifest(def)` from yaml-core/manifest to construct the manifest when mapping `Definition` → `CatalogActionSummary`.

```typescript
function toSummary(name: string, def: Definition): CatalogActionSummary {
  const manifest = toManifest(def);
  return {
    name: manifest.identity.name,
    description: manifest.discoverability.description,
    invokeKind: def.invoke?.kind ?? null,
    source: 'plugin',
    portability: def.portability ?? null,
    inputCount: Object.keys(def.inputs ?? {}).length,
    outputCount: Object.keys(def.outputs ?? {}).length,
    manifest,
  };
}
```

### GraphqlCatalogSource / RestCatalogSource

Updated to parse the new `manifest` field from the GraphQL/REST response. If the backend returns manifest data, use it directly. If not (backward compat with older backends), construct from flat fields.

## pages-aria — PagesActionCatalog Component

### New features

**Namespace badges:** Each action card displays the primary namespace as a badge. Extracted from `manifest.capabilities.provides[0].namespace`. Color-coded per namespace (e.g., `step.primitive` → blue, `resource.type` → green).

**Namespace filter chips:** Dynamically generated from unique namespaces across all loaded actions. Clicking a chip filters the action list to only show actions in that namespace. Multiple selection allowed. Rendered alongside existing source and portability filter chips.

**Extended search:** Text search matches against:
- `manifest.identity.name`
- `manifest.discoverability.description`
- `manifest.capabilities.provides[].namespace + ":" + name` (e.g., "step.primitive:rest-call")
- `manifest.discoverability.tags[]`
- `manifest.discoverability.intentPatterns[]`

**Version display:** Shows `manifest.identity.version` in the detail view. Mostly "0" for step primitives, meaningful when versioned plugins arrive.

### Rendering changes

Action list items gain a namespace badge to the right of the action name. The filter bar gains a new row of namespace chips between the search input and the existing source/portability chips.

Detail view gains:
- Namespace + capability display in the header
- Version badge
- Tags list
- Lifecycle status indicator (ACTIVE/DEPRECATED/SUPERSEDED)

## Backend (Java) — GraphQL Enrichment

### New DTOs

Mirror the manifest model as GraphQL DTOs in the backend:

- `PluginManifestDto` — wraps all sub-DTOs
- `PluginIdentityDto` — `name`, `version`, `coordinates: PluginCoordinatesDto?`
- `PluginCoordinatesDto` — `groupId`, `artifactId`, `version`
- `PluginCapabilitiesDto` — `provides: [CapabilityDto]`, `requires: [CapabilityDto]`
- `CapabilityDto` — `namespace`, `name`, `constraint?`
- `PluginDiscoverabilityDto` — `description?`, `intentPatterns: [String]`, `tags: [String]`
- `PluginContentDto` — `mode`, `format`, `location?`
- `PluginLifecycleDto` — `status`, `supersededBy: PluginIdentityDto?`

### StepCatalogService changes

`listActions()` and `getAction()` now construct `PluginManifestDto` from each step definition using the same mapping rules as the TS `toManifest()`. The manifest is set on `CatalogActionSummary`/`CatalogActionDetail`.

### GraphQL schema

`CatalogActionSummary` and `CatalogActionDetail` gain a `manifest: PluginManifestDto!` field. All existing flat fields remain unchanged — no breaking change for existing queries.

## What Doesn't Change

- `CompositeCatalog` resolve/availableActions logic — execution catalog is unchanged
- `Definition`, `Parameter`, `InvokeBinding` types — step execution model unchanged
- Try-it execution flow — still uses action name + params via REST endpoint
- Template generation — still generates YAML step template from definition
- `CatalogSource` interface — step execution sources unchanged
- Import scoping (`ImportScopedCatalog`) — unchanged

## References

- casehubio/casehub-desiredstate#309 — parent issue (manifest model design)
- casehubio/casehub-pages#842 — TS types prerequisite (completed)
- #309 spec §StepCapabilityPublisher — mapping rules
- `packages/yaml-core/src/step/catalog.ts` — CompositeCatalog, CatalogSource
- `packages/yaml-core/src/step/types.ts` — Definition, Parameter types
- `packages/pages-aria/src/controller/step-catalog.ts` — PagesActionCatalog component
- `packages/pages-aria/src/controller/catalog-data-source.ts` — CatalogDataSource interface
- `packages/yaml-core/src/manifest/schema.ts` — Zod schemas from #842
- `backend/src/main/java/.../StepCatalogService.java` — backend catalog service
- `backend/src/main/java/.../StepCatalogResolver.java` — GraphQL resolver
