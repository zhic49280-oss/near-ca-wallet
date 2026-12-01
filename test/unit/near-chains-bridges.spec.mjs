// 浏览器真实路径的桥接接线：框架 bundle（src/app/main.jsx）会 import 各 Domain 出口，
// 由 Domain 出口把 Chains 适配器发布到 globalThis.NearCAExecution，旧分片薄 delegate 才能取到唯一实现。
// 这里直接 import 同一批 Domain 出口，断言命名空间与 Chains 模块是同一份对象（不读源码文本）。
import { describe, it, expect } from 'vitest';
import * as accountChains from '../../src/chains/near/account.mjs';
import * as refDexChains from '../../src/chains/near/ref-dex.mjs';
import * as keysChains from '../../src/chains/near/keys.mjs';

describe('NearCAExecution 桥接（旧分片 delegate 的唯一入口）', () => {
  it('domain/wallet 出口发布 nearAccount，且指向 Chains 的同一份实现', async () => {
    await import('../../src/domain/wallet/index.mjs');
    const host = globalThis.NearCAExecution || {};
    expect(host.nearAccount).toBeTruthy();
    expect(host.nearAccount.sendNearActions).toBe(accountChains.sendNearActions);
    expect(host.nearAccount.classifyNearRpcResponse).toBe(accountChains.classifyNearRpcResponse);
    // 既有 nearKeys 桥接不能被覆盖
    expect(host.nearKeys).toBeTruthy();
  });

  it('domain/swap 出口发布 nearRefDex，且指向 Chains 的同一份实现', async () => {
    await import('../../src/domain/swap/index.mjs');
    const host = globalThis.NearCAExecution || {};
    expect(host.nearRefDex).toBeTruthy();
    expect(host.nearRefDex.quoteNearRefFinanceSwap).toBe(refDexChains.quoteNearRefFinanceSwap);
    expect(host.nearRefDex.computeSlippageMinAmount).toBe(refDexChains.computeSlippageMinAmount);
    expect(host.swapExec).toBeTruthy();
  });

  it('只发布函数/常量引用：桥接对象里没有钱包/私钥字段，也不发布整个钱包对象', () => {
    const host = globalThis.NearCAExecution || {};
    const forbiddenKeys = new Set(['privateKey', 'nearPrivateKey', 'mnemonic', 'wallet', 'secretKey', 'seed', 'nearPrivateSeedHex']);
    for (const name of ['nearAccount', 'nearRefDex']) {
      const api = host[name] || {};
      for (const [key, value] of Object.entries(api)) {
        expect(forbiddenKeys.has(key), `${name}.${key} 是状态字段，不应发布到全局桥接`).toBe(false);
        // 发布的是函数或纯常量；任何对象都不能带私钥/助记词字段
        if (value && typeof value === 'object') {
          for (const inner of Object.keys(value)) {
            expect(forbiddenKeys.has(inner), `${name}.${key}.${inner} 泄漏了私钥/助记词字段`).toBe(false);
          }
        }
      }
    }
  });

  it('nearKeys 桥接仍在（回归保护：本次改动不得挤掉既有命名空间）', async () => {
    await import('../../src/domain/wallet/index.mjs');
    const host = globalThis.NearCAExecution || {};
    expect(host.nearKeys.fetchNearAccessKeys).toBe(keysChains.fetchNearAccessKeys);
  });
});
