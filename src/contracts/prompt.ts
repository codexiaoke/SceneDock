/** Stable material mentions live in the ordinary prompt string, across every client. */
export type PromptPart =
  | { kind: 'text'; text: string }
  | { kind: 'asset' | 'audio'; id: string; label: string; token: string };

export function materialMention(id: string, label: string, kind: 'asset' | 'audio' = 'asset') {
  const name = label
    .replace(/[\r\n]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\]/g, '\\]');
  return `@[${name}](${kind}:${id})`;
}

export function promptParts(prompt: string): PromptPart[] {
  const pattern =
    /@\[((?:\\[^\r\n]|[^\]\\\r\n])*)\]\((asset|audio):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;
  const parts: PromptPart[] = [];
  let end = 0;
  for (const match of prompt.matchAll(pattern)) {
    if (match.index! > end) parts.push({ kind: 'text', text: prompt.slice(end, match.index) });
    parts.push({
      kind: match[2]!.toLowerCase() as 'asset' | 'audio',
      id: match[3]!,
      label: match[1]!.replace(/\\(.)/g, '$1'),
      token: match[0],
    });
    end = match.index! + match[0].length;
  }
  if (end < prompt.length) parts.push({ kind: 'text', text: prompt.slice(end) });
  return parts;
}

export class PromptReferenceError extends Error {}

/** Resolve against the actual frozen upload order, never a client-supplied image number. */
export function resolvePromptMentions(prompt: string, references: { id: string }[]) {
  return promptParts(prompt)
    .map((part) => {
      if (part.kind === 'text') return part.text;
      if (part.kind === 'audio') throw new PromptReferenceError('此生成入口不支持音频标签。');
      const index = references.findIndex((r) => r.id === part.id);
      if (index < 0)
        throw new PromptReferenceError(
          `提示词中的“${part.label}”已不在引用素材中，请重新连接或删除标签。`,
        );
      return `@图片${index + 1}（${part.label}）`;
    })
    .join('');
}

/** H3 numbers images and audio independently in their frozen upload order. */
export function resolveH3Mentions(
  prompt: string,
  images: { id: string }[],
  audios: { id: string }[],
) {
  const text = promptParts(prompt)
    .map((part) => {
      if (part.kind === 'text') return part.text;
      const refs = part.kind === 'audio' ? audios : images;
      const index = refs.findIndex((r) => r.id === part.id);
      if (index < 0)
        throw new PromptReferenceError(
          `提示词中的“${part.label}”已不在引用素材中，请重新连接或删除标签。`,
        );
      return `<${part.kind === 'audio' ? 'Audio' : 'Picture'} ${index + 1}>`;
    })
    .join('');
  for (const match of text.matchAll(/<(Picture|Audio) (\d+)>/g)) {
    const count = match[1] === 'Picture' ? images.length : audios.length;
    if (Number(match[2]) < 1 || Number(match[2]) > count)
      throw new PromptReferenceError(`${match[0]} 没有对应的已连接素材。`);
  }
  return text;
}
