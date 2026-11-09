import { createHash } from 'node:crypto';
import { builtinPresets } from './presets.js';
import { records, type KindName, type StudioRecord } from '../contracts/studio.js';
import { Studio, fail, hash } from '../core/studio.js';
export function builtinId(key: string) {
  const h = createHash('sha256').update(`scenedock:builtin:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/**
 * 安装内置文字预设（v2：H3 英文正文）。不在当前集合中的旧内置记录——v1 中文 Seedance 预设，以及早期
 * 程序绘制的人物/场景/道具示意板和合成音频——保留原样以维持引用与副本来源，但标记为退出目录，不能再新建副本。
 */
export async function installBuiltin(studio: Studio) {
  const time = '2026-11-03T00:00:00.000Z';
  const pending: StudioRecord[] = [];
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
  };
  for (const p of builtinPresets) record('style', p.key, p.data);
  const current = new Set(builtinPresets.map((p) => builtinId(p.key)));
  const legacy = studio.store
    .records()
    .filter(
      (r) =>
        ['subject', 'look', 'asset', 'audio', 'style'].includes(r.kind) &&
        'origin' in r.data &&
        r.data.origin?.kind === 'builtin' &&
        !current.has(r.id) &&
        !studio.store.durable<{ retired: boolean }>('builtin-retired', r.id)?.retired,
    );
  studio.store.transaction(() => {
    for (const r of pending) {
      studio.validate(r);
      studio.store.saveRecord(r);
    }
    for (const r of legacy) studio.store.saveDurable('builtin-retired', r.id, { retired: true });
  });
  return { presets: builtinPresets.length, retired: legacy.length };
}
