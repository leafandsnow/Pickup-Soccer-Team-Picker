// 零依赖 QR Code 生成器（字节模式 / 版本 1-9 / 纠错等级 M）。
// 容量上限约 230 字节，足够本项目链接使用；微信「扫一扫」可直接识别。
// 输出为纯 0/1 矩阵，渲染交给前端（SVG）。

const EC_LEVEL = 'M';

// 各版本 M 级：数据码字（字节）总数、每块纠错码字数、块结构 [块数, 每块数据码字]
const VERSIONS = {
  1: { dataBytes: 16, ecPerBlock: 10, groups: [[1, 16]] },
  2: { dataBytes: 28, ecPerBlock: 16, groups: [[1, 28]] },
  3: { dataBytes: 44, ecPerBlock: 26, groups: [[1, 44]] },
  4: { dataBytes: 64, ecPerBlock: 18, groups: [[2, 32]] },
  5: { dataBytes: 86, ecPerBlock: 24, groups: [[2, 43]] },
  6: { dataBytes: 108, ecPerBlock: 16, groups: [[4, 27]] },
  7: { dataBytes: 124, ecPerBlock: 18, groups: [[4, 31]] },
  8: { dataBytes: 154, ecPerBlock: 22, groups: [[2, 38], [2, 39]] },
  9: { dataBytes: 182, ecPerBlock: 22, groups: [[3, 36], [2, 37]] },
};

// 各版本对齐图案中心坐标（版本 1 无对齐图案）
const ALIGNMENT = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
};

// ---- GF(256) 伽罗华域 ----
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function initGalois() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

// 生成多项式 ∏(x - α^i)，i = 0..degree-1
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Array(data.length + ecLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], factor);
  }
  return res.slice(data.length);
}

// ---- 位写入 ----
function charCountBits(version) {
  // 字节模式的字符计数指示符：版本 1-9 为 8 位，版本 10-26 为 16 位
  return version <= 9 ? 8 : 16;
}

function encodePayload(text) {
  const bytes = Buffer.from(text, 'utf8');
  let version = null;
  for (let v = 1; v <= 9; v++) {
    const capBits = VERSIONS[v].dataBytes * 8;
    if (4 + charCountBits(v) + bytes.length * 8 <= capBits) {
      version = v;
      break;
    }
  }
  if (!version) throw new Error('二维码内容过长');

  const totalDataBytes = VERSIONS[version].dataBytes;
  const bits = [];
  const push = (value, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4); // 字节模式
  push(bytes.length, charCountBits(version));
  for (const b of bytes) push(b, 8);

  const capBits = totalDataBytes * 8;
  push(0, Math.min(4, capBits - bits.length)); // 终止符
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataBytes.push(b);
  }
  const pad = [0xec, 0x11];
  let p = 0;
  while (dataBytes.length < totalDataBytes) dataBytes.push(pad[p++ % 2]);

  return { version, dataBytes };
}

function buildCodewords(version, dataBytes) {
  const { groups, ecPerBlock } = VERSIONS[version];
  const blocks = [];
  let offset = 0;
  for (const [count, blockDataLen] of groups) {
    for (let i = 0; i < count; i++) {
      const data = dataBytes.slice(offset, offset + blockDataLen);
      offset += blockDataLen;
      blocks.push({ data, ec: rsRemainder(data, ecPerBlock) });
    }
  }
  if (offset !== dataBytes.length) throw new Error('数据码字数量不匹配');

  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const b of blocks) out.push(b.ec[i]);
  }
  return out;
}

// ---- 矩阵 ----
class Matrix {
  constructor(size) {
    this.size = size;
    this.modules = Array.from({ length: size }, () => new Array(size).fill(false));
    this.fn = Array.from({ length: size }, () => new Array(size).fill(false));
  }

  set(row, col, dark) {
    this.modules[row][col] = !!dark;
    this.fn[row][col] = true;
  }

  // 只标记为功能模块，不改变当前模块值（用于预留区域）
  reserve(row, col) {
    if (row >= 0 && row < this.size && col >= 0 && col < this.size) this.fn[row][col] = true;
  }

  isFunction(row, col) {
    return this.fn[row][col];
  }
}

