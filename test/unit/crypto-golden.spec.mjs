// 真实行为测试（Golden Tests）：调用真实函数，对照公开标准向量或独立实现的结果。
// 严禁在此文件里“读源码找文字”。向量来源：BIP-39/BIP-44/BIP-86、RFC 8032、NIST、以太坊公开向量。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const crypto = require('../../src/app-bundle.js').crypto;
const ethers = require('../../ethers.umd.min.js');

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const enc = new TextEncoder();
const hex = (b) => crypto.bytesToHex(b);

describe('哈希原语（NIST / 以太坊公开向量）', () => {
  it('keccak256("") 与以太坊标准值一致', () => {
    expect(hex(crypto.keccak256Bytes(new Uint8Array()))).toBe(
      'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'
    );
  });
  it('sha256("abc") 与 NIST 标准值一致', () => {
    expect(hex(crypto.sha256Bytes(enc.encode('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });
});

describe('BIP-39 助记词校验', () => {
  it('标准测试助记词通过校验', () => {
    expect(crypto.validateMnemonic(MNEMONIC).valid).toBe(true);
  });
  it('最后一个词改错（校验和不对）必须被拒绝', () => {
    const bad = MNEMONIC.replace(/about$/, 'abandon');
    expect(crypto.validateMnemonic(bad).valid).toBe(false);
  });
  it('拼写错误的单词必须被拒绝', () => {
    const bad = MNEMONIC.replace(/about$/, 'abuot');
    expect(crypto.validateMnemonic(bad).valid).toBe(false);
  });
  it('只有 11 个词必须被拒绝', () => {
    const bad = MNEMONIC.split(' ').slice(0, 11).join(' ');
    expect(crypto.validateMnemonic(bad).valid).toBe(false);
  });
  it('生成的助记词是 12 个词且自身通过校验，两次生成不相同', () => {
    const a = crypto.generateMnemonic();
    const b = crypto.generateMnemonic();
    const text = Array.isArray(a) ? a.join(' ') : String(a);
    const text2 = Array.isArray(b) ? b.join(' ') : String(b);
    expect(text.trim().split(/\s+/)).toHaveLength(12);
    expect(crypto.validateMnemonic(text).valid).toBe(true);
    expect(text).not.toBe(text2);
  });
});

describe('多链地址派生（对照公开向量与独立实现 ethers）', () => {
  it('EVM：m/44\'/60\'/0\'/0/0 为 0x9858EfFD…Eda94（业界公认向量）', async () => {
    const evm = await crypto.deriveEvmFromSeedAsync(MNEMONIC);
    expect(evm.address).toBe('0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
    expect(evm.path).toBe("m/44'/60'/0'/0/0");
  });
  it('EVM：与独立实现 ethers 的派生结果逐一一致（含私钥）', async () => {
    const evm = await crypto.deriveEvmFromSeedAsync(MNEMONIC);
    const ref = ethers.HDNodeWallet.fromPhrase(MNEMONIC, undefined, "m/44'/60'/0'/0/0");
    expect(evm.address).toBe(ref.address);
    expect(evm.privateKeyHex.replace(/^0x/, '').toLowerCase()).toBe(
      ref.privateKey.replace(/^0x/, '').toLowerCase()
    );
  });
  it('Solana：m/44\'/501\'/0\'/0\' 为 HAgk14Jp…DKpqk（业界公认向量）', async () => {
    const sol = await crypto.deriveSolanaFromSeedAsync(MNEMONIC, 0);
    expect(sol.solAddress).toBe('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk');
    expect(sol.path).toBe("m/44'/501'/0'/0'");
  });
  it('Bitcoin Taproot：与 BIP-86 官方测试向量一致', async () => {
    const all = await crypto.deriveAllChainKeysAsync(MNEMONIC);
    expect(all.btc.path).toBe("m/86'/0'/0'/0/0");
    expect(all.btc.address).toBe(
      'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
    );
  });
  it('同一助记词重复派生结果完全一致（确定性）', async () => {
    const a = await crypto.deriveAllChainKeysAsync(MNEMONIC);
    const b = await crypto.deriveAllChainKeysAsync(MNEMONIC);
    expect(a.near.nearAddress).toBe(b.near.nearAddress);
    expect(a.mpc.evmAddress).toBe(b.mpc.evmAddress);
    expect(a.mpc.solAddress).toBe(b.mpc.solAddress);
  });
  it('不同助记词派生出的地址不同', async () => {
    const other = crypto.generateMnemonic();
    const text = Array.isArray(other) ? other.join(' ') : String(other);
    const a = await crypto.deriveEvmFromSeedAsync(MNEMONIC);
    const b = await crypto.deriveEvmFromSeedAsync(text);
    expect(a.address).not.toBe(b.address);
  });
});

describe('Ed25519 签名（RFC 8032 测试向量 1）', () => {
  const seed = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
  it('公钥与 RFC 一致', async () => {
    const pub = await crypto.ed25519PublicKeyFromSeedAsync(seed);
    expect(typeof pub === 'string' ? pub : hex(pub)).toBe(
      'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'
    );
  });
  it('空消息签名与 RFC 一致', async () => {
    const sig = await crypto.ed25519SignAsync(new Uint8Array(0), seed);
    expect(typeof sig === 'string' ? sig : hex(sig)).toBe(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b'
    );
  });
  it('篡改消息后验签必须失败', async () => {
    const msg = enc.encode('send 1 NEAR');
    const sig = await crypto.ed25519SignAsync(msg, seed);
    const pub = await crypto.ed25519PublicKeyFromSeedAsync(seed);
    expect(await crypto.ed25519VerifyAsync(sig, msg, pub)).toBe(true);
    expect(await crypto.ed25519VerifyAsync(sig, enc.encode('send 9 NEAR'), pub)).toBe(false);
  });
});

describe('地址校验：错误地址必须被拒绝', () => {
  it('EVM 地址：合法通过，少一位被拒绝', () => {
    const ok = crypto.validateChainAddress('evm', '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
    const bad = crypto.validateChainAddress('evm', '0x9858EfFD232B4033E47d90003D41EC34EcaEda9');
    expect(ok && (ok.valid ?? ok)).toBeTruthy();
    expect(bad && (bad.valid ?? bad)).toBeFalsy();
  });
});

