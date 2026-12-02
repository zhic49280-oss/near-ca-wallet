// 浏览器/宿主接线：Chains 宿主（createNearContractsHost / createNearRefDexContractsHost）通过静态 ESM import
// 直接取到 src/chains/near/{account,ref-dex,keys}.mjs 唯一实现，且 Domain 出口与 Chains 模块不泄漏私钥/钱包字段。
import { describe, it, expect } from 'vitest';
import * as accountChains from '../../src/chains/near/account.mjs';
import * as refDexChains from '../../src/chains/near/ref-dex.mjs';
import * as keysChains from '../../src/chains/near/keys.mjs';
import { createNearContractsHost } from '../../src/chains/near/contracts-host.mjs';
import { createNearRefDexContractsHost } from '../../src/chains/near/refdex-contracts-host.mjs';

function makeMinimalRt() {
  return {
    root: {},
    getInfra: () => ({}),
    V1_SIGNER_CONTRACT: 'v1.signer',
    NEAR_EXPLORER_TX: 'https://nearblocks.io/txns/',
    getNearRpcPool: () => ({}),
    translateInfraRequestError: (e) => e,
    getCryptoEngine: () => ({}),
    t: (_z, e) => e,
    toBaseUnits: () => '0',
    fromBaseUnits: () => '0',
    base64ToBytes: () => new Uint8Array(),
    fetchJsonWithTimeout: async () => ({}),
    fetchFastNearAccountFt: async () => ({}),
    ensureWalletSigningKeysAsync: async (w) => w,
    resolveWalletChainBalance: () => 0,
    validateSufficientChainBalance: () => {},
    withQuoteCacheAndDedup: (_k, _ttl, fn) => fn(),
    toUserFriendlyError: (e) => String(e),
    api: {}
  };
}

describe('NEAR Chains 宿主静态 ESM 接线（唯一实现与私钥零泄漏）', () => {
  it('createNearContractsHost 直接解析到 accountChains 同一份实现', () => {
    const nearHost = createNearContractsHost({ rt: makeMinimalRt() }, {});
    const resolved = nearHost.requireNearAccountChains('probe');
    expect(resolved).toBe(accountChains);
    expect(resolved.sendNearActions).toBe(accountChains.sendNearActions);
    expect(resolved.classifyNearRpcResponse).toBe(accountChains.classifyNearRpcResponse);
    expect(nearHost.requireNearKeysChains('probe')).toBe(keysChains);
  });

  it('createNearRefDexContractsHost 直接解析到 refDexChains 同一份实现', async () => {
    const swapDomain = await import('../../src/domain/swap/index.mjs');
    const refHost = createNearRefDexContractsHost({ rt: makeMinimalRt(), consts: {} }, {});
    const resolved = refHost.requireNearRefDexChains('probe');
    expect(resolved).toBe(refDexChains);
    expect(resolved.quoteNearRefFinanceSwap).toBe(refDexChains.quoteNearRefFinanceSwap);
    expect(resolved.computeSlippageMinAmount).toBe(refDexChains.computeSlippageMinAmount);
    expect(typeof swapDomain.planSwapExecSequence).toBe('function');
  });

  it('只导出函数/常量引用：nearAccount / nearRefDex / nearKeys 模块不含钱包/私钥字段', () => {
    const forbiddenKeys = new Set(['privateKey', 'nearPrivateKey', 'mnemonic', 'wallet', 'secretKey', 'seed', 'nearPrivateSeedHex']);
    const modules = { nearAccount: accountChains, nearRefDex: refDexChains, nearKeys: keysChains };
    for (const [name, api] of Object.entries(modules)) {
      for (const [key, value] of Object.entries(api)) {
        expect(forbiddenKeys.has(key), `${name}.${key} 是状态字段，不应导出`).toBe(false);
        if (value && typeof value === 'object') {
          for (const inner of Object.keys(value)) {
            expect(forbiddenKeys.has(inner), `${name}.${key}.${inner} 泄漏了私钥/助记词字段`).toBe(false);
          }
        }
      }
    }
  });

  it('nearKeys 模块与宿主解析保持一致（回归保护）', async () => {
    await import('../../src/domain/wallet/index.mjs');
    const nearHost = createNearContractsHost({ rt: makeMinimalRt() }, {});
    expect(nearHost.requireNearKeysChains('probe').fetchNearAccessKeys).toBe(keysChains.fetchNearAccessKeys);
  });
});
