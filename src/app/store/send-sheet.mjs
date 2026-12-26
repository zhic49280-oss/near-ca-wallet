// UI 层 · 统一发送弹窗编排（唯一实现，迁移自 src/app/legacy/modules/send-sheet.mjs）。
//
// 只做 UI 编排：表单读写（State + DOM 双写）、视图模型推送、跨链报价调度、路由摘要与薄 delegate；
// 校验/Gas 校准/最大可花/报价参数/执行编排全在 src/domain/send/*（签名广播仍走 Chains，由 Domain 出口发起）。
// 依赖规则：UI → Domain 直接静态 import；宿主依赖（DOM/State/格式化/回执/框架面板桥）由旧分片薄桥
// src/app/store/send-host.mjs 以端口注入。模块不再读旧全局桥、不再 运行期 require。

import * as sendInput from '../../domain/send/input.ts';
import { PLATFORM_FEE_BPS } from '../../shared/fees.ts';
import * as sendAsset from '../../domain/send/send-asset.ts';
import * as sendPreflight from '../../domain/send/preflight.ts';
import * as sendGasReconcile from '../../domain/send/gas-reconcile.ts';
import * as sendExecute from '../../domain/send/execute.ts';
import * as sendPreview from '../../domain/send/preview.ts';
import * as sendRoute from '../../domain/send/route.ts';
import * as sendCrossQuote from '../../domain/send/cross-quote.ts';
import * as sendReceipt from '../../domain/send/receipt.ts';
import * as sendSubmission from '../../domain/send/submission.ts';
import * as sendErrors from '../../domain/send/errors.ts';
import * as sendActivity from '../../domain/send/activity.ts';
import * as sendRoutePreview from '../../domain/send/route-preview.ts';
import * as sendSheet from '../../domain/send/sheet.ts';
import * as sendFlowDomain from '../../domain/send/flow.ts';
import * as sendAvailability from '../../domain/send/availability.ts';
import * as sendSheetFlow from '../../domain/send/sheet-flow.ts';
import { buildSwapTokenCatalog } from '../../domain/swap/catalog.ts';

// 键序与 src/domain/send/index.ts 的导出集合一致（后展开的同名键覆盖前者）。
const SEND_DOMAIN = Object.assign({},
  sendInput, sendAsset, sendPreflight, sendGasReconcile, sendExecute, sendPreview, sendRoute, sendCrossQuote,
  sendReceipt, sendSubmission, sendErrors, sendActivity, sendRoutePreview, sendSheet, sendFlowDomain, sendAvailability,
  sendSheetFlow
);

/**
 * 创建发送弹窗编排 API。
 * @param {object} deps 宿主端口：$ / getState / getTokens / getContracts / getIntents / getCrypto / t / showToast /
 *   formatBal / shortenAddr / toUserFriendlyError / openSheet / resetFormFields / getWalletTokenRawBaseUnits /
 *   buildAllOnChainAssetGroups / getWalletDefaultRecipientForChain / recordWalletActivity / applyOptimisticChainSpend /
 *   verifySecurityAuthAsync / refreshAllBalancesAsync / renderSwapOrderCard / startOrderStatusPolling /
 *   getSwapTokenCatalog / hasPendingSwapFollowUp / resetSendTxReceipt / renderSendTxReceipt / buildSendTxFlowPlan /
 *   openTxPreviewModalAsync / closeTxFlowModal / createTxStepperController / ensureEthersLoaded / evmChainKeys /
 *   defaultVisibleSymbols / getCrossQuoteTimer / setCrossQuoteTimer / getFramework
 */
