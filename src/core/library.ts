import { randomUUID } from 'node:crypto';
import type { Actor } from '../contracts/workspace.js';
import { libraryInputs, libraryOutputs, type LibraryOperation } from '../contracts/library.js';
import { LIBRARY_PREFERENCES_ID, LibraryPreferences } from '../contracts/library-data.js';
import { renderPreset } from '../contracts/preset.js';
import { Studio, fail, hash, now } from './studio.js';
import type { MediaEnginePort } from './ports.js';

export class Library {
  constructor(
    readonly studio: Studio,
    readonly engine: MediaEnginePort,
  ) {}
  preferences() {
    return LibraryPreferences.parse(
      this.studio.store.durable('library', LIBRARY_PREFERENCES_ID) ?? {
        revision: 0,
        favorites: this.studio.store
          .records()
          .filter((r) => !r.deleted && r.kind === 'style' && r.data.favorite)
          .map((r) => r.id),
        recent: [],
      },
    );
  }
  private recent(id: string) {
    const p = this.preferences();
    this.studio.store.saveDurable('library', LIBRARY_PREFERENCES_ID, {
      ...p,
      revision: p.revision + 1,
      recent: [{ id, at: now() }, ...p.recent.filter((r) => r.id !== id)].slice(0, 100),
    });
  }
  async inspect(name: LibraryOperation, raw: unknown) {
    if (name === 'media_waveform') {
      const i = libraryInputs.media_waveform.parse(raw);
      if (!this.engine.waveform) fail('WAVEFORM_UNAVAILABLE', '当前媒体引擎不支持波形。');
      return this.engine.waveform(i.mediaId, i.bins);
    }
    if (name === 'audio_add_to_sequence') {
      const i = libraryInputs.audio_add_to_sequence.parse(raw),
        a = this.studio.get(i.audio.id, 'audio', i.audio.revision);
      await this.engine.inspect(a.data.mediaId);
    }
  }
  execute(name: LibraryOperation, raw: unknown, actor: Actor) {
    const i = libraryInputs[name].parse(raw),
      store = this.studio.store;
    return store.transaction(() => {
      const key = 'mutationId' in i ? i.mutationId : null,
        digest = hash({ name, input: i }),
        receipt = key ? store.mutation(key) : undefined;
      if (receipt) {
        if (receipt.hash !== digest) fail('IDEMPOTENCY_CONFLICT', '幂等键已用于其他请求。', 409);
        return libraryOutputs[name].parse(receipt.result);
      }
      const result = libraryOutputs[name].parse(this.dispatch(name, i, actor));
      if (key) store.saveMutation(key, digest, result);
      return result;
    });
  }
  private dispatch(name: LibraryOperation, raw: unknown, actor: Actor): unknown {
    const store = this.studio.store;
    switch (name) {
      case 'library_preferences_read':
        return this.preferences();
      case 'resource_search': {
        const i = libraryInputs.resource_search.parse(raw),
          p = this.preferences();
        const resources = store
          .records()
          .filter(
            (r) =>
              !r.deleted &&
              !store.durable<{ retired: boolean }>('builtin-retired', r.id)?.retired &&
              ['style', 'audio', 'asset'].includes(r.kind) &&
              (i.projectId === undefined || r.projectId === null || r.projectId === i.projectId),
          )
          .flatMap((r) => {
            if (r.kind !== 'style' && r.kind !== 'audio' && r.kind !== 'asset') return [];
            const origin = r.data.origin ?? {
              kind: 'user' as const,
              author: '',
              license: '用户提供',
              sourceUrl: null,
            };
            let category: string =
              r.kind === 'style' || r.kind === 'audio' ? r.data.category : 'prop';
            if (r.kind === 'asset') {
              const look = r.data.lookId ? store.record(r.data.lookId) : null;
              const subject = look?.kind === 'look' ? store.record(look.data.subjectId) : null;
              category = subject?.kind === 'subject' ? subject.data.role : 'prop';
            }
            const summary =
              r.kind === 'style'
                ? (r.data.summary ?? r.data.body)
                : r.kind === 'asset'
                  ? r.data.source
                  : r.data.description;
            const mediaId = r.kind === 'style' ? r.data.coverMediaId : r.data.mediaId;
            const info = mediaId
              ? store.durable<{ duration: number | null }>('inspection', mediaId)
              : null;
            return [
              {
                id: r.id,
                kind: r.kind,
                projectId: r.projectId,
                revision: r.revision,
                title: r.data.title,
                tags: r.data.tags,
                updatedAt: r.updatedAt,
                deleted: false,
                category,
                summary: summary.slice(0, 500),
                origin,
                previewKey: r.kind === 'style' ? (r.data.previewKey ?? null) : null,
                mediaId,
                duration: info?.duration ?? null,
              },
            ];
          })
          .filter(
            (r) =>
              (!i.kind || r.kind === i.kind) &&
              (!i.category || r.category === i.category) &&
              (!i.role || r.category === i.role) &&
              (!i.query ||
                [r.title, r.summary, ...r.tags]
                  .join(' ')
                  .toLowerCase()
                  .includes(i.query.toLowerCase())) &&
              i.tags.every((t) => r.tags.includes(t)) &&
              (i.collection === 'all' ||
                (i.collection === 'builtin' && r.origin.kind === 'builtin') ||
                (i.collection === 'mine' && r.origin.kind !== 'builtin') ||
                (i.collection === 'favorites' && p.favorites.includes(r.id)) ||
                (i.collection === 'recent' && p.recent.some((v) => v.id === r.id))),
          );
        const key = (r: (typeof resources)[number]) =>
          i.collection === 'recent' ? (p.recent.find((v) => v.id === r.id)?.at ?? '') : r.title;
        resources.sort((a, b) =>
          i.collection === 'recent'
            ? key(b).localeCompare(key(a)) || a.id.localeCompare(b.id)
            : key(a).localeCompare(key(b), 'zh-CN') || a.id.localeCompare(b.id),
        );
        // Cursor is an exact anchor, rather than a locale-dependent lexical comparison.
        const start = i.after
          ? resources.findIndex((r) => r.id === i.after!.id && key(r) === i.after!.key) + 1
          : 0;
        if (i.after && !start) fail('CURSOR_CHANGED', '资源列表已变化，请重新读取。', 409);
        const items = resources.slice(start, start + i.limit),
          last = items.at(-1);
        return {
          items,
          total: resources.length,
          next:
            start + items.length < resources.length && last
              ? { id: last.id, key: key(last) }
              : null,
        };
      }
      case 'library_favorite_set': {
        const i = libraryInputs.library_favorite_set.parse(raw),
          r = store.record(i.target.id);
        if (
          !r ||
          r.deleted ||
          r.revision !== i.target.revision ||
          !['style', 'audio', 'asset'].includes(r.kind)
        )
          fail('REVISION_CONFLICT', '收藏目标已变化。', 409);
        const p = this.preferences(),
          favorites = p.favorites.filter((id) => id !== r.id);
        if (i.favorite) favorites.push(r.id);
        const result = LibraryPreferences.parse({ ...p, revision: p.revision + 1, favorites });
        store.saveDurable('library', LIBRARY_PREFERENCES_ID, result);
        return result;
      }
      case 'preset_apply': {
        const i = libraryInputs.preset_apply.parse(raw),
          n = store.node(i.node.id),
          p = this.studio.get(i.preset.id, 'style', i.preset.revision);
        if (
          !n ||
          n.canvasId !== i.canvasId ||
          n.content.kind !== 'plan' ||
          n.contentRevision !== i.node.revision
        )
          fail('REVISION_CONFLICT', '方案已变化，请重新读取。', 409);
        if (n.content.generation?.workflow)
          fail('PRESET_WORKFLOW', '原始工作流请编辑其已声明的文字输入。');
        const owner = store
          .records()
          .find((r) => r.kind === 'project' && !r.deleted && r.data.canvasIds.includes(i.canvasId));
        this.studio.require(p.id, owner?.id ?? null, 'style', p.revision);
        if (p.data.models?.length && n.content.model && !p.data.models.includes(n.content.model))
          fail('PRESET_MODEL', '预设不适用于当前模型。');
        let rendered;
        try {
          rendered = renderPreset(p.data, i.values);
        } catch (e) {
          fail('PRESET_VALUES', (e as Error).message);
        }
        if (!rendered.text.trim()) fail('PRESET_EMPTY', '预设内容为空，请先填写内容。');
        const uses = [...(n.content.presetUses ?? [])],
          old = i.useId
            ? uses.find((u) => u.id === i.useId)
            : i.mode === 'replace'
              ? uses.find((u) => u.category === p.data.category)
              : undefined;
        if (i.useId && !old) fail('PRESET_USE_NOT_FOUND', '原预设应用记录不存在。');
        let prompt = n.content.prompt;
        if (old && i.mode === 'replace') {
          if (prompt.split(old.text).length !== 2)
            fail('PRESET_TEXT_EDITED', '原预设文字已被改写或出现多次，请选择保留文字后追加。', 409);
          prompt = prompt.replace(old.text, rendered.text);
        } else prompt = [prompt, rendered.text].filter(Boolean).join('\n\n');
        const use = {
          id: old && i.mode === 'replace' ? old.id : randomUUID(),
          preset: i.preset,
          title: p.data.title,
          category: p.data.category,
          ...rendered,
        };
        const presetUses =
          old && i.mode === 'replace'
            ? uses.map((u) => (u.id === old.id ? use : u))
            : [...uses, use];
        const result = this.studio.workspace.execute(
          'node_update',
          {
            mutationId: randomUUID(),
            canvasId: i.canvasId,
            nodeId: n.id,
            expectedContentRevision: n.contentRevision,
            content: { kind: 'plan', prompt, presetUses },
          },
          actor,
        );
        this.recent(p.id);
        return result;
      }
      case 'preset_remove': {
        const i = libraryInputs.preset_remove.parse(raw),
          n = store.node(i.node.id);
        if (
          !n ||
          n.canvasId !== i.canvasId ||
          n.content.kind !== 'plan' ||
          n.contentRevision !== i.node.revision
        )
          fail('REVISION_CONFLICT', '方案已变化。', 409);
        const old = n.content.presetUses?.find((u) => u.id === i.useId);
        if (!old) fail('PRESET_USE_NOT_FOUND', '应用记录不存在。');
        if (!i.keepText && n.content.prompt.split(old.text).length !== 2)
          fail('PRESET_TEXT_EDITED', '文字已改写，解除关联时请保留正文。', 409);
        return this.studio.workspace.execute(
          'node_update',
          {
            mutationId: randomUUID(),
            canvasId: i.canvasId,
            nodeId: n.id,
            expectedContentRevision: n.contentRevision,
            content: {
              kind: 'plan',
              prompt: i.keepText ? n.content.prompt : n.content.prompt.replace(old.text, ''),
              presetUses: n.content.presetUses!.filter((u) => u.id !== old.id),
            },
          },
          actor,
        );
      }
      case 'library_template_use': {
        const i = libraryInputs.library_template_use.parse(raw),
          a = this.studio.require(i.asset.id, i.projectId, 'asset', i.asset.revision);
        if (store.durable<{ retired: boolean }>('builtin-retired', a.id)?.retired)
          fail('TEMPLATE_RETIRED', '此旧版内置素材已退出新建目录，请选择单幅全景版本。');
        if (a.kind !== 'asset' || !a.data.lookId) fail('LOOK_REQUIRED', '素材缺少身份设定。');
        const l = this.studio.get(a.data.lookId, 'look'),
          s = this.studio.get(l.data.subjectId, 'subject');
        if (i.canvasId) this.studio.checkCanvas(i.projectId, i.canvasId);
        const origin = {
          kind: 'user' as const,
          author: '',
          license: a.data.origin?.license ?? '用户提供',
          sourceUrl: a.data.origin?.sourceUrl ?? null,
        };
        const save = <K extends 'subject' | 'look' | 'asset'>(kind: K, data: unknown) =>
          this.studio.save(
            kind,
            { id: randomUUID(), projectId: i.projectId, expectedRevision: 0, data },
            actor,
          );
        const subject = save('subject', {
            ...s.data,
            title: i.title,
            origin,
            references: [{ id: s.id, revision: s.revision }],
          }),
          look = save('look', {
            ...l.data,
            title: '默认设定',
            subjectId: subject.id,
            origin,
            references: [{ id: l.id, revision: l.revision }],
          }),
          asset = save('asset', {
            ...a.data,
            title: i.title,
            lookId: look.id,
            parentAssetId: a.id,
            origin,
          });
        const node = i.canvasId
          ? this.studio.workspace.execute(
              'node_create',
              {
                mutationId: randomUUID(),
                canvasId: i.canvasId,
                position: i.position,
                content: {
                  kind: 'asset',
                  title: i.title,
                  mediaId: asset.data.mediaId,
                  role: s.data.role,
                  libraryAsset: { id: asset.id, revision: asset.revision },
                },
              },
              actor,
            )
          : undefined;
        this.recent(a.id);
        return { subject, look, asset, ...(node ? { node } : {}) };
      }
      case 'audio_add_to_sequence': {
        const i = libraryInputs.audio_add_to_sequence.parse(raw),
          s = this.studio.get(i.sequence.id, 'sequence'),
          a = this.studio.require(i.audio.id, s.projectId, 'audio', i.audio.revision);
        if (s.revision !== i.sequence.revision) fail('REVISION_CONFLICT', '编排已变化。', 409);
        if (a.kind !== 'audio') fail('MEDIA_TYPE', '需要声音素材。');
        const info = store.durable<{ duration: number | null }>('inspection', a.data.mediaId);
        if (info?.duration === null || !info || i.in + i.duration > info.duration + 0.02)
          fail('AUDIO_RANGE', '截取范围超出真实音频时长。');
        const result = this.studio.save(
          'sequence',
          {
            id: s.id,
            projectId: s.projectId,
            expectedRevision: s.revision,
            data: {
              ...s.data,
              audio: [
                ...s.data.audio,
                {
                  mediaId: a.data.mediaId,
                  at: i.at,
                  in: i.in,
                  duration: i.duration,
                  gain: i.gain,
                  source: i.audio,
                },
              ],
            },
          },
          actor,
        );
        this.recent(a.id);
        return result;
      }
    }
  }
}
