import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import type { MediaFiles } from '../../core/ports.js';
import type { MediaRecord } from '../../contracts/workspace.js';
import { DomainError } from '../../core/errors.js';

const allowed = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
]);
export class LocalMediaFiles implements MediaFiles {
  constructor(private root: string) {}
  async import(bytes: Uint8Array, name: string): Promise<MediaRecord> {
    if (!bytes.length || bytes.length > 150 * 1024 * 1024)
      throw new DomainError('FILE_SIZE', '文件须大于 0 且不超过 150 MB。');
    let type: Awaited<ReturnType<typeof fileTypeFromBuffer>>;
    try {
      type = await fileTypeFromBuffer(bytes);
    } catch {
      throw new DomainError('FILE_TYPE', '文件不完整，或无法识别其真实格式。');
    }
    if (!type || !allowed.has(type.mime))
      throw new DomainError(
        'FILE_TYPE',
        '支持 PNG、JPEG、WebP 图片，MP4、WebM 视频，以及 WAV、MP3 音频；文件类型以真实文件头为准。',
      );
    const kind = type.mime.startsWith('image/')
      ? 'image'
      : type.mime.startsWith('audio/')
        ? 'audio'
        : 'video';
    if (kind === 'image' && bytes.length > 20 * 1024 * 1024)
      throw new DomainError('FILE_SIZE', '图片请控制在 20 MB 以内。');
    const value: MediaRecord = {
      id: randomUUID(),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      name: name.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || '未命名素材',
      kind,
      mime: type.mime,
      extension: type.ext,
      size: bytes.length,
      createdAt: new Date().toISOString(),
    };
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    // 文件名即内容摘要。已有文件内容一致时复用；缺失或不完整（上次写入中断、磁盘已满）时，
    // 先写临时文件再原子改名，其他读取方不会看到半截内容。
    const path = this.path(value);
    let intact = false;
    try {
      intact =
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex') === value.sha256;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (!intact) {
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
        await rename(temporary, path);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    }
    return value;
  }
  path(media: MediaRecord) {
    if (!/^[a-f0-9]{64}$/.test(media.sha256) || !/^[a-z0-9]{1,10}$/.test(media.extension))
      throw new DomainError('MEDIA_PATH', '媒体摘要或扩展名无效。');
    return join(this.root, `${media.sha256}.${media.extension}`);
  }
}
