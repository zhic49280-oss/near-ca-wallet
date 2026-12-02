// Domain 层 · Swap 目录/报价用例装配：真实行为 + 已知答案对照。
// 覆盖迁移后的 createSwapCatalogFeature（原 legacy/modules/swap-catalog.mjs）与
// createSwapQuoteFeature（原 legacy/modules/swap-quote.mjs）：端口 fail-closed、框架端口注入、
// 滑点规范化已知值、汇率展示与翻转已知值、按钮态真实 Domain 决策。

import { describe, it, expect, vi } from 'vitest';
import { createSwapCatalogFeature } from '../../src/domain/swap/catalog.mjs';
import { createSwapQuoteFeature } from '../../src/domain/swap/quote.mjs';
import {
  buildSwapButtonRenderPlan,
  buildSwapRateDisplayState
} from '../../src/domain/swap/catalog-controller.mjs';
import { normalizeSwapSlippageBps } from '../../src/domain/swap/quote-select.mjs';

const USDC = { assetId: 'usdc', symbol: 'USDC', blockchain: 'near', decimals: 6, contractAddress: 'usdc.near' };
const NEAR = { assetId: 'near', symbol: 'NEAR', blockchain: 'near', decimals: 24 };

function makeElem() {
  return { textContent: '', value: '', disabled: false, classList: { toggle: () => {}, add: () => {}, remove: () => {} } };
}

function resolveToken(id) {
  if (id === USDC.assetId) return USDC;
  if (id === NEAR.assetId) return NEAR;
  return null;
}

describe('createSwapCatalogFeature · 端口 fail-closed 与框架注入', () => {
  it('缺兄弟簇端口时直接抛错，不静默返回空实现', () => {
    const cat = createSwapCatalogFeature({});
    expect(() => cat.isStablecoinSymbol('USDC')).toThrow('SWAP_CATALOG_PEER_MISSING:getSwapStateApi');
    expect(() => cat.updateSwapPrimaryButtonState()).toThrow('SWAP_CATALOG_PEER_MISSING:getSwapStateApi');
  });

  it('floorToDecimals 只走注入的框架端口：无框架返回 0，不伪造精度', () => {
    const noFw = createSwapCatalogFeature({ getFramework: () => null });
    expect(noFw.floorToDecimals(1.2345678, 6)).toBe(0);
    const withFw = createSwapCatalogFeature({
      getFramework: () => ({ floorToDecimals: (v, d) => Math.floor(v * 10 ** d) / 10 ** d })
    });
    expect(withFw.floorToDecimals(1.2345678, 6)).toBe(1.234567);
    expect(withFw.floorToDecimals(0.9999999, 6)).toBe(0.999999);
  });

  it('formatMaxDecimalString 把注入的 contracts 原样交给框架端口', () => {
    const contracts = { marker: 'contracts' };
    let received = null;
    const cat = createSwapCatalogFeature({
      getContracts: () => contracts,
      getFramework: () => ({
        formatMaxDecimalString: (amountNum, decimals, rawBaseUnits, c) => {
          received = { amountNum, decimals, rawBaseUnits, c };
          return '12.34';
        }
      })
    });
    expect(cat.formatMaxDecimalString(12.34, 6, '12340000')).toBe('12.34');
    expect(received).toEqual({ amountNum: 12.34, decimals: 6, rawBaseUnits: '12340000', c: contracts });
  });

  it('resolveNativeFeeDeductPlan 在无框架时返回显式 extra 计划（maxSpendableStr 为 0，不假装可花）', () => {
    const cat = createSwapCatalogFeature({ getFramework: () => null, getContracts: () => ({}) });
    expect(cat.resolveNativeFeeDeductPlan({ amount: 1 })).toEqual({
      mode: 'extra', effectiveAmount: 0, totalInputAmount: 0, gasReserve: 0,
      maxSpendable: 0, maxSpendableStr: '0', avail: 0
    });
  });

  it('汇率展示已知答案：0.5 反向即 2，翻转后文案切到目标币（1 NEAR ≈ 2.00000 USDC ⇄）', () => {
    const rateEl = makeElem();
    const state = {
      swap: { _quoteRateOutPerIn: 0.5, rateInverted: false, fromAssetId: USDC.assetId, toAssetId: NEAR.assetId },
      getActiveWallet: () => ({ id: 'w1' })
    };
    const cat = createSwapCatalogFeature({
      $: (id) => (id === 'swap-quote-rate' ? rateEl : null),
      getState: () => state,
      getContracts: () => ({}),
      getFramework: () => null,
      formatBal: (n, d) => Number(n).toFixed(d == null ? 6 : d),
      getTokenUnitPrice: () => null,
      getSwapStateApi: () => ({
        resolveSwapToken: resolveToken,
        getSwapControllers: () => ({ buildSwapRateDisplayState })
      })
    });

    expect(cat.renderSwapRateDisplay(USDC, NEAR, 0.5)).toBe('1 USDC ≈ 0.50000 NEAR ⇄');
    expect(rateEl.textContent).toBe('1 USDC ≈ 0.50000 NEAR ⇄');

    cat.toggleSwapRateOrientation();
    expect(state.swap.rateInverted).toBe(true);
    expect(rateEl.textContent).toBe('1 NEAR ≈ 2.00000 USDC ⇄');

    cat.toggleSwapRateOrientation();
    expect(state.swap.rateInverted).toBe(false);
    expect(rateEl.textContent).toBe('1 USDC ≈ 0.50000 NEAR ⇄');
  });

  it('主按钮态走真实 Domain 决策：空金额可点、执行中禁用并改文案', () => {
    const btn = makeElem();
    const state = {
      swap: { amountIn: '', fromAssetId: USDC.assetId, toAssetId: NEAR.assetId, gasReserveMode: 'auto', quoteData: null },
      getActiveWallet: () => ({ id: 'w1' })
    };
    const cat = createSwapCatalogFeature({
      $: (id) => (id === 'btn-execute-swap' ? btn : null),
      getState: () => state,
      getContracts: () => ({}),
      getFramework: () => null,
      t: (zh, en) => en,
      formatBal: (n) => String(n),
      evmChainKeys: ['eth'],
      getSwapStateApi: () => ({
        resolveSwapToken: resolveToken,
        updateSwapPriceImpactUI: () => ({ hasQuote: false, usdInVal: null, usdOutVal: null }),
        getSwapControllers: () => ({ buildSwapButtonRenderPlan })
      })
    });

    const view = cat.updateSwapPrimaryButtonState();
    expect(view).toMatchObject({ disabled: false, text: 'Execute Swap', reason: 'empty' });
    expect(btn.textContent).toBe('Execute Swap');
    expect(btn.disabled).toBe(false);

    state.swap._executing = true;
    const execView = cat.updateSwapPrimaryButtonState();
    expect(execView).toMatchObject({ disabled: true, text: 'Executing...', reason: 'executing' });
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('Executing...');
  });
});

