// Domain 层 swap NEAR Gas 计划与金额/Gas 单位换算真实行为测试（已知答案）。
import { describe, expect, it } from 'vitest';
import {
  buildSwapLiveGasCacheKey,
  resolveChainGasSymbol,
  resolveSwapNearGasRequirementPlan,
  resolveSwapNearRouteNeeds
} from '../../src/domain/swap/execution.mjs';
import { resolveEffectiveAvailableBalance, scaleLiveGasUnits } from '../../src/domain/swap/amounts.mjs';

const fromBaseUnits = (raw, decimals) => {
  const s = String(raw);
  const dec = Number(decimals) || 0;
  if (!/^\d+$/.test(s) || dec === 0) return Number(s) / 1;
  const padded = s.padStart(dec + 1, '0');
  const idx = padded.length - dec;
  return Number(`${padded.slice(0, idx)}.${padded.slice(idx)}`);
};
const isSameChainContractSwap = (a, b) => Boolean(a && b && a.blockchain === b.blockchain && a.contractAddress && b.contractAddress);
const isNativeSwapToken = (t) => Boolean(t && (!t.contractAddress || t.contractAddress === 'wrap.near'));
const isPrlSwapToken = (t) => Boolean(t && String(t.symbol).toUpperCase() === 'PRL');
const isDirectOneClickQuote = (q) => Boolean(q && !q.compositeType && q.routeSource === 'NEAR_INTENTS_1CLICK');

const baseDeps = (over = {}) => Object.assign({
  fromBaseUnits,
  isSameChainContractSwap,
  isNativeSwapToken,
  isPrlSwapToken,
  isDirectOneClickQuote,
  evmChainKeys: ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'],
  getFreshLiveGas: () => null
}, over);

