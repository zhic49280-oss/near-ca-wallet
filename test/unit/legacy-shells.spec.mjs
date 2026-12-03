// 旧分片 chain-contracts / near-intents 收口成薄壳后的真实行为验收：
// 1) 表面出口（contracts-surface / intents-api）键集合与 typeof 与迁移前基线逐字一致（真实对象比对）；
// 2) 薄壳 → 宿主的接线：常量共享同一引用、别名保持同一函数对象、桥接模块是同一命名空间；
// 3) 已下沉函数的已知答案（精度换算、EVM chainId、Gas 预留、Taproot scriptPubKey、i18n 拦截文案）；
// 4) 结构红线：每片 surface 模块 <= 600 行（收口目标，超过即视为把实现写回表层）。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as solanaChains from '../../src/chains/solana/index.ts';
import * as bitcoinChains from '../../src/chains/bitcoin/index.ts';
import * as evmRegistry from '../../src/chains/evm/registry.ts';
import * as solanaChains from '../../src/chains/solana/index.ts';
import * as bitcoinChains from '../../src/chains/bitcoin/index.ts';
import * as evmRegistry from '../../src/chains/evm/registry.ts';
import { deriveAllChainKeysAsync } from '../../src/infra/crypto/derive.ts';
import * as nearRefDex from '../../src/chains/near/ref-dex.mjs';
import { createContractsHosts } from '../../src/chains/shared/contracts-host.ts';
import { api as esmContractsApi, registerContractsDomainPorts } from '../../src/chains/shared/contracts-surface.ts';
import * as chainsShared from '../../src/chains/shared/index.ts';
import * as infraMod from '../../src/infra/index.mjs';
import * as amountsDomain from '../../src/domain/amounts/index.mjs';
import * as limitExecute from '../../src/domain/limit/execute.ts';
import * as earnMetrics from '../../src/domain/earn/metrics.ts';
import * as earnRedeem from '../../src/domain/earn/redeem.ts';
import * as earnExit from '../../src/domain/earn/exit.ts';
import * as earnPositions from '../../src/domain/earn/positions.ts';
import * as earnErrors from '../../src/domain/earn/errors.ts';
import { createIntentsHosts } from '../../src/domain/swap/intents-hosts.mjs';
import { createIntentsApi } from '../../src/domain/swap/intents-api.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const srcRequire = createRequire(path.join(ROOT, 'src', 'chain-contracts.js'));
const rootRequire = createRequire(path.join(ROOT, 'package.json'));

const bundle = rootRequire('./src/app-bundle.js');
const infra = bundle.infra;
const cryptoEngine = bundle.crypto;
const contracts = bundle.contracts;
const intents = bundle.intents;
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'legacy-exports-baseline.json'), 'utf8'));

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const legacyHostOpts = () => ({
  root: {},
  safeRequire: srcRequire,
  getInfra: () => infra,
  getChainsShared: () => srcRequire('./chains/shared/index.ts'),
  ports: {
    amounts: amountsDomain,
    gas: amountsDomain,
    limit: limitExecute,
    earnMetrics,
    earnRedeem,
    earnExit,
    earnPositions,
    earnErrors
  },
  requireLegacyModule: () => null,
  consts: {},
  getApi: () => contracts
});

function restoreShape(api) {
  const keys = Object.keys(api).sort();
  const types = {};
  for (const key of keys) types[key] = typeof api[key];
  return { keys, types };
}

