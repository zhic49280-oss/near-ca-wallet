// 真实行为测试：Smart Hub 路由下沉后的 Domain 唯一实现（腿判定 / 组合剪枝 / 候选排序 / 阶段明细 / 服务费）
// + 070 旧分片薄 delegate 端到端接线（注入的 1Click 与 Ref 报价端口，已知答案金额）。
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  SMART_HUB_POOLS,
  SMART_HUB_USDC_CONTRACT,
  HUB_STAGE_TYPE,
  isOneClickAssetId,
  classifyHubLegs,
  pickEvmAddress,
  resolveHubBridgeOutRecipient,
  resolveHubEntryFeeBps,
  resolveHubServiceFeeBps,
  selectHubEntryPools,
  selectHubExitPools,
  createNearEntryOption,
  createBridgedEntryOption,
  createNearExitOption,
  createHubExitOption,
  resolveHubBridgeOutDestination,
  buildHubCombinations,
  countHubStages,
  rankHubCandidates,
  buildHubStages,
  isDirectHubBridge
} from '../../src/domain/swap/smart-hub.mjs';

const require = createRequire(import.meta.url);
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const EVM_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const EVM_CHAINS = ['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood'];

const POOL = Object.fromEntries(SMART_HUB_POOLS.map((p) => [p.key, p]));

describe('腿判定（DEX-only 源/目标）', () => {
  const deps = { solNativeMint: SOL_MINT, evmNativeSentinel: EVM_SENTINEL, evmChains: EVM_CHAINS };

  it.each([
    ['SOL 代币（非 WSOL）→ 源链 DEX', { fromBc: 'sol', toBc: 'near', fromToken: { contractAddress: 'TokenMint111' }, fromAsset: 'solana:TokenMint111' }, { originIsSolDex: true, targetIsSolDex: false }],
    ['SOL 原生 WSOL → 非 DEX', { fromBc: 'sol', toBc: 'near', fromToken: { contractAddress: SOL_MINT }, fromAsset: 'nep141:sol.omft.near' }, { originIsSolDex: false }],
    ['EVM 代币（非哨兵）→ 源链 DEX', { fromBc: 'base', toBc: 'near', fromToken: { contractAddress: '0x1111111111111111111111111111111111111111' }, fromAsset: 'base:0x1111' }, { originIsEvmDex: true }],
    ['EVM 原生哨兵 → 非 DEX', { fromBc: 'base', toBc: 'near', fromToken: { contractAddress: EVM_SENTINEL }, fromAsset: 'nep141:eth.omft.near' }, { originIsEvmDex: false }],
    ['目标 SOL 代币 → 目标链 DEX', { fromBc: 'near', toBc: 'sol', toToken: { contractAddress: 'TokenMint222' }, toAsset: 'solana:TokenMint222' }, { targetIsSolDex: true }],
    ['目标 EVM 代币 → 目标链 DEX', { fromBc: 'near', toBc: 'arb', toToken: { contractAddress: '0x2222222222222222222222222222222222222222' }, toAsset: 'arb:0x2222' }, { targetIsEvmDex: true }],
    ['未知链 → 全 false', { fromBc: 'ton', toBc: 'sui', fromToken: { contractAddress: 'x' }, toToken: { contractAddress: 'y' }, fromAsset: 'a', toAsset: 'b' }, { originIsSolDex: false, originIsEvmDex: false, targetIsSolDex: false, targetIsEvmDex: false }]
  ])('%s', (_name, legs, expected) => {
    expect(classifyHubLegs(legs, deps)).toMatchObject(expected);
  });

  it('isOneClickAssetId 识别三类 ID', () => {
    expect(isOneClickAssetId('nep141:wrap.near')).toBe(true);
    expect(isOneClickAssetId('1cs_v1:near:nep141:prl.omft.near')).toBe(true);
    expect(isOneClickAssetId('nep245:v2_1.omni.hot.tg:1')).toBe(true);
    expect(isOneClickAssetId('solana:TokenMint')).toBe(false);
  });
});

