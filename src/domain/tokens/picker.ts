// Domain · 代币选择器用例装配（原 src/app/legacy/modules/token-picker.mjs 的最终落点）。
//
// 分层归属：
// - 纯选择逻辑（查询归一/字段匹配/源链过滤/链胶囊顺序/自选/行排序）在 ../wallet/token-picker.mjs；
// - 状态流转（pickerSide/切币复位/搜索防抖/Jupiter 联想）在 ../wallet/picker-qr-controller.ts；
// - 限价侧行派生在 ../limit/token-select.ts。
// 本模块只把上述 Domain 实现装成控制器，并把宿主端口（State、资产目录、Preact 挂载、DOM 输入）原样转交。
// 端口全部由调用方注入：Domain 不 import UI/Infra，也不读 globalThis.NearCA*。

import { createTokenPickerController } from '../wallet/picker-qr-controller.ts';
import type { PickerRenderResult, TokenPickerController, TokenPickerRuntime } from '../wallet/picker-qr-controller.ts';
import * as tokenPickerDomain from '../wallet/token-picker.ts';
import * as limitTokenSelect from '../limit/token-select.ts';

/** 选择器控制器依赖的 Domain 单例（静态 import；迁移前的 运行期 require/全局桥回退已删除）。 */
export function resolvePickerQrModule() {
  return { createTokenPickerController, tokenPicker: tokenPickerDomain, limitTokenSelect };
}

/** 装配后暴露给宿主的用例面（同名转发到控制器）。 */
export interface TokenPickerFeature {
  getController: () => TokenPickerController;
  openTokenPicker: (side: string) => void;
  openLimitTokenPicker: (side: string) => void;
  setTokenPickerChain: (chainKey: string) => void;
  toggleTokenPickerMoreChains: () => void;
  toggleFavoriteSwapToken: (assetId: string) => void;
  renderTokenPickerList: () => PickerRenderResult;
  selectSwapToken: (assetId: string) => boolean;
}

/**
 * 装配代币选择器用例。
 * @param {object} ports 宿主端口：getState/getTokens/getIntents/getSwapDomain/t/格式化/
 *   readSearchInput/clearSearchInput/openPickerSheet/closeSheets/hidePickerContainer/
 *   mountPickerPills/mountPickerList/兑换与限价入口等。
 * @returns {{ getController: Function, openTokenPicker: Function, openLimitTokenPicker: Function,
 *   setTokenPickerChain: Function, toggleTokenPickerMoreChains: Function, toggleFavoriteSwapToken: Function,
 *   renderTokenPickerList: Function, selectSwapToken: Function }}
 */
export function createTokenPickerFeature(ports: Partial<TokenPickerRuntime> | null | undefined = {}): TokenPickerFeature {
  const p = (ports && typeof ports === 'object' ? ports : {}) as Partial<TokenPickerRuntime>;
  let controller: TokenPickerController | null = null;

  function getController(): TokenPickerController {
    if (controller) return controller;
    controller = createTokenPickerController({
      getState: p.getState,
      getTokens: p.getTokens,
      getIntents: p.getIntents,
      getSwapDomain: p.getSwapDomain,
      // 迁移前这两个端口经 execution 全局或 运行期 require 解析；现在同层静态 import 直接给实现。
      getLimitTokenSelectDomain: () => limitTokenSelect,
      getTokenPickerDomain: () => tokenPickerDomain,
      t: p.t,
      formatBal: p.formatBal,
      formatTokenPrice: p.formatTokenPrice,
      getSymbolPrice: p.getSymbolPrice,
      readStorage: p.readStorage,
      writeStorage: p.writeStorage,
      readSearchInput: p.readSearchInput,
      clearSearchInput: p.clearSearchInput,
      openPickerSheet: p.openPickerSheet,
      closeSheets: p.closeSheets,
      hidePickerContainer: p.hidePickerContainer,
      mountPickerPills: p.mountPickerPills,
      mountPickerList: p.mountPickerList,
      getLimitPickerCatalog: p.getLimitPickerCatalog,
      getLimitTokenBalance: p.getLimitTokenBalance,
      getSwapTokenCatalog: p.getSwapTokenCatalog,
      isSwapOriginSupported: p.isSwapOriginSupported,
      getSwapTokenAvailableBalance: p.getSwapTokenAvailableBalance,
      resetFormFields: p.resetFormFields,
      refreshLimitContext: p.refreshLimitContext,
      cancelPendingSwapQuote: p.cancelPendingSwapQuote,
      resetSwapQuoteDisplay: p.resetSwapQuoteDisplay,
      setSwapError: p.setSwapError,
      renderSwapView: p.renderSwapView,
      scheduleSwapQuote: p.scheduleSwapQuote,
      renderLimitOrderView: p.renderLimitOrderView
    } as TokenPickerRuntime);
    return controller;
  }

  return {
    getController,
    openTokenPicker: (side) => getController().openSwapPicker(side),
    openLimitTokenPicker: (side) => getController().openLimitPicker(side),
    setTokenPickerChain: (chainKey) => getController().setChain(chainKey),
    toggleTokenPickerMoreChains: () => getController().toggleMoreChains(),
    toggleFavoriteSwapToken: (assetId) => getController().toggleFavorite(assetId),
    renderTokenPickerList: () => getController().renderList(),
    selectSwapToken: (assetId) => getController().selectToken(assetId)
  };
}
