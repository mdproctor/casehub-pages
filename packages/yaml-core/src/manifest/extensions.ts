import { z } from 'zod';
import type { PluginManifest } from './schema.js';

export const PlaybookExtensionSchema = z.object({
  displayName: z.string(),
  category: z.string(),
  triggerType: z.enum(['VOICE', 'EVENT', 'SCHEDULE', 'MANUAL']).optional(),
  hero: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    icon: z.string().optional(),
  }).optional(),
  estimated: z.string().optional(),
});
export type PlaybookExtension = z.infer<typeof PlaybookExtensionSchema>;

export const TutorialExtensionSchema = z.object({
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
  area: z.string(),
  estimated: z.string().optional(),
  contentType: z.enum(['slides-only', 'hands-on', 'yaml-editor']),
});
export type TutorialExtension = z.infer<typeof TutorialExtensionSchema>;

export function getPlaybookExtension(m: PluginManifest): PlaybookExtension | null {
  const raw = m.extensions?.playbook;
  if (!raw) return null;
  const result = PlaybookExtensionSchema.safeParse(raw);
  return result.success ? result.data : null;
}

export function getTutorialExtension(m: PluginManifest): TutorialExtension | null {
  const raw = m.extensions?.tutorial;
  if (!raw) return null;
  const result = TutorialExtensionSchema.safeParse(raw);
  return result.success ? result.data : null;
}
