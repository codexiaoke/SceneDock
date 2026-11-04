import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { builtinPresets } from './presets.js';
import { records, type KindName, type StudioRecord } from '../contracts/studio.js';
import { Studio, fail, hash } from '../core/studio.js';
export function builtinId(key: string) {
  const h = createHash('sha256').update(`scenedock:builtin:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const FileName = z.string().regex(/^[a-z0-9-]+\.(png|wav)$/);
const Manifest = z.object({
  version: z.literal(1),
  author: z.string(),
  license: z.string(),
  templates: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      role: z.enum(['character', 'scene', 'prop']),
      file: FileName,
      description: z.string(),
      retired: z.boolean().default(false),
    }),
  ),
  audios: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      category: z.enum(['music', 'ambience', 'sfx']),
      file: FileName,
      description: z.string(),
      loop: z.boolean(),
      bpm: z.number().nullable(),
      duration: z.number(),
    }),
  ),
});
export async function installBuiltin(studio: Studio, root: string) {
  const manifest = Manifest.parse(JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')));
  const origin = (key: string) => ({
    kind: 'builtin' as const,
    author: manifest.author,
    license: manifest.license,
    sourceUrl: null,
    key,
  });
  const time = '2026-11-03T00:00:00.000Z';
  const pending: StudioRecord[] = [];
  const retired: string[] = [];
  const record = (kind: KindName, key: string, data: unknown) => {
    const id = builtinId(key);
    const value = records[kind].parse({
      id,
      kind,
      revision: 1,
      projectId: null,
      createdAt: time,
      updatedAt: time,
      actor: 'worker',
      deleted: false,
      data,
    }) as StudioRecord;
    const previous = studio.store.record(id);
    if (
      previous &&
      (previous.deleted ||
        previous.kind !== kind ||
        previous.revision !== 1 ||
        previous.projectId !== null ||
        hash(previous.data) !== hash(value.data))
    )
      fail('BUILTIN_CONFLICT', '内置资源标识或版本不一致，保留当前资料并停止安装。', 409);
    if (!previous) pending.push(value);
    return id;
  };
  const media = async (file: string) => {
    const imported = await studio.workspace.files.import(await readFile(join(root, file)), file);
    const old = studio.store.mediaByHash(imported.sha256);
    if (old) return old.id;
    const value = { ...imported, id: builtinId(`media:${imported.sha256}`), createdAt: time };
    studio.store.saveMedia(value);
    return value.id;
  };
  for (const p of builtinPresets) record('style', p.key, p.data);
  for (const a of manifest.templates) {
    const common = {
      title: a.title,
      tags: ['内置', '插画'],
      references: [],
      origin: origin(a.key),
    };
    const subjectId = record('subject', `${a.key}:subject`, {
      ...common,
      role: a.role,
      description: a.description,
    });
    const lookId = record('look', `${a.key}:look`, {
      ...common,
      subjectId,
      description: a.description,
      scope: '',
    });
    const assetId = record('asset', a.key, {
      ...common,
      lookId,
      mediaId: await media(a.file),
      source: a.description,
      parentAssetId: null,
      videoReference: (
        { character: 'character-board', scene: 'empty-scene-2x2', prop: 'prop' } as const
      )[a.role],
    });
    if (a.retired) retired.push(subjectId, lookId, assetId);
  }
  for (const a of manifest.audios)
    record('audio', a.key, {
      title: a.title,
      tags: ['内置', '原创合成'],
      references: [],
      category: a.category,
      mediaId: await media(a.file),
      description: a.description,
      loop: a.loop,
      bpm: a.bpm,
      origin: origin(a.key),
    });
  studio.store.transaction(() => {
    for (const r of pending) {
      studio.validate(r);
      studio.store.saveRecord(r);
    }
    for (const id of retired) studio.store.saveDurable('builtin-retired', id, { retired: true });
  });
  return manifest;
}