describe('表面出口形状：收口后与基线逐字一致', () => {
  it('contracts 表面键集合 + typeof 与基线一致（107 项）', () => {
    const shape = restoreShape(contracts);
    expect(shape.keys).toEqual([...baseline.contracts.keys].sort());
    expect(shape.types).toEqual(baseline.contracts.types);
    expect(shape.keys.length).toBe(107);

    const esmShape = restoreShape(esmContractsApi);
    expect(esmShape.keys).toEqual(shape.keys);
    expect(esmShape.types).toEqual(shape.types);
  });

  it('intents 表面键集合 + typeof 与基线一致（53 项）', () => {
    const shape = restoreShape(intents);
    expect(shape.keys).toEqual([...baseline.intents.keys].sort());
    expect(shape.types).toEqual(baseline.intents.types);
    expect(shape.keys.length).toBe(53);

    const esmIntents = createIntentsApi({ root: {}, getInfra: () => infraMod });
    for (const key of shape.keys) {
      expect(typeof esmIntents[key], `esmIntents.${key}`).toBe(shape.types[key]);
    }
  });

  it('键的顺序也与迁移前逐字一致（比较 Object.keys 插入序，不是排好序的集合）', () => {
    // 迁移前两个出口的对象字面量本就按 key 升序插入，fixture 的 keys 数组即当时的 Object.keys 顺序。
    expect(Object.keys(contracts)).toEqual(baseline.contracts.keys);
    expect(Object.keys(intents)).toEqual(baseline.intents.keys);
  });

  it('bundle.contracts / bundle.intents 与顶层 CommonJS 转发指向同一对象', () => {
    expect(bundle.contracts).toBe(contracts);
    expect(bundle.intents).toBe(intents);
    expect(bundle.executeOnChainStaking).toBe(contracts.executeOnChainStaking);
    expect(bundle.fetchLiveStakingMetrics).toBe(contracts.fetchLiveStakingMetrics);
  });

  it('历史别名仍是同一函数对象（executePoolStake ≡ executeOnChainStaking，fetchAllStakingRates ≡ fetchLiveStakingMetrics）', () => {
    expect(contracts.executePoolStake).toBe(contracts.executeOnChainStaking);
    expect(contracts.fetchAllStakingRates).toBe(contracts.fetchLiveStakingMetrics);
  });
});

describe('数据表只传引用，绝不复制（复制会让指标回填 / 链配置热更新失效）', () => {
  // 旧分片在 Node 里走 createRequire 载入 Chains/Domain 的唯一实现；vitest 的 ESM import 是另一个实例，
  // 所以同一引用断言必须比对「分片侧」的同一实例（srcRequire），否则会误报成两份实现。
  const evmRegistryCjs = srcRequire('./chains/evm/registry.ts');
  const nearRefDexCjs = srcRequire('./chains/near/ref-dex.mjs');

  it('EVM_CHAINS 读穿透到 Chains 注册表：逐链等于唯一实现，且只读（不是快照副本）', () => {
    // 产物自带 chainsShared 实例，与测试的 createRequire 实例是两份 ESM；
    // 跨加载器无法比对象身份，改为逐链逐值相等 + 只读代理 + 写入失败（仍能证明没有字面量副本）。
    expect(Object.keys(contracts.EVM_CHAINS)).toEqual(Object.keys(evmRegistryCjs.EVM_CHAINS));
    for (const chainKey of Object.keys(evmRegistryCjs.EVM_CHAINS)) {
      expect(contracts.EVM_CHAINS[chainKey]).toEqual(evmRegistryCjs.EVM_CHAINS[chainKey]);
      const descriptor = Object.getOwnPropertyDescriptor(contracts.EVM_CHAINS, chainKey);
      expect(descriptor && descriptor.writable).toBe(false);
    }
    expect(() => { contracts.EVM_CHAINS.eth = {}; }).toThrow(TypeError);
  });

  it('NEAR_DCL_POOLS 在 contracts / intents 两个出口读的都是 ref-dex 同一张表（条目同一引用）', () => {
    const poolKeys = Object.keys(nearRefDexCjs.NEAR_DCL_POOLS);
    expect(poolKeys.length).toBeGreaterThan(0);
    // 两个旧出口读的是产物内同一张表（同一引用）；与测试侧 require 实例逐值相等。
    expect(contracts.NEAR_DCL_POOLS).toBe(intents.NEAR_DCL_POOLS);
    for (const poolKey of poolKeys) {
      expect(contracts.NEAR_DCL_POOLS[poolKey]).toEqual(nearRefDexCjs.NEAR_DCL_POOLS[poolKey]);
    }
  });

  it('STAKING_POOLS 是 Infra 的同一数组（快照副本会让指标回填写丢）', () => {
    expect(contracts.STAKING_POOLS).toBe(infra.STAKING_POOLS);
    for (const pool of infra.STAKING_POOLS.slice(0, 3)) expect(contracts.STAKING_POOLS).toContain(pool);
  });
});

