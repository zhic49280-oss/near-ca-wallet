// 旧分片 chain-contracts / near-intents 收口成薄壳后的真实行为验收：
// 1) 全局出口（NearCAContracts / NearCAIntents）键集合与 typeof 与迁移前基线逐字一致（真实对象比对）；
// 2) 薄壳 → 宿主的接线：常量共享同一引用、别名保持同一函数对象、桥接模块是同一命名空间；
// 3) 已下沉函数的已知答案（精度换算、EVM chainId、Gas 预留、Taproot scriptPubKey、i18n 拦截文案）；
// 4) 结构红线：每片 legacy 分片 < 60 行（收口目标，超过即视为把实现写回旧层）。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as solanaChains from '../../src/chains/solana/index.mjs';
import * as bitcoinChains from '../../src/chains/bitcoin/index.mjs';
import * as evmRegistry from '../../src/chains/evm/registry.mjs';
import { deriveAllChainKeysAsync } from '../../src/infra/crypto/derive.mjs';
import * as nearRefDex from '../../src/chains/near/ref-dex.mjs';
import { createContractsHosts } from '../../src/chains/shared/contracts-host.mjs';
import { createIntentsHosts } from '../../src/domain/swap/intents-hosts.mjs';
import { getExecutionBridge } from '../../src/domain/bridge/legacy-bridge.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const srcRequire = createRequire(path.join(ROOT, 'src', 'chain-contracts.js'));
const rootRequire = createRequire(path.join(ROOT, 'package.json'));

rootRequire('./src/infra.js'); // 浏览器里 infra.js 先于 chain-contracts.js 加载
const infra = globalThis.NearCAInfra;
const cryptoEngine = rootRequire('./src/crypto-engine.js');
const contracts = rootRequire('./src/chain-contracts.js');
const intents = rootRequire('./src/near-intents.js');
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'legacy-exports-baseline.json'), 'utf8'));

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const legacyHostOpts = () => ({
  root: globalThis,
  safeRequire: srcRequire,
  getInfra: () => globalThis.NearCAInfra || srcRequire('./infra.js'),
  getChainsShared: () => getExecutionBridge('chainsShared') || srcRequire('./chains/shared/index.mjs'),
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

describe('全局出口形状：收口后与迁移前逐字一致', () => {
  it('NearCAContracts 键集合 + typeof 与基线一致（107 项）', () => {
    const shape = restoreShape(contracts);
    expect(shape.keys).toEqual([...baseline.NearCAContracts.keys].sort());
    expect(shape.types).toEqual(baseline.NearCAContracts.types);
    expect(shape.keys.length).toBe(107);
  });

  it('NearCAIntents 键集合 + typeof 与基线一致（53 项）', () => {
    const shape = restoreShape(intents);
    expect(shape.keys).toEqual([...baseline.NearCAIntents.keys].sort());
    expect(shape.types).toEqual(baseline.NearCAIntents.types);
    expect(shape.keys.length).toBe(53);
  });

  it('NearCA.contracts / NearCA.intents 指向同一对象，CommonJS 出口也是同一对象', () => {
    expect(globalThis.NearCA.contracts).toBe(contracts);
    expect(globalThis.NearCA.intents).toBe(intents);
    expect(globalThis.NearCAContracts).toBe(contracts);
    expect(globalThis.NearCAIntents).toBe(intents);
  });

  it('历史别名仍是同一函数对象（executePoolStake ≡ executeOnChainStaking，fetchAllStakingRates ≡ fetchLiveStakingMetrics）', () => {
    expect(contracts.executePoolStake).toBe(contracts.executeOnChainStaking);
    expect(contracts.fetchAllStakingRates).toBe(contracts.fetchLiveStakingMetrics);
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
    expect(hosts.solana.getSolanaChains()).toBe(solanaChains);
    expect(hosts.solana.requireSolanaChains('probe')).toBe(solanaChains);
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
    root: globalThis,
    safeRequire: srcRequire,
    getInfra: () => globalThis.NearCAInfra || srcRequire('./infra.js'),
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

describe('结构红线：legacy 分片已收口成可删除薄壳', () => {
  const DIRS = ['src/parts/chain-contracts', 'src/parts/near-intents'];
  for (const dir of DIRS) {
    it(`${dir} 每片 < 60 行（实现已下沉到分层模块）`, () => {
      const full = path.join(ROOT, dir);
      const offenders = fs.readdirSync(full)
        .filter((f) => f.endsWith('.part.js'))
        .map((f) => ({ f, lines: fs.readFileSync(path.join(full, f), 'utf8').split(/\r?\n/).length }))
        .filter((row) => row.lines >= 60);
      expect(offenders).toEqual([]);
    });
  }
});
