# TS Manifest Types from plugin-manifest-api with CI Schema Validation

**Issue:** casehubio/casehub-pages#842
**Scale:** S | **Complexity:** Med
**Repos:** platform (plugin-manifest-api), pages (yaml-core)

## Problem

Java records in `plugin-manifest-api` are the single source of truth for the plugin manifest model (8 records, 3 enums). Pages needs TS types for the same model. Without automated validation, the two codebases can silently drift — a Java record change that isn't reflected in TS won't surface until runtime.

## Architecture

Two independent validation loops share a JSON Schema contract artifact:

```
Java records ──victools──▶ JSON Schema (committed to both repos)
                                │
                        copied to pages
                                │
Zod schemas ──toJSONSchema()──▶ JSON Schema ──normalize + compare──▶ pass/fail
     │
     └── z.infer<> ──▶ TS types (zero-cost)
```

**Platform loop:** Java records → victools SchemaGenerator → JSON Schema → committed → test validates freshness.

**Pages loop:** Zod schemas → `z.toJSONSchema()` → normalize → compare with committed JSON Schema → `yarn test` catches drift.

The JSON Schema file is the contract. Both sides independently validate against it. No cross-repo CI coupling — the schema is a committed artifact in each repo. Manual copy step when Java records change is proportional to change frequency (infrequent, deliberate changes only).

## Platform Side

### Dependencies

Add to `plugin-manifest-api/pom.xml` (test scope):

- `com.github.victools:jsonschema-generator` — core schema generation from Java types
- `com.github.victools:jsonschema-module-jackson` — record component and annotation support

### Schema generation

A test class `PluginManifestSchemaTest` in the existing test suite:

1. Configures `SchemaGenerator` with `SchemaVersion.DRAFT_2020_12`, Jackson module enabled
2. Configures nullability via `forFields().withNullableCheck()` — programmatic override listing the nullable fields (`constraint`, `coordinates`, `description`, `inputSchema`, `outputSchema`, `location`, `supersededBy`). This keeps the records zero-dep (no `@Nullable` annotation dependency).
3. Generates schema from `PluginManifest.class` and `Conflict.class` separately, then merges into a single document: `PluginManifest` as the top-level schema, `Conflict` and all shared types under `$defs`
4. Reads the committed schema from `src/main/resources/schema/plugin-manifest.schema.json`
5. Asserts structural equality via Jackson tree comparison (ignoring key order)
6. On mismatch: test fails with a message directing the developer to regenerate

A system property `-Dschema.update=true` enables a regeneration mode that overwrites the committed file, then the test passes on the next run.

### Committed schema location

`plugin-manifest-api/src/main/resources/schema/plugin-manifest.schema.json`

This path puts the schema in the JAR as a classpath resource (available via `getClass().getResourceAsStream()` if ever needed at runtime) and is the canonical copy that gets manually copied to pages.

### Types in schema scope

| Java type | Schema role |
|---|---|
| `PluginManifest` | Root aggregate |
| `PluginIdentity` | Nested in PluginManifest, PluginLifecycle, Conflict |
| `PluginCoordinates` | Nested in PluginIdentity |
| `PluginCapabilities` | Nested in PluginManifest |
| `Capability` | Nested in PluginCapabilities |
| `PluginDiscoverability` | Nested in PluginManifest |
| `PluginContent` | Nested in PluginManifest |
| `PluginLifecycle` | Nested in PluginManifest |
| `Conflict` | Independent top-level type |
| `ConflictKind` (enum) | Nested in Conflict |
| `ContentMode` (enum) | Nested in PluginContent |
| `LifecycleStatus` (enum) | Nested in PluginLifecycle |

**Not in scope:** `CapabilityPublisher`, `PluginCatalog`, `PluginCatalogStore` (SPIs), `CapabilityValidator`, `VersionRangeChecker` (utilities). Runtime-only, no data schema projection.

### Nullability and defaults

The records use runtime validation in compact constructors, not `@Nullable` annotations (zero-dep module). victools is configured programmatically via `forFields().withNullableCheck()` to mark the correct fields as nullable:

| Field | Java type | Schema |
|---|---|---|
| `Capability.namespace` | `String` (validated non-null) | required, `type: "string"` |
| `Capability.constraint` | `String` (nullable) | optional, `type: ["string", "null"]` |
| `PluginDiscoverability.inputSchema` | `Map<String, Object>` (nullable) | optional, `type: ["object", "null"]`, `additionalProperties: {}` |
| `PluginCapabilities.provides` | `List<Capability>` (defaults to empty) | required, `type: "array"` |

