// 真实行为测试：密码学引擎的旧全局出口（src/infra/crypto/surface.mjs）。
//
// 覆盖：
// 1) installCryptoGlobals 把 Infra 唯一引擎装到宿主：NearCACrypto 与 crypto 同一引用、__clearPbkdf2Cache 同一函数；
// 2) 幂等：重复安装不重建对象（否则 PBKDF2 缓存/派生结果会出现两套）；
// 3) getCryptoEngine() 不读全局，直接返回 Infra 引擎；
// 4) 通过安装后的全局真实算出 NIST 已知答案（SHA-256("abc")），证明装的是可用实现而不是空壳。
import { describe, expect, it } from 'vitest';
import { installCryptoGlobals, getCryptoEngine } from '../../src/infra/crypto/surface.mjs';
import { crypto, clearPbkdf2Cache, bytesToHex } from '../../src/infra/crypto/index.mjs';

function fakeHost() {
  return {};
}

describe('infra/crypto · 旧全局出口', () => {
  it('安装到指定宿主：NearCACrypto / __clearPbkdf2Cache 与 Infra 同一引用', () => {
    const root = fakeHost();
    const engine = installCryptoGlobals({ root });
    expect(engine).toBe(crypto);
    expect(root.NearCACrypto).toBe(crypto);
    expect(root.__clearPbkdf2Cache).toBe(clearPbkdf2Cache);
  });

  it('幂等：重复安装仍是同一个对象，不产生第二份引擎', () => {
    const root = fakeHost();
    const first = installCryptoGlobals({ root });
    const second = installCryptoGlobals({ root });
    expect(second).toBe(first);
    expect(root.NearCACrypto).toBe(first);
  });

  it('getCryptoEngine() 不依赖全局：未安装任何全局时仍返回 Infra 引擎', () => {
    expect(getCryptoEngine()).toBe(crypto);
  });

  it('已知答案：安装后的全局引擎算出 SHA-256("abc") = ba7816bf…20015ad', () => {
    const root = fakeHost();
    installCryptoGlobals({ root });
    const digest = bytesToHex(root.NearCACrypto.sha256Bytes(new TextEncoder().encode('abc')));
    expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