describe('EVM 地址与桥出收款人', () => {
  it('按优先级取第一个合法 EVM 地址', () => {
    expect(pickEvmAddress(['', 'not-hex', '0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222']))
      .toBe('0x1111111111111111111111111111111111111111');
    expect(pickEvmAddress(['', null, '0x1234'])).toBe('');
  });

  it.each([
    ['SOL DEX 目标优先用 Solana 地址', { targetIsSolDex: true, solAddress: 'SolAddr', recipient: 'near.near' }, 'SolAddr'],
    ['SOL DEX 无地址回落收款人', { targetIsSolDex: true, solAddress: '', recipient: 'near.near' }, 'near.near'],
    ['EVM DEX 目标用合法 EVM 地址', { targetIsEvmDex: true, evmAddress: '0x1111111111111111111111111111111111111111', recipient: 'near.near' }, '0x1111111111111111111111111111111111111111'],
    ['EVM 地址非法回落收款人', { targetIsEvmDex: true, evmAddress: '0x12', recipient: 'near.near' }, 'near.near'],
    ['普通跨链直接用收款人', { recipient: 'near.near' }, 'near.near']
  ])('%s', (_name, input, expected) => {
    expect(resolveHubBridgeOutRecipient(input)).toBe(expected);
  });
});

describe('入口/出口剪枝与费用', () => {
  it('Pearl 只走 PRL 枢纽，其他链走 USDC + wNEAR', () => {
    expect(selectHubEntryPools('prl').map((p) => p.key)).toEqual(['prl']);
    expect(selectHubEntryPools('sol').map((p) => p.key)).toEqual(['wnear', 'usdc']);
    expect(selectHubExitPools('prl').map((p) => p.key)).toEqual(['prl']);
    expect(selectHubExitPools('base').map((p) => p.key)).toEqual(['wnear', 'usdc']);
  });

  it('入口费：有桥出时入口免费，直达 NEAR 收 25bps；有任一 1Click 桥时服务费 25bps', () => {
    expect(resolveHubEntryFeeBps({ hasBridgeOut: true })).toBe(0);
    expect(resolveHubEntryFeeBps({ hasBridgeOut: false })).toBe(25);
    expect(resolveHubServiceFeeBps({ hasBridgeIn: true, hasBridgeOut: false })).toBe(25);
    expect(resolveHubServiceFeeBps({ hasBridgeIn: false, hasBridgeOut: true })).toBe(25);
    expect(resolveHubServiceFeeBps({ hasBridgeIn: false, hasBridgeOut: false })).toBe(0);
  });

  it('桥出目标资产：SOL DEX 先出原生 SOL，EVM DEX 先出原生币，否则目标资产', () => {
    expect(resolveHubBridgeOutDestination({ targetIsSolDex: true, solAssetId: 'nep141:sol.omft.near', toAsset: 'solana:TokenMint' }))
      .toBe('nep141:sol.omft.near');
    expect(resolveHubBridgeOutDestination({ targetIsEvmDex: true, toBc: 'base', toAsset: 'base:0x22', evmNativeMap: { base: 'nep141:base.omft.near' } }))
      .toBe('nep141:base.omft.near');
    expect(resolveHubBridgeOutDestination({ toBc: 'sol', toAsset: 'nep141:sol.omft.near' })).toBe('nep141:sol.omft.near');
  });

  it('桥入候选：报价无效或金额为 0 一律剪掉（不兜底金额）', () => {
    expect(createBridgedEntryOption({ pool: POOL.usdc, quote: { ok: false, amountOut: '100' } })).toBe(null);
    expect(createBridgedEntryOption({ pool: POOL.usdc, quote: { ok: true, amountOut: '0' } })).toBe(null);
    expect(createBridgedEntryOption({ pool: POOL.usdc, quote: { ok: true, amountOut: '12345' } }))
      .toEqual({ contract: POOL.usdc.contract, decimals: 6, symbol: 'USDC', out: '12345', bridgeIn: { ok: true, amountOut: '12345' }, hubAsset: POOL.usdc.asset });
  });

  it('NEAR 入口/终态出口不带桥接报价', () => {
    expect(createNearEntryOption({ contract: 'wrap.near', decimals: 24, symbol: 'wNEAR', amountRaw: '77', hubAsset: 'nep141:wrap.near' }))
      .toEqual({ contract: 'wrap.near', decimals: 24, symbol: 'wNEAR', out: '77', bridgeIn: null, hubAsset: 'nep141:wrap.near' });
    expect(createNearExitOption({ contract: 'wrap.near', decimals: 24, symbol: 'wNEAR', asset: 'nep141:wrap.near' }).isFinal).toBe(true);
    expect(createHubExitOption({ pool: POOL.wnear }).isFinal).toBe(false);
  });
});

