// UI 层 · Perps 资金 sheet 接线（原 src/app/legacy/modules/perps-funding.mjs 的最终落点）。
//
// 渲染唯一实现 = ../../components/PerpFundingPanel.jsx（经 globalThis.__NEARCA_PERP_FUNDING_PANEL__ 落笔）；
// 报价防抖 / 到账轮询 / 入金提现执行编排在 Domain：funding-view.ts（判定码 → 文案 + sheet 字段模型）、
// funding-transfer.ts（报价 / 轮询 / Max）、funding-exec.ts（预览+鉴权 → 本地签名发送 → 记账 + 刷新）。
// 本模块只留弹窗数据装配、DOM 取值、视图推送、toast 与端口接线；重入锁与到账轮询会话由表面层持有。

import * as perpsDomain from '../../domain/perps/index.ts';
import { mountPanel } from './mount-panel.mjs';
import { PerpFundingInfoPanel } from '../components/PerpDetailPanels.jsx';
import { legacyHostPort } from './host-ports.mjs';

const L = (zh, en) => ({ zh, en });

function perpFundingPanelBridge() {
  const scope = typeof globalThis !== 'undefined' ? globalThis : null;
  const key = '__' + 'NEARCA_PERP_FUNDING_PANEL__';
  const bridge = scope ? scope[key] : null;
  if (bridge && typeof bridge.apply === 'function') return bridge;
  return null;
}

// 只推视图模型、不写任何 DOM：缺桥时留空态，绝不退回第二份渲染实现。
export function applyPerpFundingView(view) {
  const bridge = perpFundingPanelBridge();
  if (!bridge) return false;
  bridge.apply(view);
  return true;
}

// Domain 缺符号时 fail-closed（禁用 + 通用文案），绝不静默放行充值/提现。
const PERP_FUNDING_UNAVAILABLE = Object.freeze({
  disabled: true, code: 'unavailable', text: L('充值暂不可用', 'Deposit unavailable'),
  error: null, netReceive: null, netText: '--', quoteOutText: '--', quoteOutClassName: 'meta-val'
});

// sheet 标题属于弹窗外壳文案（字段模型在 Domain，文案由本层按成对形式给出）。
const PERP_FUNDING_TITLES = { deposit: L('合约充值', 'Deposit Funds'), withdraw: L('提现到钱包', 'Withdraw to Wallet') };

function createDomainReader(resolveDomainFn) {
  const warned = {};
  return (name) => {
    if (typeof resolveDomainFn === 'function') return resolveDomainFn(name);
    const fn = perpsDomain[name];
    if (typeof fn === 'function') return fn;
    if (!warned[name]) {
      warned[name] = true;
      console.warn(`[perps] Domain ${name} unavailable`);
    }
    return null;
  };
}

/**
 * 装配 Perps 资金 sheet 接线层。
 * @param {object} ports $ / getState / t / showToast / formatBal / shortenAddr / resetFormFields /
 *   getHyperliquid / getContracts / getIntents / getSendSourceEntriesForWallet / isNativeSendAsset /
 *   getWalletTokenRawBaseUnits / openTxPreviewModalAsync / verifySecurityAuthAsync / closeTxFlowModal /
 *   createTxStepperController / ensureEthersLoaded / applyOptimisticChainSpend / recordWalletActivity /
 *   refreshAllBalancesAsync / getTxFlowChainName / formatTxFlowNum / closeAllSheets / switchTab /
 *   setSwapPanelMode / openSheet / resolveDomainFn(name) / peer(name)
 * @returns {object} 与迁移前 PERPS_FUNDING_API 同名同形的业务入口（不含宿主注入入口）。
 */
