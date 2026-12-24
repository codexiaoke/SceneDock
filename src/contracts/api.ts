import { z } from 'zod';
import { inputs as workspaceInputs, outputs as workspaceOutputs } from './workspace.js';
import { descriptions } from './descriptions.js';
import { studioInputs, studioOutputs } from './studio.js';
import { productionInputs, productionOutputs } from './production.js';
import { libraryInputs, libraryOutputs } from './library.js';
import { Id, Media } from './workspace.js';
import { Ref } from './common.js';
import { traits } from './operations.js';
export const Artifact = z
  .object({
    id: Id,
    name: z.string(),
    mime: z.string(),
    sha256: z.string(),
    size: z.number().int().nonnegative(),
    createdAt: z.string(),
  })
  .strict();
export const DeliveryManifest = z
  .object({
    format: z.literal('scenedock-delivery'),
    version: z.literal(1),
    sequence: Ref,
    media: Media,
    subtitles: Artifact,
    otio: Artifact,
    bundle: Artifact,
  })
  .strict();
export const inputs = {
  ...workspaceInputs,
  ...studioInputs,
  ...productionInputs,
  ...libraryInputs,
  archive_export: z
    .object({ mutationId: Id, projectId: Id, expectedRevision: z.number().int().nonnegative() })
    .strict(),
  archive_import: z.object({ mutationId: Id, artifactId: Id }).strict(),
};
export const outputs = {
  ...workspaceOutputs,
  ...studioOutputs,
  ...productionOutputs,
  ...libraryOutputs,
  archive_export: Artifact,
  archive_import: z
    .object({ projectId: Id, records: z.number(), canvases: z.number(), media: z.number() })
    .strict(),
};
export type Operation = keyof typeof inputs;
export type Input<K extends Operation> = z.input<(typeof inputs)[K]>;
export type Output<K extends Operation> = z.infer<(typeof outputs)[K]>;
export const toolDescriptions: Partial<Record<Operation, string>> = Object.fromEntries(
  (Object.keys(inputs) as Operation[])
    .filter((n) => traits(n).mcp !== false)
    .map((n) => [n, descriptions[n as Exclude<Operation, 'canvas_read'>]]),
);
