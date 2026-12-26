import { NEAR_WRAP_ASSET_ID, SOL_1CLICK_ASSET_ID } from '../../shared/assets.ts';
// UI 层 · 钱包 / 资产列表 / 代币详情 / 收款装配（原 src/app/legacy/surface/wallet.mjs，装配上提到 store）。
//
// 本文件只剩「依赖注入 + 视图模型推送 + 同名转发」，唯一实现仍在：
// - 余额/价格同步        src/app/store/balance-sync.mjs（失败链保持 null，UI 显示 `--`，绝不写 0）
// - 资产聚合/排序/小额拆分 src/domain/wallet/token-list.ts（静态 import，唯一实现）
// - 代币详情 / 首页 Hero / 收款  src/app/store/token-detail.mjs / home-shell.mjs / domain/wallet/receive.ts
// - 渲染                  src/app/components/{AssetListPanel,HomePanel,...}.jsx（本文件零 innerHTML）
//
// 会反向依赖本文件的旧表面（earn/hub/lifecycle/navigation/swap/wc/send/security/perps/swap-exec）
// 经 store/host-ports.mjs 惰性端口表解析——静态 import 会与「旧表面 → 本文件」形成 no-circular 违规。
// 失败/缺桥：金额与价格一律 `--`，绝不写 0 冒充。

import { shared } from './legacy-shared-state.mjs';
import { $, copyText, formatBal, formatTokenPrice, formatUsd, getContracts, getInfra, getIntents, getState, getTokens, renderQrInto, shortenAddr, showToast, t, toUserFriendlyError, unmountPreactContainer } from './legacy-core.mjs';
import { BALANCE_SYNC_API } from './balance-sync.mjs';
import { createHomeShell } from './home-shell.mjs';
import { createTokenDetailFeature } from './token-detail.mjs';
import { createReceiveFeature } from '../../domain/wallet/receive.ts';
import * as tokenListModule from '../../domain/wallet/token-list.ts';
import { hostDeps, legacyHostPort } from './host-ports.mjs';
import { mountPanel } from './mount-panel.mjs';
import { AssetListPanel } from '../components/AssetListPanel.jsx';
import { notifyFrameworkState } from './useWalletStore.js';

// ==================== Multi-Chain Balance & Price Sync（薄桥） ====================
// 唯一实现 src/app/store/balance-sync.mjs；本文件注入宿主端口，不再经 globalThis 桥。
// _isRefreshing 仍是本模块作用域内的在途标志，模块经访问器读写。
let _isRefreshing = false;
let __balanceBound = false;
function __balance() {
  const api = BALANCE_SYNC_API;
  if (!api) throw new Error('[balance-sync] module unavailable (src/app/store/balance-sync.mjs)');
  if (!__balanceBound) {
    __balanceBound = true;
    api.bindBalanceSyncHost(hostDeps({
      $, getState, getTokens, getIntents, getContracts, getInfra,
      t, showToast, toUserFriendlyError, formatBal,
      // Infra 工厂由组合根注入（UI 层不得直接 import Infra）：platform.balanceFanout。
      getBalanceFanout: () => {
        const createFanout = legacyHostPort('platform.createBalanceFanout');
        if (typeof createFanout !== 'function') throw new Error('[balance-sync] balance-fanout unavailable');
        const fanout = createFanout({});
        const settle = legacyHostPort('platform.settleFetch');
        if (typeof settle === 'function') fanout.settle = settle;
        return fanout;
      },
      isRefreshing: () => _isRefreshing,
      setRefreshing: (v) => { _isRefreshing = v; },
      renderHeaderAndHero: () => renderHeaderAndHero(),
      renderUnifiedAssetList: () => renderUnifiedAssetList(),
      renderTokenDetailSheet: () => renderTokenDetailSheet(),
      renderReceiveSheet: () => renderReceiveSheet(),
      // 迁移前旧 IIFE 作用域内不存在 renderSendSheet（typeof 恒 undefined → null），保持同一行为。
      renderSendSheet: null,
      renderWalletView: () => renderWalletView()
    }));
  }
  return api;
}