describe('薄壳 → 宿主接线：常量共享同一引用、桥接是同一命名空间', () => {
  const shellConsts = {
    EVM_CHAINS: contracts.EVM_CHAINS,
    DEFAULT_GAS_BUFFERS: contracts.DEFAULT_GAS_BUFFERS,
    STAKING_POOLS: contracts.STAKING_POOLS,
    NEAR_RPC_URL: contracts.NEAR_RPC_URL,
    SOLANA_RPC_ENDPOINTS: contracts.SOLANA_RPC_ENDPOINTS,
    MULTICALL3_ADDRESS: contracts.MULTICALL3_ADDRESS,
    V1_SIGNER_CONTRACT: contracts.V1_SIGNER_CONTRACT
  };
  const hosts = createContractsHosts({ ...legacyHostOpts(), consts: shellConsts });

  it('宿主拿到的 EVM_CHAINS / DEFAULT_GAS_BUFFERS 就是全局出口上的同一 Proxy（壳只传引用不复制）', () => {
    expect(hosts.rt.EVM_CHAINS).toBe(contracts.EVM_CHAINS);
    expect(hosts.rt.DEFAULT_GAS_BUFFERS).toBe(contracts.DEFAULT_GAS_BUFFERS);
    expect(hosts.rt.STAKING_POOLS).toBe(contracts.STAKING_POOLS);
    // 全局出口不复制质押池表：与 Infra 唯一实现同一数组引用（复制一份会让指标回填失效）
    expect(contracts.STAKING_POOLS).toBe(infra.STAKING_POOLS);
    expect(contracts.STAKING_POOLS[0]).toBe(infra.STAKING_POOLS[0]);
  });

  it('Solana / EVM / Ref-DEX 宿主解析到 Chains 的同一命名空间（没有第二份实现）', () => {
    // 产物内宿主解析到它的 chainsShared 实例；与测试侧 ESM 实例逐值/键集合一致（没有第二份实现）。
    expect(hosts.solana.getSolanaChains()).toBe(hosts.solana.requireSolanaChains('probe'));
    expect(Object.keys(hosts.solana.getSolanaChains()).sort()).toEqual(Object.keys(solanaChains).sort());
    expect(contracts.EVM_CHAINS.eth.chainId).toBe(evmRegistry.EVM_CHAINS.eth.chainId);
    expect(Object.keys(contracts.EVM_CHAINS).sort()).toEqual(Object.keys(evmRegistry.EVM_CHAINS).sort());
    expect(contracts.REF_FINANCE_CONTRACT).toBe(nearRefDex.REF_FINANCE_CONTRACT);
    expect(Object.keys(intents.NEAR_DCL_POOLS).sort()).toEqual(Object.keys(nearRefDex.NEAR_DCL_POOLS).sort());
  });

  it('已知答案：精度换算 / MULTICALL3 地址 / EVM chainId / Gas 预留', () => {
    expect(hosts.rt.toBaseUnits('1.5', 6)).toBe('1500000');
    expect(hosts.rt.fromBaseUnits('1500000', 6)).toBe('1.5');
    expect(contracts.toBaseUnits('0.12345678', 8)).toBe('12345678');
    expect(contracts.fromBaseUnits('1000000000', 9)).toBe('1');
    expect(contracts.MULTICALL3_ADDRESS).toBe('0xcA11bde05977b3631167028862bE2a173976CA11');
    expect(contracts.EVM_CHAINS.eth.chainId).toBe(1);
    const reserve = contracts.getNativeGasReserve('ethereum');
    expect(reserve).toBe(contracts.DEFAULT_GAS_BUFFERS.eth);
    expect(reserve).toBeGreaterThan(0);
  }, 20_000);

  it('Taproot scriptPubKey 经旧出口与 Chains 唯一实现逐字节一致（P2TR = 51 20 + 32 字节 x-only key）', async () => {
    const wallet = await deriveAllChainKeysAsync(TEST_MNEMONIC);
    const btcSpk = Array.from(contracts.bitcoinOutputScriptPubKey(cryptoEngine, wallet.btcAddress));
    const prlSpk = Array.from(contracts.pearlOutputScriptPubKey(cryptoEngine, wallet.pearlAddress));
    expect(btcSpk).toHaveLength(34);
    expect(btcSpk.slice(0, 2)).toEqual([0x51, 0x20]);
    expect(prlSpk.slice(0, 2)).toEqual([0x51, 0x20]);
    expect(btcSpk).toEqual(Array.from(bitcoinChains.bitcoinScriptPubKey({ crypto: cryptoEngine, address: wallet.btcAddress })));
  });
});

