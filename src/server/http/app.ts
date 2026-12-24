import { installBuiltin } from '../../content/install.js';
import { VERSION } from '../../contracts/version.js';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { createReadStream, existsSync } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import { join, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import { SqliteStore } from '../../adapters/sqlite/store.js';
import { LocalMediaFiles } from '../../adapters/media/files.js';
import { Workspace } from '../../core/workspace.js';
import { DomainError } from '../../core/errors.js';
import { Media } from '../../contracts/workspace.js';
import { inputs } from '../../contracts/api.js';
import type { Operation } from '../../contracts/api.js';
import { Studio } from '../../core/studio.js';
import { Production } from '../../core/production.js';
import { Backend } from '../../core/backend.js';
import { MediaEngine, type Artifact } from '../../adapters/media/engine.js';
import type { ProviderClient } from '../../adapters/providers/client.js';
import type { CloudClient } from '../../core/ports.js';
import { ProjectArchive } from '../../adapters/media/archive.js';
import { LocalCredentials } from '../../adapters/providers/credentials.js';
import { NetworkProvider, AutoDLCloud } from '../../adapters/providers/client.js';
import { createMcpServer } from '../mcp/tools.js';
import { parseProfile } from '../../contracts/operations.js';

interface AppOptions {
  home: string;
  token: string;
  instanceId: string;
  webRoot?: string;
  builtinRoot?: string | false;
  devOrigin?: string;
  onShutdown?: () => void;
  startWorkers?: boolean;
  providerClient?: ProviderClient;
  cloudClient?: CloudClient;
  /** 未预期的内部错误（非业务拒绝、非输入校验）。只收到入口名与错误本身，不含请求正文。 */
  onInternalError?: (context: string, error: unknown) => void;
}
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function createApp(options: AppOptions) {
  const store = new SqliteStore(join(options.home, 'data', 'scenedock.sqlite'));
  const files = new LocalMediaFiles(join(options.home, 'data', 'media'));
  const workspace = new Workspace(store, files);
  const studio = new Studio(store, workspace),
    engine = new MediaEngine(join(options.home, 'data'), store, workspace, studio),
    production = new Production(
      studio,
      engine,
      new LocalCredentials(options.home),
      options.providerClient ?? new NetworkProvider(),
      options.cloudClient ?? new AutoDLCloud(),
    ),
    archive = new ProjectArchive(store, studio, engine),
    backend = new Backend(studio, production, archive);
  const builtinRoot =
    options.builtinRoot === false
      ? null
      : (options.builtinRoot ??
        fileURLToPath(new URL('../../../assets/builtin/', import.meta.url)));
  if (builtinRoot) await installBuiltin(studio);
  studio.migrateSceneGroups();
  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024, requestTimeout: 30000 });
  await app.register(multipart, {
    limits: { fileSize: 150 * 1024 * 1024, files: 1, fields: 2, parts: 3 },
  });
  const streams = new Set<import('node:http').ServerResponse>();
  const mcpServers = new Set<ReturnType<typeof createMcpServer>>();
  app.addHook('onRequest', async (request, reply) => {
    let host: URL;
    try {
      host = new URL(`http://${request.headers.host ?? ''}`);
    } catch {
      return reply.code(403).send({ code: 'HOST_DENIED', message: '无效的本机地址。' });
    }
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host.hostname))
      return reply.code(403).send({ code: 'HOST_DENIED', message: '仅允许本机访问。' });
    const origin = request.headers.origin;
    if (origin && origin !== host.origin && origin !== options.devOrigin)
      return reply.code(403).send({ code: 'ORIGIN_DENIED', message: '此页面来源未授权。' });
    if (request.headers['sec-fetch-site'] === 'cross-site')
      return reply.code(403).send({ code: 'ORIGIN_DENIED', message: '不接受跨站请求。' });
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    reply.header('SceneDock-API-Version', '1');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    const pathname = request.url.split('?')[0] ?? '/';
    if (
      (pathname.startsWith('/api/') && pathname !== '/api/bootstrap') ||
      pathname.startsWith('/media/') ||
      pathname === '/mcp'
    ) {
      const bearer = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
      const cookiePrefix = `scenedock_${host.port || 'default'}_session=`;
      const cookie =
        request.headers.cookie
          ?.split(';')
          .map((x) => x.trim())
          .find((x) => x.startsWith(cookiePrefix))
          ?.slice(cookiePrefix.length) ?? '';
      if (!(equal(bearer, options.token) || (pathname !== '/mcp' && equal(cookie, options.token))))
        return reply
          .code(401)
          .send({ code: 'UNAUTHORIZED', message: '请从本机 SceneDock 窗口连接。' });
    }
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof DomainError)
      return reply
        .code(error.status)
        .send({ code: error.code, message: error.message, current: error.current });
    if (error instanceof ZodError)
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('\n'),
      });
    const failure = error as { statusCode?: number; message?: string };
    const status = typeof failure.statusCode === 'number' ? failure.statusCode : 500;
    if (status >= 500)
      options.onInternalError?.(`${request.method} ${request.url.split('?')[0]}`, error);
    return reply.code(status).send({
      code: status === 413 ? 'FILE_SIZE' : status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
      message: status >= 500 ? '服务暂时无法完成操作。' : (failure.message ?? '请求无效。'),
    });
  });
  app.get('/health', async () => ({
    app: 'scenedock',
    version: VERSION,
    instanceId: options.instanceId,
  }));
  app.get('/api/bootstrap', async (request, reply) => {
    const port = new URL(`http://${request.headers.host}`).port || 'default';
    reply.header(
      'Set-Cookie',
      `scenedock_${port}_session=${options.token}; HttpOnly; SameSite=Strict; Path=/`,
    );
    return {
      version: VERSION,
      capabilities: {
        generation: true,
        mediaImport: true,
        mcp: true,
        studio: true,
        editing: true,
        archive: true,
        apiVersion: 1,
      },
      maxImageMB: 20,
      maxVideoMB: 150,
    };
  });
  app.get<{ Params: { key: string } }>('/api/builtin/:key', async (request, reply) => {
    if (!builtinRoot || !/^v1-[a-z0-9-]+$/.test(request.params.key)) return reply.code(404).send();
    const path = join(builtinRoot, `${request.params.key}.svg`);
    if (!existsSync(path)) return reply.code(404).send();
    return reply.type('image/svg+xml').send(createReadStream(path));
  });
  app.get('/api/client-config', async () => ({
    mcpServers: {
      scenedock: {
        command: process.env.SCENEDOCK_INSTALL_ROOT
          ? join(
              process.env.SCENEDOCK_INSTALL_ROOT,
              'bin',
              process.platform === 'win32' ? 'scenedock.cmd' : 'scenedock',
            )
          : process.execPath,
        args: process.env.SCENEDOCK_INSTALL_ROOT
          ? ['mcp']
          : [fileURLToPath(new URL('../cli/main.mjs', import.meta.url)), 'mcp'],
        env: { SCENEDOCK_HOME: options.home },
      },
    },
  }));
  for (const name of Object.keys(inputs) as Operation[])
    for (const prefix of ['/api', '/api/v1']) {
      app.post(`${prefix}/${name}`, async (request) => ({
        result: await backend.execute(
          name,
          inputs[name].parse(request.body) as never,
          request.headers['x-scenedock-actor'] === 'mcp'
            ? 'mcp'
            : request.headers['x-scenedock-actor'] === 'cli'
              ? 'cli'
              : 'browser',
        ),
      }));
    }
  app.post('/api/credentials', async (request) => {
    const input = z
      .object({
        providerId: z.union([z.string().uuid(), z.literal('autodl-cloud')]),
        token: z.string().max(4000).nullable(),
      })
      .strict()
      .parse(request.body);
    await production.setCredential(input.providerId, input.token);
    return { saved: true };
  });
  app.post('/api/archive/upload', async (request) => {
    const upload = await request.file({ limits: { fileSize: 400 * 1024 * 1024, files: 1 } });
    if (!upload) throw new DomainError('FILE_REQUIRED', '请选择作品包。');
    const bytes = await upload.toBuffer();
    return { result: await engine.artifact(bytes, '待导入.scenedock.json', 'application/json') };
  });
  app.get<{ Params: { id: string } }>('/api/artifacts/:id', async (request, reply) => {
    const id = z.string().uuid().parse(request.params.id),
      artifact = store.durable<Artifact>('artifact', id);
    if (!artifact) throw new DomainError('NOT_FOUND', '交付文件不存在。', 404);
    return reply
      .type(artifact.mime)
      .header(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(artifact.name)}`,
      )
      .send(createReadStream(engine.artifactPath(id)));
  });
  app.post('/api/media/import', async (request) => {
    const upload = await request.file();
    if (!upload) throw new DomainError('FILE_REQUIRED', '请选择一个媒体文件。');
    const buffer = await upload.toBuffer();
    return { result: Media.parse(await workspace.importMedia(buffer, upload.filename)) };
  });
  app.get('/api/events', async (request, reply) => {
    const query = z
      .object({
        canvasId: z.string().uuid(),
        after: z.coerce.number().int().nonnegative().default(0),
      })
      .parse(request.query);
    workspace.execute('canvas_inspect', { canvasId: query.canvasId });
    reply.hijack();
    const response = reply.raw;
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Content-Type-Options': 'nosniff',
    });
    response.write('retry: 1500\n\n');
    streams.add(response);
    let cursor = Math.max(
        query.after,
        z.coerce
          .number()
          .int()
          .nonnegative()
          .parse(request.headers['last-event-id'] ?? 0),
      ),
      ticks = 0;
    const send = () => {
      if (response.destroyed || response.writableNeedDrain) return;
      for (const event of store.changes(query.canvasId, cursor)) {
        cursor = event.sequence;
        if (!response.write(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`)) break;
      }
      if (++ticks % 15 === 0) response.write(': heartbeat\n\n');
    };
    send();
    const timer = setInterval(send, 1000);
    response.on('close', () => {
      clearInterval(timer);
      streams.delete(response);
    });
  });
  app.get('/api/activity', async (request, reply) => {
    const query = z
      .object({ after: z.coerce.number().int().nonnegative().default(0) })
      .parse(request.query);
    let cursor = Math.max(
        query.after,
        z.coerce
          .number()
          .int()
          .nonnegative()
          .parse(request.headers['last-event-id'] ?? 0),
      ),
      ticks = 0;
    reply.hijack();
    const response = reply.raw;
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    response.write('retry: 1500\n\n');
    streams.add(response);
    const send = () => {
      if (response.destroyed || response.writableNeedDrain) return;
      for (const event of store.activityRead(cursor, 200)) {
        cursor = event.sequence;
        if (!response.write(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`)) break;
      }
      if (++ticks % 15 === 0) response.write(': heartbeat\n\n');
    };
    send();
    const timer = setInterval(send, 1000);
    response.on('close', () => {
      clearInterval(timer);
      streams.delete(response);
    });
  });
  app.get<{ Params: { id: string } }>('/media/:id', async (request, reply) => {
    const id = z.string().uuid().parse(request.params.id),
      media = store.media(id);
    if (!media) throw new DomainError('NOT_FOUND', '媒体不存在。', 404);
    const path = files.path(media),
      info = await stat(path);
    reply.type(media.mime).header('Accept-Ranges', 'bytes');
    const range = request.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      let start = match?.[1] ? Number(match[1]) : 0,
        end = match?.[2] ? Number(match[2]) : info.size - 1;
      if (match && !match[1] && match[2]) {
        start = Math.max(0, info.size - Number(match[2]));
        end = info.size - 1;
      }
      end = Math.min(end, info.size - 1);
      if (
        !match ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start > end ||
        start >= info.size
      )
        return reply.code(416).header('Content-Range', `bytes */${info.size}`).send();
      return reply
        .code(206)
        .header('Content-Range', `bytes ${start}-${end}/${info.size}`)
        .header('Content-Length', end - start + 1)
        .send(createReadStream(path, { start, end }));
    }
    return reply.header('Content-Length', info.size).send(createReadStream(path));
  });
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    handler: async (request, reply) => {
      let groups;
      try {
        groups = parseProfile(
          new URL(request.url, 'http://127.0.0.1').searchParams.get('profile') ??
            process.env.SCENEDOCK_MCP_PROFILE,
        );
      } catch (error) {
        return reply.code(400).send({ code: 'MCP_PROFILE', message: (error as Error).message });
      }
      const server = createMcpServer(async (name, input) => {
        try {
          return await backend.execute(name, input, 'mcp');
        } catch (error) {
          if (!(error instanceof DomainError) && !(error instanceof ZodError))
            options.onInternalError?.(`MCP ${name}`, error);
          throw error;
        }
      }, groups);
      mcpServers.add(server);
      const transport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      reply.hijack();
      reply.raw.on('close', () => {
        mcpServers.delete(server);
        void server.close();
      });
      await transport.handleRequest(request.raw, reply.raw, request.body);
    },
  });
  app.post('/api/shutdown', async (_request, reply) => {
    reply.send({ stopping: true });
    setTimeout(() => options.onShutdown?.(), 50);
  });
  app.post('/api/backup', async () => {
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.sqlite`;
    await store.backup(join(options.home, 'data', 'backups', name));
    return { name };
  });
  app.get('/', async (_request, reply) => {
    if (!options.webRoot || !existsSync(join(options.webRoot, 'index.html')))
      return reply
        .code(503)
        .send({ message: '请先执行 npm run build，或使用 npm run dev 打开开发界面。' });
    return reply
      .type('text/html; charset=utf-8')
      .send(await readFile(join(options.webRoot, 'index.html')));
  });
  app.get('/*', async (request, reply) => {
    if (!options.webRoot) return reply.code(404).send();
    const root = resolve(options.webRoot),
      path = resolve(root, `.${decodeURIComponent(request.url.split('?')[0] ?? '/')}`);
    if (!path.startsWith(root + sep) || !contentTypes[extname(path)]) return reply.code(404).send();
    try {
      if (!(await stat(path)).isFile()) return reply.code(404).send();
    } catch {
      return reply.code(404).send();
    }
    return reply.type(contentTypes[extname(path)]!).send(createReadStream(path));
  });
  app.addHook('preClose', async () => {
    streams.forEach((response) => response.end());
    await Promise.all([...mcpServers].map((server) => server.close()));
  });
  app.addHook('onClose', async () => {
    await production.stop();
    store.close();
  });
  if (options.startWorkers !== false) production.start();
  return { app, workspace, studio, production, backend, engine, archive };
}
