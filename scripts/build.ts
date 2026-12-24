import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import { prepareMediaRuntime } from './media-runtime.js';
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

await viteBuild();
const entryPoints = ['src/server/main.ts', 'src/cli/main.ts'];
await build({
  entryPoints,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  outbase: 'src',
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  sourcemap: true,
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
const mediaRuntime = await prepareMediaRuntime();
await cp('LICENSE', 'dist/LICENSE');
await mkdir('dist/runtime', { recursive: true });
for (const file of await readdir(mediaRuntime))
  if (!file.endsWith('.zip')) await cp(join(mediaRuntime, file), join('dist/runtime', file));

await rm('dist/builtin', { recursive: true, force: true });
await cp('assets/builtin', 'dist/builtin', { recursive: true });
await rm('dist/skills', { recursive: true, force: true });
await cp('skills', 'dist/skills', { recursive: true });
