import { z } from 'zod';
import { Ref, Id } from './common.js';

/** 预设文字在 H3 提示中的位置：description 为 detailed_description（纯文本模式为 integrated_multimodal_description）。 */
export const PresetPlacement = z
  .object({
    field: z.enum(['description', 'soundscape', 'music', 'subjects']),
    at: z.enum(['start', 'end']),
  })
  .strict();
export const StyleCategory = z.enum([
  'visual',
  'camera',
  'lighting',
  'creative',
  'sound',
  'voice',
  'effect',
  'prompt',
]);
export const AudioCategory = z.enum(['music', 'ambience', 'sfx', 'dialogue']);
export const LibraryOrigin = z
  .object({
    kind: z.enum(['builtin', 'user', 'external']),
    author: z.string().max(120),
    license: z.string().max(200),
    sourceUrl: z.string().url().max(2000).nullable(),
    key: z.string().max(100).optional(),
  })
  .strict();
export const PresetOption = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    label: z.string().min(1).max(40),
    choices: z.array(z.string().min(1).max(120)).min(1).max(16),
    default: z.string().min(1).max(120),
  })
  .strict();
export const PresetValues = z
  .array(z.object({ name: PresetOption.shape.name, value: z.string().max(120) }).strict())
  .max(12);
export const PresetUse = z
  .object({
    id: Id,
    preset: Ref,
    title: z.string().min(1).max(120),
    category: StyleCategory,
    values: PresetValues,
    text: z.string().min(1).max(20000),
    shot: z.number().int().positive().optional(),
  })
  .strict();
export const ClipTransition = z
  .object({
    kind: z.enum(['cut', 'dip-black', 'dip-white']),
    duration: z.number().min(0.1).max(2),
  })
  .strict();
export const LibraryPreferences = z
  .object({
    revision: z.number().int().nonnegative(),
    favorites: z.array(Id).max(2000),
    recent: z.array(z.object({ id: Id, at: z.string() }).strict()).max(100),
  })
  .strict();

export const LIBRARY_PREFERENCES_ID = '014de775-e06f-5ed4-9c82-b2c9f1fc8404';