function drawAlignment(m, cr, cc) {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
      m.set(cr + r, cc + c, dark);
    }
  }
}

function drawFunctionPatterns(m, version) {
  const size = m.size;

  // 定位图案 + 分隔符
  const finder = (row, col) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inRing = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark =
          inRing &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        m.set(rr, cc, dark);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  // 定时图案：第 6 行/列，从索引 8 到 size-9，偶数索引为暗模块（索引 7 属于分隔符，由定位图案绘制）
  for (let i = 8; i <= size - 9; i++) {
    m.set(6, i, i % 2 === 0);
    m.set(i, 6, i % 2 === 0);
  }

  // 对齐图案
  const centers = ALIGNMENT[version];
  if (centers && centers.length > 0) {
    if (centers.length === 1) {
      // 版本 2-6 只有 1 个对齐图案，位于右下角（不与定位图案重叠）
      drawAlignment(m, centers[0], centers[0]);
    } else {
      const last = centers.length - 1;
      for (let i = 0; i < centers.length; i++) {
        for (let j = 0; j < centers.length; j++) {
          if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
          drawAlignment(m, centers[i], centers[j]);
        }
      }
    }
  }

  // 完整预留格式信息区：左上 9x9 角、右上 8 格、左下 8 格（含固定黑模块）。
  // 这里只标记、不清值，保留已绘制的定位/定时图案；格式位稍后由 drawFormatInfo 写入。
  const reserveFormat = (r0, c0, h, w) => {
    for (let r = r0; r < r0 + h; r++) {
      for (let c = c0; c < c0 + w; c++) m.reserve(r, c);
    }
  };
  reserveFormat(0, 0, 9, 9);
  reserveFormat(0, size - 8, 9, 8);
  reserveFormat(size - 8, 0, 8, 9);
  m.set(size - 8, 8, true);

  // 版本信息区（版本 7+）：右上 6x3、左下 3x6，同样必须先预留
  if (version >= 7) {
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 3; c++) {
        m.reserve(r, size - 11 + c);
        m.reserve(size - 11 + c, r);
      }
    }
  }
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function placeData(m, codewords, maskId) {
  const size = m.size;
  const mask = MASKS[maskId];
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  const nextBit = () => {
    if (bitIndex >= totalBits) return 0;
    const b = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
    bitIndex++;
    return b;
  };

  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--; // 跳过垂直定时列
    for (let k = 0; k < size; k++) {
      const row = upward ? size - 1 - k : k;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (m.isFunction(row, c)) continue;
        m.modules[row][c] = nextBit() === 1;
      }
    }
    upward = !upward;
  }
  if (bitIndex > totalBits) throw new Error('数据溢出');

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!m.isFunction(r, c) && mask(r, c)) m.modules[r][c] = !m.modules[r][c];
    }
  }
}

function bchDigit(value) {
  let digit = 0;
  while (value !== 0) {
    digit++;
    value >>>= 1;
  }
  return digit;
}

function formatBits(ecBits, maskId) {
  let data = (ecBits << 3) | maskId;
  let value = data << 10;
  const g = 0b10100110111;
  while (bchDigit(value) - bchDigit(g) >= 0) {
    value ^= g << (bchDigit(value) - bchDigit(g));
  }
  return ((data << 10) | value) ^ 0b101010000010010;
}

function drawFormatInfo(m, maskId) {
  const bits = formatBits(0b00, maskId); // M 级 = 00
  const size = m.size;
  const bitAt = (i) => ((bits >>> i) & 1) === 1;

  // 副本 1（左上）
  for (let i = 0; i <= 5; i++) m.set(i, 8, bitAt(i));
  m.set(7, 8, bitAt(6));
  m.set(8, 8, bitAt(7));
  m.set(8, 7, bitAt(8));
  for (let i = 9; i < 15; i++) m.set(8, 14 - i, bitAt(i));

  // 副本 2（右上 + 左下）
  for (let i = 0; i < 8; i++) m.set(8, size - 1 - i, bitAt(i));
  for (let i = 8; i < 15; i++) m.set(size - 15 + i, 8, bitAt(i));
  m.set(size - 8, 8, true);
}