const PRL = { assetId: 'prl', symbol: 'PRL', blockchain: 'prl', contractAddress: 'pearl' };
const BASE_USDC = { assetId: 'base:usdc', symbol: 'USDC', blockchain: 'base', contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };
const SOL_BONK = { assetId: 'sol:bonk', symbol: 'BONK', blockchain: 'sol', contractAddress: 'BonkMint', decimals: 5 };
const NEAR_USDC = { assetId: 'nep141:usdc', symbol: 'USDC', blockchain: 'near', contractAddress: 'usdc.near', decimals: 6 };
const NEAR_QTC = { assetId: 'nep141:qtc', symbol: 'QTC', blockchain: 'near', contractAddress: 'qtc.omft.near', decimals: 6 };
const NEAR_NATIVE = { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', contractAddress: 'wrap.near', decimals: 24 };

describe('resolveSwapNearRouteNeeds', () => {
  it('PRL 跨链且非直连 1Click → 需要 NEAR Hub', () => {
    const needs = resolveSwapNearRouteNeeds(
      { wallet: { evmPrivateKey: '0x1' }, fromToken: PRL, toToken: BASE_USDC, quoteData: { compositeType: 'PRL_TO_EXTERNAL' } },
      baseDeps()
    );
    expect(needs.needsNearHub).toBe(true);
    expect(needs.needsMpcSign).toBe(false);
    expect(needs.routeSig).toBe('0:1:0:0');
  });

  it('同链 NEAR 不需要 Hub；直连 1Click 关闭跨链 Hub', () => {
    const same = resolveSwapNearRouteNeeds({ wallet: {}, fromToken: NEAR_USDC, toToken: NEAR_QTC }, baseDeps());
    expect(same.isSameChainNear).toBe(true);
    expect(same.needsNearHub).toBe(false);
    const direct = resolveSwapNearRouteNeeds(
      { wallet: { solPrivateSeedHex: 'aa', evmPrivateKey: '0x1' }, fromToken: NEAR_USDC, toToken: SOL_BONK, quoteData: { routeSource: 'NEAR_INTENTS_1CLICK' } },
      baseDeps()
    );
    expect(direct.isDirect1Click).toBe(true);
    expect(direct.needsNearHub).toBe(false);
  });

  it('缺少 SOL/EVM 本地私钥时标记需要 MPC 签名', () => {
    const needs = resolveSwapNearRouteNeeds(
      { wallet: {}, fromToken: BASE_USDC, toToken: SOL_BONK, quoteData: { compositeType: 'CROSS_CHAIN_TO_SOL_DEX' } },
      baseDeps()
    );
    expect(needs.needsMpcSign).toBe(true);
    expect(needs.routeSig).toBe('0:0:1:0');
  });
});

describe('resolveSwapNearGasRequirementPlan', () => {
  it('PRL → 外部链：基础预留 0.02 NEAR', () => {
    const plan = resolveSwapNearGasRequirementPlan(
      { wallet: { nativeBalances: { near: 1 }, evmPrivateKey: '0x1' }, fromToken: PRL, toToken: BASE_USDC, quoteData: { compositeType: 'PRL_TO_EXTERNAL' } },
      baseDeps()
    );
    expect(plan.requiredNear).toBe(0.02);
    expect(plan.availNearForGas).toBe(1);
    expect(plan.needsNearHub).toBe(true);
  });

  it('需要 MPC 时在基础预留上叠加 0.01 NEAR', () => {
    const base = resolveSwapNearGasRequirementPlan(
      { wallet: { nativeBalances: { near: 1 } }, fromToken: BASE_USDC, toToken: SOL_BONK, quoteData: { compositeType: 'CROSS_CHAIN_TO_SOL_DEX' } },
      baseDeps()
    );
    expect(base.needsMpcSign).toBe(true);
    expect(base.requiredNear).toBe(0.01);
    const hub = resolveSwapNearGasRequirementPlan(
      {
        wallet: { nativeBalances: { near: 1 } },
        fromToken: PRL,
        toToken: SOL_BONK,
        quoteData: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_OUT' }, { type: 'DEST_DEX', chain: 'sol' }] }
      },
      baseDeps()
    );
    expect(hub.needsNearHub).toBe(true);
    expect(hub.needsMpcSign).toBe(true);
    expect(hub.requiredNear).toBe(0.03);
  });

  it('同链 NEAR DEX 预留 0.005 NEAR，原生 NEAR 输入要先扣掉兑换金额', () => {
    const plan = resolveSwapNearGasRequirementPlan(
      { wallet: { nativeBalances: { near: 1 } }, fromToken: NEAR_NATIVE, toToken: NEAR_USDC, amountIn: 0.5 },
      baseDeps()
    );
    expect(plan.requiredNear).toBe(0.005);
    expect(plan.availNearForGas).toBe(0.5);
    expect(plan.isSameChainNear).toBe(true);
  });

  it('实时 Gas 优先：采用实时余额与实时费用', () => {
    const plan = resolveSwapNearGasRequirementPlan(
      { wallet: { nativeBalances: { near: 2 } }, fromToken: NEAR_NATIVE, toToken: NEAR_USDC, amountIn: 0.2 },
      baseDeps({
        getFreshLiveGas: () => ({
          gasReserve: 0.03,
          exactFeeBaseUnits: '30000000000000000000000',
          liveBalanceBaseUnits: '900000000000000000000000'
        })
      })
    );
    expect(plan.requiredNear).toBe(0.03);
    expect(plan.exactFeeBaseUnits).toBe('30000000000000000000000');
    // 实时余额 0.9 小于缓存 2 → 采用 0.9，再扣 0.2 输入
    expect(plan.availNearForGas).toBeCloseTo(0.7, 10);
  });

  it('机密意图路由不需要 NEAR Hub；缺参数返回中性计划', () => {
    const conf = resolveSwapNearGasRequirementPlan(
      { wallet: { nativeBalances: { near: 1 }, evmPrivateKey: '0x1' }, fromToken: PRL, toToken: BASE_USDC, quoteData: { compositeType: 'NEARCOM_CONFIDENTIAL_SWAP' } },
      baseDeps()
    );
    expect(conf.needsNearHub).toBe(false);
    expect(conf.requiredNear).toBe(0);
    expect(resolveSwapNearGasRequirementPlan({}, baseDeps())).toEqual({
      requiredNear: 0,
      exactFeeBaseUnits: null,
      availNearForGas: 0,
      needsNearHub: false,
      needsMpcSign: false,
      isSameChainNear: false,
      liveGas: null
    });
  });
});

describe('buildSwapLiveGasCacheKey', () => {
  const wallet = { id: 'w1' };

  it('NEAR 链带路由签名，SOL 链只带目标币', () => {
    const nearKey = buildSwapLiveGasCacheKey(wallet, 'near', 'dex_swap', NEAR_USDC, NEAR_QTC, null, baseDeps());
    expect(nearKey).toBe('w1:near:dex_swap:nep141:qtc:1:0:0:0');
    const solKey = buildSwapLiveGasCacheKey(wallet, 'sol', 'dex_swap', SOL_BONK, NEAR_USDC, null, baseDeps());
    expect(solKey).toBe('w1:sol:dex_swap:nep141:usdc:');
  });

  it('钱包缺失时用 none，避免不同钱包共用缓存', () => {
    expect(buildSwapLiveGasCacheKey(null, 'sol', 'transfer', null, NEAR_USDC, null, baseDeps()))
      .toBe('none:sol:transfer::');
  });
});

describe('resolveChainGasSymbol', () => {
  it('已知链用真实符号，未知链回退 ETH（与旧 gasMap 一致）', () => {
    expect(resolveChainGasSymbol('near')).toBe('NEAR');
    expect(resolveChainGasSymbol('SOL')).toBe('SOL');
    expect(resolveChainGasSymbol('bsc')).toBe('BNB');
    expect(resolveChainGasSymbol('prl')).toBe('PRL');
    expect(resolveChainGasSymbol('btc')).toBe('BTC');
    expect(resolveChainGasSymbol('arc')).toBe('USDC');
    expect(resolveChainGasSymbol('base')).toBe('ETH');
    expect(resolveChainGasSymbol('unknown')).toBe('ETH');
  });
});

describe('scaleLiveGasUnits（Arc 18 位 Gas → 6 位代币）', () => {
  const ARC_USDC = { blockchain: 'arc', symbol: 'USDC', contractAddress: '0x3600000000000000000000000000000000000000', decimals: 6 };
  const BASE_USDC_TOK = { blockchain: 'base', symbol: 'USDC', contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };

  it('余额向下取整、手续费向上取整', () => {
    const scaled = scaleLiveGasUnits(ARC_USDC, '1500000000000000', '1234567890123');
    expect(scaled.balanceUnits).toBe('1500');
    expect(scaled.feeUnits).toBe('2');
    expect(scaleLiveGasUnits(ARC_USDC, '999999999999', '1').balanceUnits).toBe('0');
  });

  it('非 Arc 代币原样透传，空余额保持 null', () => {
    expect(scaleLiveGasUnits(BASE_USDC_TOK, '1500000000000000', '1234567890123'))
      .toEqual({ balanceUnits: '1500000000000000', feeUnits: '1234567890123' });
    expect(scaleLiveGasUnits(ARC_USDC, null, null)).toEqual({ balanceUnits: null, feeUnits: null });
    expect(scaleLiveGasUnits(null, '5', '6')).toEqual({ balanceUnits: '5', feeUnits: '6' });
  });
});

describe('resolveEffectiveAvailableBalance（实时余额取小）', () => {
  it('实时余额可信时采用实时值并保留原始单位', () => {
    const r = resolveEffectiveAvailableBalance({ available: 2, rawBaseUnits: '1000000', decimals: 6, fromBaseUnits });
    expect(r).toEqual({ available: 1, rawBaseUnits: '1000000' });
  });

  it('实时余额超过缓存/非法时丢弃原始单位，退回缓存余额', () => {
    expect(resolveEffectiveAvailableBalance({ available: 1, rawBaseUnits: '5000000', decimals: 6, fromBaseUnits }))
      .toEqual({ available: 1, rawBaseUnits: null });
    expect(resolveEffectiveAvailableBalance({ available: 1, rawBaseUnits: 'abc', decimals: 6, fromBaseUnits }))
      .toEqual({ available: 1, rawBaseUnits: null });
    expect(resolveEffectiveAvailableBalance({ available: null, rawBaseUnits: null, decimals: 6, fromBaseUnits }))
      .toEqual({ available: 0, rawBaseUnits: null });
  });
});
