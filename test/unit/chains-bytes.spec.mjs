// Chains 层字节/编码真实行为测试：公开测试向量（Bitcoin Base58 向量、SHA-256 FIPS 向量、Solana compact-u16 边界）。
import { describe, it, expect } from 'vitest';
import {
  BASE58_ALPHABET,
  base58Decode,
  base58Encode,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  concatBytes,
  decodeCompactU16,
  decodeU64LE,
  encodeBorshString,
  encodeCompactU16,
  encodeU32LE,
  encodeU64LE,
  encodeU128LE,
  hexToBytes,
  sha256BytesAsync
} from '../../src/chains/utils/bytes.mjs';
import { encodeVarInt } from '../../src/chains/utxo/bytes.mjs';

const hex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');

describe('Base58（Bitcoin base58_encode_decode 公开向量）', () => {
  const vectors = [
    ['', ''],
    ['61', '2g'],
    ['626262', 'a3gV'],
    ['636363', 'aPEr'],
    ['73696d706c792061206c6f6e6720737472696e67', '2cFupjhnEsSn59qHXstmK2ffpLv2'],
    ['00eb15231dfceb60925886b67d065299925915aeb172c06647', '1NS17iag9jJgTHD1VXjvLCEnZuQ3rJDE9L'],
    ['516b6fcd0f', 'ABnLTmg'],
    ['bf4f89001e670274dd', '3SEo3LWLoPntC'],
    ['572e4794', '3EFU7m'],
    ['ecac89cad93923c02321', 'EJDM8drfXA6uyA'],
    ['10c8511e', 'Rt5zm'],
    ['0000000000000000', '11111111']
  ];

  it.each(vectors)('encode(%s) === %s', (inputHex, expected) => {
    expect(base58Encode(hexToBytes(inputHex))).toBe(expected);
  });

  it.each(vectors)('decode(%s) === %s', (inputHex, expected) => {
    expect(hex(base58Decode(expected))).toBe(inputHex);
  });

  it('Solana 全零 32 字节公钥 = 32 个 1', () => {
    const zeroKey = new Uint8Array(32);
    expect(base58Encode(zeroKey)).toBe('1'.repeat(32));
    expect(base58Decode('1'.repeat(32))).toEqual(zeroKey);
  });

  it('非法字符抛 Base58Error（带 BASE58_INVALID）且不返回垃圾数据', () => {
    expect(() => base58Decode('0OIl')).toThrow(/Invalid Base58 character/);
    expect(() => base58Decode('0OIl')).toThrow(expect.objectContaining({ code: 'BASE58_INVALID' }));
    expect(BASE58_ALPHABET).toHaveLength(58);
  });
});

describe('compact-u16（Solana 变长整数）', () => {
  const cases = [
    [0, [0x00]],
    [1, [0x01]],
    [127, [0x7f]],
    [128, [0x80, 0x01]],
    [255, [0xff, 0x01]],
    [16383, [0xff, 0x7f]],
    [16384, [0x80, 0x80, 0x01]]
  ];

  it.each(cases)('%i 编码字节序列固定', (value, expected) => {
    expect(Array.from(encodeCompactU16(value))).toEqual(expected);
    const decoded = decodeCompactU16(new Uint8Array(expected), 0);
    expect(decoded.value).toBe(value);
    expect(decoded.length).toBe(expected.length);
  });

  it('偏移量生效（多字段消息里从第 3 字节读取）', () => {
    const buf = concatBytes([new Uint8Array([1, 2, 3]), encodeCompactU16(200)]);
    const decoded = decodeCompactU16(buf, 3);
    expect(decoded.value).toBe(200);
    expect(decoded.length).toBe(2);
  });
});

describe('u32/u64/u128 小端与 hex/base64', () => {
  it('u32 已知答案', () => {
    expect(Array.from(encodeU32LE(2))).toEqual([2, 0, 0, 0]);
    expect(Array.from(encodeU32LE(0x01020304))).toEqual([0x04, 0x03, 0x02, 0x01]);
  });

  it('u64 已知答案与往返（0 / 1 / u64::MAX）', () => {
    expect(Array.from(encodeU64LE(0))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(encodeU64LE(1))).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(encodeU64LE(18446744073709551615n))).toEqual([255, 255, 255, 255, 255, 255, 255, 255]);
    expect(decodeU64LE(encodeU64LE(1_000_000_000))).toBe(1_000_000_000n);
    expect(decodeU64LE(encodeU64LE(18446744073709551615n))).toBe(18446744073709551615n);
  });

  it('u64 在指定 offset 读取（Jupiter escrow 布局的 105 字节偏移）', () => {
    const buf = new Uint8Array(129);
    buf.set(encodeU64LE(123_456_789n), 105);
    expect(decodeU64LE(buf, 105)).toBe(123_456_789n);
  });

  it('u128 编码最高位落在第 15 字节', () => {
    expect(encodeU128LE(0n).length).toBe(16);
    const bytes = encodeU128LE(1n << 127n);
    expect(bytes[15]).toBe(0x80);
    expect(bytes.slice(0, 15).every((b) => b === 0)).toBe(true);
  });

  it('hex 往返与非法 hex 拒绝', () => {
    expect(bytesToHex(new Uint8Array([0x00, 0x0f, 0xff]))).toBe('000fff');
    expect(hexToBytes('0xFF00')).toEqual(new Uint8Array([0xff, 0x00]));
    expect(() => hexToBytes('abc')).toThrow(/Invalid hex string/);
    expect(() => hexToBytes('zz')).toThrow(expect.objectContaining({ code: 'HEX_INVALID' }));
  });

  it('base64 往返（含高位字节）', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 255]);
    expect(hex(base64ToBytes(bytesToBase64(bytes)))).toBe(hex(bytes));
    expect(bytesToBase64(new Uint8Array([0x61, 0x62, 0x63]))).toBe('YWJj');
  });

  it('Borsh 字符串带 u32 小端长度前缀', () => {
    expect(Array.from(encodeBorshString('abc'))).toEqual([3, 0, 0, 0, 97, 98, 99]);
    expect(Array.from(encodeBorshString(''))).toEqual([0, 0, 0, 0]);
  });

  it('concatBytes 按序拼接且容忍空项', () => {
    const out = concatBytes([new Uint8Array([1, 2]), null, new Uint8Array([3])]);
    expect(Array.from(out)).toEqual([1, 2, 3]);
  });

  it('UTXO 的 encodeVarInt 与 utils 的 uint 编码互不混淆（保留 Bitcoin varint 语义）', () => {
    expect(Array.from(encodeVarInt(200))).toEqual([200]);
    expect(Array.from(encodeVarInt(0xffff + 1))).toEqual([0xfe, 0x00, 0x00, 0x01, 0x00]);
  });
});

describe('SHA-256（FIPS 180-4 公开向量）', () => {
  it('"abc" 已知摘要', async () => {
    const digest = await sha256BytesAsync(new TextEncoder().encode('abc'));
    expect(hex(digest)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('空输入已知摘要', async () => {
    const digest = await sha256BytesAsync(new Uint8Array(0));
    expect(hex(digest)).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
