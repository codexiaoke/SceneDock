import { pathToFileURL } from 'node:url';
import { mkdir, readFile, writeFile, chmod, copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';

// 固定发行目录和发布方 SHA-256；不跟随 latest。其它构建目标在打包前同样核验配置。
const macArm = {
  base: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/',
  ffmpeg: 'c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924',
};
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function retry<T>(work: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await work();
    } catch (error) {
      last = error;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw last;
}
async function download(url: string) {
  const curl = promisify(execFile);
  const head = await retry(() =>
    fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(15000) }),
  );
  const size = Number(head.headers.get('content-length'));
  if (!head.ok || !Number.isSafeInteger(size) || size < 1 || size > 200 * 1024 * 1024)
    throw new Error('运行时大小无法核验。');
  const partDir = resolve('.cache', 'media-download', digest(Buffer.from(url)));
  await mkdir(partDir, { recursive: true });
  const chunkSize = 1024 * 1024,
    chunks: Uint8Array[] = Array(Math.ceil(size / chunkSize));
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, chunks.length) }, async () => {
      while (next < chunks.length) {
        const index = next++,
          start = index * chunkSize,
          end = Math.min(size - 1, start + chunkSize - 1),
          part = join(partDir, String(index));
        try {
          const cached = await readFile(part);
          if (cached.length === end - start + 1) {
            chunks[index] = cached;
            continue;
          }
        } catch {}
        chunks[index] = await retry(async () => {
          let bytes: Uint8Array;
          try {
            const r = await fetch(url, {
              headers: { Range: `bytes=${start}-${end}` },
              signal: AbortSignal.timeout(20000),
            });
            if (
              r.status !== 206 ||
              r.headers.get('content-range') !== `bytes ${start}-${end}/${size}`
            )
              throw new Error('运行时下载范围无效。');
            bytes = new Uint8Array(await r.arrayBuffer());
          } catch {
            const r = await curl(
              'curl',
              [
                '--fail',
                '--location',
                '--http1.1',
                '--range',
                `${start}-${end}`,
                '--max-time',
                '30',
                '--silent',
                '--show-error',
                url,
              ],
              { encoding: 'buffer', maxBuffer: chunkSize + 65536, timeout: 35000 },
            );
            bytes = r.stdout;
          }
          if (bytes.length !== end - start + 1) throw new Error('运行时下载不完整。');
          await writeFile(part, bytes);
          return bytes;
        });
      }
    }),
  );
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const b of chunks) {
    bytes.set(b, offset);
    offset += b.length;
  }
  return bytes;
}
export async function prepareMediaRuntime() {
  const directory = resolve('.cache', 'media-runtime', `${process.platform}-${process.arch}`);
  await mkdir(directory, { recursive: true });
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    for (const name of ['ffmpeg'] as const) {
      const zipPath = join(directory, `${name}.zip`);
      let bytes: Uint8Array;
      try {
        bytes = await readFile(zipPath);
        if (digest(bytes) !== macArm[name]) throw new Error('cache mismatch');
      } catch {
        bytes = await download(`${macArm.base}${name}.zip`);
        if (digest(bytes) !== macArm[name]) throw new Error(`${name} 发布摘要不符。`);
        await writeFile(zipPath, bytes);
      }
      const entries = unzipSync(bytes, {
        filter: (file) =>
          file.name === name ||
          file.name.endsWith(`/${name}`) ||
          /licen[sc]e|copying|readme/i.test(file.name),
      });
      const binary = Object.entries(entries).find(
        ([path]) => path === name || path.endsWith(`/${name}`),
      );
      if (!binary) throw new Error(`发行包缺少 ${name}。`);
      await writeFile(join(directory, name), binary[1]);
      await chmod(join(directory, name), 0o755);
      const notices = Object.entries(entries)
        .filter(([path]) => /licen[sc]e|copying|readme/i.test(path))
        .map(([path, b]) => `${path}\n${Buffer.from(b).toString('utf8')}`);
      await writeFile(
        join(directory, `${name}.NOTICES.txt`),
        `Source/build: https://git.martin-riedl.de/ffmpeg/build-script\nRelease: ${macArm.base}\nArchive SHA256: ${macArm[name]}\nFFmpeg source: https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz\n${notices.join('\n')}`,
      );
    }
    const require = createRequire(import.meta.url),
      probe = require('@ffprobe-installer/ffprobe').path as string;
    await copyFile(probe, join(directory, 'ffprobe'));
    await chmod(join(directory, 'ffprobe'), 0o755);
    await writeFile(
      join(directory, 'ffprobe.NOTICES.txt'),
      '@ffprobe-installer/darwin-arm64 5.0.1; FFprobe 4.4.1; LGPL-2.1\nSource: https://ffmpeg.org/releases/ffmpeg-4.4.1.tar.xz\n',
    );
    await copyFile(resolve('licenses/FFmpeg-GPL-3.0.txt'), join(directory, 'COPYING.GPLv3'));
    await copyFile(resolve('licenses/FFmpeg-LGPL-2.1.txt'), join(directory, 'COPYING.LGPLv2.1'));
  } else {
    const require = createRequire(import.meta.url);
    const ffmpegPath = require('ffmpeg-static') as string;
    try {
      await readFile(ffmpegPath);
    } catch {
      execFileSync(process.execPath, [require.resolve('ffmpeg-static/install.js')], {
        stdio: 'inherit',
      });
    }
    for (const [name, path] of [
      ['ffmpeg', require('ffmpeg-static')],
      ['ffprobe', require('@ffprobe-installer/ffprobe').path],
    ] as const) {
      await copyFile(path, join(directory, `${name}${process.platform === 'win32' ? '.exe' : ''}`));
      await chmod(join(directory, `${name}${process.platform === 'win32' ? '.exe' : ''}`), 0o755);
    }
  }
  await copyFile(resolve('licenses/FFmpeg-GPL-3.0.txt'), join(directory, 'COPYING.GPLv3'));
  await copyFile(resolve('licenses/FFmpeg-LGPL-2.1.txt'), join(directory, 'COPYING.LGPLv2.1'));
  for (const name of ['ffmpeg', 'ffprobe']) {
    const version = execFileSync(
      join(directory, `${name}${process.platform === 'win32' ? '.exe' : ''}`),
      ['-version'],
      { encoding: 'utf8' },
    );
    if (version.includes('--enable-nonfree'))
      throw new Error(
        '此平台下载的媒体二进制包含 nonfree 配置，不能进入发行包。请提供可再分发构建。',
      );
    await writeFile(join(directory, `${name}.VERSION.txt`), version);
  }
  return directory;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await prepareMediaRuntime();