describe('入口 × 出口组合剪枝', () => {
  const entries = [createNearEntryOption({ contract: POOL.usdc.contract, decimals: 6, symbol: 'USDC', amountRaw: '1000', hubAsset: POOL.usdc.asset }), createNearEntryOption({ contract: POOL.wnear.contract, decimals: 24, symbol: 'wNEAR', amountRaw: '1000', hubAsset: POOL.wnear.asset })];
  const exits = [createHubExitOption({ pool: POOL.wnear }), createHubExitOption({ pool: POOL.usdc })];
  const pairKey = (c) => `${c.e.symbol}->${c.x.symbol}`;

  it('进出资产相同（同币跨链）时同枢纽组合同样保留——它是直桥，不是 round trip', () => {
    // 历史缺陷：旧条件 `!sameBridgeAsset` 会把这种情况剪掉，使 isDirectHubBridge 不可达。
    // 现语义：同枢纽（同币）跨链保留为直桥候选，由排序的阶段数偏好选中。
    const combos = buildHubCombinations({ entries, exits, fromBc: 'sol', bridgeInOriginAsset: 'A', bridgeOutDestAsset: 'A' });
    // 顺序由 priority(USDC 入口优先) + 稳定排序决定，这里断言集合与「直桥存在」
    expect(combos.map(pairKey).slice().sort()).toEqual(['USDC->USDC', 'USDC->wNEAR', 'wNEAR->USDC', 'wNEAR->wNEAR'].sort());
    expect(combos.map(pairKey)).toContain('USDC->USDC');
    expect(combos[0].e.contract).toBe(SMART_HUB_USDC_CONTRACT);
  });

  it('进出资产不同时同枢纽组合保留（USDC 入口优先）', () => {
    const combos = buildHubCombinations({ entries, exits, fromBc: 'sol', bridgeInOriginAsset: 'A', bridgeOutDestAsset: 'B' });
    expect(combos.map(pairKey)).toEqual(['USDC->wNEAR', 'USDC->USDC', 'wNEAR->wNEAR', 'wNEAR->USDC']);
  });

  it('源链在 NEAR 时同枢纽组合保留', () => {
    const combos = buildHubCombinations({ entries, exits, fromBc: 'near', bridgeInOriginAsset: 'A', bridgeOutDestAsset: 'B' });
    expect(combos.map(pairKey)).toEqual(['USDC->wNEAR', 'USDC->USDC', 'wNEAR->wNEAR', 'wNEAR->USDC']);
  });

  it('USDC 入口优先，且组合数有上限', () => {
    const combos = buildHubCombinations({ entries, exits, fromBc: 'sol', bridgeInOriginAsset: 'A', bridgeOutDestAsset: 'B' });
    expect(combos[0].e.contract).toBe(SMART_HUB_USDC_CONTRACT);
    const capped = buildHubCombinations({ entries, exits, fromBc: 'near', bridgeInOriginAsset: 'A', bridgeOutDestAsset: 'B', maxCombos: 2 });
    expect(capped).toHaveLength(2);
  });

  it('终态出口（NEAR）不受同枢纽剪枝影响', () => {
    const nearExit = [createNearExitOption({ contract: 'wrap.near', decimals: 24, symbol: 'wNEAR', asset: 'nep141:wrap.near' })];
    const combos = buildHubCombinations({ entries, exits: nearExit, fromBc: 'sol', bridgeInOriginAsset: 'A', bridgeOutDestAsset: 'B' });
    expect(combos).toHaveLength(2);
  });
});