export function requireBalanceSyncDomain(feature) { return __balance().requireBalanceSyncDomain(feature); }
export function getSymbolPrice(symbol) { return __balance().getSymbolPrice(symbol); }
export function getTokenUnitPrice(tok) { return __balance().getTokenUnitPrice(tok); }
export function getPoolIconUrl(pool) { return __balance().getPoolIconUrl(pool); }
export function formatPoolTvlDisplay(pool) { return __balance().formatPoolTvlDisplay(pool); }
export function ensureStakingMetricsFresh(maxAgeMs = 300_000) { return __balance().ensureStakingMetricsFresh(maxAgeMs); }
export function refreshAllBalancesAsync(showFeedback = false) { return __balance().refreshAllBalancesAsync(showFeedback); }
export function applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount = 0, txHash = '') { return __balance().applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount, txHash); }
export function reconcileFetchedChainBalance(wallet, chainKey, liveBal) { return __balance().reconcileFetchedChainBalance(wallet, chainKey, liveBal); }
export function computePtrPullDistance(dy, maxPull = 68) { return __balance().computePtrPullDistance(dy, maxPull); }
export function initHomePullToRefresh() { return __balance().initHomePullToRefresh(); }

// ==================== Aggregated Parent-Token List（100% Real On-Chain Balances） ====================
// 聚合/可见性过滤/排序/小额拆分/组合总 USD → src/domain/wallet/token-list.ts（唯一实现，静态 import）；
// 渲染归 src/app/components/TokenListPanel.jsx（`#home-unified-asset-list` 是 PanelSlot）；
// Hero 组合总 USD 归 HomePanel（唯一写入者）。

let _tokenListDomainOverride = null;
export function setTokenListDomainPort(override) {
  _tokenListDomainOverride = override && typeof override === 'object' ? override : null;
}

/** 过渡期 Domain 覆盖口：测试经 testHooks.tokenList / setTokenListDomainPort 注入包装同名能力；默认静态 import。 */
function executionTokenList() {
  return _tokenListDomainOverride || legacyHostPort('testHooks.tokenList') || legacyHostPort('domain.tokenList') || null;
}

const DEFAULT_VISIBLE_SYMBOLS = (executionTokenList() && executionTokenList().DEFAULT_VISIBLE_SYMBOLS) ||
  tokenListModule.DEFAULT_VISIBLE_SYMBOLS;
const PRIMARY_CHAIN_BY_DEFAULT_SYMBOL = (executionTokenList() && executionTokenList().PRIMARY_CHAIN_BY_DEFAULT_SYMBOL) ||
  tokenListModule.PRIMARY_CHAIN_BY_DEFAULT_SYMBOL;
import { HOME_DUST_USD_THRESHOLD } from '../../shared/policy.ts';
export { HOME_DUST_USD_THRESHOLD };

function requireTokenListDomain(feature) {
  const mod = executionTokenList() || tokenListModule || null;
  if (mod) return mod;
  const err = new Error(t('资产列表模块不可用，请更新应用后重试', 'Asset list module unavailable; please update the app'));
  err.code = 'TOKEN_LIST_DOMAIN_UNAVAILABLE';
  err.feature = feature;
  throw err;
}

/** 注入给 Domain 的目录/价格/余额能力（Domain 不 import 旧层、状态或具体链实现）。 */
function tokenListDomainDeps() {
  const st = getState();
  const tokens = getTokens();
  return {
    dexChainTokens: (tokens && tokens.DEX_CHAIN_TOKENS) || {},
    unifiedCoreTokens: (tokens && tokens.UNIFIED_CORE_TOKENS) || [],
    liveTokens: Array.isArray(st.liveTokens) ? st.liveTokens : [],
    priceFor: (sym) => getSymbolPrice(sym),
    chainNameFor: (chainKey) => {
      const meta = tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(chainKey) : null;
      return meta && meta.name ? meta.name : '';
    },
    erc20BalanceFor: (wallet, chainKey, contractAddress) => st.getWalletErc20Balance(wallet, chainKey, contractAddress)
  };
}

export function buildAllOnChainAssetGroups(wallet) {
  return requireTokenListDomain('buildAllOnChainAssetGroups').buildAllOnChainAssetGroups(wallet, tokenListDomainDeps());
}

