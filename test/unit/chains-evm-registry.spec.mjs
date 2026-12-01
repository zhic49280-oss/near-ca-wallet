// Chains 层 · EVM 链注册表：真实调用 registry.mjs，并与旧分片 000-config-evm-chains 的导出逐项对照。
// 不读源码文本：数据一致性靠 require 真实的 chain-contracts.js（拼接产物）后取值比对。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import * as registry from '../../src/chains/evm/registry.mjs';

const require = createRequire(import.meta.url);
const chain = require('../../src/chain-contracts.js');

const EVM_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];

// 已知答案（公开 chainId），不从被测实现反推
const EXPECTED_CHAIN_IDS = {
  eth: 1,
  base: 8453,
  arb: 42161,
  bsc: 56,
  op: 10,
  pol: 137,
  avax: 43114,
  hype: 999,
  hood: 4663,
  arc: 5042
};

describe('Chains · EVM 链注册表（纯数据）', () => {
  it('固定 10 条链，chainId / RPC / 浏览器 / 聚合器 slug 完整', () => {
    expect(registry.listEvmChainKeys()).toEqual(EVM_KEYS);
    expect(registry.EVM_CHAINS.eth).toMatchObject({
      chainId: 1,
      symbol: 'ETH',
      kyber: 'ethereum',
      explorer: 'https://etherscan.io/tx/'
    });
    expect(registry.EVM_CHAINS.base).toMatchObject({
      chainId: 8453,
      symbol: 'ETH',
      kyber: 'base',
      explorer: 'https://basescan.org/tx/',
      gasReserve: 0.0002
    });
    expect(registry.EVM_CHAINS.arc).toMatchObject({ chainId: 5042, symbol: 'USDC', explorer: 'https://explorer.arc.io/tx/' });
    expect(registry.EVM_CHAINS.hood).toMatchObject({ chainId: 4663, supportsMulticall3: false });
    for (const key of EVM_KEYS) {
      const cfg = registry.EVM_CHAINS[key];
      expect(cfg.chainId).toBe(EXPECTED_CHAIN_IDS[key]);
      expect(Number.isInteger(cfg.chainId)).toBe(true);
      expect(cfg.chainId).toBeGreaterThan(0);
      expect(cfg.rpcs.length).toBeGreaterThan(0);
      // 每条链至少一个 https 主网节点，且 rpc 首项与 rpcs[0] 一致（旧层依赖该约定）
      expect(cfg.rpcs[0]).toBe(cfg.rpc);
      expect(cfg.rpcs.every((url) => /^https:\/\//.test(url))).toBe(true);
      expect(cfg.explorer).toMatch(/\/tx\/$/);
      expect(cfg.gasReserve).toBeGreaterThan(0);
    }
  });

  it('chainId → 链键：命中正数 / 拒绝非法输入（不猜链）', () => {
    expect(registry.findEvmChainKeyById(8453)).toBe('base');
    expect(registry.findEvmChainKeyById('5042')).toBe('arc');
    expect(registry.findEvmChainKeyById(56)).toBe('bsc');
    expect(registry.findEvmChainKeyById(0)).toBeNull();
    expect(registry.findEvmChainKeyById(-1)).toBeNull();
    expect(registry.findEvmChainKeyById('abc')).toBeNull();
    expect(registry.findEvmChainKeyById(null)).toBeNull();
  });

  it('取链配置：大小写无关、未知链返回 null、Gas 预留按链返回', () => {
    expect(registry.getEvmChainConfig('POL')).toBe(registry.EVM_CHAINS.pol);
    expect(registry.getEvmChainConfig(' base ').chainId).toBe(8453);
    expect(registry.getEvmChainConfig('sol')).toBeNull();
    expect(registry.getEvmChainGasReserve('avax')).toBe(0.005);
    expect(registry.getEvmChainGasReserve('nope')).toBeNull();
  });

  it('注册表与每条链的 rpcs 被冻结（运行期不能改链参数）', () => {
    expect(Object.isFrozen(registry.EVM_CHAINS)).toBe(true);
    expect(Object.isFrozen(registry.EVM_CHAINS.base)).toBe(true);
    expect(Object.isFrozen(registry.EVM_CHAINS.base.rpcs)).toBe(true);
    expect(() => {
      registry.EVM_CHAINS.base.rpcs.push('https://evil.example');
    }).toThrow();
  });
});

describe('旧分片 000 的 EVM 配置 = 注册表（同一份数据，不是副本）', () => {
  it('EVM_CHAINS 的键、枚举、展开、hasOwnProperty 与注册表一致', () => {
    expect(Object.keys(chain.EVM_CHAINS)).toEqual(registry.listEvmChainKeys());
    for (const key of EVM_KEYS) {
      expect(chain.EVM_CHAINS[key]).toEqual(registry.EVM_CHAINS[key]);
    }
    expect(Object.keys({ ...chain.EVM_CHAINS })).toEqual(EVM_KEYS);
    expect(Object.values(chain.EVM_CHAINS).map((cfg) => cfg.chainId)).toEqual(EVM_KEYS.map((k) => registry.EVM_CHAINS[k].chainId));
    expect(Object.entries(chain.EVM_CHAINS).length).toBe(EVM_KEYS.length);
    expect(Object.prototype.hasOwnProperty.call(chain.EVM_CHAINS, 'eth')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(chain.EVM_CHAINS, 'sol')).toBe(false);
    expect(chain.EVM_CHAINS.sol).toBeUndefined();
  });

  it('getNativeGasReserve / DEFAULT_GAS_BUFFERS 的 EVM 值直接来自注册表', () => {
    // 已知答案：各链原生币预留（不是从被测实现反推，避免「两边一起错」的假一致）
    const EXPECTED_GAS_RESERVE = {
      eth: 0.0015,
      base: 0.0002,
      arb: 0.0002,
      bsc: 0.0005,
      op: 0.0002,
      pol: 0.05,
      avax: 0.005,
      hype: 0.0005,
      hood: 0.0002,
      arc: 0.02
    };
    for (const key of EVM_KEYS) {
      expect(registry.EVM_CHAINS[key].gasReserve).toBe(EXPECTED_GAS_RESERVE[key]);
      expect(chain.getNativeGasReserve(key)).toBe(EXPECTED_GAS_RESERVE[key]);
      expect(chain.DEFAULT_GAS_BUFFERS[key]).toBe(EXPECTED_GAS_RESERVE[key]);
      expect(chain.getNativeGasReserve(key)).toBe(registry.EVM_CHAINS[key].gasReserve);
    }
    // 别名表仍把非正式链名折回注册表键
    expect(chain.getNativeGasReserve('ethereum')).toBe(registry.EVM_CHAINS.eth.gasReserve);
    expect(chain.getNativeGasReserve('polygon')).toBe(registry.EVM_CHAINS.pol.gasReserve);
    expect(chain.getNativeGasReserve('arcnetwork')).toBe(registry.EVM_CHAINS.arc.gasReserve);
    // 非 EVM 链的兜底 buffer 仍在旧层（没有对应的 EVM 注册表条目）
    expect(chain.getNativeGasReserve('near')).toBe(0.002);
    expect(chain.getNativeGasReserve('bitcoin')).toBe(0.00005);
    expect(chain.getNativeGasReserve('unknown-chain')).toBe(0);
  });

  it('浏览器桥接 NearCAExecution.evm 暴露旧分片需要的全部新入口（Domain 出口发布）', async () => {
    await import('../../src/domain/send/index.mjs'); // 触发 publishExecutionBridge('evm', chains/evm/index.mjs)
    const published = globalThis.NearCAExecution && globalThis.NearCAExecution.evm;
    expect(published).toBeTruthy();
    for (const name of [
      'EVM_CHAINS',
      'getEvmChainGasReserve',
      'findEvmChainKeyById',
      'encodeErc20TransferCalldata',
      'planEvmDexApproval',
      'isNativeEvmToken',
      'isValidEvmAddress',
      'assertPositiveBaseUnits'
    ]) {
      expect(published[name], `NearCAExecution.evm.${name}`).toBeDefined();
    }
    expect(published.EVM_CHAINS.base.chainId).toBe(8453);
    expect(published.encodeErc20TransferCalldata({ to: '0x3535353535353535353535353535353535353535', amountRaw: '1' }).slice(0, 10))
      .toBe('0xa9059cbb');
  });

  it('旧层表格是只读代理：条目就是旧层加载到的注册表实例里的同一对象（不是副本）', () => {
    // 旧层通过 safeRequire 加载注册表（CJS require(ESM) 会得到独立模块实例），
    // 这里用同一个加载器取注册表，断言旧层读到的是该实例的对象本身——证明它没有内置字面量副本。
    const partRegistry = require('../../src/chains/evm/registry.mjs');
    expect(partRegistry.EVM_CHAINS).not.toBe(registry.EVM_CHAINS); // 两个加载器各自一份模块实例
    const descriptor = Object.getOwnPropertyDescriptor(chain.EVM_CHAINS, 'base');
    expect(descriptor).toMatchObject({ enumerable: true, configurable: true, writable: false });
    expect(descriptor.value).toBe(partRegistry.EVM_CHAINS.base);
    expect(chain.EVM_CHAINS.arc).toBe(partRegistry.EVM_CHAINS.arc);
    // 只读：旧层的写入必须失败（严格模式下抛 TypeError），杜绝运行期偷偷改链参数
    expect(() => {
      chain.EVM_CHAINS.eth = { chainId: 999999 };
    }).toThrow();
    expect(chain.EVM_CHAINS.eth.chainId).toBe(1);
  });
});
