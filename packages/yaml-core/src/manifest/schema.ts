import { z } from 'zod';

// --- Enums ---

export const ConflictKindSchema = z.enum(['DUPLICATE_PROVIDER', 'VERSION_INCOMPATIBILITY']);
export type ConflictKind = z.infer<typeof ConflictKindSchema>;

export const ContentModeSchema = z.enum(['REFERENCED', 'STORED']);
export type ContentMode = z.infer<typeof ContentModeSchema>;

export const LifecycleStatusSchema = z.enum(['ACTIVE', 'DEPRECATED', 'SUPERSEDED']);
export type LifecycleStatus = z.infer<typeof LifecycleStatusSchema>;

// --- Leaf records ---

export const CapabilitySchema = z.object({
  namespace: z.string(),
  name: z.string(),
  constraint: z.string().nullable(),
});
export type Capability = z.infer<typeof CapabilitySchema>;

export const PluginCoordinatesSchema = z.object({
  groupId: z.string(),
  artifactId: z.string(),
  version: z.string(),
});
export type PluginCoordinates = z.infer<typeof PluginCoordinatesSchema>;

export const PluginIdentitySchema = z.object({
  name: z.string(),
  version: z.string(),
  coordinates: PluginCoordinatesSchema.nullable(),
});
export type PluginIdentity = z.infer<typeof PluginIdentitySchema>;

// --- Composite records ---

export const PluginCapabilitiesSchema = z.object({
  provides: z.array(CapabilitySchema),
  requires: z.array(CapabilitySchema),
});
export type PluginCapabilities = z.infer<typeof PluginCapabilitiesSchema>;

export const PluginDiscoverabilitySchema = z.object({
  description: z.string().nullable(),
  intentPatterns: z.array(z.string()),
  tags: z.array(z.string()),
  inputSchema: z.record(z.string(), z.unknown()).nullable(),
  outputSchema: z.record(z.string(), z.unknown()).nullable(),
});
export type PluginDiscoverability = z.infer<typeof PluginDiscoverabilitySchema>;

export const PluginContentSchema = z.object({
  mode: ContentModeSchema,
  format: z.string(),
  location: z.string().nullable(),
});
export type PluginContent = z.infer<typeof PluginContentSchema>;

export const PluginLifecycleSchema = z.object({
  status: LifecycleStatusSchema,
  supersededBy: PluginIdentitySchema.nullable(),
});
export type PluginLifecycle = z.infer<typeof PluginLifecycleSchema>;

// --- Root aggregate ---

export const PluginManifestSchema = z.object({
  identity: PluginIdentitySchema,
  capabilities: PluginCapabilitiesSchema,
  discoverability: PluginDiscoverabilitySchema,
  content: PluginContentSchema,
  lifecycle: PluginLifecycleSchema,
  extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});
export type PluginManifest = z.infer<typeof PluginManifestSchema>;

// --- Independent top-level type ---

export const ConflictSchema = z.object({
  provider1: PluginIdentitySchema,
  provider2: PluginIdentitySchema,
  contested: CapabilitySchema,
  kind: ConflictKindSchema,
});
export type Conflict = z.infer<typeof ConflictSchema>;
