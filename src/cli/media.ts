import { open, writeFile, unlink } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { Media, Id } from '../contracts/workspace.js';
import { SceneDockClient } from '../client/client.js';
import type { Runtime } from '../server/config.js';

export async function importLocalMedia(runtime: Runtime, path: string) {
  if (!isAbsolute(path)) throw new Error('媒体路径须是本机绝对路径。');
  const file = await open(path, 'r');
  let bytes: Buffer;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 150 * 1024 * 1024)
      throw new Error('请选择大于0且不超过150MB的普通媒体文件。');
    bytes = await file.readFile();
  } finally {
    await file.close();
  }
  const body = new FormData();
  body.set('file', new Blob([new Uint8Array(bytes)]), basename(path));
  const response = await fetch(`http://127.0.0.1:${runtime.port}/api/media/import`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${runtime.token}`, 'X-SceneDock-Actor': 'cli' },
    body,
    signal: AbortSignal.timeout(120000),
    redirect: 'error',
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? '媒体导入失败。');
  return Media.parse(result.result);
}

export async function exportLocalMedia(runtime: Runtime, mediaId: string, path: string) {
  Id.parse(mediaId);
  if (!isAbsolute(path)) throw new Error('输出路径须是本机绝对路径。');
  const base = `http://127.0.0.1:${runtime.port}`;
  const media = await new SceneDockClient(base, runtime.token, 'cli').call('media_read', {
    mediaId,
  });
  const response = await fetch(`${base}/media/${mediaId}`, {
    headers: { Authorization: `Bearer ${runtime.token}` },
    signal: AbortSignal.timeout(120000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('媒体取回失败。');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (
    bytes.byteLength !== media.size ||
    createHash('sha256').update(bytes).digest('hex') !== media.sha256
  )
    throw new Error('媒体内容与正式摘要不符，未保存。');
  // wx 拒绝覆盖已有文件。仅清理本次已成功创建的文件。
  const output = await open(path, 'wx', 0o600);
  try {
    await writeFile(output, bytes);
  } catch (error) {
    await output.close();
    await unlink(path);
    throw error;
  }
  await output.close();
  return { media, path };
}
