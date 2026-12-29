import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, stat } from 'node:fs/promises';

import {
  CAPACITY_CHOICES,
  RoomError,
  SESSION_TTL_MS,
  createRoom,
  isExpired,
  joinRoom,
  normalizeName,
  publicState,
  randomToken,
} from './groups.js';
import { Store } from './store.js';
import { RedisStore } from './redis-store.js';
import { createQr, toSvg } from './qr.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const PUBLIC_DIR = join(ROOT, 'public');

const PORT = Number(process.env.PORT ?? 8790);
const HOST = process.env.HOST ?? '0.0.0.0';
const PUBLIC_BASE = (process.env.PUBLIC_BASE ?? '').replace(/\/+$/, '');
const DATA_FILE = process.env.DATA_FILE ?? join(ROOT, 'data', 'rooms.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

let store = new Store({ file: DATA_FILE });
let storageKind = 'file';

async function initStore() {
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    const redisStore = new RedisStore({ url: redisUrl });
    try {
      await redisStore.init();
      store = redisStore;
      storageKind = 'redis';
      console.log('[server] 使用 Redis 持久化存储（REDIS_URL）');
      return;
    } catch (err) {
      console.error('[server] Redis 连接失败，回退到本地文件存储：', err.message);
      try {
        await redisStore.close();
      } catch {
        /* ignore */
      }
    }
  }
  const fileStore = new Store({ file: DATA_FILE });
  await fileStore.init();
  store = fileStore;
  storageKind = 'file';
  console.log('[server] 使用本地文件存储');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(payload);
}

function sendJson(res, status, data, headers = {}) {
  send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
}

function errorJson(res, status, code, message) {
  sendJson(res, status, { ok: false, error: { code, message } });
}

async function readJsonBody(req, limit = 32 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new RoomError(413, 'TOO_LARGE', '请求内容过大');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RoomError(400, 'BAD_JSON', '请求格式错误');
  }
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function memberCookieName(roomId) {
  return `rg_${roomId}`;
}

function readMemberCookie(req, roomId) {
  const raw = parseCookies(req)[memberCookieName(roomId)];
  return typeof raw === 'string' && /^[a-z0-9]{6,32}$/.test(raw) ? raw : null;
}

function creatorAuthorized(req, room, tokenFromQuery) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : tokenFromQuery;
  if (!token || !room.tokenHash) return false;
  return safeEqual(sha256(String(token)), room.tokenHash);
}

function lanAddresses() {
  const out = [];
  for (const [, list] of Object.entries(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      out.push(info.address);
    }
  }
  return out;
}

/** 当前请求对外可见的 origin（兼容 Cloudflare Tunnel 等 HTTPS 反向代理） */
function requestOrigin(req) {
  if (PUBLIC_BASE) return PUBLIC_BASE;
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const proto = forwardedProto || 'http';
  const forwardedHost = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
  const host = forwardedHost || req.headers.host || `127.0.0.1:${PORT}`;
  return `${proto}://${host}`;
}

function isLoopbackHost(host) {
  const hostname = host.replace(/:\d+$/, '');
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname);
}

function serverInfo(req) {
  const origin = requestOrigin(req);
  const originUrl = new URL(origin);
  const isLoopback = isLoopbackHost(originUrl.host);
  const isPublicHttps = originUrl.protocol === 'https:';
  const candidates = PUBLIC_BASE || isPublicHttps
    ? [{ url: origin, label: '公网地址', recommended: true }]
    : lanAddresses().map((ip) => ({
        url: `http://${ip}:${PORT}`,
        label: `局域网 ${ip}`,
        recommended: ip.startsWith('192.168.'),
      }));
  return {
    origin,
    isLoopback,
    isPublic: isPublicHttps || Boolean(PUBLIC_BASE),
    port: PORT,
    candidates,
    lanUrls: PUBLIC_BASE || isPublicHttps ? [origin] : lanAddresses().map((ip) => `http://${ip}:${PORT}`),
    now: Date.now(),
    ttlMs: SESSION_TTL_MS,
  };
}

function qrEndpoint(room, inviteUrl) {
  const qr = createQr(inviteUrl);
  const svg = toSvg(qr, { scale: 8, margin: 4 });
  return { svg, version: qr.version, size: qr.size };
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = resolve(join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    errorJson(res, 403, 'FORBIDDEN', '禁止访问');
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const body = await readFile(filePath);
    send(res, 200, body, {
      'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': extname(filePath) === '.html' ? 'no-store' : 'public, max-age=300',
    });
  } catch {
    errorJson(res, 404, 'NOT_FOUND', '页面不存在');
  }
}

function roomFromRequest(id) {
  const room = store.get(id);
  if (!room) throw new RoomError(404, 'ROOM_NOT_FOUND', '链接无效或分组已被清空');
  return room;
}