function versionBits(version) {
  let value = version << 12;
  const g = 0b1111100100101;
  while (bchDigit(value) - bchDigit(g) >= 0) {
    value ^= g << (bchDigit(value) - bchDigit(g));
  }
  return (version << 12) | value;
}

function drawVersionInfo(m, version) {
  if (version < 7) return;
  const bits = versionBits(version);
  const size = m.size;
  for (let i = 0; i < 18; i++) {
    const bit = ((bits >>> i) & 1) === 1;
    const a = Math.floor(i / 3);
    const b = i % 3;
    m.set(size - 11 + b, a, bit);
    m.set(a, size - 11 + b, bit);
  }
}

function penaltyScore(matrix) {
  const size = matrix.length;
  let score = 0;

  // 规则 1：连续同色 5 个以上
  for (let i = 0; i < size; i++) {
    let runRow = 1;
    let runCol = 1;
    for (let j = 1; j < size; j++) {
      if (matrix[i][j] === matrix[i][j - 1]) runRow++;
      else {
        if (runRow >= 5) score += runRow - 2;
        runRow = 1;
      }
      if (matrix[j][i] === matrix[j - 1][i]) runCol++;
      else {
        if (runCol >= 5) score += runCol - 2;
        runCol = 1;
      }
    }
    if (runRow >= 5) score += runRow - 2;
    if (runCol >= 5) score += runCol - 2;
  }

  // 规则 2：2x2 同色块
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = matrix[r][c];
      if (v === matrix[r][c + 1] && v === matrix[r + 1][c] && v === matrix[r + 1][c + 1]) score += 3;
    }
  }

  // 规则 3：类似定位图案的 1:1:3:1:1
  const patternA = [true, false, true, true, true, false, true, false, false, false, false];
  const patternB = [false, false, false, false, true, false, true, true, true, false, true];
  const match = (line, start, pattern) => {
    for (let k = 0; k < 11; k++) if (line[start + k] !== pattern[k]) return false;
    return true;
  };
  for (let i = 0; i < size; i++) {
    const row = matrix[i];
    const col = matrix.map((r) => r[i]);
    for (let j = 0; j <= size - 11; j++) {
      if (match(row, j, patternA) || match(row, j, patternB)) score += 40;
      if (match(col, j, patternA) || match(col, j, patternB)) score += 40;
    }
  }

  // 规则 4：暗色比例偏离 50%
  let dark = 0;
  for (const row of matrix) for (const v of row) if (v) dark++;
  const ratio = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(ratio - 50) / 5) * 10;

  return score;
}

function buildMatrix(version, codewords) {
  const size = version * 4 + 17;
  let best = null;

  for (let maskId = 0; maskId < 8; maskId++) {
    const m = new Matrix(size);
    drawFunctionPatterns(m, version);
    placeData(m, codewords, maskId);
    drawFormatInfo(m, maskId);
    drawVersionInfo(m, version);
    const score = penaltyScore(m.modules);
    if (!best || score < best.score) best = { score, modules: m.modules };
  }
  return best.modules;
}

/**
 * 生成二维码。
 * @param {string} text 内容（UTF-8）
 * @returns {{ version: number, size: number, modules: boolean[][], quietZone: number }}
 */
export function createQr(text) {
  if (typeof text !== 'string' || text.length === 0) throw new Error('二维码内容不能为空');
  const { version, dataBytes } = encodePayload(text);
  const codewords = buildCodewords(version, dataBytes);
  const modules = buildMatrix(version, codewords);
  return { version, size: modules.length, modules, quietZone: 4, ecLevel: EC_LEVEL };
}

/** 生成紧凑的 "1/0" 行字符串矩阵，便于传输与测试 */
export function toRows(modules) {
  return modules.map((row) => row.map((v) => (v ? '1' : '0')).join(''));
}

export function toSvg(qr, { scale = 8, dark = '#111111', light = '#ffffff', margin = 4 } = {}) {
  const size = qr.size;
  const total = (size + margin * 2) * scale;
  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (qr.modules[r][c]) path += `M${(c + margin) * scale} ${(r + margin) * scale}h${scale}v${scale}h-${scale}z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="${light}"/>` +
    `<path d="${path}" fill="${dark}"/>` +
    `</svg>`
  );
}
