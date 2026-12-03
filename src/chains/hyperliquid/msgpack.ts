/**
 * Chains · Hyperliquid 纯 JS Msgpack 编码器（action hash 的序列化基础）。
 * 依赖规则：无外部依赖，不读写全局。
 */

/** Msgpack 可编码的值（与实现分支一一对应）。 */
export type MsgpackScalar = null | undefined | boolean | bigint | number | string | Uint8Array;
/** 整数写入口径：number / bigint / 十进制字符串都允许。 */
export type MsgpackIntInput = number | bigint | string;

export function writeU64BE(buf: Uint8Array, offset: number, valBig: MsgpackIntInput): void {
  let v = BigInt.asUintN(64, BigInt(valBig));
  for (let i = 7; i >= 0; i--) {
    buf[offset + i] = Number(v & 0xffn);
    v >>= 8n;
  }
}

function writeI64BE(buf: Uint8Array, offset: number, valBig: MsgpackIntInput): void {
  writeU64BE(buf, offset, BigInt.asIntN(64, BigInt(valBig)));
}

function encodeUintBytes(n: number, out: number[]): void {
  if (n <= 0x7f) {
    out.push(n);
  } else if (n <= 0xff) {
    out.push(0xcc, n);
  } else if (n <= 0xffff) {
    out.push(0xcd, (n >> 8) & 0xff, n & 0xff);
  } else if (n <= 0xffffffff) {
    out.push(0xce, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
  } else {
    const b = new Uint8Array(9);
    b[0] = 0xcf;
    writeU64BE(b, 1, BigInt(n));
    for (let i = 0; i < 9; i++) out.push(b[i]);
  }
}

function encodeIntBytes(n: number, out: number[]): void {
  if (n >= -32) {
    out.push(0x100 + n);
  } else if (n >= -128) {
    out.push(0xd0, n & 0xff);
  } else if (n >= -32768) {
    out.push(0xd1, (n >> 8) & 0xff, n & 0xff);
  } else if (n >= -2147483648) {
    out.push(0xd2, (n >> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff);
  } else {
    const b = new Uint8Array(9);
    b[0] = 0xd3;
    writeI64BE(b, 1, BigInt(n));
    for (let i = 0; i < 9; i++) out.push(b[i]);
  }
}

function encodeMsgpackRecursive(value: unknown, out: number[]): void {
  if (value === null || value === undefined) {
    out.push(0xc0);
    return;
  }
  if (typeof value === 'boolean') {
    out.push(value ? 0xc3 : 0xc2);
    return;
  }
  if (typeof value === 'bigint') {
    if (value >= 0n && value <= 0xffffffffffffffffn) {
      if (value <= 0x7fn) out.push(Number(value));
      else if (value <= 0xffn) out.push(0xcc, Number(value));
      else if (value <= 0xffffn) {
        const n = Number(value);
        out.push(0xcd, (n >> 8) & 0xff, n & 0xff);
      } else if (value <= 0xffffffffn) {
        const n = Number(value);
        out.push(0xce, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
      } else {
        const b = new Uint8Array(9);
        b[0] = 0xcf;
        writeU64BE(b, 1, value);
        for (let i = 0; i < 9; i++) out.push(b[i]);
      }
    } else {
      const b = new Uint8Array(9);
      b[0] = 0xd3;
      writeI64BE(b, 1, value);
      for (let i = 0; i < 9; i++) out.push(b[i]);
    }
    return;
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      if (value >= 0) encodeUintBytes(value, out);
      else encodeIntBytes(value, out);
    } else {
      const ab = new ArrayBuffer(9);
      const dv = new DataView(ab);
      dv.setUint8(0, 0xcb);
      dv.setFloat64(1, value, false);
      const bytes = new Uint8Array(ab);
      for (let i = 0; i < 9; i++) out.push(bytes[i]);
    }
    return;
  }
  if (typeof value === 'string') {
    const bytes = new TextEncoder().encode(value);
    const len = bytes.length;
    if (len < 32) {
      out.push(0xa0 | len);
    } else if (len <= 0xff) {
      out.push(0xd9, len);
    } else if (len <= 0xffff) {
      out.push(0xda, (len >> 8) & 0xff, len & 0xff);
    } else {
      out.push(0xdb, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
    }
    for (let i = 0; i < len; i++) out.push(bytes[i]);
    return;
  }
  if (value instanceof Uint8Array) {
    const len = value.length;
    if (len <= 0xff) {
      out.push(0xc4, len);
    } else if (len <= 0xffff) {
      out.push(0xc5, (len >> 8) & 0xff, len & 0xff);
    } else {
      out.push(0xc6, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
    }
    for (let i = 0; i < len; i++) out.push(value[i]);
    return;
  }
  if (Array.isArray(value)) {
    const items = value as unknown[];
    const len = items.length;
    if (len < 16) {
      out.push(0x90 | len);
    } else if (len <= 0xffff) {
      out.push(0xdc, (len >> 8) & 0xff, len & 0xff);
    } else {
      out.push(0xdd, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
    }
    for (let i = 0; i < len; i++) {
      encodeMsgpackRecursive(items[i], out);
    }
    return;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    const len = entries.length;
    if (len < 16) {
      out.push(0x80 | len);
    } else if (len <= 0xffff) {
      out.push(0xde, (len >> 8) & 0xff, len & 0xff);
    } else {
      out.push(0xdf, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
    }
    for (let i = 0; i < len; i++) {
      encodeMsgpackRecursive(entries[i][0], out);
      encodeMsgpackRecursive(entries[i][1], out);
    }
    return;
  }
  throw new Error(`Unsupported msgpack type: ${typeof value}`);
}

export function msgpackEncode(value: unknown): Uint8Array {
  const out: number[] = [];
  encodeMsgpackRecursive(value, out);
  return Uint8Array.from(out);
}