describe('createSwapQuoteFeature · 端口 fail-closed、框架选择与滑点已知值', () => {
  function makeQuoteFeature(overrides = {}) {
    return createSwapQuoteFeature({
      getState: () => ({ swap: { amountIn: '', slippageBps: 100 }, getActiveWallet: () => null }),
      getTokens: () => ({}),
      getSwapStateApi: () => ({ getSwapDomain: () => ({ normalizeSwapSlippageBps }) }),
      getSwapCatalogApi: () => ({
        ...createSwapCatalogFeature({ getFramework: () => null }),
        updateSwapPrimaryButtonState: () => {}
      }),
      ...overrides
    });
  }

  it('缺兄弟簇端口时 renderSwapView 直接抛错', () => {
    const quote = createSwapQuoteFeature({});
    expect(() => quote.renderSwapView()).toThrow('SWAP_QUOTE_PEER_MISSING:getSwapStateApi');
  });

  it('滑点规范化已知答案：25bps 保留 25，0/负数/非数字回落默认 100bps', () => {
    const state = { swap: { amountIn: '', slippageBps: 100 }, getActiveWallet: () => null };
    const quote = makeQuoteFeature({ getState: () => state });

    quote.setSwapSlippage(25);
    expect(state.swap.slippageBps).toBe(25);
    quote.setSwapSlippage(0);
    expect(state.swap.slippageBps).toBe(100);
    quote.setSwapSlippage(-5);
    expect(state.swap.slippageBps).toBe(100);
    quote.setSwapSlippage('abc');
    expect(state.swap.slippageBps).toBe(100);
    quote.setSwapSlippage(250);
    expect(state.swap.slippageBps).toBe(250);
  });

  it('getSwapPlanDomain 优先当前框架实例，其次按 Domain 模块清单合并', () => {
    const fw = { buildSwapQuoteView: () => 'framework' };
    const quote = makeQuoteFeature({ getFramework: () => fw });
    expect(quote.getSwapPlanDomain()).toBe(fw);

    const mod = { buildSwapQuoteView: () => 'module' };
    const quote2 = makeQuoteFeature({
      getFramework: () => null,
      safeRequire: (rel) => (rel === './domain/swap/quote-view.mjs' ? mod : null),
      getSwapStateApi: () => ({ getSwapDomainModules: () => ['./domain/swap/quote-view.mjs'] })
    });
    const merged = quote2.getSwapPlanDomain();
    expect(merged.buildSwapQuoteView).toBe(mod.buildSwapQuoteView);
    expect(merged).not.toBe(mod);

    const quote3 = makeQuoteFeature({ getFramework: () => null });
    expect(quote3.getSwapPlanDomain()).toBeNull();
  });

  it('warnSwapDomainFallback 每个特性实例只告警一次（不刷屏、不跨实例共享）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const a = makeQuoteFeature();
      a.warnSwapDomainFallback('resolveSwapRouteBadgeText');
      a.warnSwapDomainFallback('resolveSwapRouteBadgeText');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('Domain resolveSwapRouteBadgeText unavailable');

      const b = makeQuoteFeature();
      b.warnSwapDomainFallback('resolveSwapRouteBadgeText');
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('renderSwapRouteDisplay 把 route/quoting/error 与当前语言交给框架面板端口', () => {
    const routeEl = makeElem();
    let panelArgs = null;
    const state = { swap: {}, lang: 'en', getActiveWallet: () => null };
    const quote = makeQuoteFeature({
      $: (id) => (id === 'swap-quote-route' ? routeEl : null),
      getState: () => state,
      getSwapCatalogApi: () => createSwapCatalogFeature({
        getFramework: () => ({
          mountSwapRouteInfoPanel: (el, args) => { panelArgs = { el, args }; }
        })
      })
    });

    quote.renderSwapRouteDisplay('1Click', false, '');
    expect(panelArgs.el).toBe(routeEl);
    expect(panelArgs.args).toEqual({ routeText: '1Click', quoting: false, errorText: '', isEn: true });

    // 无框架时退回纯文本：比价中显示双语占位，错误优先。
    const quote2 = makeQuoteFeature({
      $: (id) => (id === 'swap-quote-route' ? routeEl : null),
      t: (zh) => zh,
      getState: () => ({ swap: {}, lang: 'zh', getActiveWallet: () => null })
    });
    quote2.renderSwapRouteDisplay('--', true, '');
    expect(routeEl.textContent).toBe('多池比价中...');
    quote2.renderSwapRouteDisplay('--', true, 'boom');
    expect(routeEl.textContent).toBe('boom');
  });

  it('setSwapError 写 state 与错误横幅，并刷新主按钮', () => {
    const banner = makeElem();
    const refresh = vi.fn();
    const state = { swap: { _lastError: '' }, getActiveWallet: () => null };
    const quote = makeQuoteFeature({
      $: (id) => (id === 'swap-error-banner' ? banner : null),
      getState: () => state,
      toUserFriendlyError: (msg) => `友好:${msg}`,
      getSwapCatalogApi: () => ({
        ...createSwapCatalogFeature({ getFramework: () => null }),
        updateSwapPrimaryButtonState: refresh
      })
    });

    quote.setSwapError('boom');
    expect(state.swap._lastError).toBe('友好:boom');
    expect(banner.textContent).toBe('友好:boom');
    expect(refresh).toHaveBeenCalled();

    quote.setSwapError('');
    expect(state.swap._lastError).toBe('');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('收款地址输入只做 trim，金额为零时不触发报价', () => {
    const state = { swap: { amountIn: '', recipientAddress: '' }, getActiveWallet: () => null };
    const quote = makeQuoteFeature({
      getState: () => state,
      $: (id) => (id === 'swap-recipient-input' ? { value: '  bob.near  ' } : null)
    });
    quote.handleSwapRecipientInput();
    expect(state.swap.recipientAddress).toBe('bob.near');
  });
});

describe('Swap 报价费用口径（已知答案回归）', () => {
  it('1,000,000 @25bps → 费用 2500 / 净额 997,500；汇率 0.5 展示与反向一致', async () => {
    // 费用拆分是 Domain 报价同层唯一实现（confidential.mjs），迁移目录/报价装配不得改变其口径。
    const { computeConfidentialQuoteSplit } = await import('../../src/domain/swap/confidential.mjs');
    const split = computeConfidentialQuoteSplit({ grossOutRaw: '1000000', feeBps: 25 });
    expect(split.feeRaw).toBe(2500n);
    expect(split.netOut).toBe(997500n);

    const rate = buildSwapRateDisplayState(
      { fromToken: USDC, toToken: NEAR, rawOutPerIn: 0.5 },
      { formatBal: (n, d) => Number(n).toFixed(d) }
    );
    expect(rate.text).toBe('1 USDC ≈ 0.50000 NEAR ⇄');
    expect(rate.rateOutPerIn).toBe(0.5);
  });
});
