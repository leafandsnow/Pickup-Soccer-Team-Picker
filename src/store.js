// 极简 JSON 文件存储：内存优先，写盘防抖，原子替换
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const FLUSH_DELAY_MS = 120;
const MAX_AGE_AFTER_EXPIRY_MS = 24 * 60 * 60 * 1000; // 过期后再保留一天便于排查

export class Store {
  constructor({ file, now = () => Date.now() } = {}) {
    this.file = file;
    this.now = now;
    this.rooms = new Map();
    this.timer = null;
    this.writing = null;
    this.dirty = false;
    this.ready = false;
  }

  async init() {
    if (!this.file) {
      this.ready = true;
      return;
    }
    await mkdir(dirname(this.file), { recursive: true });
    if (existsSync(this.file)) {
      try {
        const raw = await readFile(this.file, 'utf8');
        const data = JSON.parse(raw);
        for (const room of data.rooms ?? []) this.rooms.set(room.id, room);
      } catch (err) {
        console.error('[store] 读取数据失败，将以空数据启动：', err.message);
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

  /** 清理过期很久的房间 */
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
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_DELAY_MS);
    this.timer.unref?.();
  }

  async flush() {
    if (!this.file || !this.dirty) return;
    if (this.writing) {
      await this.writing;
      return this.flush();
    }
    this.dirty = false;
    const payload = JSON.stringify({
      savedAt: this.now(),
      rooms: [...this.rooms.values()],
    });
    const tmp = join(dirname(this.file), `.tmp-${process.pid}-${Date.now()}`);
    this.writing = (async () => {
      await writeFile(tmp, payload, 'utf8');
      await rename(tmp, this.file);
    })();
    try {
      await this.writing;
    } finally {
      this.writing = null;
    }
    if (this.dirty) this.markDirty();
  }

  async close() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await this.flush();
  }
}