export function createSendSheet(deps = {}) {
  const _deps = deps && typeof deps === 'object' ? deps : null;

  // —— 模块内可变状态（跨 080/082 共享，迁出后不再散落在两个分片）——
  let _sendTargetEvmChain = 'eth';
  let _sendFormVm = {};
  let _sendDomainWarned = false;
  let _sendCrossQuoteSeq = 0;
  let _sendCachedCrossQuote = null;
  let _sendCrossQuoteWarn = null;
  let _sendFlow = null;
  let _sendTimerLocal = null;

  function host() {
    if (!_deps) throw new Error('SEND_SHEET_HOST_MISSING');
    return _deps;
  }

  /** 单测用：把模块状态恢复到冷启动（薄桥不用，生产只建一次）。 */
  function resetSendSheetState() {
    _sendTargetEvmChain = 'eth';
    _sendFormVm = {};
    _sendDomainWarned = false;
    _sendCrossQuoteSeq = 0;
    _sendCachedCrossQuote = null;
    _sendCrossQuoteWarn = null;
    _sendFlow = null;
    _sendTimerLocal = null;
  }

  // 报价定时器的归属：生产环境里 020-navigation 关闭 sheet 时会直接清同一个句柄，
  // 所以句柄仍留在 surface 薄桥里，这里经宿主访问器读写；无宿主访问器（单测）时退化为模块内字段。
  function readCrossQuoteTimer() {
    const h = host();
    return typeof h.getCrossQuoteTimer === 'function' ? h.getCrossQuoteTimer() : _sendTimerLocal;
  }
  function writeCrossQuoteTimer(value) {
    const h = host();
    if (typeof h.setCrossQuoteTimer === 'function') h.setCrossQuoteTimer(value);
    else _sendTimerLocal = value;
  }

  const evmChainKeys = () => {
    const keys = host().evmChainKeys;
    return Array.isArray(keys) ? keys : [];
  };

  // ==================== Domain 出口（src/domain/send/* 静态合并） ====================
  function getSendDomainModule() {
    return typeof SEND_DOMAIN.evaluateSendPreflight === 'function' ? SEND_DOMAIN : null;
  }

  function requireSendDomain(feature) {
    const mod = getSendDomainModule();
    if (mod) return mod;
    if (!_sendDomainWarned) {
      _sendDomainWarned = true;
      console.warn(`[send] Domain ${feature} unavailable; using legacy fallback`);
    }
    return null;
  }

  const sendDomainFn = (name) => {
    const domain = getSendDomainModule();
    return domain && typeof domain[name] === 'function' ? domain[name] : null;
  };

  // ==================== Preact 面板桥（面板独占渲染，这里只推 props） ====================
  function getSendFw() {
    return typeof host().getFramework === 'function' ? host().getFramework() : null;
  }

  function pushSendPanelProps(slotId, props) {
    const fw = getSendFw();
    if (!fw || typeof fw.setPanelProps !== 'function') return false;
    fw.setPanelProps(slotId, props);
    return true;
  }

  // 表单视图模型（槽 'send-form'）：选项/选中项/余额/金额/发送中。按钮态由面板按 Domain 规则计算。
  function pushSendFormVm(patch = {}, replace = false) {
    _sendFormVm = replace ? { ...patch } : { ..._sendFormVm, ...patch };
    pushSendPanelProps('send-form', _sendFormVm);
    return _sendFormVm;
  }

  // 表单双清红线（AGENTS §4）：输入框在 SendFormPanel 中为非受控节点，State 与 DOM 必须同步写入/清空。
  function setSendFieldState(field, value) {
    const st = host().getState();
    if (!st.send || typeof st.send !== 'object') st.send = {};
    st.send[field] = String(value === undefined || value === null ? '' : value);
    pushSendFormVm({ [field]: st.send[field] });
    return st.send[field];
  }

  function setSendFieldValue(id, field, value, skipFocused = false) {
    const $ = host().$;
    const text = String(value === undefined || value === null ? '' : value);
    const el = $(id);
    if (el && (!skipFocused || typeof document === 'undefined' || document.activeElement !== el)) el.value = text;
    return setSendFieldState(field, text);
  }

  function clearSendField(id, field) {
    const h = host();
    if (typeof h.resetFormFields === 'function') h.resetFormFields([id]);
    else {
      const el = h.$(id);
      if (el) el.value = '';
    }
    return setSendFieldState(field, '');
  }

  function readSendFieldText(field, domId) {
    const h = host();
    const domVal = h.$(domId)?.value;
    if (domVal !== undefined && domVal !== null && String(domVal) !== '') return String(domVal);
    const st = h.getState();
    return String((st && st.send && st.send[field]) || '');
  }

  const isNativeSendAsset = (asset) => Boolean(sendDomainFn('isNativeSendAsset')?.(asset));

  const sendDec = (a, fb = 8) => {
    const fn = sendDomainFn('resolveSendDecimals');
    return fn ? fn(a, fb) : (a?.decimals ?? fb);
  };

  // ==================== 编排实例（懒创建：宿主全局在拼接 IIFE 末尾才全部就绪） ====================
  function buildSendHost() {
    const h = host();
    return {
      t: h.t, toast: h.showToast, formatBal: h.formatBal, shortenAddr: h.shortenAddr,
      toUserFriendlyError: h.toUserFriendlyError, now: () => Date.now(),
      $: h.$, getState: h.getState, getTokens: h.getTokens, getContracts: h.getContracts,
      getIntents: h.getIntents, getCrypto: h.getCrypto, getFramework: getSendFw,
      getFormVm: () => _sendFormVm, pushFormVm: pushSendFormVm, pushPanelProps: pushSendPanelProps,
      setFieldValue: setSendFieldValue, setFieldState: setSendFieldState, clearField: clearSendField,
      readFieldText: readSendFieldText, openSheet: h.openSheet, resetFormFields: h.resetFormFields,
      getWalletTokenRawBaseUnits: h.getWalletTokenRawBaseUnits, buildAllOnChainAssetGroups: h.buildAllOnChainAssetGroups,
      getWalletDefaultRecipientForChain: h.getWalletDefaultRecipientForChain,
      isOneClickAsset, resolveDestinationAssetForNetwork,
      hasPendingSwapFollowUp: h.hasPendingSwapFollowUp || null,
      resetSendTxReceipt: h.resetSendTxReceipt || null,
      renderSendTxReceipt: h.renderSendTxReceipt || null,
      recordWalletActivity: h.recordWalletActivity, applyOptimisticChainSpend: h.applyOptimisticChainSpend,
      verifySecurityAuthAsync: h.verifySecurityAuthAsync, buildSendTxFlowPlan: h.buildSendTxFlowPlan || null,
      dispatchOnChainSend, refreshAllBalancesAsync: h.refreshAllBalancesAsync,
      renderSwapOrderCard: h.renderSwapOrderCard, startOrderStatusPolling: h.startOrderStatusPolling,
      updateSendRoutePreview,
      openTxPreviewModalAsync: h.openTxPreviewModalAsync || null,
      closeTxFlowModal: h.closeTxFlowModal || null,
      createTxStepperController: h.createTxStepperController || null,
      ensureEthersLoaded: h.ensureEthersLoaded || null,
      readClipboard: () => (typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard.readText().catch(() => '') : Promise.resolve('')),
      getTargetEvmChain: () => _sendTargetEvmChain,
      setTargetEvmChain: (ck) => { _sendTargetEvmChain = ck; },
      resetCrossQuoteState: resetSendCrossQuoteState,
      crossQuote: { plan: planSendCrossQuote, isCached: isSendCrossQuoteCached, cachedQuote: () => _sendCachedCrossQuote && _sendCachedCrossQuote.quote }
    };
  }

  function sendFlow() {
    if (_sendFlow) return _sendFlow;
    const factory = sendDomainFn('createSendSheetFlow');
    if (!factory) return null;
    _sendFlow = factory({
      getDomain: getSendDomainModule,
      evmChainKeys: evmChainKeys(),
      defaultVisibleSymbols: host().defaultVisibleSymbols || [],
      host: buildSendHost()
    });
    return _sendFlow;
  }

  function flowCall(name, ...args) {
    const flow = sendFlow();
    return flow && typeof flow[name] === 'function' ? flow[name](...args) : null;
  }

  function openSendSheet(opts = {}) { return flowCall('openSheet', opts); }
  function handleSendAssetChange(symbol) { return flowCall('onAssetChange', symbol); }
  function getSelectedSendAsset() { return flowCall('getSelectedAsset'); }
  function updateSendAvailabilityUI(sourceKey) { return flowCall('refreshAvailability', sourceKey); }
  function handleSendAmountInput(opts = {}) { return flowCall('onAmountInput', opts); }
  function applySendMaxSpendableFix() { return flowCall('applyMaxFix'); }
  function setSendMaxAmount() { return flowCall('setMaxAmount') || Promise.resolve(); }
  function pasteToSendAddress() { return flowCall('pasteRecipient') || Promise.resolve(); }
  function handleSendRecipientInput(value) { return flowCall('onRecipientInput', value); }
  function executeUnifiedSend() { return flowCall('execute') || Promise.resolve(); }
  function renderSendEvmChainPills() { return flowCall('renderEvmChainPills'); }
  function setSendTargetEvmChain(chainKey) { return flowCall('setTargetEvmChain', chainKey); }
  function resolveEffectiveSendGasPlan(wallet, asset) { return flowCall('resolveGasPlan', wallet, asset); }
  function prefetchSendLiveGasAsync(force = false) { return flowCall('prefetchLiveGas', force) || Promise.resolve(null); }
  function checkChainAddressValid(crypto, net, addr) { return flowCall('checkAddressValid', crypto, net, addr) || { valid: false, error: '' }; }
  function getSendSourceEntriesForWallet(wallet) { return flowCall('getSourceEntries', wallet) || []; }
  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) {
    return flowCall('getWalletNativeBalanceForToken', wallet, blockchain, symbol, contractAddress);
  }

  // ==================== 跨链报价（定时器/序号/缓存：切币种、切来源链、关弹窗、提交成功都必须失效） ====================
  function resetSendCrossQuoteState() {
    const timer = readCrossQuoteTimer();
    if (timer) {
      clearTimeout(timer);
      writeCrossQuoteTimer(null);
    }
    ++_sendCrossQuoteSeq;
    _sendCrossQuoteWarn = null;
    _sendCachedCrossQuote = null;
  }

  // 跨链报价请求（dry 预览与真实下单共用同一份参数，只有 dry 不同）。
  function planSendCrossQuote(asset, destAsset, amountStr, recipient, wallet, dry) {
    const domain = requireSendDomain('planSendCrossQuoteRequest');
    const h = host();
    const intents = h.getIntents();
    if (!domain || typeof domain.planSendCrossQuoteRequest !== 'function') return null;
    return domain.planSendCrossQuoteRequest({
      walletId: (wallet && wallet.id) || '',
      asset,
      destAsset,
      rawAmountStr: amountStr,
      recipient,
      refundTo: h.getWalletDefaultRecipientForChain(wallet, asset.blockchain) || (wallet.nearNamedAccount || wallet.nearAddress),
      decimals: sendDec(asset, 8),
      appFeeBps: domain.resolveSendCrossAppFeeBps(intents && intents.APP_FEE_CONFIG),
      dry,
      intents,
      resolveOneClickId: (tok, chain) => domain.resolveOneClickAssetId(tok, chain, intents)
    });
  }

  // 报价过期判定（缓存键 + TTL + 上游 ok）在 Domain；这里只把缓存引用交给它。
  function isSendCrossQuoteCached(cacheKey) {
    const plan = sendDomainFn('planSendCrossQuoteReuse');
    return Boolean(plan && plan({ cached: _sendCachedCrossQuote, key: cacheKey }).reusable);
  }

  // 报价的缓存键/TTL/去抖与请求参数在 Domain（src/domain/send/cross-quote.ts）；这里只保留定时器、真实请求与预览渲染。
  function scheduleSendCrossQuoteAsync({ wallet, asset, destAsset, recipient, rawAmtStr, feeBps, cacheKey = '' }) {
    const h = host();
    const existing = readCrossQuoteTimer();
    if (existing) {
      clearTimeout(existing);
      writeCrossQuoteTimer(null);
    }
    const intents = h.getIntents();
    if (!intents || typeof intents.quoteIntentSwapOrWithdraw !== 'function') return;
    const initial = planSendCrossQuote(asset, destAsset, rawAmtStr, recipient, wallet, true);
    if (!initial) return;
    if (isSendCrossQuoteCached(cacheKey || initial.key)) return;
    const domain = getSendDomainModule();
    const debounceMs = domain && Number(domain.SEND_CROSS_QUOTE_DEBOUNCE_MS) > 0 ? Number(domain.SEND_CROSS_QUOTE_DEBOUNCE_MS) : 350;
    const seq = ++_sendCrossQuoteSeq;
    const timer = setTimeout(async () => {
      writeCrossQuoteTimer(null);
      const fresh = planSendCrossQuote(asset, destAsset, rawAmtStr, recipient, wallet, true);
      if (!fresh) return;
      const q = await intents.quoteIntentSwapOrWithdraw(fresh.request)
        .catch((err) => ({ ok: false, error: err && err.message ? err.message : '' }));
      if (seq !== _sendCrossQuoteSeq) return;
      if (q && q.ok) {
        _sendCrossQuoteWarn = null;
        const outHuman = q.amountOutFormatted || intents.fromBaseUnits(String(q.amountOut || '0'), destAsset.decimals ?? 8);
        _sendCachedCrossQuote = { key: fresh.key, ts: Date.now(), quote: q, destAsset, outHuman: Number(outHuman) };
      } else {
        if (_sendCachedCrossQuote && _sendCachedCrossQuote.key === fresh.key) _sendCachedCrossQuote = null;
        _sendCrossQuoteWarn = { key: fresh.key, msg: h.toUserFriendlyError(q && q.error, '暂无法获取跨链报价，请稍后重试', 'Cross-chain quote unavailable') };
      }
      updateSendRoutePreview(false);
    }, debounceMs);
    writeCrossQuoteTimer(timer);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function updateSendRoutePreview(triggerAsyncQuote = true) {
    const h = host();
    const $ = h.$;
    const previewEl = $('send-route-preview');
    if (!previewEl) return;
    const st = h.getState();
    const wallet = st.getActiveWallet();
    const crypto = h.getCrypto();
    const intents = h.getIntents();
    const asset = getSelectedSendAsset();
    const addr = ($('send-recipient-input')?.value || '').trim();
    const hidePreview = () => {
      previewEl.classList.add('hidden');
      showSendRouteSummary({ visible: false }, '');
    };
    if (!asset || !addr) return hidePreview();
    const net = crypto.detectAddressNetwork(addr);
    const addrCheck = checkChainAddressValid(crypto, net, addr);
    if (!net || !addrCheck.valid) return hidePreview();

    const domain = requireSendDomain('planSendRoutePreview');
    if (!domain || typeof domain.planSendRoutePreview !== 'function' || typeof domain.buildSendRoutePreviewProps !== 'function') {
      return hidePreview();
    }
    const routePlan = domain.planSendRoutePreview({
      asset,
      network: net,
      evmChainKeys: evmChainKeys(),
      targetEvmChain: _sendTargetEvmChain,
      oneClickSupported: isOneClickAsset(asset, asset.blockchain),
      resolveDestAsset: ({ symbol, network, assetId, targetChain }) => resolveDestinationAssetForNetwork(symbol, network, assetId, targetChain)
    });
    if (routePlan.hidden) return hidePreview();
    if (routePlan.warningCode) {
      previewEl.classList.remove('hidden');
      const view = domain.buildSendRoutePreviewProps({ warningCode: routePlan.warningCode, isEn: st.lang === 'en', t: h.t });
      return showSendRouteSummary(view.props, view.fallbackText);
    }
    const destAsset = routePlan.destAsset;
    const feeBps = domain.resolveSendCrossAppFeeBps
      ? domain.resolveSendCrossAppFeeBps(intents && intents.APP_FEE_CONFIG)
      : ((intents && intents.APP_FEE_CONFIG && Number(intents.APP_FEE_CONFIG.SEND_CROSS_CHAIN_BPS)) ?? PLATFORM_FEE_BPS);
    const rawAmtStr = String($('send-amount-input')?.value || '').trim();
    const amt = Number(rawAmtStr || 0);
    const quotePlan = planSendCrossQuote(asset, destAsset, rawAmtStr, addr, wallet, true);
    let estOutNum = Number.isFinite(amt) && amt > 0 ? amt * (1 - feeBps / 10000) : null;
    let warnText = '';
    if (Number.isFinite(amt) && amt > 0 && wallet && quotePlan) {
      if (isSendCrossQuoteCached(quotePlan.key) && Number.isFinite(_sendCachedCrossQuote.outHuman) && _sendCachedCrossQuote.outHuman > 0) {
        estOutNum = _sendCachedCrossQuote.outHuman;
      } else if (_sendCrossQuoteWarn && _sendCrossQuoteWarn.key === quotePlan.key) {
        estOutNum = null;
        warnText = ` · ${_sendCrossQuoteWarn.msg}`;
      } else if (triggerAsyncQuote) {
        _sendCrossQuoteWarn = null;
        scheduleSendCrossQuoteAsync({ wallet, asset, destAsset, recipient: addr, rawAmtStr, feeBps, cacheKey: quotePlan.key });
      }
    }
    const view = domain.buildSendRoutePreviewProps({
      fromChain: asset.blockchain,
      toChain: destAsset.blockchain || routePlan.route.targetChain,
      feeBps,
      estOutNum,
      destSymbol: destAsset.symbol || asset.symbol,
      symbol: asset.symbol,
      warnText,
      isEn: st.lang === 'en',
      t: h.t,
      formatAmount: (v, d) => h.formatBal(v, d)
    });
    previewEl.classList.remove('hidden');
    showSendRouteSummary(view.props, view.fallbackText);
  }

  // 跨链路由摘要（#send-route-preview）由 Preact SendFeeSummaryPanel 独占渲染；
  // 缺框架的宿主（旧 bundle / 未挂载 App）才写纯文本兜底，二者永不同时生效。
  function showSendRouteSummary(props, fallbackText) {
    if (pushSendPanelProps('send-route-preview', props)) return;
    const previewEl = host().$('send-route-preview');
    if (previewEl) previewEl.textContent = fallbackText || '';
  }

  // 1Click 资产解析在 Domain（src/domain/send/route.ts）；这里只注入 intents 目录。
  function isOneClickAsset(tok, chain) {
    const domain = getSendDomainModule();
    if (!domain || typeof domain.isOneClickSendAsset !== 'function') return false;
    const intents = host().getIntents();
    return domain.isOneClickSendAsset(tok, chain, {
      intents,
      cachedDefuseTokens: intents && typeof intents.getCachedDefuseTokens === 'function' ? intents.getCachedDefuseTokens() : []
    });
  }

  function resolveDestinationAssetForNetwork(symbol, detectedNet, fallbackAssetId, preferredEvmChain = 'eth') {
    const h = host();
    const domain = getSendDomainModule();
    if (!domain || typeof domain.resolveDestinationSendAsset !== 'function') return null;
    const intents = h.getIntents();
    const tokens = h.getTokens();
    const rawCatalog = typeof h.getSwapTokenCatalog === 'function' ? h.getSwapTokenCatalog() : null;
    const swapCatalog = Array.isArray(rawCatalog)
      ? rawCatalog
      : buildSwapTokenCatalog({
        coreTokens: (tokens && Array.isArray(tokens.UNIFIED_CORE_TOKENS) && tokens.UNIFIED_CORE_TOKENS) || [],
        dexTokens: (tokens && tokens.DEX_CHAIN_TOKENS && typeof tokens.DEX_CHAIN_TOKENS === 'object')
          ? Object.values(tokens.DEX_CHAIN_TOKENS).flat()
          : [],
        dynamicTokens: Array.isArray(h.getState && h.getState()?.dynamicSolTokens) ? h.getState().dynamicSolTokens : [],
        liveTokens: Array.isArray(h.getState && h.getState()?.liveTokens) ? h.getState().liveTokens : []
      });
    return domain.resolveDestinationSendAsset({
      symbol,
      detectedNet,
      fallbackAssetId,
      preferredEvmChain,
      evmChainKeys: evmChainKeys(),
      coreTokens: (tokens && tokens.UNIFIED_CORE_TOKENS) || [],
      cachedDefuseTokens: intents && typeof intents.getCachedDefuseTokens === 'function' ? intents.getCachedDefuseTokens() : [],
      swapCatalog,
      intents
    });
  }

  // 签名广播仍由框架（Domain 出口 → Chains）执行；这里只转发，UI 层不接触私钥。
  async function dispatchOnChainSend(args) {
    const fw = getSendFw();
    return fw && typeof fw.dispatchSendOnChain === 'function' ? fw.dispatchSendOnChain(args) : null;
  }

  return {
    resetSendSheetState,
    getSendDomainModule,
    requireSendDomain,
    pushSendPanelProps,
    pushSendFormVm,
    setSendFieldState,
    setSendFieldValue,
    clearSendField,
    readSendFieldText,
    isNativeSendAsset,
    sendDec,
    openSendSheet,
    handleSendAssetChange,
    getSelectedSendAsset,
    updateSendAvailabilityUI,
    handleSendAmountInput,
    applySendMaxSpendableFix,
    setSendMaxAmount,
    pasteToSendAddress,
    handleSendRecipientInput,
    executeUnifiedSend,
    renderSendEvmChainPills,
    setSendTargetEvmChain,
    resolveEffectiveSendGasPlan,
    prefetchSendLiveGasAsync,
    checkChainAddressValid,
    getSendSourceEntriesForWallet,
    getWalletNativeBalanceForToken,
    resetSendCrossQuoteState,
    planSendCrossQuote,
    isSendCrossQuoteCached,
    showSendRouteSummary,
    scheduleSendCrossQuoteAsync,
    updateSendRoutePreview,
    isOneClickAsset,
    resolveDestinationAssetForNetwork,
    dispatchOnChainSend
  };
}
