// Domain · Earn 指标抓取编排真实行为测试（100-staking-metrics 下沉后的唯一实现）。
// 全部调用真实函数，端口用内存假实现（不发网络），断言的是手算已知答案：
// 验证人净值 APY / 质押量权重奖励率 / 两段精度 TVL / DeFiLlama 兜底 / 缺值保持 null。
import { describe, it, expect } from 'vitest';
import {
  collectStakingMetrics,
  buildStakingMetricTasks,
  shapeResults,
  STAKING_METRIC_TASK_NAMES,
  LLAMA_FRESH_TTL_MS
} from '../../src/domain/earn/metrics-pools.mjs';

const uint256Hex = (value) => `0x${BigInt(value).toString(16).padStart(64, '0')}`;

const POOL_IDS = [
  'rhea_rnear', 'rhea_xrhea', 'rhea_orhea_convert', 'metapool_stnear', 'linear_near', 'stader_nearx',
  'burrow_near_wnear', 'burrow_near_usdt', 'jito_sol', 'jupiter_jup', 'jupiter_sol', 'marinade_msol',
  'sanctum_inf', 'lido_steth', 'arc_steak_usdc', 'aave_base_usdc', 'aave_eth_usdc', 'aave_arb_usdc',
  'aave_eth_weth', 'ethena_susde', 'hyper_khype'
];

function makePools() {
  return POOL_IDS.map((id) => ({ id, apy: null, rate: null, tvlText: null, stakersCount: null }));
}

/** 内存端口：key 为 url / `contract.method` / `e:chain:data` / `sol:method`。 */
function makePorts(pools, responses = {}) {
  const calls = { fetch: [], views: [], eth: [], solana: [] };
  return {
    calls,
    ports: {
      pools,
      findPool: (id) => pools.find((p) => p.id === id) || null,
      lang: 'zh',
      fetchJson: async (url) => {
        calls.fetch.push(url);
        return Object.prototype.hasOwnProperty.call(responses, url) ? responses[url] : null;
      },
      viewCall: async (contractId, methodName) => {
        const key = `${contractId}.${methodName}`;
        calls.views.push(key);
        return Object.prototype.hasOwnProperty.call(responses, key) ? responses[key] : null;
      },
      ethCall: async (chainKey, to, data) => {
        const key = `e:${chainKey}:${data}`;
        calls.eth.push(key);
        return Object.prototype.hasOwnProperty.call(responses, key) ? responses[key] : null;
      },
      solanaCall: async (method) => {
        calls.solana.push(method);
        return Object.prototype.hasOwnProperty.call(responses, `sol:${method}`) ? responses[`sol:${method}`] : null;
      },
      fromBaseUnits: (raw, decimals) => (Number(raw) / 10 ** decimals).toString(),
      readJupiterLockerLocked: () => responses.jupiterLockerLockedRaw ?? null,
      resolveNearPriceUsd: () => (responses.nearPriceUsd === undefined ? null : responses.nearPriceUsd),
      jupiterApiUrl: 'https://jup.test/swap/v1',
      wsolMint: 'WSOLTEST'
    }
  };
}

const byId = (pools) => Object.fromEntries(pools.map((p) => [p.id, p]));

describe('任务表与结果整形', () => {
  it('39 个任务名与任务数量一一对应，端口缺失显式抛错', () => {
    expect(STAKING_METRIC_TASK_NAMES).toHaveLength(39);
    const { ports } = makePorts(makePools());
    expect(buildStakingMetricTasks(ports)).toHaveLength(39);
    expect(() => buildStakingMetricTasks({})).toThrow(/staking metrics port missing: fetchJson/);
  });

  it('settled 结果数量不符直接抛错（不允许字段错位）', () => {
    expect(() => shapeResults([])).toThrow(/task result count mismatch/);
    const settled = STAKING_METRIC_TASK_NAMES.map(() => ({ status: 'fulfilled', value: null }));
    expect(shapeResults(settled).narRes).toEqual({ status: 'fulfilled', value: null });
  });
});

