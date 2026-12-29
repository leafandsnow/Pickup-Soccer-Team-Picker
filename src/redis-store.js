// Redis / Upstash / Render Key Value 存储：内存优先，写穿到 Redis，重启后自动恢复
import Redis from 'ioredis';

const DEFAULT_KEY = 'random-group:state';
const MAX_AGE_AFTER_EXPIRY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_FLUSH_DELAY_MS = 120;

export class RedisStore {
  /**
   * @param {{ url?: string, key?: string, now?: () => number, client?: any, flushDelayMs?: number }} options
   * 测试时可传入 client（只需要 get/set/... 的假客户端）；生产环境用 url 建立 ioredis 连接。
   */
  constructor({ url, key = DEFAULT_KEY, now = () => Date.now(), client = null, flushDelayMs = DEFAULT_FLUSH_DELAY_MS } = {}) {
    this.url = url;
    this.key = key;
    this.now = now;
    this.client = client;
    this.ownsClient = !client;
    this.flushDelayMs = flushDelayMs;
    this.rooms = new Map();
    this.timer = null;
    this.writing = null;
    this.dirty = false;
    this.ready = false;
    this._errorLogged = false;
  }

  async init() {
    if (!this.client) {
      this.client = new Redis(this.url, {
        maxRetriesPerRequest: 2,
        connectTimeout: 15000,
        enableReadyCheck: true,
        retryStrategy: (times) => Math.min(1000 * times, 10000),
      });
      this.client.on('error', (err) => {
        if (!this._errorLogged) {
          this._errorLogged = true;
          console.error('[redis-store] 连接错误：', err.message);
        }
      });
      try {
        await this.client.ping();
      } catch (err) {
        try {
          this.client.disconnect();
        } catch {
          /* ignore */
        }
        throw new Error(`Redis 连接失败：${err.message}`);
      }
    }

    const raw = await this.client.get(this.key);
    if (raw) {
      try {
        const data = JSON.parse(raw);
        for (const room of data.rooms ?? []) {
          if (room && room.id) this.rooms.set(room.id, room);
        }
      } catch (err) {
        console.error('[redis-store] 数据解析失败，将忽略旧数据：', err.message);
      }
    }
    this.ready = true;
    this.sweep();
  }

  get(id) {
    return this.rooms.get(id) ?? null;
  }

  set(room) {
    this.rooms.set(room.id, room);
    this.markDirty();
  }

  delete(id) {
    if (this.rooms.delete(id)) this.markDirty();
  }

  /** 清理过期很久的房间（与本地文件存储一致） */
  sweep() {
    const now = this.now();
    let removed = 0;
    for (const [id, room] of this.rooms) {
      if (now >= room.expiresAt + MAX_AGE_AFTER_EXPIRY_MS) {
        this.rooms.delete(id);
        removed++;
      }
    }
    if (removed) this.markDirty();
    return removed;
  }

  markDirty() {
    this.dirty = true;
    if (!this.client || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush().catch((err) => console.error('[redis-store] 写入失败：', err.message));
    }, this.flushDelayMs);
    this.timer.unref?.();
  }

  async flush() {
    if (!this.dirty) {
      if (this.writing) await this.writing;
      return;
    }
    if (this.writing) {
      await this.writing;
      return this.flush();
    }
    this.dirty = false;
    const payload = JSON.stringify({
      savedAt: this.now(),
      rooms: [...this.rooms.values()],
    });
    this.writing = this.client
      .set(this.key, payload)
      .then(() => undefined)
      .catch((err) => {
        this.dirty = true;
        throw err;
      })
      .finally(() => {
        this.writing = null;
      });
    await this.writing;
    if (this.dirty) this.markDirty();
  }

  async close() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    try {
      await this.flush();
    } catch (err) {
      console.error('[redis-store] 关闭前写入失败：', err.message);
    }
    if (this.client) {
      try {
        if (typeof this.client.quit === 'function') await this.client.quit();
        else this.client.disconnect?.();
      } catch {
        try {
          this.client.disconnect?.();
        } catch {
          /* ignore */
        }
      }
    }
  }
}
