import net from 'node:net';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { paths } from './dataStore.js';

export async function testDataConnection(connection) {
  if (!connection) return { ok: false, status: 'missing', message: '连接不存在。' };
  if (connection.type === 'local_json') return testLocalJsonConnection(connection);
  if (connection.type === 'postgres') return testPostgresConnection(connection);
  if (connection.type === 'object_storage') return testObjectStorageConnection(connection);
  return { ok: false, status: 'unsupported', message: '暂不支持该连接类型。' };
}

export function updateDataConnection({ store, body }) {
  const dataConnections = ensureDataConnections(store);
  const connection = dataConnections.connections.find((item) => item.id === body.id);
  if (!connection) throw new Error('数据连接不存在');

  if (body.name !== undefined) connection.name = body.name;
  if (body.enabled !== undefined) connection.enabled = Boolean(body.enabled);
  if (body.description !== undefined) connection.description = body.description;
  if (body.config && typeof body.config === 'object') {
    const nextConfig = { ...body.config };
    if (connection.type === 'postgres' && nextConfig.connectionString === '') delete nextConfig.connectionString;
    connection.config = { ...connection.config, ...nextConfig };
  }
  if (body.setActive) dataConnections.active = connection.id;
  connection.status = connection.enabled ? 'pending_check' : 'disabled';
  return connection;
}

export function ensureDataConnections(store) {
  if (!store.settings) store.settings = {};
  if (!store.settings.dataConnections) {
    store.settings.dataConnections = { active: 'local_json', connections: [] };
  }
  const existingIds = new Set(store.settings.dataConnections.connections.map((item) => item.id));
  for (const connection of defaultConnections()) {
    if (!existingIds.has(connection.id)) store.settings.dataConnections.connections.push(connection);
  }
  if (!store.settings.dataConnections.active) store.settings.dataConnections.active = 'local_json';
  return store.settings.dataConnections;
}

function defaultConnections() {
  return [
    {
      id: 'local_json',
      name: '本地 JSON 文件',
      type: 'local_json',
      enabled: true,
      status: 'connected',
      description: '默认开发模式，数据写入 data/store.json，密钥写入 data/secrets.local.json。',
      config: {
        storePath: 'data/store.json',
        secretsPath: 'data/secrets.local.json',
        generatedAssetsPath: 'data/generated-assets',
        localAssetsPath: 'data/assets',
        modelDocsPath: 'data/model-docs'
      }
    },
    {
      id: 'postgres_primary',
      name: 'PostgreSQL 主库',
      type: 'postgres',
      enabled: false,
      status: 'not_configured',
      description: '企业部署模式，保存产品、内容、审核、任务和日志。',
      config: {
        connectionString: process.env.DATABASE_URL || '',
        ssl: true,
        poolMin: 1,
        poolMax: 8
      }
    },
    {
      id: 'object_storage',
      name: 'S3 / MinIO 素材存储',
      type: 'object_storage',
      enabled: false,
      status: 'not_configured',
      description: '企业素材、生成封面、失败截图和发布凭证的对象存储。',
      config: {
        endpoint: process.env.S3_ENDPOINT || '',
        bucket: process.env.S3_BUCKET || '',
        region: process.env.S3_REGION || 'auto',
        accessKeySaved: Boolean(process.env.S3_ACCESS_KEY_ID)
      }
    }
  ];
}

async function testLocalJsonConnection(connection) {
  const storePath = resolveProjectPath(connection.config?.storePath || 'data/store.json');
  const generatedAssetsPath = resolveProjectPath(connection.config?.generatedAssetsPath || 'data/generated-assets');
  const localAssetsPath = resolveProjectPath(connection.config?.localAssetsPath || 'data/assets');
  const modelDocsPath = resolveProjectPath(connection.config?.modelDocsPath || 'data/model-docs');
  const probePath = path.join(path.dirname(storePath), '.connection-probe.tmp');
  try {
    await fs.mkdir(path.dirname(storePath), { recursive: true });
    await fs.writeFile(probePath, `${Date.now()}\n`, 'utf8');
    await fs.unlink(probePath);
    await fs.access(storePath);
    await fs.mkdir(generatedAssetsPath, { recursive: true });
    await fs.mkdir(localAssetsPath, { recursive: true });
    await fs.mkdir(modelDocsPath, { recursive: true });
    return {
      ok: true,
      status: 'connected',
      message: `本地 JSON 可读写：${path.relative(paths.rootDir, storePath)}`
    };
  } catch (error) {
    await fs.unlink(probePath).catch(() => {});
    return { ok: false, status: 'error', message: `本地 JSON 不可写：${error.message}` };
  }
}

async function testPostgresConnection(connection) {
  const connectionString = connection.config?.connectionString || process.env.DATABASE_URL || '';
  if (!connectionString) {
    return { ok: false, status: 'not_configured', message: '未配置 DATABASE_URL 或 PostgreSQL 连接字符串。' };
  }

  let url;
  try {
    url = new URL(connectionString);
  } catch {
    return { ok: false, status: 'invalid', message: 'PostgreSQL 连接字符串格式不正确。' };
  }

  const host = url.hostname;
  const port = Number(url.port || 5432);
  const socketOk = await tcpProbe(host, port, 2500);
  if (!socketOk) return { ok: false, status: 'unreachable', message: `无法连接 PostgreSQL ${host}:${port}。` };
  return {
    ok: true,
    status: 'reachable',
    message: `PostgreSQL 网络可达：${host}:${port}。当前版本未引入数据库驱动，正式迁移时安装 pg 后执行建表。`
  };
}

async function testObjectStorageConnection(connection) {
  const endpoint = connection.config?.endpoint || process.env.S3_ENDPOINT || '';
  const bucket = connection.config?.bucket || process.env.S3_BUCKET || '';
  if (!endpoint || !bucket) return { ok: false, status: 'not_configured', message: '未配置对象存储 endpoint 或 bucket。' };

  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, status: 'invalid', message: '对象存储 endpoint 格式不正确。' };
  }

  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  const socketOk = await tcpProbe(url.hostname, port, 2500);
  return {
    ok: socketOk,
    status: socketOk ? 'reachable' : 'unreachable',
    message: socketOk
      ? `对象存储网络可达：${url.hostname}:${port}，bucket=${bucket}。`
      : `无法连接对象存储：${url.hostname}:${port}。`
  };
}

function resolveProjectPath(value) {
  const candidate = path.isAbsolute(value) ? value : path.join(paths.rootDir, value);
  const normalized = path.normalize(candidate);
  if (!normalized.startsWith(paths.rootDir)) throw new Error('本地数据路径必须位于项目目录内。');
  return normalized;
}

function tcpProbe(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}