describe('全部上游失败：保持真实池清单 + 全 null（不写 0）', () => {
  it('apy/rate/tvlText 一律保持 null，快照不落盘', async () => {
    const pools = makePools();
    const { ports, calls } = makePorts(pools);
    const res = await collectStakingMetrics({ ports, now: 1_700_000_000_000 });

    expect(calls.fetch.length).toBeGreaterThan(0);
    expect(res.persistLlama).toBe(false);
    expect(res.llamaCache).toEqual({ ts: 0, data: null });
    for (const pool of res.pools) {
      expect(pool.apy, pool.id).toBeNull();
      // jupiter_jup 是「Staked JUP 1:1 份额」语义（不是行情汇率），迁移前就固定为 1
      if (pool.id !== 'jupiter_jup') expect(pool.rate, pool.id).toBeNull();
      expect(pool.tvlText, pool.id).toBeNull();
    }
    // jupiter_jup 的 1:1 份额汇率与 ASR 估算标记是池语义（非行情），与迁移前一致
    expect(byId(res.pools).jupiter_jup).toMatchObject({ rate: 1, apy: null, isAsrEstimated: false });
  });
});

describe('NEAR / Solana 池：手算已知答案', () => {
  const responses = {
    'https://validators.narwallets.com/metrics_json': {
      st_near_30_day_apy: 6.5,
      st_near_price: 1.045,
      linear_30_day_apy: 4.25
    },
    'lst.rhealab.near.get_summary': {
      ft_price: '1045000000000000000000000',
      total_staked_near_amount: '5000000000000000000000000'
    },
    'lst.rhealab.near.get_number_of_accounts': 42,
    'https://api.ref.finance/get-rnear-apy': { data: 7.318 },
    'xtoken.rhealab.near.get_virtual_price': '120000000',
    'xtoken.rhealab.near.contract_metadata': {
      reward_per_sec: '1000000000000',
      cur_locked_token_amount: '31536000000000000000000',
      current_account_num: 7
    },
    'orhea-conv.rhealab.near.get_conversion_strategy_infos': {
      '{"Oneshot":{"lock_period_days":30}}': { conversion_rate: '1150000000000000000000000000000' }
    },
    'orhea-conv.rhealab.near.get_converted_source_token_amounts': { 'otoken.rhealab.near': '2000000000000000000000' },
    'orhea-conv.rhealab.near.get_accounts_count': 12,
    'meta-pool.near.get_contract_state': { total_for_staking: '8000000000000000000000000', accounts_count: 900 },
    'linear-protocol.near.get_summary': {
      ft_price: '1050000000000000000000000',
      total_staked_near_amount: '50000000000000000000000000'
    },
    'linear-protocol.near.get_number_of_accounts': 33,
    'v2-nearx.stader-labs.near.get_nearx_price': '1050000000000000000000000',
    'v2-nearx.stader-labs.near.get_total_staked_balance': '6000000000000000000000000',
    'v2-nearx.stader-labs.near.get_number_of_accounts': 55,
    'https://extra-api.sanctum.so/v1/sol-value/current?lst=INF&lst=jupSOL&lst=mSOL&lst=JitoSOL': {
      solValues: { JitoSOL: '1100000000', jupSOL: '1080000000', mSOL: '1150000000', INF: '1120000000' }
    },
    'https://kobe.mainnet.jito.network/api/v1/stake_pool_stats': { apy: [{ data: 0.07 }, { data: 0.0731 }] },
    'https://api.marinade.finance/msol/apy/30d': { value: 0.0712, end_price: 1.09 }
  };

  it('验证人净值 APY（佣金已扣、按质押量加权）+ stNEAR/LiNEAR 汇率', async () => {
    const pools = makePools();
    const { ports } = makePorts(pools, responses);
    const res = await collectStakingMetrics({ ports });
    const map = byId(res.pools);

    expect(map.metapool_stnear.apy).toBe(6.5);
    expect(map.metapool_stnear.rate).toBeCloseTo(1 / 1.045, 12);
    expect(map.metapool_stnear.tvlText).toBe('8 NEAR');
    expect(map.metapool_stnear.stakersCount).toBe(900);
    expect(map.linear_near.apy).toBe(4.25);
    expect(map.linear_near.rate).toBeCloseTo(1 / 1.05, 12);
    expect(map.linear_near.tvlText).toBe('50 NEAR');
    expect(map.linear_near.stakersCount).toBe(33);
  });

  it('Rhea 系列：两段精度换算、奖励率按锁仓量加权、锁仓档位 1e26 口径', async () => {
    const pools = makePools();
    const { ports } = makePorts(pools, responses);
    const map = byId((await collectStakingMetrics({ ports })).pools);

    // ft_price 1e24 口径 → 1.045 NEAR/份额 → rate = 1/1.045
    expect(map.rhea_rnear.rate).toBeCloseTo(1 / 1.045, 12);
    expect(map.rhea_rnear.tvlText).toBe('5 NEAR');
    expect(map.rhea_rnear.stakersCount).toBe(42);
    expect(map.rhea_rnear.apy).toBe(7.32); // /get-rnear-apy data 7.318 → 2 位

    // 1e8 口径虚拟价 → 1.2 RHEA/xRHEA
    expect(map.rhea_xrhea.rate).toBeCloseTo(1 / 1.2, 12);
    // 奖励率权重：1e12 yocto/s × 31536000 / 3.1536e22 × 100 = 0.1%
    expect(map.rhea_xrhea.apy).toBe(0.1);
    expect(map.rhea_xrhea.tvlText).toBe('3万 RHEA'); // 31536 RHEA → 中文口径四舍五入到万
    expect(map.rhea_xrhea.stakersCount).toBe(7);

    // 1.15e30 / 1e26 = 11500 → /10000 = 1.15 RHEA/份额
    expect(map.rhea_orhea_convert.rate).toBeCloseTo(1.15, 12);
    expect(map.rhea_orhea_convert.lockTiers).toEqual([{ days: 30, rate: 1.15 }]);
    expect(map.rhea_orhea_convert.rateRangeText).toBe('1.15 ~ 1.15 RHEA');
    expect(map.rhea_orhea_convert.tvlText).toBe('2,000 oRHEA');
    expect(map.rhea_orhea_convert.apy).toBeNull();
  });

  it('Solana LST：sanctum 汇率、Jito 日度序列、Jupiter 锁仓 TVL、Marinade 比例 APY', async () => {
    const pools = makePools();
    const { ports } = makePorts(pools, {
      ...responses,
      'datapi.jup.ag': null,
      'https://datapi.jup.ag/v1/assets/search?query=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN,jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v,J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn,mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So,5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm': [
        { id: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', holderCount: 500, totalSupply: 1000 }
      ],
      'sol:getAccountInfo': { value: { data: ['LOCKER_B64'] } },
      jupiterLockerLockedRaw: '2500000000000'
    });
    const map = byId((await collectStakingMetrics({ ports })).pools);

    expect(map.jito_sol.rate).toBeCloseTo(1 / 1.1, 12);
    expect(map.jito_sol.apy).toBe(7.31);
    expect(map.jito_sol.stakersCount).toBe(500);
    expect(map.jito_sol.tvlText).toBe('1,100 SOL'); // 1000 JitoSOL × 1.1 SOL
    expect(map.jupiter_sol.rate).toBeCloseTo(1 / 1.08, 12);
    expect(map.marinade_msol.rate).toBeCloseTo(1 / 1.15, 12); // sanctum 汇率优先，end_price 只在缺汇率时使用
    expect(map.marinade_msol.apy).toBe(7.12);
    expect(map.sanctum_inf.rate).toBeCloseTo(1 / 1.12, 12);
    expect(map.jupiter_jup.tvlText).toBe('250万 JUP'); // 2.5e12 / 1e6 = 2.5e6 JUP（中文口径）
    expect(map.jupiter_jup.tvlTokenAmount).toBe(2_500_000);
  });
});

describe('EVM / 借贷池：手算已知答案', () => {
  const evmResponses = {
    'https://eth-api.lido.fi/v1/protocol/steth/apr/sma': { data: { smaApr: 3.1 } },
    'https://eth.blockscout.com/api/v2/tokens/0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84': {
      holders_count: 1000,
      total_supply: '20000000000000000000000'
    },
    'e:arc:0x01e1d114': uint256Hex(2_500_000n * 10n ** 6n),
    'e:arc:0xef8b30f7000000000000000000000000000000000000000000000000000f4240': uint256Hex(950_000_000_000_000_000n),
    'e:base:0x18160ddd': uint256Hex(3_000_000n * 10n ** 6n),
    'contract.main.burrow.near.get_asset': null,
    'contract.main.burrow.near.get_num_accounts': 77,
    'https://yields.llama.fi/pools': {
      data: [
        { chain: 'Base', project: 'aave-v3', symbol: 'USDC', apy: 5.5, tvlUsd: 1_000_000 },
        { chain: 'near', project: 'burrow', symbol: 'NEAR', apy: 4.5, tvlUsd: 900_000 }
      ]
    }
  };

  it('Lido / Arc Steakhouse / Aave Base 的 APY、汇率与 TVL 文本', async () => {
    const pools = makePools();
    const { ports } = makePorts(pools, evmResponses);
    const map = byId((await collectStakingMetrics({ ports })).pools);

    expect(map.lido_steth.apy).toBe(3.1);
    expect(map.lido_steth.rate).toBe(1);
    expect(map.lido_steth.stakersCount).toBe(1000);
    expect(map.lido_steth.tvlText).toBe('2万 ETH'); // 2e22 / 1e12 / 1e6 = 20000 ETH

    expect(map.arc_steak_usdc.apy).toBeNull(); // 无 STEAKUSDC 的 llama 池 → 不编造
    expect(map.arc_steak_usdc.tvlText).toBe('250万 USDC ($250万)');
    expect(map.arc_steak_usdc.rate).toBeCloseTo(0.95, 12);

    expect(map.aave_base_usdc.apy).toBe(5.5);
    expect(map.aave_base_usdc.rate).toBe(1);
    expect(map.aave_base_usdc.tvlText).toBe('100万 USDC ($100万)');
  });

  it('kHYPE：DeFiLlama APY + Kyber 报价汇率折算 TVL（供应量 / 汇率）', async () => {
    const pools = makePools();
    const { ports } = makePorts(pools, {
      'https://aggregator-api.kyberswap.com/hyperevm/api/v1/routes?tokenIn=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE&tokenOut=0xfD739d4e423301CE9385c1fb8850539D657C296D&amountIn=1000000000000000000': {
        code: 0,
        data: { routeSummary: { amountOut: '950000000000000000' } }
      },
      'https://api.geckoterminal.com/api/v2/networks/hyperevm/tokens/0xfd739d4e423301ce9385c1fb8850539d657c296d/info': {
        data: { attributes: { holders: { count: 4321 } } }
      },
      'e:hype:0x18160ddd': uint256Hex(19_000_000n * 10n ** 18n),
      'https://yields.llama.fi/pools': {
        data: [{ chain: 'Hyperliquid L1', project: 'kinetiq-khype', symbol: 'KHYPE', apy: 2.15, tvlUsd: 540_000_000 }]
      }
    });
    const map = byId((await collectStakingMetrics({ ports })).pools);
    expect(map.hyper_khype.apy).toBe(2.15);
    expect(map.hyper_khype.rate).toBe(0.95); // 1 HYPE → 0.95 kHYPE
    expect(map.hyper_khype.stakersCount).toBe(4321);
    // 19.00M kHYPE / 0.95 = 20.00M HYPE（按汇率折算已质押 HYPE）
    expect(map.hyper_khype.tvlText).toBe('2,000万 HYPE ($5.40亿)'); // 中文口径：2000万 HYPE
  });

  it('Burrow：链上 supply 余额优先、NEAR 计价用注册表实时价', async () => {
    const pools = makePools();
    const withSupply = {
      ...evmResponses,
      'contract.main.burrow.near.get_asset': { supplied: { balance: '1000000000000000000000000000' }, config: { extra_decimals: 0 }, supply_apr: 0.0325 }
    };
    const { ports } = makePorts(pools, { ...withSupply, nearPriceUsd: 5 });
    let map = byId((await collectStakingMetrics({ ports })).pools);
    expect(map.burrow_near_wnear.tvlTokenAmount).toBe(1000); // 1e27 → 24 位 → 1000 NEAR
    expect(map.burrow_near_wnear.tvlUsd).toBe(5000);
    expect(map.burrow_near_wnear.tvlText).toBe('1,000 NEAR ($5,000)');
    expect(map.burrow_near_wnear.apy).toBe(4.5); // llama burrow NEAR 优先
    expect(map.burrow_near_wnear.stakersCount).toBe(77);

    // 拿不到 NEAR 实时价：只显示数量，USD 一律 null（不猜价格）
    const pools2 = makePools();
    const { ports: ports2 } = makePorts(pools2, { ...withSupply, nearPriceUsd: null });
    map = byId((await collectStakingMetrics({ ports: ports2 })).pools);
    expect(map.burrow_near_wnear.tvlUsd).toBeNull();
    expect(map.burrow_near_wnear.tvlText).toBe('1,000 NEAR');
  });
});

describe('DeFiLlama 快照：网络优先、缓存跳过、过期兜底', () => {
  const llamaPools = [
    { chain: 'NEAR', project: 'rhea-lst', symbol: 'RNEAR', apy: 7.5, tvlUsd: 120 },
    { chain: 'NEAR', project: 'jito-liquid-staking', symbol: 'JITOSOL', apy: 8.4, tvlUsd: 10 }
  ];

  it('网络成功 → 应用到池并标记落盘', async () => {
    const pools = makePools();
    const { ports } = makePorts(pools, { 'https://yields.llama.fi/pools': { data: llamaPools } });
    const res = await collectStakingMetrics({ ports, now: 1_700_000_000_000 });
    const map = byId(res.pools);
    expect(map.rhea_rnear.apy).toBe(7.5); // 协议接口没给 APY → llama 兜底
    expect(res.persistLlama).toBe(true);
    expect(res.llamaCache).toEqual({ ts: 1_700_000_000_000, data: llamaPools });
  });

  it('useCache 且快照新鲜 → 不再请求 DeFiLlama', async () => {
    const pools = makePools();
    const { ports, calls } = makePorts(pools, { 'https://yields.llama.fi/pools': { data: llamaPools } });
    const now = 1_700_000_000_000;
    const res = await collectStakingMetrics({
      ports,
      opts: { useCache: true },
      llamaCache: { ts: now - LLAMA_FRESH_TTL_MS + 1, data: llamaPools },
      now
    });
    expect(calls.fetch.includes('https://yields.llama.fi/pools')).toBe(false);
    expect(res.persistLlama).toBe(false);
    expect(byId(res.pools).rhea_rnear.apy).toBe(7.5);
  });

  it('网络失败但缓存未过期 → 兜底使用缓存；过期则不用（不编造池子）', async () => {
    const pools = makePools();
    const now = 1_700_000_000_000;
    const fresh = makePorts(pools, {});
    const resFresh = await collectStakingMetrics({
      ports: fresh.ports,
      llamaCache: { ts: now - 1_000, data: llamaPools },
      now
    });
    expect(byId(resFresh.pools).rhea_rnear.apy).toBe(7.5);

    const pools2 = makePools();
    const stale = makePorts(pools2, {});
    const resStale = await collectStakingMetrics({
      ports: stale.ports,
      llamaCache: { ts: now - 7_200_001, data: llamaPools },
      now
    });
    expect(byId(resStale.pools).rhea_rnear.apy).toBeNull();
  });

  it('onFastUpdate：DeFiLlama 未在 120ms 内返回时先发快指标', async () => {
    const pools = makePools();
    const { ports } = makePorts(pools, {
      'https://validators.narwallets.com/metrics_json': { st_near_30_day_apy: 6.5 },
      'https://kobe.mainnet.jito.network/api/v1/stake_pool_stats': { apy: [{ data: 0.0731 }] },
      'https://yields.llama.fi/pools': new Promise((resolve) => setTimeout(() => resolve({ data: [] }), 400))
    });
    const seen = [];
    const res = await collectStakingMetrics({
      ports,
      opts: { onFastUpdate: (list) => seen.push(byId(list).metapool_stnear && { ...byId(list).metapool_stnear }) }
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].apy).toBe(6.5);
    expect(seen[0].id).toBe('metapool_stnear');
    expect(byId(res.pools).jito_sol.apy).toBe(7.31);
  });
});
