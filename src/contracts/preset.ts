import type { z } from 'zod';
import type { StyleData } from './studio.js';
import type { PresetPlacement, PresetValues } from './library-data.js';

/** Deterministic substitution shared by preview and the service. No model calls. */
export function renderPreset(data: z.infer<typeof StyleData>, input: z.infer<typeof PresetValues>) {
  const options = data.options ?? [];
  if (new Set(input.map((v) => v.name)).size !== input.length)
    throw new Error('预设参数不能重复。');
  for (const v of input)
    if (!options.some((o) => o.name === v.name && o.choices.includes(v.value)))
      throw new Error('预设参数不在已声明的选项内。');
  const values = options.map((o) => ({
    name: o.name,
    value: input.find((v) => v.name === o.name)?.value ?? o.default,
  }));
  const body = data.body.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_, name: string) => {
    const value = values.find((v) => v.name === name);
    if (!value) throw new Error('预设缺少已声明的参数。');
    return value.value;
  });
  return { values, text: body };
}

/** H3 提示字段的规范顺序（三字段与六字段合并）。 */
const H3_FIELDS = [
  'subject_definitions',
  'summary',
  'retention_analysis',
  'detailed_description',
  'integrated_multimodal_description',
  'overall_soundscape',
  'non_diegetic_music',
] as const;
type H3Field = (typeof H3_FIELDS)[number];
type Placement = z.infer<typeof PresetPlacement>;

/** 未声明位置的预设按类别决定：画风与光影写在描述开头，声音写入环境声，音色写入主体定义。 */
export function presetPlacement(data: z.infer<typeof StyleData>): Placement {
  if (data.placement) return data.placement;
  if (data.category === 'visual' || data.category === 'lighting')
    return { field: 'description', at: 'start' };
  if (data.category === 'sound') return { field: 'soundscape', at: 'end' };
  if (data.category === 'voice') return { field: 'subjects', at: 'end' };
  return { field: 'description', at: 'end' };
}

/**
 * 把预设文字写入 H3 提示的对应字段。字段已存在时按位置插入（N/A 被替换；描述字段的 end 指镜头列表之前）；缺少该字段但提示已有 H3
 * 结构时，按规范顺序补上该字段；没有任何 H3 字段的普通提示则追加到末尾。不改动其他文字。
 */
export function insertPresetText(prompt: string, placement: Placement, text: string) {
  const headers = H3_FIELDS.flatMap((name) => {
    const match = new RegExp(`^${name}[ \\t]*:`, 'm').exec(prompt);
    return match ? [{ name, start: match.index, end: match.index + match[0].length }] : [];
  }).sort((a, b) => a.start - b.start);
  if (!prompt.trim()) return text;
  if (!headers.length) return `${prompt.replace(/\s+$/, '')}\n\n${text}`;
  const descriptionField: H3Field = headers.some(
    (h) => h.name === 'integrated_multimodal_description',
  )
    ? 'integrated_multimodal_description'
    : 'detailed_description';
  const field: H3Field = (
    {
      description: descriptionField,
      soundscape: 'overall_soundscape',
      music: 'non_diegetic_music',
      subjects: 'subject_definitions',
    } as const
  )[placement.field];
  const index = headers.findIndex((h) => h.name === field);
  if (index < 0) {
    const order = H3_FIELDS.indexOf(field);
    const next = headers.find((h) => H3_FIELDS.indexOf(h.name) > order);
    const block = `${field}:\n${text}`;
    if (!next) return `${prompt.replace(/\s+$/, '')}\n\n${block}`;
    return `${prompt.slice(0, next.start)}${block}\n\n${prompt.slice(next.start)}`;
  }
  const header = headers[index]!;
  const end = headers[index + 1]?.start ?? prompt.length;
  const content = prompt.slice(header.end, end);
  const trail = /\s*$/.exec(content)![0];
  const core = content.slice(0, content.length - trail.length);
  let next: string;
  if (!core.trim() || core.trim() === 'N/A') next = `\n${text}`;
  else if (placement.at === 'start')
    next = core.startsWith('\n') ? `\n${text}${core}` : `\n${text}\n${core.trim()}`;
  else {
    // 描述字段已按镜头书写时，整体方法放在镜头之前，不归入最后一个镜头。
    const shot = /(^[ \t]*|\n)\[Shot 1\]/.exec(core);
    next =
      (field === 'detailed_description' || field === 'integrated_multimodal_description') && shot
        ? shot.index === 0 || !core.slice(0, shot.index).trim()
          ? `\n${text}${core.startsWith('\n') ? core : `\n${core.trim()}`}`
          : `${core.slice(0, shot.index)}\n${text}${core.slice(shot.index)}`
        : `${core}\n${text}`;
  }
  return `${prompt.slice(0, header.end)}${next}${trail || (end < prompt.length ? '\n\n' : '')}${prompt.slice(end)}`;
}
