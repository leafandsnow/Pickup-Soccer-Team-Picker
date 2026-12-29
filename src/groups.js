// 分组与房间状态逻辑（与 HTTP / 存储解耦，方便测试）

export const CAPACITY_CHOICES = [7, 8];
export const BLOCK_COUNT = 3;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 满一天后清空

export class RoomError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let idCounter = 0;

function randomId(length = 10) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

export function newRoomId() {
  idCounter = (idCounter + 1) % 100000;
  return randomId(10);
}

function randomToken() {
  const crypto = globalThis.crypto;
  if (crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID().replaceAll('-', '');
  let out = '';
  for (let i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

export function normalizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 12);
}

/** 新房间 */
export function createRoom({ capacity, creatorName, now = Date.now() }) {
  if (!CAPACITY_CHOICES.includes(capacity)) {
    throw new RoomError(400, 'BAD_CAPACITY', '请选择 7 人或 8 人');
  }
  const name = normalizeName(creatorName);
  if (!name) throw new RoomError(400, 'BAD_NAME', '请填写发起人姓名');

  const room = {
    id: newRoomId(),
    capacity,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    tokenHash: null,
    creator: {
      memberId: randomId(12),
      name,
      block: 0,
      joinedAt: now,
      isCreator: true,
    },
    members: [],
    version: 1,
  };
  room.members.push(room.creator);
  return room;
}

export function isExpired(room, now = Date.now()) {
  return now >= room.expiresAt;
}

export function blockCounts(room) {
  const counts = new Array(BLOCK_COUNT).fill(0);
  for (const member of room.members) counts[member.block]++;
  return counts;
}

export function slotsLeft(room) {
  const counts = blockCounts(room);
  return counts.reduce((sum, n) => sum + Math.max(0, room.capacity - n), 0);
}

export function isFull(room) {
  return slotsLeft(room) === 0;
}

/** 找随机加入者应落入的区块：先填满非发起人区块，发起人区块最后填 */
export function chooseBlock(room, rand = Math.random) {
  const counts = blockCounts(room);
  const candidates = [];
  for (let block = 0; block < BLOCK_COUNT; block++) {
    if (counts[block] < room.capacity) candidates.push(block);
  }
  if (candidates.length === 0) return -1;

  // 非发起人区块优先（发起人占位不浪费位置，其他人先填满另外两个区块）
  const nonCreator = candidates.filter((block) => block !== 0);
  const pool = nonCreator.length > 0 ? nonCreator : candidates;

  // 挑选人数最少的区块，人数相同则随机
  let min = Infinity;
  for (const block of pool) min = Math.min(min, counts[block]);
  const balanced = pool.filter((block) => counts[block] === min);
  return balanced[Math.floor(rand() * balanced.length)];
}

export function findMemberByName(room, name) {
  const key = name.toLowerCase();
  return room.members.find((member) => member.name.toLowerCase() === key) ?? null;
}

/** 加入房间。返回 { member, assignment, created } */
export function joinRoom(room, { name: rawName, now = Date.now(), rand = Math.random, memberId }) {
  if (isExpired(room, now)) throw new RoomError(410, 'EXPIRED', '本次分组已结束');
  const name = normalizeName(rawName);
  if (!name) throw new RoomError(400, 'BAD_NAME', '请填写你的姓名');

  const existing = findMemberByName(room, name);
  if (existing) {
    return { member: existing, created: false };
  }
  if (isFull(room)) throw new RoomError(409, 'FULL', '三个区块都已满员，无法再加入');

  const block = chooseBlock(room, rand);
  if (block < 0) throw new RoomError(409, 'FULL', '三个区块都已满员，无法再加入');

  const member = {
    memberId: memberId || randomId(12),
    name,
    block,
    joinedAt: now,
    isCreator: false,
  };
  room.members.push(member);
  room.version++;
  return { member, created: true };
}

/** 对外公开的房间状态（不含任何私密 token） */
export function publicState(room, { now = Date.now(), viewer = null } = {}) {
  const counts = blockCounts(room);
  const blocks = [];
  for (let block = 0; block < BLOCK_COUNT; block++) {
    blocks.push({
      index: block,
      isCreatorBlock: block === 0,
      capacity: room.capacity,
      count: counts[block],
      isFull: counts[block] >= room.capacity,
      members: room.members
        .filter((member) => member.block === block)
        .sort((a, b) => (a.isCreator === b.isCreator ? a.joinedAt - b.joinedAt : a.isCreator ? -1 : 1))
        .map((member, order) => ({
          name: member.name,
          isCreator: !!member.isCreator,
          order: order + 1,
          joinedAt: member.joinedAt,
        })),
    });
  }

  const viewerMember = viewer ? room.members.find((m) => m.memberId === viewer) ?? null : null;

  return {
    id: room.id,
    capacity: room.capacity,
    blockCount: BLOCK_COUNT,
    totalMembers: room.members.length,
    totalSlots: room.capacity * BLOCK_COUNT,
    slotsLeft: slotsLeft(room),
    isFull: isFull(room),
    blocks,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    timeLeftMs: Math.max(0, room.expiresAt - now),
    version: room.version,
    me: viewerMember
      ? { name: viewerMember.name, block: viewerMember.block, isCreator: !!viewerMember.isCreator }
      : null,
    now,
  };
}

export { randomToken, randomId };
