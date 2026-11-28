/**
 * 游戏画面：接收 PNG → 压到 480p → 留最近一帧给 Coo 看。
 *
 * 只做 PNG（Minecraft 截图本来就是 PNG），不引第三方依赖：
 *   decodePng  8 位、非隔行、灰度/RGB/灰度+A/RGBA，五种行过滤器
 *   resizeRgba 面积平均，只缩不放
 *   encodePng  过滤器 0 + zlib
 *
 * 480p 按「装进 854×480 的框」算：1920×1080 → 854×480，1920×1200 → 768×480。
 */
import { deflateSync, inflateSync } from 'node:zlib';

export const VISION_MAX_WIDTH = 854;
export const VISION_MAX_HEIGHT = 480;

export interface FrameInfo {
  bytes: Buffer;
  mime: string;
  width: number;
  height: number;
  /** 收到它的时刻（epoch ms）。 */
  at: number;
  /** true 表示做过缩放重编码。 */
  scaled: boolean;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * 解一张 PNG。返回 RGBA（每像素 4 字节）。不支持的格式直接抛，调用方按「这一帧不要」处理。
 */
export function decodePng(bytes: Buffer): { width: number; height: number; data: Buffer } {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = 0;
  const idat: Buffer[] = [];

  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > bytes.length) throw new Error('truncated PNG chunk');
    const data = bytes.subarray(start, end);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = end + 4;
  }

  if (!width || !height) throw new Error('PNG has no IHDR');
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`);
  if (interlace !== 0) throw new Error('interlaced PNG is not supported');
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) throw new Error(`unsupported PNG colour type ${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('PNG pixel data is short');

  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[i - channels] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= channels ? prev[i - channels] : 0;
      const x = line[i];
      switch (filter) {
        case 0: out[i] = x; break;
        case 1: out[i] = (x + a) & 0xff; break;
        case 2: out[i] = (x + b) & 0xff; break;
        case 3: out[i] = (x + ((a + b) >> 1)) & 0xff; break;
        case 4: out[i] = (x + paeth(a, b, c)) & 0xff; break;
        default: throw new Error(`unknown PNG filter ${filter}`);
      }
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < pixels.length; i += channels, j += 4) {
    if (channels === 1) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = pixels[i];
      rgba[j + 3] = 255;
    } else if (channels === 2) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = pixels[i];
      rgba[j + 3] = pixels[i + 1];
    } else if (channels === 3) {
      rgba[j] = pixels[i];
      rgba[j + 1] = pixels[i + 1];
      rgba[j + 2] = pixels[i + 2];
      rgba[j + 3] = 255;
    } else {
      rgba[j] = pixels[i];
      rgba[j + 1] = pixels[i + 1];
      rgba[j + 2] = pixels[i + 2];
      rgba[j + 3] = pixels[i + 3];
    }
  }
  return { width, height, data: rgba };
}

/** 面积平均缩放；只缩不放（目标比源大时原样返回副本）。 */
export function resizeRgba(src: Buffer, width: number, height: number, dstWidth: number, dstHeight: number): Buffer {
  if (dstWidth >= width && dstHeight >= height) return Buffer.from(src);
  const out = Buffer.alloc(dstWidth * dstHeight * 4);
  const scaleX = width / dstWidth;
  const scaleY = height / dstHeight;
  for (let dy = 0; dy < dstHeight; dy++) {
    const y0 = Math.floor(dy * scaleY);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor((dy + 1) * scaleY)));
    for (let dx = 0; dx < dstWidth; dx++) {
      const x0 = Math.floor(dx * scaleX);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor((dx + 1) * scaleX)));
      let r = 0; let g = 0; let b = 0; let a = 0; let n = 0;
      for (let y = y0; y < y1; y++) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x++, i += 4) {
          r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; n++;
        }
      }
      const j = (dy * dstWidth + dx) * 4;
      out[j] = Math.round(r / n);
      out[j + 1] = Math.round(g / n);
      out[j + 2] = Math.round(b / n);
      out[j + 3] = Math.round(a / n);
    }
  }
  return out;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crcBuf]);
}

/** 把 RGBA 编码成 PNG（过滤器 0，zlib 最高压缩）。 */
export function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 把一张 PNG 压到 480p；本来就在框内就原样保留字节。 */
export function compressFrame(bytes: Buffer, mime = 'image/png'): { bytes: Buffer; mime: string; width: number; height: number; scaled: boolean } {
  if (mime !== 'image/png' && mime !== 'image/x-png') throw new Error(`only PNG is supported, got ${mime}`);
  const { width, height, data } = decodePng(bytes);
  const scale = Math.min(1, VISION_MAX_WIDTH / width, VISION_MAX_HEIGHT / height);
  if (scale >= 1) return { bytes, mime: 'image/png', width, height, scaled: false };
  const dstWidth = Math.max(1, Math.round(width * scale));
  const dstHeight = Math.max(1, Math.round(height * scale));
  const resized = resizeRgba(data, width, height, dstWidth, dstHeight);
  return { bytes: encodePng(dstWidth, dstHeight, resized), mime: 'image/png', width: dstWidth, height: dstHeight, scaled: true };
}

/** 最近一帧的缓存：游戏侧推图，Coo 说话时按新鲜度决定附不附。 */
export class ScreenCache {
  private frame: FrameInfo | null = null;
  private lastError = '';

  get error(): string {
    return this.lastError;
  }

  ingest(bytes: Buffer, mime = 'image/png'): FrameInfo {
    const compressed = compressFrame(bytes, mime);
    const info: FrameInfo = { ...compressed, at: Date.now() };
    this.frame = info;
    this.lastError = '';
    return info;
  }

  latest(maxAgeMs: number): FrameInfo | null {
    if (!this.frame) return null;
    if (maxAgeMs <= 0) return null;
    return Date.now() - this.frame.at <= maxAgeMs ? this.frame : null;
  }

  status(): { has: boolean; width: number; height: number; ageMs: number | null; error: string } {
    return {
      has: this.frame !== null,
      width: this.frame?.width ?? 0,
      height: this.frame?.height ?? 0,
      ageMs: this.frame ? Date.now() - this.frame.at : null,
      error: this.lastError,
    };
  }

  fail(message: string): void {
    this.lastError = message;
  }
}
