// chain-contracts / near-intents 的 ESM 唯一实现（src/app/legacy/modules/*.mjs）的真实行为：
// 1) 未注入宿主时 fail-closed 抛可读错误，绝不返回假 0 / 假空表；
// 2) 注入宿主后按同一份 Chains/Domain 宿主执行，已知答案逐字节一致；
// 3) 常量表与 Infra / Chains 唯一实现是同一引用（不复制）。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTRACTS_BRIDGE, bindContractsHost } from '../../src/chains/shared/contracts.mjs';
import { createContractsHosts } from '../../src/chains/shared/contracts-host.mjs';
import { getEthersLib as getDappEthersLib } from '../../src/chains/shared/dapp-request-core.mjs';
import * as amountsDomain from '../../src/domain/amounts/index.mjs';
import { createIntentsApi } from '../../src/domain/swap/intents-api.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
// 与旧分片同一解析基准：拼接产物 src/<name>.js 所在目录。
const contractsRequire = createRequire(path.join(ROOT, 'src', 'chain-contracts.js'));
const intentsRequire = createRequire(path.join(ROOT, 'src', 'near-intents.js'));

contractsRequire('./app-bundle.js'); // 唯一产物：发布 NearCAInfra 旧全局
const infra = globalThis.NearCAInfra;

describe('模块未注入宿主时 fail-closed（不返回假值）', () => {
  it('chain-contracts：toBaseUnits 抛 CONTRACTS_HOST_MISSING，而不是返回 "0"', () => {
    expect(() => CONTRACTS_BRIDGE.toBaseUnits('1', 6)).toThrow('CONTRACTS_HOST_MISSING');
    expect(() => CONTRACTS_BRIDGE.getNativeGasReserve('ethereum')).toThrow('CONTRACTS_HOST_MISSING');
  });

  it('near-intents：getCachedDefuseTokens 抛 INTENTS_HOST_MISSING，而不是返回空数组冒充"已加载"', () => {
    expect(() => createIntentsApi({}).getCachedDefuseTokens()).toThrow('INTENTS_HOST_MISSING');
  });
});

describe('注入宿主后走同一份 Chains / Domain 宿主（已知答案）', () => {
  it('chain-contracts：缺失 Domain 端口时显式抛 *_PORT_REQUIRED（绝不走 require/全局兜底）', async () => {
    const hosts = createContractsHosts({
      root: globalThis,
      requireLegacyModule: () => null,
      solanaRpcEndpoints: ['https://api.mainnet-beta.solana.com'],
      getInfra: () => globalThis.NearCAInfra,
      getChainsShared: () => contractsRequire('./chains/shared/index.mjs'),
      consts: { EVM_CHAINS: {}, DEFAULT_GAS_BUFFERS: {}, STAKING_POOLS: [] },
      getApi: () => null
    });
    expect(() => hosts.rt.toBaseUnits('1', 6)).toThrow('AMOUNTS_PORT_REQUIRED');
    expect(() => hosts.rt.resolveWalletChainBalance({}, 'eth')).toThrow('AMOUNTS_PORT_REQUIRED');
    expect(() => hosts.rt.validateSufficientChainBalance({})).toThrow('AMOUNTS_PORT_REQUIRED');
    await expect(hosts.gas.estimateLiveNativeGasAsync({ chain: 'eth' })).rejects.toThrow('GAS_ESTIMATION_PORT_REQUIRED');
    await expect(hosts.gas.estimateDestDexGasAsync({ chainKey: 'base' })).rejects.toThrow('GAS_ESTIMATION_PORT_REQUIRED');
    await expect(hosts.refdex.executeNearDclPoolSwap({ wallet: {} })).rejects.toThrow('LIMIT_EXECUTION_PORT_REQUIRED');
    await expect(hosts.staking.fetchLiveStakingMetrics()).rejects.toThrow('EARN_METRICS_PORT_REQUIRED');
    await expect(hosts.storage.unstakeFromNearValidator({ wallet: {}, validatorId: 'v1' })).rejects.toThrow('EARN_DOMAIN_PORT_REQUIRED');
    const prevEthers = globalThis.ethers;
    try {
      delete globalThis.ethers;
      expect(getDappEthersLib({})).toBeNull();
      const fakeEthers = { Wallet: function () {} };
      expect(getDappEthersLib({ ethers: fakeEthers })).toBe(fakeEthers);
    } finally {
      if (prevEthers !== undefined) globalThis.ethers = prevEthers;
    }
  });

  it('chain-contracts：精度换算 / Gas 预留 / 别名与迁移前一致，质押池表与 Infra 同一数组', () => {
    bindContractsHost({
      root: globalThis,
      safeRequire: contractsRequire,
      requireLegacyModule: () => null,
      solanaRpcEndpoints: ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'],
      getInfra: () => globalThis.NearCAInfra,
      getChainsShared: () => contractsRequire('./chains/shared/index.mjs'),
      ports: { amounts: amountsDomain },
      getApi: () => null
    });
    expect(CONTRACTS_BRIDGE.toBaseUnits('1.5', 6)).toBe('1500000');
    expect(CONTRACTS_BRIDGE.fromBaseUnits('1500000', 6)).toBe('1.5');
    expect(CONTRACTS_BRIDGE.EVM_CHAINS.eth.chainId).toBe(1);
    const reserve = CONTRACTS_BRIDGE.getNativeGasReserve('ethereum');
    expect(reserve).toBe(CONTRACTS_BRIDGE.DEFAULT_GAS_BUFFERS.eth);
    expect(reserve).toBeGreaterThan(0);
    expect(CONTRACTS_BRIDGE.STAKING_POOLS).toBe(infra.STAKING_POOLS);
    expect(CONTRACTS_BRIDGE.executePoolStake).toBe(CONTRACTS_BRIDGE.executeOnChainStaking);
    expect(CONTRACTS_BRIDGE.fetchAllStakingRates).toBe(CONTRACTS_BRIDGE.fetchLiveStakingMetrics);
  }, 20_000);

  it('near-intents：精度换算已知答案，getCachedDefuseTokens 返回防御性副本', () => {
    const intentsApi = createIntentsApi({ root: globalThis, safeRequire: intentsRequire, getInfra: () => globalThis.NearCAInfra });
    expect(intentsApi.toBaseUnits('2', 24)).toBe('2' + '0'.repeat(24));
    expect(intentsApi.fromBaseUnits('1500000', 6)).toBe('1.5');
    expect(intentsApi.APP_FEE_CONFIG.SWAP_CROSS_CHAIN_BPS).toBe(25);
    const first = intentsApi.getCachedDefuseTokens();
    first.push({ assetId: 'nep141:probe' });
    expect(intentsApi.getCachedDefuseTokens()).toEqual([]);
  }, 20_000);
});