export function buildAggregatedAssetGroups(wallet) {
  return requireTokenListDomain('buildAggregatedAssetGroups').buildAggregatedAssetGroups(wallet, tokenListDomainDeps());
}

export function partitionDustAssetGroups(groups, threshold = HOME_DUST_USD_THRESHOLD) {
  return requireTokenListDomain('partitionDustAssetGroups').partitionDustAssetGroups(groups, threshold);
}

/**
 * 首页资产列表视图模型（旧层唯一产物）：小额资产拆分与组合总 USD 都在 Domain 内算好。
 * @returns {{mainGroups:Array, dustGroups:Array, dustTotalUsd:number, portfolioUsd:number|null, anyUsd:boolean}|null}
 */
export function buildAssetListViewModel(wallet) {
  const deps = Object.assign(tokenListDomainDeps(), { dustThreshold: HOME_DUST_USD_THRESHOLD });
  return requireTokenListDomain('buildAssetListViewModel').buildAssetListViewModel(wallet, deps);
}

export function renderUnifiedAssetList() {
  const st = getState();
  const wallet = st.getActiveWallet();
  if (!wallet) return null;

  const vm = buildAssetListViewModel(wallet);

  // Hero 组合总 USD（含小额资产）→ 首页 Hero 面板（唯一写入者）。
  renderHomePortfolioUsd(vm.portfolioUsd !== null ? formatUsd(vm.portfolioUsd) : '--');

  const listEl = $('home-unified-asset-list');
  if (listEl) {
    const customMount = legacyHostPort('testHooks.framework')?.mountAssetList;
    const assetListProps = {
      mainGroups: vm.mainGroups,
      dustGroups: vm.dustGroups,
      dustTotalUsd: vm.dustTotalUsd,
      showDust: Boolean(st.showDustAssets),
      formatBal,
      formatTokenPrice,
      formatUsd,
      isEn: st.lang === 'en'
    };
    if (typeof customMount === 'function') customMount(listEl, assetListProps);
    else mountPanel(listEl, AssetListPanel, assetListProps);
  }
  return vm;
}

export function toggleHomeDustAssets() {
  const st = getState();
  st.showDustAssets = !Boolean(st.showDustAssets);
  renderUnifiedAssetList();
}

export function quickActionSwapFromEntry(assetId, blockchain, contractAddress) {
  const st = getState();
  const getCatalog = legacyHostPort('getSwapTokenCatalog');
  const catalog = (typeof getCatalog === 'function' ? getCatalog() : null) || [];
  const isNative = legacyHostPort('isSwapTokenNative');
  const idLower = String(assetId || '').toLowerCase();
  const bcLower = String(blockchain || '').toLowerCase();
  const contractLower = String(contractAddress || '').toLowerCase();
  const matched = catalog.find((x) =>
    String(x.assetId || '').toLowerCase() === idLower ||
    (String(x.blockchain || '').toLowerCase() === bcLower && contractLower && String(x.contractAddress || '').toLowerCase() === contractLower)
  ) || (!contractLower
    ? catalog.find((x) => String(x.blockchain || '').toLowerCase() === bcLower && typeof isNative === 'function' && isNative(x))
    : null);

  st.swap.fromAssetId = matched ? matched.assetId : assetId;
  if (st.swap.toAssetId === st.swap.fromAssetId) {
    st.swap.toAssetId = st.swap.fromAssetId === NEAR_WRAP_ASSET_ID
      ? SOL_1CLICK_ASSET_ID
      : NEAR_WRAP_ASSET_ID;
  }
  st.swap.recipientAddress = '';
  st.swap.quoteData = null;
  st.swap.amountOut = '';
  const switchTab = legacyHostPort('switchTab');
  if (typeof switchTab === 'function') switchTab('swap');
}

export function quickActionSendFromEntry(symbol, blockchain, assetId, contractAddress) {
  const openSendSheet = legacyHostPort('openSendSheet');
  if (typeof openSendSheet === 'function') openSendSheet({ symbol, chainKey: blockchain, assetId, contractAddress });
}

// ==================== Token Detail Core（薄桥） ====================
// 唯一实现 src/app/store/token-detail.mjs；本文件只留状态归属与同名转发。
// 三个弹窗的 DOM 由 Preact 面板独占，本文件不写任何 innerHTML。
let _tokenDetailState = { symbolKey: '', chainFilter: 'all', historyLoading: false, historyPartialUnavailable: false, historyItems: [], fetchSeq: 0 };
let _lastTokenDetailMergedItems = [];

