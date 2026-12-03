// 真实行为测试：密码学引擎 ESM 唯一出口（src/infra/crypto/index.mjs）与旧全局退役确认。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { crypto, clearPbkdf2Cache, bytesToHex } from '../../src/infra/crypto/index.mjs';
import * as infra from '../../src/infra/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('infra/crypto · 唯一 ESM 出口与旧全局退役', () => {
  it('旧全局出口文件 surface.mjs 与 legacy-globals.mjs 已删除', () => {
    expect(fs.existsSync(path.join(ROOT, 'src/infra/crypto/surface.mjs'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'src/app/store/legacy-globals.mjs'))).toBe(false);
    expect(globalThis['Near' + 'CACrypto']).toBeUndefined();
  });

  it('crypto / clearPbkdf2Cache 与 Infra 命名空间是同一引用', () => {
    expect(infra.crypto).toBe(crypto);
    expect(infra.clearPbkdf2Cache).toBe(clearPbkdf2Cache);
  });

  it('已知答案：ESM 引擎算出 SHA-256("abc") = ba7816bf…20015ad', () => {
    const digest = bytesToHex(crypto.sha256Bytes(new TextEncoder().encode('abc')));
    expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