async function handleApi(req, res, url) {
  const path = url.pathname;

  if (path === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, now: Date.now(), rooms: store.rooms.size, storage: storageKind });
    return true;
  }

  if (path === '/api/server' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, ...serverInfo(req) });
    return true;
  }

  if (path === '/api/rooms' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const room = createRoom({ capacity: Number(body.capacity), creatorName: body.creatorName });
    const token = randomToken();
    room.tokenHash = sha256(token);
    store.set(room);
    await store.flush().catch((err) => console.error('[server] 保存房间失败：', err.message));
    sendJson(
      res,
      201,
      {
        ok: true,
        roomId: room.id,
        creatorToken: token,
        memberId: room.creator.memberId,
        inviteUrl: `${requestOrigin(req)}/g/${room.id}`,
        state: publicState(room, { viewer: room.creator.memberId }),
      },
      { 'Set-Cookie': `${memberCookieName(room.id)}=${room.creator.memberId}; Path=/; Max-Age=2592000; SameSite=Lax` },
    );
    return true;
  }

  const roomMatch = path.match(/^\/api\/rooms\/([a-z0-9]+)(\/[a-z]+)?$/);
  if (roomMatch) {
    const [, roomId, action] = roomMatch;
    const room = roomFromRequest(roomId);

    if (action === undefined && req.method === 'GET') {
      if (isExpired(room)) throw new RoomError(410, 'EXPIRED', '本次分组已结束');
      const cookieMember = readMemberCookie(req, room.id);
      const viewer = cookieMember && room.members.some((m) => m.memberId === cookieMember) ? cookieMember : null;
      sendJson(res, 200, { ok: true, state: publicState(room, { viewer }) });
      return true;
    }

    if (action === '/join' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const cookieMember = readMemberCookie(req, roomId);
      const knownMember = cookieMember && room.members.some((m) => m.memberId === cookieMember);

      if (knownMember) {
        const member = room.members.find((m) => m.memberId === cookieMember);
        sendJson(res, 200, {
          ok: true,
          created: false,
          memberId: member.memberId,
          state: publicState(room, { viewer: member.memberId }),
        });
        return true;
      }

      const result = joinRoom(room, { name: body.name });
      store.set(room);
      await store.flush().catch((err) => console.error('[server] 保存房间失败：', err.message));
      sendJson(
        res,
        200,
        {
          ok: true,
          created: result.created,
          memberId: result.member.memberId,
          state: publicState(room, { viewer: result.member.memberId }),
        },
        {
          'Set-Cookie': `${memberCookieName(room.id)}=${result.member.memberId}; Path=/; Max-Age=2592000; SameSite=Lax`,
        },
      );
      return true;
    }

    if (action === '/qr' && req.method === 'GET') {
      if (!creatorAuthorized(req, room, url.searchParams.get('token'))) {
        throw new RoomError(403, 'FORBIDDEN', '只有发起人可以查看二维码');
      }
      const inviteUrl = `${requestOrigin(req)}/g/${room.id}`;
      sendJson(res, 200, { ok: true, inviteUrl, ...qrEndpoint(room, inviteUrl) });
      return true;
    }
  }

  return false;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, url);
      if (!handled) errorJson(res, 404, 'NOT_FOUND', '接口不存在');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      errorJson(res, 405, 'METHOD_NOT_ALLOWED', '不支持的请求方法');
      return;
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      await serveStatic(req, res, '/index.html');
      return;
    }

    if (/^\/g\/[a-z0-9]+\/?$/.test(url.pathname)) {
      await serveStatic(req, res, '/room.html');
      return;
    }

    await serveStatic(req, res, url.pathname);
  } catch (err) {
    if (err instanceof RoomError) {
      errorJson(res, err.status, err.code, err.message);
      return;
    }
    console.error('[server] 未处理错误:', err);
    errorJson(res, 500, 'INTERNAL', '服务器开小差了，请稍后重试');
  }
});

const sweeper = setInterval(() => {
  try {
    store.sweep();
  } catch (err) {
    console.error('[server] 清理失败:', err);
  }
}, 10 * 60 * 1000);
sweeper.unref?.();

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n[server] 收到 ${signal}，正在保存数据…`);
  clearInterval(sweeper);
  server.close();
  try {
    await store.close();
  } finally {
    process.exit(0);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await initStore();
server.listen(PORT, HOST, () => {
  const info = { origin: PUBLIC_BASE || `http://127.0.0.1:${PORT}`, lan: lanAddresses() };
  console.log(`[server] 随机分组已启动（存储：${storageKind === 'redis' ? 'Redis' : '本地文件'}）`);
  console.log(`[server] 本机访问: ${info.origin}`);
  for (const ip of info.lan) console.log(`[server] 局域网访问: http://${ip}:${PORT}`);
  if (lanAddresses().length === 0) {
    console.log('[server] 未检测到局域网地址；请先打开电脑热点或连接 WiFi 后再启动。');
  }
  console.log(`[server] 支持 7 人 / 8 人分组，${CAPACITY_CHOICES.join(' / ')} 人区块 × 3，24 小时后自动清空`);
});

export { server, store };