## Pages Side

### New directory

`packages/yaml-core/src/manifest/`

### Zod schemas (`schema.ts`)

A single file defining all 11 types as Zod schemas. Order: enums first, leaf types next, composites last. Each exports both the Zod schema object and the inferred TS type.

```typescript
// Enums
export const ConflictKindSchema = z.enum(['DUPLICATE_PROVIDER', 'VERSION_INCOMPATIBILITY']);
export type ConflictKind = z.infer<typeof ConflictKindSchema>;

// Leaf records
export const CapabilitySchema = z.object({
  namespace: z.string(),
  name: z.string(),
  constraint: z.string().nullable(),
});
export type Capability = z.infer<typeof CapabilitySchema>;

// ... through to root aggregate
export const PluginManifestSchema = z.object({
  identity: PluginIdentitySchema,
  capabilities: PluginCapabilitiesSchema,
  discoverability: PluginDiscoverabilitySchema,
  content: PluginContentSchema,
  lifecycle: PluginLifecycleSchema,
});
export type PluginManifest = z.infer<typeof PluginManifestSchema>;
```

`Map<String, Object>` fields (`inputSchema`, `outputSchema` on `PluginDiscoverability`) become `z.record(z.string(), z.unknown())`, producing `Record<string, unknown>` in TS.

### Barrel export (`index.ts`)

Re-exports all types and schemas from `schema.ts`.

### Committed JSON Schema

`packages/yaml-core/src/manifest/plugin-manifest.schema.json` — copied from platform's `plugin-manifest-api/src/main/resources/schema/plugin-manifest.schema.json`.

### Schema normalization utility (`normalize-schema.ts`)

A pure function (~60 lines) that canonicalizes JSON Schema for structural comparison:

1. **Inline `$defs`/`$ref`:** Resolve all `$ref` pointers by inlining their definitions, eliminating structural differences from different `$ref` strategies
2. **Sort keys:** Recursively sort object keys alphabetically
3. **Canonicalize nullability:** Normalize to `type: ["T", "null"]` form (handles both `nullable: true` and union representations)
4. **Strip metadata:** Remove non-structural keys: `$schema`, `$id`, `title`, `description`

The function is deterministic — same logical schema always produces the same canonical form regardless of generator.

### Validation test (`__tests__/schema-validation.test.ts`)

The core CI check:

1. Import `PluginManifestSchema` and `ConflictSchema` from `../schema`
2. Generate JSON Schema from each via `z.toJSONSchema()`
3. Load the committed JSON Schema from `../plugin-manifest.schema.json`
4. Normalize both through `normalize-schema.ts`
5. Deep-equal the normalized forms
6. On mismatch: test fails with a diff showing exactly which fields diverged

### Deliberate mismatch test

Proves the validation catches real drift (acceptance criterion):

1. Deep-clone the committed JSON Schema
2. Remove a required field from the clone
3. Run the normalized comparison against the unmodified Zod schema
4. Assert the comparison fails

## CI Integration

Add `yaml-core` to the CI test list in `.github/workflows/ci.yml`. The schema validation test runs as part of `yarn test` — no new CI step or infrastructure.

## Developer Workflow

When Java records change:

1. Change the Java record in `plugin-manifest-api`
2. Run `mvn test` — schema freshness test fails
3. Run with `-Dschema.update=true` — updates committed schema in platform
4. Copy updated schema to `pages/packages/yaml-core/src/manifest/plugin-manifest.schema.json`
5. Update Zod schemas in `schema.ts` to match the new structure
6. Run `yarn test` — validation test passes (or shows exactly what's different)

Steps 4-6 are manual but infrequent — this model is stable. If a developer forgets, the first person to touch manifest types in pages will discover the stale schema.

## References

- casehubio/casehub-desiredstate#309 — parent issue (plugin-manifest-api design)
- #309 spec §Schema Authority — rationale for Java-first approach and victools choice
- #309 spec §Pages — TS type requirements and "hand-ported" directive
- `plugin-manifest-api/src/main/java/io/casehub/plugin/manifest/` — 14 Java types (source of truth)
- `packages/yaml-core/package.json` — Zod 4 already a dependency
- `.github/workflows/ci.yml` — CI configuration (yaml-core not currently in test list)
