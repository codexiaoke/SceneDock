import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parsers } from 'prettier/plugins/typescript';
import type { ParserOptions } from 'prettier';

// Prevent new business pages from bypassing the shared controls and exposing browser chrome.
type Node = {
  type?: string;
  name?: { name?: string };
  value?: unknown;
  expression?: Node;
  attributes?: Node[];
  loc?: { start: { line: number } };
  [key: string]: unknown;
};
const errors: string[] = [];
async function inspect(directory: string) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await inspect(path);
      continue;
    }
    if (!path.endsWith('.tsx')) continue;
    const file = relative(process.cwd(), path).replaceAll('\\', '/');
    const source = await readFile(path, 'utf8');
    const ast = (await parsers.typescript.parse(source, {
      filepath: path,
    } as ParserOptions)) as Node;
    function visit(node: Node) {
      if (node.type === 'JSXOpeningElement') {
        const tag = node.name?.name;
        const attribute = (name: string) =>
          node.attributes?.find((a) => a.type === 'JSXAttribute' && a.name?.name === name);
        const typeAttribute = attribute('type')?.value as Node | undefined;
        const inputType = typeAttribute?.value ?? typeAttribute?.expression?.value;
        const sharedInput = file === 'src/web/components/Inputs.tsx';
        const sharedMedia = file === 'src/web/components/MediaPlayer.tsx';
        if (
          tag &&
          (['select', 'option', 'details', 'summary', 'progress', 'meter'].includes(tag) ||
            (tag === 'form' && !sharedInput) ||
            (['video', 'audio'].includes(tag) && !sharedMedia) ||
            (tag === 'input' &&
              !sharedInput &&
              !sharedMedia &&
              ((typeAttribute && inputType == null) ||
                [
                  'number',
                  'checkbox',
                  'radio',
                  'file',
                  'range',
                  'date',
                  'datetime-local',
                  'time',
                  'month',
                  'week',
                  'color',
                ].includes(String(inputType)))) ||
            (/^[a-z]/.test(tag) && attribute('title')))
        )
          errors.push(
            `${file}:${node.loc?.start.line ?? 1} <${tag}>：请使用共享控件；提示文字使用 data-tooltip。`,
          );
      }
      for (const [key, value] of Object.entries(node)) {
        if (['loc', 'range', 'tokens', 'comments'].includes(key)) continue;
        if (Array.isArray(value))
          value.forEach((child) => {
            if (child && typeof child === 'object' && 'type' in child) visit(child as Node);
          });
        else if (value && typeof value === 'object' && 'type' in value) visit(value as Node);
      }
    }
    visit(ast);
  }
}
await inspect(join(process.cwd(), 'src/web'));
if (errors.length) throw new Error(`发现绕过统一样式的控件：\n${errors.join('\n')}`);
console.log('UI 控件检查通过：业务页面使用共享控件，无原生菜单、媒体控制栏或 title 浮层。');
