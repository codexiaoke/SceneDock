import { z } from 'zod';
import { Id, Ref } from './common.js';
export const Model = z.enum([
  'seedance-2.0',
  'seedance-fast',
  'seedance-mini',
  'seedance-2.5',
  'h3',
]);
export const AUTODL_COMFY = 'https://www.autodl.art/api/v1/comfyui/comfyui_workflow';
export const H3_WORKFLOW = 'minimax_h3_image_audio_to_video_v2_15s' as const;
export const H3Parameters = z
  .object({
    workflowId: z.literal(H3_WORKFLOW),
    duration: z.number().int().min(1).max(15),
    resolution: z.enum(['480p横', '768p横', '480p竖', '768p竖']),
    seed: z.number().int().min(0).max(999999999999999).nullable(),
  })
  .strict();
export const H3Draft = H3Parameters.omit({ duration: true })
  .extend({
    audioReferences: z.array(Ref).max(3),
  })
  .strict();
export const H3_DEFAULTS: z.infer<typeof H3Draft> = {
  workflowId: H3_WORKFLOW,
  resolution: '768p横',
  seed: null,
  audioReferences: [],
};
// 方舟视频教程的图片参考技术边界；不代表人脸接收资格或视觉审查通过。
export const SEEDANCE_IMAGE_LIMITS = {
  minSide: 300,
  maxSide: 6000,
  minRatio: 0.4,
  maxRatio: 2.5,
} as const;
export const MODEL_SPECS = [
  {
    model: 'seedance-2.0',
    modelIds: ['doubao-seedance-2-0-260128'],
    resolutions: ['480p', '720p', '1080p'],
    maxImages: 9,
  },
  {
    model: 'seedance-fast',
    modelIds: ['doubao-seedance-2-0-fast-260128'],
    resolutions: ['480p', '720p'],
    maxImages: 9,
  },
  {
    model: 'seedance-mini',
    modelIds: ['doubao-seedance-2-0-mini-260615'],
    resolutions: ['480p', '720p'],
    maxImages: 9,
  },
  {
    model: 'seedance-2.5',
    modelIds: ['doubao‑seedance‑2‑5‑260628', 'doubao-seedance-2-5-260628'],
    resolutions: ['480p', '720p', '1080p'],
    maxImages: 30,
  },
] as const;
export const Parameters = z
  .object({
    model: Model.exclude(['h3']),
    modelId: z.enum([
      'doubao-seedance-2-0-260128',
      'doubao-seedance-2-0-fast-260128',
      'doubao-seedance-2-0-mini-260615',
      'doubao-seedance-2-5-260628',
      'doubao‑seedance‑2‑5‑260628',
    ]),
    duration: z.number().int().min(4).max(15),
    resolution: z.enum(['480p', '720p', '1080p']),
    ratio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive']),
    audio: z.boolean(),
    watermark: z.boolean(),
  })
  .strict();
export const ComfyValue = z.discriminatedUnion('type', [
  z.object({ name: z.string(), type: z.literal('text'), value: z.string().max(20000) }).strict(),
  z.object({ name: z.string(), type: z.literal('number'), value: z.number().finite() }).strict(),
  z.object({ name: z.string(), type: z.literal('image'), asset: Ref }).strict(),
]);

export const GenerationDraft = z
  .object({
    providerId: Id.nullable(),
    modelId: Parameters.shape.modelId.nullable(),
    resolution: Parameters.shape.resolution,
    audio: z.boolean(),
    watermark: z.boolean(),
    tempo: z.enum(['1.5x', 'as-written']),
    workflow: Ref.nullable(),
    comfyValues: z.array(ComfyValue).max(30),
    comfyPromptInput: z.string().min(1).max(120).optional(),
    comfyDurationInput: z.string().min(1).max(120).optional(),
    hosted: H3Draft.optional(),
  })
  .strict();

export function generationDefaults(
  model: z.infer<typeof Model> | null,
  providerId: string | null = null,
): z.infer<typeof GenerationDraft> {
  const spec = MODEL_SPECS.find((s) => s.model === model);
  return {
    providerId,
    modelId: spec?.modelIds[0] ?? null,
    resolution: '720p',
    audio: true,
    watermark: false,
    tempo: '1.5x',
    workflow: null,
    comfyValues: [],
    ...(model === 'h3' ? { hosted: structuredClone(H3_DEFAULTS) } : {}),
  };
}