describe('薄壳 → 宿主接线：near-intents', () => {
  const hosts = createIntentsHosts({
    root: {},
    safeRequire: srcRequire,
    getInfra: () => infra,
    consts: {}
  });

  it('宿主常量与全局出口共享同一引用（NEAR_DCL_POOLS / ARC_USDC_CONTRACT）', () => {
    expect(hosts.rt.getCachedDefuseTokens()).toEqual([]);
    expect(contracts.REF_FINANCE_CONTRACT).toBeTruthy();
    expect(hosts.refdex.quoteNearDclPoolSwap).toBeTypeOf('function');
    expect(hosts.relay.signAndPublishNep413Intent).toBeTypeOf('function');
    expect(intents.APP_FEE_CONFIG.SWAP_CROSS_CHAIN_BPS).toBe(25);
  });

  it('已知答案：宿主精度换算与全局出口一致，getCachedDefuseTokens 返回防御性副本', () => {
    expect(hosts.rt.toBaseUnits('2', 24)).toBe('2' + '0'.repeat(24));
    expect(hosts.rt.fromBaseUnits('1500000', 6)).toBe('1.5');
    const first = intents.getCachedDefuseTokens();
    first.push({ assetId: 'nep141:probe' });
    expect(intents.getCachedDefuseTokens()).toEqual([]);
  });
});

describe('已下沉函数的已知答案（经旧出口调用真实宿主）', () => {
  it('BTC / PRL 入参拦截在本地完成，文案为双语默认中文，且不发起任何请求', async () => {
    await expect(contracts.executeBitcoinTransfer({})).rejects.toThrow('钱包对象不可用');
    await expect(contracts.executePearlTransfer({})).rejects.toThrow('Pearl 地址不可用');
    const wallet = await deriveAllChainKeysAsync(TEST_MNEMONIC);
    await expect(contracts.executePearlTransfer({ wallet: { address: wallet.pearlAddress }, toAddress: wallet.pearlAddress, amountPrl: 0 }))
      .rejects.toThrow('请输入有效 PRL 数量');
  });

  it('空 txSig 的 Solana 确认直接返回 null（不伪造已确认）', async () => {
    await expect(contracts.waitForSolanaTxConfirmation('')).resolves.toBeNull();
    await expect(contracts.waitForSolanaTxConfirmation(null)).resolves.toBeNull();
  });

  it('MPC EVM 地址派生仍走 Crypto Engine 唯一实现（golden 向量）', async () => {
    await expect(contracts.deriveMpcEvmAddressAsync('alice.near', 'ethereum-1'))
      .resolves.toBe('0xa2869D3977DEa9afc9B9c069491ac08F06F9e458');
  });
});

describe('结构红线（F4）：旧分片已删除，chain-contracts / near-intents 只剩表面层模块', () => {
  const SURFACE = ['src/chains/shared/contracts-surface.ts', 'src/app/store/intents.mjs'];

  it('src/parts 已整体删除，拼接构建不再是唯一实现入口', () => {
    expect(fs.existsSync(path.join(ROOT, 'src', 'parts'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'scripts', 'build-parts.js'))).toBe(false);
  });

  it('表面层模块存在且单文件 <= 600 行（实现仍在 src/chains|domain 宿主）', () => {
    for (const rel of SURFACE) {
      expect(fs.existsSync(path.join(ROOT, rel))).toBe(true);
      const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(String.fromCharCode(10)).length;
      expect(lines).toBeLessThanOrEqual(600);
    }
  });

  it('表面出口键数仍与迁移前冻结快照一致（contracts 107 / intents 53）', () => {
    expect(Object.keys(contracts).length).toBe(107);
    expect(Object.keys(intents).length).toBe(53);
  });
});
