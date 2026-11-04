import { z } from 'zod';
import { Id, Ref } from './common.js';
export const Model = z.enum(['seedance-2.0', 'seedance-fast', 'seedance-mini', 'seedance-2.5']);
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
    model: Model,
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
  })
  .strict();
