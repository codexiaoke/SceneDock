import { z } from 'zod';
import { Id, Ref } from './common.js';
import { CanvasNode, Position } from './workspace.js';
import { records, RecordSummary } from './studio.js';
import {
  StyleCategory,
  AudioCategory,
  LibraryOrigin,
  LibraryPreferences,
  PresetValues,
} from './library-data.js';
const Mutation = { mutationId: Id };
const Cursor = z.object({ key: z.string().max(300), id: Id }).strict();
const ResourceSummary = z
  .object({
    ...RecordSummary.shape,
    kind: z.enum(['style', 'audio', 'asset']),
    category: z.union([StyleCategory, AudioCategory, z.enum(['character', 'scene', 'prop'])]),
    summary: z.string().max(500),
    origin: LibraryOrigin,
    previewKey: z.string().nullable(),
    mediaId: Id.nullable(),
    duration: z.number().nonnegative().nullable(),
  })
  .strict();
export const libraryInputs = {
  resource_search: z
    .object({
      projectId: Id.nullable().optional(),
      kind: z.enum(['style', 'audio', 'asset']).optional(),
      category: z.union([StyleCategory, AudioCategory]).optional(),
      role: z.enum(['character', 'scene', 'prop']).optional(),
      collection: z.enum(['all', 'builtin', 'mine', 'favorites', 'recent']).default('all'),
      query: z.string().max(200).default(''),
      tags: z.array(z.string().max(40)).max(40).default([]),
      after: Cursor.optional(),
      limit: z.number().int().min(1).max(60).default(24),
    })
    .strict(),
  library_preferences_read: z.object({}).strict(),
  library_favorite_set: z.object({ ...Mutation, target: Ref, favorite: z.boolean() }).strict(),
  preset_apply: z
    .object({
      ...Mutation,
      canvasId: Id,
      node: Ref,
      preset: Ref,
      values: PresetValues.default([]),
      mode: z.enum(['replace', 'append']).default('replace'),
      useId: Id.optional(),
    })
    .strict(),
  preset_remove: z
    .object({
      ...Mutation,
      canvasId: Id,
      node: Ref,
      useId: Id,
      keepText: z.boolean().default(false),
    })
    .strict(),
  audio_add_to_sequence: z
    .object({
      ...Mutation,
      audio: Ref,
      sequence: Ref,
      at: z.number().nonnegative(),
      in: z.number().nonnegative(),
      duration: z.number().positive(),
      gain: z.number().min(0).max(4).default(1),
    })
    .strict(),
  library_template_use: z
    .object({
      ...Mutation,
      asset: Ref,
      projectId: Id.nullable(),
      title: z.string().trim().min(1).max(120),
      canvasId: Id.optional(),
      position: Position.optional(),
    })
    .strict(),
  media_waveform: z
    .object({ mediaId: Id, bins: z.number().int().min(32).max(256).default(128) })
    .strict(),
};
export const libraryOutputs = {
  resource_search: z
    .object({
      items: z.array(ResourceSummary),
      next: Cursor.nullable(),
      total: z.number().int().nonnegative(),
    })
    .strict(),
  library_preferences_read: LibraryPreferences,
  library_favorite_set: LibraryPreferences,
  preset_apply: CanvasNode,
  preset_remove: CanvasNode,
  audio_add_to_sequence: records.sequence,
  library_template_use: z
    .object({
      subject: records.subject,
      look: records.look,
      asset: records.asset,
      node: CanvasNode.optional(),
    })
    .strict(),
  media_waveform: z
    .object({
      mediaId: Id,
      sha256: z.string(),
      duration: z.number().nonnegative(),
      analyzedDuration: z.number().nonnegative(),
      peaks: z.array(z.number().min(0).max(1)).max(256),
    })
    .strict(),
};
export type LibraryOperation = keyof typeof libraryInputs;
