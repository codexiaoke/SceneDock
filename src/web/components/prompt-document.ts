import type { JSONContent } from '@tiptap/core';
import { promptParts, materialMention } from '../../contracts/prompt.js';

export function promptDocument(value: string): JSONContent {
  const lines: JSONContent[][] = [[]];
  for (const part of promptParts(value)) {
    if (part.kind === 'asset') {
      lines.at(-1)!.push({
        type: 'materialMention',
        attrs: { assetId: part.id, label: part.label, token: part.token },
      });
    } else {
      part.text.split('\n').forEach((text, i) => {
        if (i) lines.push([]);
        if (text) lines.at(-1)!.push({ type: 'text', text });
      });
    }
  }
  return { type: 'doc', content: lines.map((content) => ({ type: 'paragraph', content })) };
}

export function promptText(doc: JSONContent): string {
  if (doc.type === 'materialMention')
    return doc.attrs?.token ?? materialMention(doc.attrs?.assetId ?? '', doc.attrs?.label ?? '');
  if (doc.type === 'text') return doc.text ?? '';
  if (doc.type === 'hardBreak') return '\n';
  return (doc.content ?? []).map(promptText).join(doc.type === 'doc' ? '\n' : '');
}
