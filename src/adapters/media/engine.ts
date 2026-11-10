import type { MutationReceipt } from '../../core/ports.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir, mkdtemp, rm, cp } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import type { MediaRecord } from '../../contracts/workspace.js';
import type { RecordOf } from '../../contracts/studio.js';
import type { StudioStore } from '../../core/ports.js';
import { Workspace } from '../../core/workspace.js';
import { Studio, fail } from '../../core/studio.js';
import { Inspection, Evidence } from '../../contracts/production.js';
import type { z } from 'zod';
import { zipSync } from 'fflate';
import { DeliveryManifest } from '../../contracts/api.js';

const run = promisify(execFile),
  require = createRequire(import.meta.url);
export function mediaBinary(kind: 'ffmpeg' | 'ffprobe') {
  const bundled = fileURLToPath(
    new URL(`../runtime/${kind}${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url),
  );
  if (existsSync(bundled)) return bundled;
  const cached = fileURLToPath(
    new URL(
      `../../../.cache/media-runtime/${process.platform}-${process.arch}/${kind}${process.platform === 'win32' ? '.exe' : ''}`,
      import.meta.url,
    ),
  );
  if (existsSync(cached)) return cached;
  return kind === 'ffmpeg'
    ? (require('ffmpeg-static') as string)
    : (require('@ffprobe-installer/ffprobe').path as string);
}
export function systemSubtitleFont() {
  const candidates =
    process.platform === 'darwin'
      ? [
          '/System/Library/Fonts/PingFang.ttc',
          '/System/Library/Fonts/STHeiti Medium.ttc',
          '/System/Library/Fonts/Supplemental/Songti.ttc',
        ]
      : process.platform === 'win32'
        ? [
            join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', 'msyh.ttc'),
            join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts', 'simhei.ttf'),
          ]
        : [
            '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
            '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
            '/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf',
          ];
  return candidates.find((path) => existsSync(path));
}
export interface Artifact {
  id: string;
  name: string;
  mime: string;
  sha256: string;
  size: number;
  createdAt: string;
}
export class MediaEngine {
  constructor(
    readonly root: string,
    readonly store: StudioStore,
    readonly workspace: Workspace,
    readonly studio: Studio,
  ) {}
  async waveform(id: string, bins: number) {
    const media = await this.verified(id),
      info = await this.inspect(id);
    if (media.kind !== 'audio' || info.duration === null || !info.hasAudio)
      fail('MEDIA_TYPE', '请选择可解码的声音文件。');
    const key = `${id}:${media.sha256}:${bins}`,
      old = this.store.durable<{
        mediaId: string;
        sha256: string;
        duration: number;
        analyzedDuration: number;
        peaks: number[];
      }>('waveform', key);
    if (old) return old;
    const analyzedDuration = Math.min(info.duration, 300);
    const { stdout } = await run(
      mediaBinary('ffmpeg'),
      [
        '-v',
        'error',
        '-nostdin',
        '-i',
        this.workspace.files.path(media),
        '-t',
        String(analyzedDuration),
        '-vn',
        '-ac',
        '1',
        '-ar',
        '8000',
        '-f',
        'f32le',
        'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 10 * 1024 * 1024, timeout: 30000 },
    );
    const count = Math.floor(stdout.length / 4),
      peaks = Array.from({ length: bins }, (_, i) => {
        let peak = 0;
        for (let j = Math.floor((i * count) / bins); j < Math.floor(((i + 1) * count) / bins); j++)
          peak = Math.max(peak, Math.abs(stdout.readFloatLE(j * 4)));
        return Math.min(1, peak);
      });
    const result = {
      mediaId: id,
      sha256: media.sha256,
      duration: info.duration,
      analyzedDuration,
      peaks,
    };
    this.store.saveDurable('waveform', key, result);
    return result;
  }
  private evidence(id: string, source: z.infer<typeof Evidence>) {
    const sources =
      this.store.durable<{ sources: z.infer<typeof Evidence>[] }>('evidence', id)?.sources ?? [];
    if (!sources.some((s) => JSON.stringify(s) === JSON.stringify(source))) {
      if (sources.length >= 1000) fail('EVIDENCE_LIMIT', '同文件的来源记录已达上限。');
      sources.push(Evidence.parse(source));
    }
    this.store.saveDurable('evidence', id, { sources });
  }
  async read(id: string) {
    const media = this.store.media(id);
    if (!media) fail('MEDIA_NOT_FOUND', '媒体不存在。', 404);
    const bytes = await readFile(this.workspace.files.path(media));
    if (
      bytes.length !== media.size ||
      createHash('sha256').update(bytes).digest('hex') !== media.sha256
    )
      fail('MEDIA_CORRUPT', '媒体文件与保存摘要不符。', 409);
    return bytes;
  }
  private async importEvidence(
    bytes: Uint8Array,
    name: string,
    source: z.infer<typeof Evidence>,
    receipt?: MutationReceipt,
  ) {
    const file = await this.workspace.files.import(bytes, name);
    return this.store.transaction(() => {
      const existing = this.store.mediaByHash(file.sha256),
        result = existing ?? file;
      if (!existing) this.store.saveMedia(result);
      this.evidence(result.id, source);
      if (receipt) this.store.saveMutation(receipt.id, receipt.digest, result);
      return result;
    });
  }
  async verified(id: string): Promise<MediaRecord> {
    const media = this.store.media(id);
    if (!media) fail('MEDIA_NOT_FOUND', '媒体不存在。', 404);
    return this.verifiedRecord(media);
  }
  async verifiedRecord(media: MediaRecord): Promise<MediaRecord> {
    const bytes = await readFile(this.workspace.files.path(media));
    if (
      bytes.length !== media.size ||
      createHash('sha256').update(bytes).digest('hex') !== media.sha256
    )
      fail('MEDIA_CORRUPT', '媒体文件与保存摘要不符。', 409);
    return media;
  }
  async inspect(id: string) {
    const media = await this.verified(id);
    return this.inspectRecord(media);
  }
  async inspectRecord(media: MediaRecord, persist = true) {
    await this.verifiedRecord(media);
    const { stdout } = await run(
      mediaBinary('ffprobe'),
      [
        '-v',
        'error',
        '-show_format',
        '-show_streams',
        '-of',
        'json',
        this.workspace.files.path(media),
      ],
      { timeout: 30000, maxBuffer: 2 * 1024 * 1024 },
    );
    const value = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: { codec_type?: string; width?: number; height?: number; duration?: string }[];
    };
    const video = value.streams?.find((s) => s.codec_type === 'video'),
      seconds = Number(value.format?.duration ?? video?.duration);
    const result = Inspection.parse({
      mediaId: media.id,
      sha256: media.sha256,
      duration: Number.isFinite(seconds) && seconds >= 0 ? seconds : null,
      width: video?.width ?? null,
      height: video?.height ?? null,
      hasAudio: value.streams?.some((s) => s.codec_type === 'audio') ?? false,
      hasVideo: !!video,
    });
    if (persist) this.store.saveDurable('inspection', media.id, result);
    return result;
  }
  private async temporary<T>(work: (dir: string) => Promise<T>) {
    await mkdir(join(this.root, 'tmp'), { recursive: true, mode: 0o700 });
    const dir = await mkdtemp(join(this.root, 'tmp', 'media-'));
    try {
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  async frame(id: string, at: number, receipt?: MutationReceipt) {
    const media = await this.verified(id),
      info = await this.inspect(id);
    if (media.kind !== 'video' || !info.hasVideo || info.duration === null || at >= info.duration)
      fail('FRAME_RANGE', '抽帧时间超出视频范围。');
    return this.temporary(async (dir) => {
      const path = join(dir, 'frame.png');
      const extract = async (time: number) =>
        run(
          mediaBinary('ffmpeg'),
          [
            '-y',
            '-v',
            'error',
            '-nostdin',
            '-ss',
            String(time),
            '-i',
            this.workspace.files.path(media),
            '-map',
            '0:v:0',
            '-frames:v',
            '1',
            path,
          ],
          { timeout: 30000 },
        );
      await extract(at);
      let actualAt = at;
      if (!existsSync(path)) {
        // A valid selection near EOF can lie after the last frame timestamp.
        // Read bounded tail packet metadata, then seek to that real frame.
        try {
          const probe = await run(
            mediaBinary('ffprobe'),
            [
              '-v',
              'error',
              '-select_streams',
              'v:0',
              '-read_intervals',
              `${Math.max(0, at - 5)}%`,
              '-show_entries',
              'packet=pts_time:stream=start_time',
              '-of',
              'json',
              this.workspace.files.path(media),
            ],
            { timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
          );
          const raw = JSON.parse(probe.stdout) as {
            streams?: { start_time?: string }[];
            packets?: { pts_time?: string }[];
          };
          const offset = Number(raw.streams?.[0]?.start_time ?? 0) || 0;
          const times = (raw.packets ?? [])
            .map((p) => Number(p.pts_time) - offset)
            .filter((t) => Number.isFinite(t) && t >= 0 && t <= at + 1e-6);
          if (!times.length)
            fail('FRAME_UNAVAILABLE', '这个时间点没有可读取的画面，请选择视频内的其他位置。');
          actualAt = Math.max(...times);
          await extract(Math.max(0, actualAt - 1e-6));
        } catch {
          fail('FRAME_UNAVAILABLE', '无法读取这个时间点的画面，请选择视频内的其他位置。');
        }
      }
      if (!existsSync(path)) fail('FRAME_UNAVAILABLE', '这个时间点没有可读取的视频帧。');
      return this.importEvidence(
        await readFile(path),
        `审片帧 ${actualAt}s.png`,
        {
          sourceMediaId: id,
          sourceHash: media.sha256,
          at: actualAt,
          kind: 'frame',
        },
        receipt,
      );
    });
  }
  async audio(id: string, start: number, duration: number, receipt?: MutationReceipt) {
    const media = await this.verified(id),
      info = await this.inspect(id);
    if (!info.hasAudio || info.duration === null || start + duration > info.duration + 0.02)
      fail('AUDIO_RANGE', '没有真实音轨或所选范围超出原文件。');
    return this.temporary(async (dir) => {
      const path = join(dir, 'audio.wav');
      await run(
        mediaBinary('ffmpeg'),
        [
          '-v',
          'error',
          '-nostdin',
          '-ss',
          String(start),
          '-i',
          this.workspace.files.path(media),
          '-t',
          String(duration),
          '-vn',
          '-acodec',
          'pcm_s16le',
          path,
        ],
        { timeout: 60000, maxBuffer: 1024 * 1024 },
      );
      return this.importEvidence(
        await readFile(path),
        '原声检查.wav',
        {
          sourceMediaId: id,
          sourceHash: media.sha256,
          start,
          duration,
          kind: 'audio',
        },
        receipt,
      );
    });
  }
  artifactPath(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) fail('ARTIFACT_ID', '无效交付文件编号。');
    return join(this.root, 'artifacts', id);
  }
  async artifact(bytes: Uint8Array, name: string, mime: string, receipt?: MutationReceipt) {
    const id = randomUUID();
    await mkdir(join(this.root, 'artifacts'), { recursive: true, mode: 0o700 });
    await writeFile(this.artifactPath(id), bytes, { flag: 'wx', mode: 0o600 });
    const record: Artifact = {
      id,
      name,
      mime,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
      createdAt: new Date().toISOString(),
    };
    return this.store.transaction(() => {
      this.store.saveDurable('artifact', id, record);
      if (receipt) this.store.saveMutation(receipt.id, receipt.digest, record);
      return record;
    });
  }
  async render(sequence: RecordOf<'sequence'>, signal?: AbortSignal) {
    this.studio.validate(sequence);
    if (!sequence.data.clips.length) fail('EMPTY_SEQUENCE', '序列中没有视频片段。');
    const { clips, width, height, fps } = sequence.data;
    return this.temporary(async (dir) => {
      for (let index = 0; index < clips.length; index++) {
        const clip = clips[index]!,
          node = this.studio.candidate(clip.candidateId, clip.mediaHash);
        if (node.content.kind !== 'candidate') fail('CANDIDATE_REQUIRED', '需要视频候选。');
        const media = await this.verified(node.content.mediaId),
          info = await this.inspect(media.id);
        if (info.duration === null || clip.out > info.duration + 0.02)
          fail('CLIP_RANGE', '片段出点超过真实视频时长。');
        const args = [
          '-v',
          'error',
          '-nostdin',
          '-ss',
          String(clip.in),
          '-i',
          this.workspace.files.path(media),
        ];
        if (!info.hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
        args.push(
          '-t',
          String(clip.out - clip.in),
          '-map',
          '0:v:0',
          '-map',
          info.hasAudio ? '0:a:0' : '1:a:0',
          '-vf',
          `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}${clip.transition && clip.transition.kind !== 'cut' ? `,fade=t=in:st=0:d=${clip.transition.duration}:color=${clip.transition.kind === 'dip-white' ? 'white' : 'black'},fade=t=out:st=${clip.out - clip.in - clip.transition.duration}:d=${clip.transition.duration}:color=${clip.transition.kind === 'dip-white' ? 'white' : 'black'}` : ''}`,
          '-af',
          `volume=${clip.gain},aresample=48000`,
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-ac',
          '2',
          '-ar',
          '48000',
          '-shortest',
          join(dir, `${index}.mp4`),
        );
        await run(mediaBinary('ffmpeg'), args, {
          signal,
          timeout: 600000,
          maxBuffer: 2 * 1024 * 1024,
        });
      }
      await writeFile(join(dir, 'concat.txt'), clips.map((_, i) => `file '${i}.mp4'`).join('\n'));
      const concat = join(dir, 'base.mp4');
      await run(
        mediaBinary('ffmpeg'),
        [
          '-v',
          'error',
          '-nostdin',
          '-f',
          'concat',
          '-safe',
          '1',
          '-i',
          join(dir, 'concat.txt'),
          '-c',
          'copy',
          concat,
        ],
        { signal, timeout: 600000, maxBuffer: 2 * 1024 * 1024 },
      );
      const args = ['-v', 'error', '-nostdin', '-i', concat],
        filters: string[] = [],
        duration = clips.reduce((s, c) => s + c.out - c.in, 0);
      let video = '0:v',
        audio = '0:a',
        input = 1;
      for (const overlay of sequence.data.overlays) {
        const media = await this.verified(overlay.mediaId);
        args.push('-loop', '1', '-i', this.workspace.files.path(media));
        const scaled = `ov${input}`,
          next = `v${input}`;
        filters.push(
          `[${input}:v]scale=${overlay.width}:-2[${scaled}]`,
          `[${video}][${scaled}]overlay=${overlay.x}:${overlay.y}:enable='between(t,${overlay.start},${overlay.end})'[${next}]`,
        );
        video = next;
        input++;
      }
      const tracks = ['0:a'];
      for (const track of sequence.data.audio) {
        const media = await this.verified(track.mediaId),
          info = await this.inspect(track.mediaId);
        if (info.duration === null || track.in + track.duration > info.duration + 0.02)
          fail('AUDIO_RANGE', '真实音轨范围不足。');
        args.push('-i', this.workspace.files.path(media));
        const tag = `a${input}`;
        filters.push(
          `[${input}:a]atrim=start=${track.in}:duration=${track.duration},asetpts=PTS-STARTPTS,volume=${track.gain},adelay=${Math.round(track.at * 1000)}:all=1[${tag}]`,
        );
        tracks.push(tag);
        input++;
      }
      if (tracks.length > 1) {
        filters.push(
          `${tracks.map((t) => `[${t}]`).join('')}amix=inputs=${tracks.length}:duration=first:normalize=0[mix]`,
        );
        audio = 'mix';
      }
      const srt = toSrt(sequence.data.captions);
      await writeFile(join(dir, 'subtitles.srt'), srt);
      // 明确选择系统中文字体；默认Sans可能只覆盖部分汉字，成功导出也会出现方框。
      // 系统字体只复制到临时渲染目录，不进入成片交付包。固定ASCII文件名避免过滤器路径转义。
      const needsChinese = sequence.data.captions.some((c) => /\p{Script=Han}/u.test(c.text));
      if (needsChinese) {
        const font = systemSubtitleFont();
        if (!font)
          fail(
            'SUBTITLE_FONT_REQUIRED',
            '系统未找到可用于中文字幕的字体，请安装中文字体后再导出。',
          );
        await cp(font, join(dir, 'subtitle-font.ttc'));
      }
      // textfile + expansion=none 避免字幕被当作过滤器代码。
      let captionIndex = 0;
      for (const caption of sequence.data.captions) {
        const textFile = `caption-${captionIndex}.txt`;
        await writeFile(join(dir, textFile), caption.text);
        const next = `caption${captionIndex++}`;
        filters.push(
          `[${video}]drawtext=${needsChinese ? 'fontfile=subtitle-font.ttc:' : ''}textfile=${textFile}:expansion=none:fontcolor=white:fontsize=${Math.round(height / 24)}:box=1:boxcolor=black@0.55:x=(w-text_w)/2:y=h-text_h-40:enable='between(t,${caption.start},${caption.end})'[${next}]`,
        );
        video = next;
      }
      if (filters.length) args.push('-filter_complex', filters.join(';'));
      args.push(
        '-map',
        video.includes(':') ? video : `[${video}]`,
        '-map',
        audio.includes(':') ? audio : `[${audio}]`,
        '-t',
        String(duration),
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        join(dir, 'final.mp4'),
      );
      await run(mediaBinary('ffmpeg'), args, {
        signal,
        cwd: dir,
        timeout: 1800000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const media = await this.workspace.importMedia(
        await readFile(join(dir, 'final.mp4')),
        `${sequence.data.title}.mp4`,
      );
      const subtitles = await this.artifact(
        Buffer.from(srt),
        `${sequence.data.title}.srt`,
        'application/x-subrip',
      );
      const otio = await this.artifact(
        Buffer.from(JSON.stringify(toOtio(sequence, this.studio, this.store), null, 2)),
        `${sequence.data.title}.otio`,
        'application/json',
      );
      const packageFiles: Record<string, Uint8Array> = {
        'timeline.otio': await readFile(this.artifactPath(otio.id)),
        'subtitles.srt': Buffer.from(srt),
        'sequence.json': Buffer.from(JSON.stringify(sequence, null, 2)),
        'film.mp4': await readFile(this.workspace.files.path(media)),
      };
      const sourceIds = new Set([
        ...clips
          .map((c) => this.studio.candidate(c.candidateId, c.mediaHash).content)
          .flatMap((c) => (c.kind === 'candidate' ? [c.mediaId] : [])),
        ...sequence.data.audio.map((a) => a.mediaId),
        ...sequence.data.overlays.map((o) => o.mediaId),
      ]);
      let packageSize = media.size;
      for (const id of sourceIds) {
        const source = await this.verified(id);
        packageSize += source.size;
        if (packageSize > 250 * 1024 * 1024) fail('DELIVERY_SIZE', '单个离线交付包暂限250MB。');
        packageFiles[`media/${source.sha256}.${source.extension}`] = await readFile(
          this.workspace.files.path(source),
        );
      }
      const bundle = await this.artifact(
        zipSync(packageFiles, { level: 0 }),
        `${sequence.data.title}.zip`,
        'application/zip',
      );
      const manifest = await this.artifact(
        Buffer.from(
          JSON.stringify(
            DeliveryManifest.parse({
              format: 'scenedock-delivery',
              version: 1,
              sequence: { id: sequence.id, revision: sequence.revision },
              media,
              subtitles,
              otio,
              bundle,
            }),
            null,
            2,
          ),
        ),
        `${sequence.data.title}.json`,
        'application/json',
      );
      return { media, artifact: manifest };
    });
  }
}
function timestamp(value: number) {
  const ms = Math.round(value * 1000),
    h = Math.floor(ms / 3600000),
    m = Math.floor(ms / 60000) % 60,
    s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}
export function toSrt(captions: RecordOf<'sequence'>['data']['captions']) {
  // SRT 以空行分隔条目，条目正文内的空行会把后半段截断成非法条目。
  const body = (text: string) =>
    text
      .split(/\r\n?|\n/)
      .filter((line) => line.trim())
      .join('\n') || ' ';
  return captions
    .map((c, i) => `${i + 1}\n${timestamp(c.start)} --> ${timestamp(c.end)}\n${body(c.text)}\n`)
    .join('\n');
}
function toOtio(sequence: RecordOf<'sequence'>, studio: Studio, store: StudioStore) {
  const rate = Number(sequence.data.fps),
    time = (seconds: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value: seconds * rate });
  return {
    OTIO_SCHEMA: 'Timeline.1',
    name: sequence.data.title,
    global_start_time: time(0),
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      name: 'tracks',
      source_range: null,
      effects: [],
      markers: [],
      metadata: {
        scenedock: {
          sequenceId: sequence.id,
          revision: sequence.revision,
          captions: sequence.data.captions,
          audio: sequence.data.audio,
          overlays: sequence.data.overlays,
        },
      },
      children: [
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'Video',
          kind: 'Video',
          source_range: null,
          effects: [],
          markers: [],
          metadata: {},
          children: sequence.data.clips.map((c) => {
            const node = studio.candidate(c.candidateId, c.mediaHash);
            const media =
              node.content.kind === 'candidate' ? store.media(node.content.mediaId)! : null;
            return {
              OTIO_SCHEMA: 'Clip.2',
              name: media?.name ?? '',
              metadata: {
                scenedock: {
                  candidateId: c.candidateId,
                  sha256: c.mediaHash,
                  gain: c.gain,
                  ...(c.transition ? { transition: c.transition } : {}),
                },
              },
              effects: [],
              markers: [],
              active_media_reference_key: 'DEFAULT_MEDIA',
              media_references: {
                DEFAULT_MEDIA: {
                  OTIO_SCHEMA: 'ExternalReference.1',
                  target_url: media ? `media/${media.sha256}.${media.extension}` : '',
                  available_range: null,
                  metadata: {},
                },
              },
              source_range: {
                OTIO_SCHEMA: 'TimeRange.1',
                start_time: time(c.in),
                duration: time(c.out - c.in),
              },
            };
          }),
        },
      ],
    },
  };
}
