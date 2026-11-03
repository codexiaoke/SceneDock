import type { z } from 'zod';
import type { StyleData } from './studio.js';
import type { PresetValues } from './library-data.js';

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
