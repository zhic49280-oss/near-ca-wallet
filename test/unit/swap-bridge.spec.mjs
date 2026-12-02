// Domain Swap 统一出口（src/domain/swap/index.mjs）：
// 必须同步导出全部目录/表单/报价/执行纯函数（缺一个就会在调用方报错）。
import { describe, expect, it } from 'vitest';
import * as swapIndex from '../../src/domain/swap/index.mjs';

describe('domain/swap/index.mjs 发布给上层的 Domain 出口', () => {
  it('是有效的 ESM 模块命名空间', () => {
    expect(swapIndex).toBeTruthy();
    expect(typeof swapIndex).toBe('object');
  });

  it('包含调用方实际依赖的全部函数', () => {
    const required = [
      // 目录 / 表单 / 默认收款地址 / 价差
      'buildSwapTokenCatalog', 'createPrlCatalogToken', 'findSwapCatalogToken',
      'isSameChainContractSwap', 'isPrlSwapToken', 'isSwapTokenNative', 'isSwapOriginSupported',
      'resolveDefaultRecipientForChain', 'computeSwapPriceImpact', 'evaluateSwapImpactGate',
      'describeSwapImpactMessage', 'isOneClickBestQuote',
      'resolveSwapNearRouteNeeds', 'buildSwapLiveGasCacheKey', 'resolveSwapNearGasRequirementPlan',
      // 金额 / 按钮
      'scaleLiveGasUnits', 'resolveEffectiveAvailableBalance', 'resolveChainGasSymbol',
      'isSwapMaxSweepActive', 'evaluateSwapButtonState',
      // 报价编排
      'normalizeSwapSlippageBps', 'planSwapAmountInput', 'buildSwapFlipPatch',
      'buildSwapFormResetPatch', 'buildSwapQuoteClearedPatch', 'buildSwapQuoteCancelPatch',
      'planSwapQuoteSchedule', 'createSwapQuoteRequestSnapshot', 'isSwapQuoteRequestStale',
      'buildSwapQuoteCacheKey', 'isSwapQuoteCacheFresh', 'resolveSwapQuoteRouteKind',
      'describeSwapQuoteFailure', 'describeUnsupportedSwapOrigin'
    ];
    for (const name of required) {
      expect(typeof swapIndex[name], `domain/swap/index.mjs.${name} 必须存在`).toBe('function');
    }
  });

  it('出口指向同一份函数引用（不是第二份实现）', async () => {
    const catalog = await import('../../src/domain/swap/catalog.mjs');
    const buttonState = await import('../../src/domain/swap/button-state.mjs');
    expect(swapIndex.buildSwapTokenCatalog).toBe(catalog.buildSwapTokenCatalog);
    expect(swapIndex.evaluateSwapButtonState).toBe(buttonState.evaluateSwapButtonState);
  });
});