export function createPerpsFundingFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  let _perpQuoteScheduler = null;

  const h = {
    $: typeof p.$ === 'function' ? p.$ : () => null,
    getState: typeof p.getState === 'function' ? p.getState : () => ({ perp: {} }),
    t: typeof p.t === 'function' ? p.t : (zh) => zh,
    showToast: typeof p.showToast === 'function' ? p.showToast : () => {},
    formatBal: typeof p.formatBal === 'function' ? p.formatBal : (v) => String(v),
    shortenAddr: typeof p.shortenAddr === 'function' ? p.shortenAddr : (a) => String(a),
    resetFormFields: typeof p.resetFormFields === 'function' ? p.resetFormFields : () => {},
    getHyperliquid: typeof p.getHyperliquid === 'function' ? p.getHyperliquid : () => null,
    getContracts: typeof p.getContracts === 'function' ? p.getContracts : () => null,
    getIntents: typeof p.getIntents === 'function' ? p.getIntents : () => null,
    getSendSourceEntriesForWallet: typeof p.getSendSourceEntriesForWallet === 'function' ? p.getSendSourceEntriesForWallet : () => [],
    isNativeSendAsset: typeof p.isNativeSendAsset === 'function' ? p.isNativeSendAsset : () => false,
    getWalletTokenRawBaseUnits: typeof p.getWalletTokenRawBaseUnits === 'function' ? p.getWalletTokenRawBaseUnits : () => null,
    openTxPreviewModalAsync: typeof p.openTxPreviewModalAsync === 'function' ? p.openTxPreviewModalAsync : null,
    verifySecurityAuthAsync: typeof p.verifySecurityAuthAsync === 'function' ? p.verifySecurityAuthAsync : null,
    closeTxFlowModal: typeof p.closeTxFlowModal === 'function' ? p.closeTxFlowModal : null,
    createTxStepperController: typeof p.createTxStepperController === 'function' ? p.createTxStepperController : null,
    ensureEthersLoaded: typeof p.ensureEthersLoaded === 'function' ? p.ensureEthersLoaded : async () => {},
    applyOptimisticChainSpend: typeof p.applyOptimisticChainSpend === 'function' ? p.applyOptimisticChainSpend : null,
    recordWalletActivity: typeof p.recordWalletActivity === 'function' ? p.recordWalletActivity : null,
    refreshAllBalancesAsync: typeof p.refreshAllBalancesAsync === 'function' ? p.refreshAllBalancesAsync : async () => {},
    getTxFlowChainName: typeof p.getTxFlowChainName === 'function' ? p.getTxFlowChainName : (bc) => String(bc || '').toUpperCase(),
    formatTxFlowNum: typeof p.formatTxFlowNum === 'function' ? p.formatTxFlowNum : (v) => v,
    closeAllSheets: typeof p.closeAllSheets === 'function' ? p.closeAllSheets : () => {},
    switchTab: typeof p.switchTab === 'function' ? p.switchTab : () => {},
    setSwapPanelMode: typeof p.setSwapPanelMode === 'function' ? p.setSwapPanelMode : () => {},
    openSheet: typeof p.openSheet === 'function' ? p.openSheet : () => {},
    perpDomainFn: createDomainReader(p.resolveDomainFn),
    peer: (name) => (typeof p.peer === 'function' ? p.peer(name) : null)
  };

  /** 可直充资产 + 下拉选中项：`selKey` 由调用方按各自的优先级算好（保持旧行为不变）。 */
  function pickPerpOneClickEntry(st, selKey = '') {
    const hl = h.getHyperliquid();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    const entries = wallet && hl ? h.getSendSourceEntriesForWallet(wallet).filter((e) => Number(e.balance || 0) > 0 && hl.isDirectOneClickOriginForHl(e)) : [];
    return { entries, entry: entries.find((e) => e.key === selKey) || entries[0] || null };
  }

  // 三段资金流程的判定码与文案都在 Domain（funding-view）；这里只把成对文案端口注进去。
  function evaluatePerpOneClickState({ entry = null, amount = 0, quote = null, quoteError = '', quoting = false } = {}) {
    return h.perpDomainFn('describePerpOneClickState')?.({ entry, amount, quote, quoteError, quoting, tr: L, formatBal: h.formatBal }) || PERP_FUNDING_UNAVAILABLE;
  }

  function evaluatePerpArbDepositState({ amount = 0, arbUsdc = 0, arbEth = 0 } = {}) {
    return h.perpDomainFn('describePerpArbDepositState')?.({ amount, arbUsdc, arbEth, hl: h.getHyperliquid(), tr: L }) || PERP_FUNDING_UNAVAILABLE;
  }

  function evaluatePerpWithdrawState({ amount = 0, withdrawable = null } = {}) {
    return h.perpDomainFn('describePerpWithdrawState')?.({ amount, withdrawable, hl: h.getHyperliquid(), tr: L }) || PERP_FUNDING_UNAVAILABLE;
  }

  /** Arbitrum USDC / ETH 余额（口径在 Domain `resolvePerpArbBalances`）。 */
  function perpArbBalances(st) {
    return h.perpDomainFn('resolvePerpArbBalances')?.({ st, wallet: st.getActiveWallet ? st.getActiveWallet() : null, hl: h.getHyperliquid(), contracts: h.getContracts() }) || { arbUsdc: 0, arbEth: 0 };
  }

  function evaluatePerpOneClickUI() {
    const st = h.getState();
    const { entry } = pickPerpOneClickEntry(st, h.$('perp-oc-origin-select')?.value || st.perp.fundingOriginAssetId || '');
    const res = evaluatePerpOneClickState({ entry, amount: Number(h.$('perp-oc-amount')?.value || 0), quote: st.perp.fundingQuote, quoteError: st.perp.fundingQuoteError, quoting: st.perp.fundingQuoting });
    const { quoteOutText, quoteOutClassName, feeWarnText } = res;
    applyPerpFundingView({ quoteOutText, quoteOutClassName, feeWarnText, errors: { oc: res.error }, buttons: { oc: { text: res.text, disabled: res.disabled } } });
    return res;
  }

  function evaluatePerpArbDepositUI() {
    const st = h.getState();
    if (!st.getActiveWallet() || !h.getHyperliquid() || !h.getContracts()) return null;
    const res = evaluatePerpArbDepositState(Object.assign({ amount: Number(h.$('perp-arb-amount')?.value || 0) }, perpArbBalances(st)));
    applyPerpFundingView({ errors: { arb: res.error }, buttons: { arb: { text: res.text, disabled: res.disabled } } });
    return res;
  }

  function evaluatePerpWithdrawUI() {
    const st = h.getState();
    const withdrawable = st.perp.account ? Number(st.perp.account.withdrawable || 0) : 0;
    const res = evaluatePerpWithdrawState({ amount: Number(h.$('perp-withdraw-amount')?.value || 0), withdrawable });
    applyPerpFundingView({ wdNetText: res.netText, errors: { wd: res.error }, buttons: { wd: { text: res.text, disabled: res.disabled } } });
    return res;
  }

  // Max 取值：原生判定 / 精确进制 / 实时 Gas 缓存由本层取，Gas 计划与截断在 Domain。
  async function setPerpOneClickMax() {
    const st = h.getState();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    const amountEl = h.$('perp-oc-amount');
    const { entry } = pickPerpOneClickEntry(st, h.$('perp-oc-origin-select')?.value || '');
    if (!wallet || !entry || !amountEl || !(Number(entry.balance) > 0)) return;
    const contracts = h.getContracts();
    const bc = String(entry.blockchain || '').toLowerCase();
    const isNative = h.isNativeSendAsset(entry);
    const liveGas = isNative && contracts && typeof contracts.estimateLiveNativeGasAsync === 'function'
      ? await contracts.estimateLiveNativeGasAsync({ wallet, chain: bc, kind: 'transfer' }).catch(() => null)
      : null;
    // 缓存键（钱包:链:动作）与时间戳口径在 Domain，没有实时结果就不写缓存。
    const gasCache = h.perpDomainFn('buildPerpOneClickGasCache')?.({
      walletKey: wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default',
      chain: bc, liveGas, now: () => Date.now()
    }) || null;
    if (gasCache) st.perp._ocLiveGas = gasCache;
    const plan = h.perpDomainFn('planPerpOneClickMaxAmount');
    const rawBaseUnits = h.getWalletTokenRawBaseUnits(wallet, entry.blockchain, entry.contractAddress);
    const out = plan ? plan({ entry, isNative, rawBaseUnits, liveGas, defaultBuffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {}, contracts }) : { text: '' };
    amountEl.value = out.text || '0';
    schedulePerpOneClickQuote();
  }

  function setPerpArbMax() {
    const st = h.getState();
    if (!st.getActiveWallet() || !h.getHyperliquid() || !h.$('perp-arb-amount')) return;
    const floorOf = h.perpDomainFn('floorPerpMaxAmount') || (() => ({ text: '' }));
    // Arbitrum 直充是 USDC（6 位精度）转账、Gas 用 ETH，不存在需要预留的 USDC，
    // 因此按 6 位向下取整（旧的默认 2 位会让「全部」留下最多 0.0099 USDC 的零头）。
    const plan = floorOf(perpArbBalances(st).arbUsdc, 6);
    const text = String(plan.text || '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    h.$('perp-arb-amount').value = text;
    evaluatePerpArbDepositUI();
  }

  function setPerpWithdrawMax() {
    const st = h.getState();
    const avail = st.perp.account ? Number(st.perp.account.withdrawable || 0) : 0;
    const floorOf = h.perpDomainFn('floorPerpMaxAmount') || (() => ({ text: '' }));
    if (h.$('perp-withdraw-amount')) h.$('perp-withdraw-amount').value = floorOf(avail).text;
    evaluatePerpWithdrawUI();
  }

  function jumpFromPerpToSwap() {
    h.closeAllSheets();
    h.setSwapPanelMode('market');
    h.switchTab('swap');
  }

  function renderPerpFundingSheet() {
    const st = h.getState();
    const hl = h.getHyperliquid();
    const contracts = h.getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !hl || !contracts) return;

    const { entries, entry } = pickPerpOneClickEntry(st, st.perp.fundingOriginAssetId || h.$('perp-oc-origin-select')?.value || '');
    const mode = st.perp.fundingMode === 'withdraw' ? 'withdraw' : 'deposit';
    const tab = st.perp.fundingTab === 'arbitrum' ? 'arbitrum' : 'oneclick';
    // 7 个 hidden 与 tab 全部来自 Domain（resolvePerpFundingSheetView），字段模型由 Domain 组装后原样透传。
    const hiddenOf = h.perpDomainFn('resolvePerpFundingSheetView');
    const hidden = hiddenOf
      ? hiddenOf({ mode, tab, entriesCount: entries.length, spotUsd: st.perp.account ? Number(st.perp.account.spotUsdc || 0) : 0 }).hidden
      : null;
    const build = h.perpDomainFn('buildPerpFundingSheetView');
    const sheet = {
      mode, tab, hidden, entries, entry, account: st.perp.account, shortenAddr: h.shortenAddr, formatBal: h.formatBal,
      hlAddr: contracts.resolveWalletEvmSender(wallet),
      arbUsdcRaw: st.getWalletErc20Balance ? st.getWalletErc20Balance(wallet, 'arb', hl.HL_ARB_USDC_ADDRESS) : null
    };
    applyPerpFundingView(Object.assign({ title: PERP_FUNDING_TITLES[mode] }, build ? build(sheet) : { tab, hidden }));
    if (entry) st.perp.fundingOriginAssetId = entry.key;

    // 资产下拉的选项由 Preact（PerpFundingInfoPanel）按下发数据渲染，本层不再缓存/拼 HTML。
    const sel = h.$('perp-oc-origin-select');
    if (sel) {
      const customMount = legacyHostPort('testHooks.perpFramework')?.mountPerpFundingInfoPanel
        || legacyHostPort('testHooks.framework')?.mountPerpFundingInfoPanel;
      const panelProps = { entries, formatBal: h.formatBal, selectedValue: entry ? entry.key : '' };
      if (typeof customMount === 'function') customMount(sel, panelProps);
      else mountPanel(sel, PerpFundingInfoPanel, panelProps);
    }

    evaluatePerpOneClickUI();
    evaluatePerpArbDepositUI();
    evaluatePerpWithdrawUI();
  }

  /** 打开 / 切 tab 前统一清空报价与在途请求（报价请求序号由 Domain 调度器维护）。 */
  function resetPerpFundingQuoteState(st) {
    perpQuoteScheduler()?.cancel();
    Object.assign(st.perp, h.perpDomainFn('buildPerpFundingQuoteResetPatch')?.() || { fundingQuote: null, fundingQuoteError: '', fundingQuoting: false });
  }

  function openPerpFundingSheet(modeOrTab = 'deposit') {
    const st = h.getState();
    resetPerpFundingQuoteState(st);
    const targetOf = h.perpDomainFn('resolvePerpFundingOpenTarget');
    const target = targetOf ? targetOf(modeOrTab) : { mode: modeOrTab === 'withdraw' || modeOrTab === 'transfer' ? 'withdraw' : 'deposit', tab: modeOrTab === 'arbitrum' ? 'arbitrum' : 'oneclick' };
    st.perp.fundingMode = target.mode;
    if (target.tab) st.perp.fundingTab = target.tab;
    h.resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']);
    renderPerpFundingSheet();
    h.openSheet('sheet-perp-funding');
  }

  function setPerpFundingTab(tab) {
    const st = h.getState();
    resetPerpFundingQuoteState(st);
    st.perp.fundingTab = tab === 'arbitrum' ? 'arbitrum' : 'oneclick';
    h.resetFormFields(['perp-oc-amount', 'perp-arb-amount']);
    renderPerpFundingSheet();
  }

  // 报价防抖 / 过期响应丢弃在 Domain（createPerpQuoteScheduler）；这里只注入报价端口与结果落 state。
  function perpQuoteScheduler() {
    if (_perpQuoteScheduler) return _perpQuoteScheduler;
    const create = h.perpDomainFn('createPerpQuoteScheduler');
    if (!create) return null;
    _perpQuoteScheduler = create({
      quote: ({ entry, amount }) => {
        const run = h.perpDomainFn('runPerpOneClickQuote');
        const hl = h.getHyperliquid();
        return run
          ? run({ quoteDeposit: hl && hl.quoteOneClickDepositToHlSpot, wallet: h.getState().getActiveWallet(), entry, amount, tr: h.t, formatError: h.peer('formatPerpError') })
          : { status: 'skipped' };
      },
      onResult: (res) => {
        // quoted 才覆盖报价、failed 清空并记错误，落 state 的规则在 Domain。
        Object.assign(h.getState().perp, h.perpDomainFn('buildPerpQuoteResultPatch')?.(res) || { fundingQuoting: false });
        evaluatePerpOneClickUI();
      }
    });
    return _perpQuoteScheduler;
  }

  function schedulePerpOneClickQuote(isOriginChange = false) {
    const st = h.getState();
    const sel = h.$('perp-oc-origin-select');
    if (sel && sel.value && st.perp.fundingOriginAssetId !== sel.value) st.perp.fundingOriginAssetId = sel.value;
    if (isOriginChange === true) h.resetFormFields(['perp-oc-amount']);
    Object.assign(st.perp, h.perpDomainFn('buildPerpFundingQuoteResetPatch')?.() || { fundingQuote: null, fundingQuoteError: '' });
    const scheduler = perpQuoteScheduler();
    if (!scheduler) return;
    // 本地闸门（无资产 / 空数量 / 超余额）在 Domain：不通过就取消请求，零网络调用。
    // selKey 必须与下拉选中项一致：缺省时 Domain 会回落到 entries[0]，导致选中 USDC 却按第一项
    // （如 NEAR）的余额判闸门 → 静默跳过、按钮永久停在「等待跨链报价」。
    const selKey = (sel && sel.value) || st.perp.fundingOriginAssetId || '';
    const req = h.perpDomainFn('resolvePerpOneClickQuoteRequest')?.({
      entries: pickPerpOneClickEntry(st, selKey).entries,
      selKey,
      amount: h.$('perp-oc-amount')?.value
    }) || { status: 'skip' };
    if (req.status !== 'ready') {
      scheduler.cancel();
      st.perp.fundingQuoting = false;
      renderPerpFundingSheet();
      return;
    }
    st.perp.fundingQuoting = true;
    renderPerpFundingSheet();
    scheduler.schedule({ entry: req.entry, amount: req.amount });
  }

  // 预览 → 生物识别/系统锁屏 → 步骤条（三个资金流程共用；重入锁由表面层入口持有）。
  async function beginPerpFundingFlow(wallet, preview, authLabel, stepperTitle, steps) {
    if (typeof h.openTxPreviewModalAsync === 'function' && !(await h.openTxPreviewModalAsync(preview))) return { ok: false, stepper: null };
    if (!(await h.verifySecurityAuthAsync(wallet, authLabel))) {
      if (typeof h.closeTxFlowModal === 'function') h.closeTxFlowModal();
      return { ok: false, stepper: null };
    }
    const stepper = typeof h.createTxStepperController === 'function' ? h.createTxStepperController(stepperTitle, steps) : null;
    if (stepper) stepper.setStep(0, 'active');
    return { ok: true, stepper };
  }

  /** 执行编排的端口集合：链适配器 / 记账 / 刷新 / 文案 / 预览鉴权全部注入 Domain。 */
  function perpFundingFlowCtx(extra = {}) {
    const st = h.getState();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    return Object.assign({
      state: st,
      hl: h.getHyperliquid(),
      chains: h.getContracts(),
      intents: h.getIntents(),
      wallet,
      tr: h.t,
      formatError: h.peer('formatPerpError'),
      formatBal: h.formatBal,
      toast: h.showToast,
      shortenAddr: h.shortenAddr,
      isNativeAsset: h.isNativeSendAsset,
      chainName: (bc) => h.getTxFlowChainName(bc),
      formatTxNum: (v, d) => h.formatTxFlowNum(v, d),
      beginFlow: (preview, authLabel, stepperTitle, steps) => beginPerpFundingFlow(wallet, preview, authLabel, stepperTitle, steps),
      ensureEthersLoaded: h.ensureEthersLoaded,
      optimisticSpend: h.applyOptimisticChainSpend,
      recordActivity: h.recordWalletActivity,
      resetForm: () => h.resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']),
      closeSheets: () => h.closeAllSheets(),
      refreshBalances: () => h.refreshAllBalancesAsync(false),
      refresh: () => h.peer('refreshPerpDataAsync')?.(false)
    }, extra);
  }

  // 重入锁（_perpFundingBusy）由表面层入口持有：这里只跑流程并回传结果供表面层决定是否开到账轮询。
  async function executePerpOneClickDepositUI() {
    const st = h.getState();
    if (!h.getHyperliquid() || !h.getContracts() || !st.getActiveWallet()) return undefined;
    applyPerpFundingView({ buttons: { oc: { text: L('充值提交中...', 'Depositing...'), disabled: true } } });
    try {
      const run = h.perpDomainFn('runPerpOneClickDepositFlow');
      if (!run) return undefined;
      const { entry } = pickPerpOneClickEntry(st, h.$('perp-oc-origin-select')?.value || st.perp.fundingOriginAssetId || '');
      return await run(perpFundingFlowCtx({ entry, amountInput: h.$('perp-oc-amount')?.value }));
    } finally {
      evaluatePerpOneClickUI();
    }
  }

  async function executePerpArbBridgeDepositUI() {
    const st = h.getState();
    if (!h.getHyperliquid() || !st.getActiveWallet()) return undefined;
    applyPerpFundingView({ buttons: { arb: { text: L('提交充值中...', 'Depositing...'), disabled: true } } });
    try {
      const run = h.perpDomainFn('runPerpArbBridgeDepositFlow');
      if (!run) return undefined;
      await run(perpFundingFlowCtx({ amountInput: h.$('perp-arb-amount')?.value, readBalances: () => perpArbBalances(st) }));
    } finally {
      evaluatePerpArbDepositUI();
    }
  }

  async function executePerpWithdrawUI() {
    const st = h.getState();
    if (!h.getHyperliquid() || !st.getActiveWallet()) return undefined;
    applyPerpFundingView({ buttons: { wd: { text: L('提现提交中...', 'Withdrawing...'), disabled: true } } });
    try {
      const run = h.perpDomainFn('runPerpWithdrawFlow');
      if (run) await run(perpFundingFlowCtx({ amountInput: h.$('perp-withdraw-amount')?.value }));
    } finally {
      evaluatePerpWithdrawUI();
    }
  }

  return {
    applyPerpFundingView,
    pickPerpOneClickEntry,
    evaluatePerpOneClickState,
    evaluatePerpArbDepositState,
    evaluatePerpWithdrawState,
    perpArbBalances,
    evaluatePerpOneClickUI,
    evaluatePerpArbDepositUI,
    evaluatePerpWithdrawUI,
    setPerpOneClickMax,
    setPerpArbMax,
    setPerpWithdrawMax,
    jumpFromPerpToSwap,
    renderPerpFundingSheet,
    resetPerpFundingQuoteState,
    openPerpFundingSheet,
    setPerpFundingTab,
    perpQuoteScheduler,
    schedulePerpOneClickQuote,
    beginPerpFundingFlow,
    perpFundingFlowCtx,
    executePerpOneClickDepositUI,
    executePerpArbBridgeDepositUI,
    executePerpWithdrawUI
  };
}