let __tokenDetailApi = null;
function __tokenDetail() {
  if (__tokenDetailApi) return __tokenDetailApi;
  __tokenDetailApi = createTokenDetailFeature(hostDeps({
    $, getState, getTokens, getContracts, t, copyText, unmountPreactContainer,
    buildAllOnChainAssetGroups, getPoolIconUrl,
    getDetailState: () => _tokenDetailState,
    getLastMergedItems: () => _lastTokenDetailMergedItems,
    setLastMergedItems: (items) => { _lastTokenDetailMergedItems = Array.isArray(items) ? items : []; },
    getLastMiningPayouts: () => shared.lastMiningNormalizedPayouts,
    openReceiveSheet: (net) => openReceiveSheet(net),
    quickActionSendFromEntry: (...args) => quickActionSendFromEntry(...args),
    quickActionSwapFromEntry: (...args) => quickActionSwapFromEntry(...args),
    refreshAllBalancesAsync: (flag) => refreshAllBalancesAsync(flag),
    ensureStakingMetricsFresh: (ms) => ensureStakingMetricsFresh(ms),
    isRefreshing: () => Boolean(_isRefreshing),
    clearSheetScrollPositions: (ids) => {
      const positions = legacyHostPort('_sheetScrollPositions');
      if (positions) ids.forEach((id) => { delete positions[id]; });
    },
    saveSheetScrollPosition: (id) => {
      const save = legacyHostPort('saveSheetScrollPosition');
      if (typeof save === 'function') save(id);
    }
  }));
  return __tokenDetailApi;
}

// 落盘 + 「通知 Preact 换币历史面板」是旧层端口；Domain 调用与结果透传在模块里。
export function recordWalletActivityPort(wallet, activity = {}) {
  const notify = legacyHostPort('testHooks.notifyFrameworkState')
    || legacyHostPort('testHooks.framework')?.notifyFrameworkState
    || notifyFrameworkState;
  return __tokenDetail().recordWalletActivity(wallet, activity, {
    onRecorded: () => { if (typeof notify === 'function') notify('swap'); }
  });
}

export function getExplorerAddressUrl(chainKey, addr) { return __tokenDetail().getExplorerAddressUrl(chainKey, addr); }
export function getExplorerTxUrl(chainKey, txHash) { return __tokenDetail().getExplorerTxUrl(chainKey, txHash); }
export function openTokenDetailSheet(symbolKey, chainFilter = 'all') { return __tokenDetail().openTokenDetailSheet(symbolKey, chainFilter); }
export function setTokenDetailChain(chainKey) { return __tokenDetail().setTokenDetailChain(chainKey); }
export function openTokenDetailPool(poolId) { return __tokenDetail().openTokenDetailPool(poolId); }
export function getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride = null) {
  return __tokenDetail().getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride);
}
export function openAllTokenHistorySheet() { return __tokenDetail().openAllTokenHistorySheet(); }
export function openAllMiningPayoutHistorySheet() { return __tokenDetail().openAllMiningPayoutHistorySheet(); }
export function navigateBackFromTxHistory() { return __tokenDetail().navigateBackFromTxHistory(); }
export function navigateBackFromTxDetail() { return __tokenDetail().navigateBackFromTxDetail(); }
export function openTxDetailSheet(txItem, backSheetId = 'sheet-token-detail') { return __tokenDetail().openTxDetailSheet(txItem, backSheetId); }
export function renderCompactTxPreviewHtml(items, sourceTag, fallbackSym = '') { return __tokenDetail().renderCompactTxPreviewHtml(items, sourceTag, fallbackSym); }
export function renderTxHistorySheet() { return __tokenDetail().renderTxHistorySheet(); }
export function renderTxDetailSheet() { return __tokenDetail().renderTxDetailSheet(); }
export function startAutoPriceAndBalanceSync(opts = {}) { return __tokenDetail().startAutoPriceAndBalanceSync(opts); }
export function stopAutoPriceAndBalanceSync(opts = {}) { return __tokenDetail().stopAutoPriceAndBalanceSync(opts); }
export function resumeAutoPriceAndBalanceSyncOnActive() { return __tokenDetail().resumeAutoPriceAndBalanceSyncOnActive(); }
export function buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn) {
  return __tokenDetail().buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn);
}
export function buildTokenDetailViewModel() { return __tokenDetail().buildTokenDetailViewModel(); }
export function renderTokenDetailSheet() { return __tokenDetail().renderTokenDetailSheet(); }
export function tokenDetailAction(actionType) { return __tokenDetail().tokenDetailAction(actionType); }
export function copyTokenDetailAddress() { return __tokenDetail().copyTokenDetailAddress(); }
export function fetchTokenDetailHistoryAsync() { return __tokenDetail().fetchTokenDetailHistoryAsync(); }
export function runAutoPriceAndBalanceSyncTick() { return __tokenDetail().runAutoPriceAndBalanceSyncTick(); }

