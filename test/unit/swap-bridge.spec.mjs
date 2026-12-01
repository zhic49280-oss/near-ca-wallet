// 旧分片（100/101/110）在浏览器里是经典脚本、无法 import ESM：
// 必须能从 globalThis.NearCAExecution.swap 同步取到 Domain 唯一实现（缺一个就会在真实页面里抛 TypeError）。
import { describe, expect, it } from 'vitest';

const bridge = await import('../../src/domain/swap/swap-bridge.mjs');

describe('swap-bridge 发布给旧分片的 Domain 出口', () => {
  const api = globalThis.NearCAExecution && globalThis.NearCAExecution.swap;

  it('挂到独立的 NearCAExecution.swap 命名空间', () => {
    expect(api).toBeTruthy();
    expect(typeof api).toBe('object');
  });

  it('包含 100/101/110 实际调用的全部函数（漏一个就是浏览器 TypeError）', () => {
    const required = [
      // 100 目录 / 表单 / 默认收款地址 / 价差
      'buildSwapTokenCatalog', 'createPrlCatalogToken', 'findSwapCatalogToken',
      'isSameChainContractSwap', 'isPrlSwapToken', 'isSwapTokenNative', 'isSwapOriginSupported',
      'resolveDefaultRecipientForChain', 'computeSwapPriceImpact', 'evaluateSwapImpactGate',
      'describeSwapImpactMessage', 'isOneClickBestQuote',
      'resolveSwapNearRouteNeeds', 'buildSwapLiveGasCacheKey', 'resolveSwapNearGasRequirementPlan',
      // 101 金额 / 按钮
      'scaleLiveGasUnits', 'resolveEffectiveAvailableBalance', 'resolveChainGasSymbol',
      'isSwapMaxSweepActive', 'evaluateSwapButtonState',
      // 110 报价编排
      'normalizeSwapSlippageBps', 'planSwapAmountInput', 'buildSwapFlipPatch',
      'buildSwapFormResetPatch', 'buildSwapQuoteClearedPatch', 'buildSwapQuoteCancelPatch',
      'planSwapQuoteSchedule', 'createSwapQuoteRequestSnapshot', 'isSwapQuoteRequestStale',
      'buildSwapQuoteCacheKey', 'isSwapQuoteCacheFresh', 'resolveSwapQuoteRouteKind',
      'describeSwapQuoteFailure', 'describeUnsupportedSwapOrigin'
    ];
    for (const name of required) {
      expect(typeof api[name], `NearCAExecution.swap.${name} 必须存在`).toBe('function');
    }
  });

  it('桥发布的是同一份函数引用（不是第二份实现）', async () => {
    const catalog = await import('../../src/domain/swap/catalog.mjs');
    const buttonState = await import('../../src/domain/swap/button-state.mjs');
    expect(api.buildSwapTokenCatalog).toBe(catalog.buildSwapTokenCatalog);
    expect(api.evaluateSwapButtonState).toBe(buttonState.evaluateSwapButtonState);
  });
});