describe('阶段数 / 候选排序（0.3% 容差）', () => {
  it('阶段计数', () => {
    expect(countHubStages({})).toBe(0);
    expect(countHubStages({ hasOriginDex: true, hasBridgeIn: true, hasNearSwap: true, hasBridgeOut: true, hasDestDex: true })).toBe(5);
  });

  const cand = (out, stages, id) => ({ outBig: BigInt(out), stageCount: stages, id });

  it('输出更高者优先（差距超过容差）', () => {
    const ranked = rankHubCandidates([cand('1000', 1, 'less'), cand('1010', 2, 'more')]);
    expect(ranked.map((c) => c.id)).toEqual(['more', 'less']);
  });

  it('输出差距在 0.3% 内时阶段更少者优先', () => {
    const ranked = rankHubCandidates([cand('1002', 3, 'more'), cand('1000', 1, 'less')]);
    expect(ranked.map((c) => c.id)).toEqual(['less', 'more']);
  });

  it('金额完全相同比阶段数', () => {
    const ranked = rankHubCandidates([cand('5000', 4, 'many'), cand('5000', 2, 'few')]);
    expect(ranked.map((c) => c.id)).toEqual(['few', 'many']);
  });

  it('0 / 非法输出被过滤（不参与比较，不产生假候选）', () => {
    const ranked = rankHubCandidates([cand('0', 1, 'zero'), { outBig: 'abc', stageCount: 1, id: 'bad' }, null, cand('10', 1, 'good')]);
    expect(ranked.map((c) => c.id)).toEqual(['good']);
    expect(ranked[0].outBig).toBe(10n);
  });
});

describe('阶段明细与服务费', () => {
  const best = {
    e: { contract: POOL.usdc.contract, decimals: 6, symbol: 'USDC', out: '1000', bridgeIn: { amountOut: '1000' }, hubAsset: POOL.usdc.asset },
    x: { contract: POOL.wnear.contract, decimals: 24, symbol: 'wNEAR', asset: POOL.wnear.asset },
    swapQ: { ok: true, amountOut: '990', label: 'Ref v2', isDcl: false, poolIds: [] },
    bridgeOut: { amountOut: '950' },
    destDexQ: { outAmount: '940', bestSource: 'Jupiter' },
    midOut: '990',
    finalOut: '940',
    outBig: 940n,
    stageCount: 4
  };

  it('组装 ORIGIN_DEX → BRIDGE_IN → NEAR_SWAP → BRIDGE_OUT → DEST_DEX', () => {
    const stages = buildHubStages({
      best,
      stage0Dex: { chain: 'sol', quote: { outAmount: '111' }, label: 'Jupiter (➔SOL)' },
      fromBc: 'sol',
      toBc: 'sol',
      bridgeInOriginAsset: 'nep141:sol.omft.near',
      bridgeOutDestAsset: 'nep141:sol.omft.near',
      bridgeOutRecipient: 'SolAddr'
    });
    expect(stages.map((s) => s.type)).toEqual([
      HUB_STAGE_TYPE.ORIGIN_DEX,
      HUB_STAGE_TYPE.BRIDGE_IN,
      HUB_STAGE_TYPE.NEAR_SWAP,
      HUB_STAGE_TYPE.BRIDGE_OUT,
      HUB_STAGE_TYPE.DEST_DEX
    ]);
    expect(stages[2]).toMatchObject({ tokenIn: POOL.usdc.contract, tokenOut: POOL.wnear.contract, expectedIn: '1000', expectedOut: '990', refQuote: best.swapQ });
    expect(stages[3]).toMatchObject({ recipient: 'SolAddr', expectedIn: '990', expectedOut: '950' });
  });

  it('源链即 NEAR 且直达 NEAR：只有终态出口时没有阶段', () => {
    const nearBest = { e: { contract: 'wrap.near', decimals: 24, symbol: 'wNEAR', out: '10', bridgeIn: null, hubAsset: 'nep141:wrap.near' }, x: { contract: 'wrap.near', isFinal: true }, swapQ: null, bridgeOut: null, destDexQ: null, midOut: '10', finalOut: '10', outBig: 10n, stageCount: 0 };
    expect(buildHubStages({ best: nearBest })).toEqual([]);
  });

  it('直桥判定：只有 BRIDGE_IN 且没有后续阶段', () => {
    expect(isDirectHubBridge({ e: { bridgeIn: {} }, swapQ: null, bridgeOut: null, destDexQ: null })).toBe(true);
    expect(isDirectHubBridge({ e: { bridgeIn: {} }, swapQ: { ok: true }, bridgeOut: null, destDexQ: null })).toBe(false);
    expect(isDirectHubBridge({ e: { bridgeIn: null }, swapQ: null, bridgeOut: null, destDexQ: null })).toBe(false);
  });
});