// ==================== Header & Home Wallet Rendering（ESM 直连） ====================
// 唯一实现 src/app/store/home-shell.mjs；Hero 固定节点唯一写入者仍是 HomePanel.jsx。
let __homeShellApi = null;
function __homeShell() {
  if (!__homeShellApi) {
    __homeShellApi = createHomeShell(hostDeps({
      getState, t, shortenAddr,
      renderUnifiedAssetList: () => renderUnifiedAssetList(),
      copyText
    }));
  }
  return __homeShellApi;
}

export function renderHomePortfolioUsd(text) { return __homeShell().renderHomePortfolioUsd(text); }
export function renderHeaderAndHero() { return __homeShell().renderHeaderAndHero(); }
export function renderWalletView() { return __homeShell().renderWalletView(); }
export function copyActiveNearId() { return __homeShell().copyActiveNearId(); }
export function jumpToNearDomainManager() { return __homeShell().jumpToNearDomainManager(); }
export function focusMpcInspector() { return __homeShell().focusMpcInspector(); }

// ==================== Unified Receive Sheet（ESM 直连） ====================
// 唯一实现 src/domain/wallet/receive.ts（视图模型 / QTC 地址编排 / 选网与复制事件都在 Domain）；
// 渲染唯一实现是 Preact SendReceivePanels.jsx 的 applyReceiveSheet，本文件零 innerHTML。
let __receiveApi = null;
function __receive() {
  if (__receiveApi) return __receiveApi;
  __receiveApi = createReceiveFeature(hostDeps({
    $, getState, getIntents, t, showToast, toUserFriendlyError, copyText, renderQrInto,
    getPanelBridge: () => (typeof globalThis !== 'undefined' ? globalThis['__NEARCA_RECEIVE_PANEL__'] || null : null)
  }));
  return __receiveApi;
}

export function normalizeReceiveNetworkKey(rawKey = 'near') { return __receive().normalizeReceiveNetworkKey(rawKey); }
export function isQtcDepositExpired(wallet) { return __receive().isQtcDepositExpired(wallet); }
export function activeReceiveOption(options) { return __receive().activeReceiveOption(options); }
export function openReceiveSheet(networkKey = 'near') { return __receive().openReceiveSheet(networkKey); }
export function resolveReceiveNetworkOptions(wallet) { return __receive().resolveReceiveNetworkOptions(wallet); }
export function ensureQtcReceiveDepositAddressAsync(wallet) { return __receive().ensureQtcReceiveDepositAddressAsync(wallet); }
export function receivePanelBridge() { return __receive().receivePanelBridge(); }
export function renderReceiveSheet() { return __receive().renderReceiveSheet(); }
export function selectReceiveNetwork(key) { return __receive().selectReceiveNetwork(key); }
export function copyReceiveAddress() { return __receive().copyReceiveAddress(); }

export {
  _isRefreshing, __balanceBound, __balance,
  DEFAULT_VISIBLE_SYMBOLS, PRIMARY_CHAIN_BY_DEFAULT_SYMBOL,
  _tokenDetailState, _lastTokenDetailMergedItems,
  __tokenDetail, __homeShell, __receive
};

/** 兼容别名：recordWalletActivity（语义名 recordWalletActivityPort）。 */
export { recordWalletActivityPort as recordWalletActivity };
