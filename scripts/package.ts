import { cp, mkdir, mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('请使用 Node.js 24 打包。');
await import('./build.js');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
await mkdir('release', { recursive: true });
await mkdir('.cache', { recursive: true });
const stage = await mkdtemp(resolve('.cache/package-'));
try {
  await mkdir(join(stage, 'runtime'));
  await cp('dist', join(stage, 'app'), {
    recursive: true,
    filter: (path) => !path.endsWith('.map'),
  });
  await cp(
    process.execPath,
    join(stage, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node'),
  );
  const nodeLicense =
    process.platform === 'win32'
      ? join(dirname(process.execPath), 'LICENSE')
      : resolve(dirname(process.execPath), '../LICENSE');
  await cp(nodeLicense, join(stage, 'runtime', 'LICENSE'));
  await cp('LICENSE', join(stage, 'LICENSE'));
  await cp('scripts/install.sh', join(stage, 'install.sh'));
  await cp('scripts/install.ps1', join(stage, 'install.ps1'));
  await writeFile(join(stage, 'VERSION'), version);
  const licenses: string[] = [];
  async function collect(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (
        entry.isDirectory() &&
        !['.bin', 'dist', 'src', 'lib', 'test', 'tests'].includes(entry.name)
      )
        await collect(path);
      else if (entry.isFile() && /^(licen[sc]e|copying|notice)(\.|$)/i.test(entry.name))
        licenses.push(
          `\n--- ${path.replace(/^node_modules\//, '')} ---\n${await readFile(path, 'utf8')}`,
        );
    }
  }
  await collect('node_modules');
  await writeFile(join(stage, 'THIRD_PARTY_NOTICES.txt'), licenses.join('\n'));
  const output = resolve(
    'release',
    `scenedock-${version}-${process.platform}-${process.arch}.tar.gz`,
  );
  execFileSync('tar', ['-czf', output, '-C', stage, '.']);
  const digest = createHash('sha256')
    .update(await readFile(output))
    .digest('hex');
  await writeFile(`${output}.sha256`, `${digest}  ${basename(output)}\n`);
  console.log(`发行包：${output}\n已包含 Node.js 运行时、前后端及第三方许可。`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