// ---- 070 薄 delegate 端到端（注入 1Click / Ref 报价端口，已知答案） ----
function loadNearIntentsWithHubStubs({ oneClickRate = 95n } = {}) {
  const realInfra = require('../../src/app-bundle.js').infra;
  globalThis.NearCAInfra = Object.assign({}, realInfra, {
    createOneClickService: () => ({
      quote: vi.fn(async (params) => ({ ok: true, amountOut: String((BigInt(params.amountRaw) * oneClickRate) / 100n) }))
    })
  });
  globalThis.NearCAContracts = {
    quoteNearRefFinanceSwap: vi.fn(async ({ amountRaw }) => ({ ok: true, amountOut: String((BigInt(amountRaw) * 99n) / 100n), label: 'Ref v2' }))
  };
  const intentsPath = require.resolve('../../src/app-bundle.js');
  delete require.cache[intentsPath];
  const surface = require('../../src/app-bundle.js');
  // 产物求值会发布真实 NearCAInfra/NearCAContracts：端口桩必须在 require 之后装上。
  globalThis.NearCAInfra = Object.assign({}, globalThis.NearCAInfra || {}, {
    createOneClickService: () => ({
      quote: vi.fn(async (params) => ({ ok: true, amountOut: String((BigInt(params.amountRaw) * oneClickRate) / 100n) }))
    })
  });
  globalThis.NearCAContracts = {
    quoteNearRefFinanceSwap: vi.fn(async ({ amountRaw }) => ({ ok: true, amountOut: String((BigInt(amountRaw) * 99n) / 100n), label: 'Ref v2' }))
  };
  return surface.intents;
}

describe('070 薄 delegate 端到端（路径选择 + 已知答案金额）', () => {
  const baseParams = {
    fromToken: { blockchain: 'near', symbol: 'USDC', assetId: 'nep141:usdc', contractAddress: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1', decimals: 6 },
    toToken: { blockchain: 'sol', symbol: 'SOL', assetId: 'nep141:sol.omft.near', decimals: 9 },
    amountRaw: '1000000',
    slippageBps: 100,
    recipient: 'SolRecipientAddr',
    refundTo: 'alice.near',
    nearAccountId: 'alice.near'
  };

  it('NEAR USDC → SOL：选最少阶段且输出最高的组合（950,000）', async () => {
    const nearIntents = loadNearIntentsWithHubStubs({ oneClickRate: 95n });
    const res = await nearIntents.quoteSmartHubRoute(baseParams);
    expect(res.ok).toBe(true);
    expect(res.amountOut).toBe('950000');
    expect(res.comparedPools).toBe(2);
    expect(res.stages).toHaveLength(1);
    expect(res.stages[0].type).toBe('BRIDGE_OUT');
    expect(res.stages[0]).toMatchObject({ originAsset: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1', recipient: 'SolRecipientAddr', expectedIn: '1000000', expectedOut: '950000' });
    expect(res.serviceFeeBps).toBe(25);
    expect(res.routeLabel).toBe('⚡ 1Click (NEAR➔SOL)');
  });

  it('参数不完整时明确拒绝（不发请求、不返回假路径）', async () => {
    const nearIntents = loadNearIntentsWithHubStubs();
    const res = await nearIntents.quoteSmartHubRoute({ fromToken: baseParams.fromToken, toToken: baseParams.toToken, amountRaw: '10' });
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
    expect(res.stages).toBeUndefined();
  });

  it('目标链 DEX-only 时桥出后接本链 DEX，阶段数与金额按真实报价', async () => {
    const nearIntents = loadNearIntentsWithHubStubs({ oneClickRate: 100n });
    globalThis.NearCAContracts.quoteSolanaJupiterSwap = vi.fn(async ({ amountRaw }) => ({ outAmount: String((BigInt(amountRaw) * 50n) / 100n), bestSource: 'Jupiter' }));
    const res = await nearIntents.quoteSmartHubRoute({
      ...baseParams,
      toToken: { blockchain: 'sol', symbol: 'BONK', assetId: 'solana:BonkMint', contractAddress: 'BonkMint', decimals: 5 },
      solAddress: 'SolWallet'
    });
    expect(res.ok).toBe(true);
    expect(res.stages.map((s) => s.type)).toEqual(['BRIDGE_OUT', 'DEST_DEX']);
    expect(res.amountOut).toBe('500000');
    expect(res.routeLabel).toBe('⚡ 1Click (NEAR➔SOL) + Jupiter');
  });
});
