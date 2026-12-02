// chain-contracts / near-intents 的 ESM 唯一实现（src/app/legacy/modules/*.mjs）的真实行为：
// 1) 未注入宿主时 fail-closed 抛可读错误，绝不返回假 0 / 假空表；
// 2) 注入宿主后按同一份 Chains/Domain 宿主执行，已知答案逐字节一致；
// 3) 常量表与 Infra / Chains 唯一实现是同一引用（不复制）。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTRACTS_BRIDGE, bindContractsHost } from '../../src/app/legacy/modules/chain-contracts.mjs';
import { INTENTS_BRIDGE, bindIntentsHost } from '../../src/app/legacy/modules/near-intents.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
// 与旧分片同一解析基准：拼接产物 src/<name>.js 所在目录。
const contractsRequire = createRequire(path.join(ROOT, 'src', 'chain-contracts.js'));
const intentsRequire = createRequire(path.join(ROOT, 'src', 'near-intents.js'));

contractsRequire('./infra.js');
const infra = globalThis.NearCAInfra;

describe('模块未注入宿主时 fail-closed（不返回假值）', () => {
  it('chain-contracts：toBaseUnits 抛 CONTRACTS_HOST_MISSING，而不是返回 "0"', () => {
    expect(() => CONTRACTS_BRIDGE.toBaseUnits('1', 6)).toThrow('CONTRACTS_HOST_MISSING');
    expect(() => CONTRACTS_BRIDGE.getNativeGasReserve('ethereum')).toThrow('CONTRACTS_HOST_MISSING');
  });

  it('near-intents：getCachedDefuseTokens 抛 INTENTS_HOST_MISSING，而不是返回空数组冒充"已加载"', () => {
    expect(() => INTENTS_BRIDGE.getCachedDefuseTokens()).toThrow('INTENTS_HOST_MISSING');
  });
});

describe('注入宿主后走同一份 Chains / Domain 宿主（已知答案）', () => {
  it('chain-contracts：精度换算 / Gas 预留 / 别名与迁移前一致，质押池表与 Infra 同一数组', () => {
    bindContractsHost({
      root: globalThis,
      safeRequire: contractsRequire,
      requireLegacyModule: () => null,
      solanaRpcEndpoints: ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'],
      getInfra: () => globalThis.NearCAInfra || contractsRequire('./infra.js'),
      getChainsShared: () => contractsRequire('./chains/shared/index.mjs'),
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
    bindIntentsHost({ root: globalThis, safeRequire: intentsRequire, getInfra: () => globalThis.NearCAInfra || intentsRequire('./infra.js') });
    expect(INTENTS_BRIDGE.toBaseUnits('2', 24)).toBe('2' + '0'.repeat(24));
    expect(INTENTS_BRIDGE.fromBaseUnits('1500000', 6)).toBe('1.5');
    expect(INTENTS_BRIDGE.APP_FEE_CONFIG.SWAP_CROSS_CHAIN_BPS).toBe(25);
    const first = INTENTS_BRIDGE.getCachedDefuseTokens();
    first.push({ assetId: 'nep141:probe' });
    expect(INTENTS_BRIDGE.getCachedDefuseTokens()).toEqual([]);
  }, 20_000);
});
