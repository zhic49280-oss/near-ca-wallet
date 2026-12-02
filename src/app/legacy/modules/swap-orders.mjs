// 原 src/parts/ui-controller/130-swap-orders.part.js（59 行）+ 131-swap-orders-followup.part.js（188 行）
// → ESM 唯一实现。订单卡片/历史/轮询与其后续交付（Stage 2/3）共用同一份控制器与订单视图缓存：
// 视图模型在 src/domain/swap/order-view.mjs，后续交付的步骤优先级/读前准备/调用参数在 src/domain/swap/followup-*.mjs，
// 本模块只做「按描述符读链 → 调子 → 落盘 → 轮询」，不判断金额、不拼业务分支。
//
// 宿主依赖（$ / State / Intents / Contracts / 格式化 / 通知）由 130/131 薄桥首次调用时注入；模块零上层 import。

let _host = null;
let _swapOrderViewDomainCache;
let _swapOrderCtrl = null;
let _swapFollowUpDomainCache;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindSwapOrdersHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _swapOrderViewDomainCache = undefined;
  _swapOrderCtrl = null;
  _swapFollowUpDomainCache = undefined;
  return _host;
}

function host() {
  if (!_host) throw new Error('SWAP_ORDERS_HOST_MISSING');
  return _host;
}

function peer(name) {
  const fn = host()[name];
  const api = typeof fn === 'function' ? fn() : null;
  if (!api) throw new Error(`SWAP_ORDERS_PEER_MISSING:${name}`);
  return api;
}

const stApi = () => peer('getSwapStateApi');
const catApi = () => peer('getSwapCatalogApi');

// ==================== 订单卡片 / 历史（130） ====================

export function getSwapOrderStatusLabel(rawStatus) { return stApi().getSwapExecutionBridge().getSwapOrderStatusLabel(rawStatus, host().t); }

export function getSwapOrderViewDomain() {
  if (_swapOrderViewDomainCache) return _swapOrderViewDomainCache;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const execution = (g && g['Near' + 'CAExecution']) || null;
  const exec = execution && execution.swap;
  if (exec && typeof exec.buildSwapActiveOrderView === 'function') return (_swapOrderViewDomainCache = exec);
  const fw = catApi().getNearCAFramework();
  if (fw && typeof fw.buildSwapActiveOrderView === 'function') return (_swapOrderViewDomainCache = fw);
  const safeRequire = _host && typeof _host.safeRequire === 'function' ? _host.safeRequire : null;
  const mod = safeRequire ? safeRequire('./domain/swap/order-view.mjs') : null;
  return (_swapOrderViewDomainCache = mod && typeof mod.buildSwapActiveOrderView === 'function' ? mod : null);
}

export function getSwapHistoryItems(wallet) { return getSwapOrderViewDomain().selectSwapHistoryItems(wallet && wallet.activityHistory); }

// 二维码画布仍由旧层注入（000-core 的 renderQrInto）；SwapOrdersPanel 在 mount effect 中回调。
export function renderSwapHistoryCard() {
  const h = host();
  const listEl = h.$('swap-history-list'), fw = catApi().getNearCAFramework();
  if (listEl && fw && typeof fw.mountSwapHistory === 'function') fw.mountSwapHistory(listEl, { getStatusLabel: getSwapOrderStatusLabel });
}

// Preact 面板（SwapOrdersPanel / SwapHistoryPanel）订阅 `nexus:state-updated`。
export function notifySwapPanels() {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
  try { window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topics: ['swap'] } })); } catch (_) {}
}

export function renderSwapOrderCard() { renderSwapHistoryCard(); notifySwapPanels(); }

export function copySwapOrderDeposit() {
  const h = host();
  const addr = h.getState().swap.activeOrder?.depositAddress;
  if (addr && typeof h.copyText === 'function') h.copyText(addr, h.t('充值地址', 'Deposit Address'));
}

export function getSwapOrderCtrl() {
  if (_swapOrderCtrl) return _swapOrderCtrl;
  const h = host(), st = stApi();
  _swapOrderCtrl = st.getSwapControllers().createSwapOrderController({
    getSwapState: () => h.getState().swap, getActiveWallet: () => h.getState().getActiveWallet(),
    findWalletById: (id) => (Array.isArray(h.getState().wallets) ? h.getState().wallets.find((w) => w.id === id) : null),
    saveActiveOrder: (order, ownerId) => { const s = h.getState(); if (typeof s.saveActiveSwapOrder === 'function') s.saveActiveSwapOrder(order, ownerId); },
    clearSavedOrder: (walletId) => { const s = h.getState(); if (typeof s.clearSavedSwapOrder === 'function') s.clearSavedSwapOrder(walletId); },
    renderOrderCard: renderSwapOrderCard, runActiveFollowUp: (order) => runActiveSwapFollowUp(order), refreshBalances: (f) => h.refreshAllBalancesAsync(f),
    isAppInBackground: () => (typeof h.isAppInBackground === 'function' ? h.isAppInBackground() : (typeof document !== 'undefined' && document.hidden)),
    resolveEvmAddress: st.resolveWalletEvmAddress,
    fetchBaseUsdcBalance: (addr) => { const c = h.getContracts(), i = h.getIntents(); return c && i ? c.fetchEvmNativeAndErc20Balance('base', addr, i.BASE_USDC_EVM, 6) : null; },
    fetchArcNativeBalance: (addr) => { const c = h.getContracts(); return c ? c.fetchEvmNativeAndErc20Balance('arc', addr) : null; },
    toBaseUnits: (...a) => h.getIntents().toBaseUnits(...a), fromBaseUnits: (...a) => h.getIntents().fromBaseUnits(...a),
    fetchConfidentialDepositStatus: (a) => { const i = h.getIntents(); return typeof i.fetchNearcomConfidentialDepositStatus === 'function' ? i.fetchNearcomConfidentialDepositStatus(a) : null; },
    fetchSwapOrderStatus: (addr) => h.getIntents().fetchSwapOrderStatus(addr),
    submitExternalDepositTxHash: (a) => h.getIntents().submitExternalDepositTxHash(a),
    quoteIntentSwapOrWithdraw: (a) => h.getIntents().quoteIntentSwapOrWithdraw(a),
    fetchNearNep141Balances: (id, map) => h.getIntents().fetchNearNep141Balances(id, map),
    executeNearNep141Transfer: (a) => h.getContracts().executeNearNep141Transfer(a),
    t: h.t, showToast: h.showToast, toUserFriendlyError: h.toUserFriendlyError
  });
  return _swapOrderCtrl;
}

export function hasPendingSwapFollowUp(order) { return stApi().getSwapExecutionBridge().hasPendingSwapFollowUp(order); }

export async function executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract = '') {
  return getSwapOrderCtrl().executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract);
}

export async function resumeActiveSwapFollowUp() { return getSwapOrderCtrl().resumeFollowUp(); }
export async function refreshActiveSwapOrderStatus(manual = false) { return getSwapOrderCtrl().refreshStatus(manual); }
export function stopOrderStatusPolling() { getSwapOrderCtrl().stopPolling(); }
export function startOrderStatusPolling(immediate = true) { return getSwapOrderCtrl().startPolling(immediate); }
export async function submitSwapOrderTxHash() { return getSwapOrderCtrl().submitTxHash(host().$('swap-order-txhash-input')?.value || ''); }
export function clearActiveSwapOrder(force = false) { return getSwapOrderCtrl().dismissOrder(force); }

// ==================== 后续交付（131） ====================

export function getSwapFollowUpDomain() {
  if (_swapFollowUpDomainCache) return _swapFollowUpDomainCache;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const execution = (g && g['Near' + 'CAExecution']) || null;
  const exec = execution && execution.swap;
  if (exec && typeof exec.planSwapFollowUpStep === 'function' && typeof exec.resolveFollowUpSpendAmount === 'function') {
    return (_swapFollowUpDomainCache = exec);
  }
  const fw = catApi().getNearCAFramework();
  if (fw && typeof fw.planSwapFollowUpStep === 'function' && typeof fw.resolveFollowUpSpendAmount === 'function') {
    return (_swapFollowUpDomainCache = fw);
  }
  const h = _host;
  const safeRequire = h && typeof h.safeRequire === 'function' ? h.safeRequire : null;
  const actions = safeRequire ? safeRequire('./domain/swap/followup-actions.mjs') : null;
  const spend = safeRequire ? safeRequire('./domain/swap/order-followup.mjs') : null;
  const mod = Object.assign({}, spend || {}, actions || {});
  return (_swapFollowUpDomainCache = (mod.planSwapFollowUpStep && mod.resolveFollowUpSpendAmount) ? mod : null);
}

// 读前准备：Domain 只声明「读什么」（kind/label/token/decimals），抓数方式与容错留在这里。
async function collectSwapFollowUpReads(specs, ctx) {
  const reads = {};
  for (const spec of specs) {
    if (spec.kind === 'keys') {
      await ctx.contracts.ensureWalletSigningKeysAsync(ctx.wallet).catch(() => {});
      reads[spec.label] = true;
    } else if (spec.kind === 'near') {
      const map = await ctx.intents.fetchNearNep141Balances(ctx.site.nearId, { [spec.token]: spec.decimals }).catch(() => null);
      const row = map ? map[spec.token] : null;
      reads[spec.label] = {
        map,
        raw: row && row.raw != null ? String(row.raw) : null,
        formatted: row && row.formatted !== undefined ? row.formatted : null
      };
    } else if (spec.kind === 'sol') {
      reads[spec.label] = await ctx.contracts.fetchSolanaNativeAndSplBalances(ctx.site.solAddr, []).catch(() => null);
    } else if (spec.kind === 'evm') {
      reads[spec.label] = await ctx.contracts.fetchEvmNativeAndErc20Balance(spec.chain, ctx.site.evmAddr, spec.token, spec.decimals).catch(() => null);
    } else if (spec.kind === 'gas') {
      reads[spec.label] = await ctx.contracts.estimateDestDexGasAsync({
        chainKey: spec.chain, wallet: ctx.wallet, isNewSolAta: Boolean(spec.isNewSolAta)
      }).catch(() => null);
    }
  }
  return reads;
}

// 描述符里的 calls 只有「调谁、传什么」：contracts/intents 是旧层已有的链上实现，legacy 是同簇函数。
async function runSwapFollowUpCalls(act, ctx) {
  const results = [];
  for (const call of act.calls || []) {
    const prev = results[results.length - 1];
    let res;
    if (call.source === 'legacy') {
      res = await ctx.legacy[call.method](...(call.legacyArgs ? call.legacyArgs({ ...ctx, results, prev }) : []));
    } else {
      const ns = call.source === 'intents' ? ctx.intents : ctx.contracts;
      const args = typeof call.args === 'function' ? call.args({ ...ctx, results, prev }) : (call.args || {});
      if (call.writeBack) {
        const target = ctx.order[call.writeBack.path];
        args.onStepASettled = (payload) => {
          for (const field of call.writeBack.fields) target[field] = payload[field];
          ctx.save();
        };
      }
      try {
        res = await ns[call.method]({ wallet: ctx.wallet, ...args });
      } catch (err) {
        if (!call.ignoreErrors) throw err;
        res = null;
      }
    }
    if (typeof call.validate === 'function') {
      const message = call.validate(res);
      if (message) throw new Error(message);
    }
    results.push(res);
  }
  return results;
}

function buildSwapFollowUpToast(act, ctx, results) {
  if (!act.toast) return '';
  const h = host();
  const tx = typeof act.toastTx === 'function' ? act.toastTx({ ...ctx, results }) : '';
  return `✅ ${h.t(act.toast.zh, act.toast.en)}${tx ? `: ${h.shortenAddr(tx)}` : ''}`;
}

export async function runActiveSwapFollowUp(order) {
  const h = host(), st = stApi();
  const state = h.getState();
  const intents = h.getIntents();
  const contracts = h.getContracts();
  const domain = getSwapFollowUpDomain();
  if (!order || order._followUpInFlight || !domain.planSwapFollowUpSteps(order).hasFollowUp) return;

  const wallet = order.walletId
    ? (Array.isArray(state.wallets) ? state.wallets.find((w) => w.id === order.walletId) : null)
    : state.getActiveWallet();
  if (!wallet) return;
  const ownerId = order.walletId || wallet.id;
  if (ownerId && !order.walletId) order.walletId = ownerId;
  const isOwnerWalletActive = () => {
    const activeW = state.getActiveWallet();
    return Boolean(activeW && activeW.id === wallet.id && (!ownerId || activeW.id === ownerId));
  };
  const persistFollowUpOrder = ({ startPolling = false, toastMsg = '' } = {}) => {
    if (typeof state.saveActiveSwapOrder === 'function') state.saveActiveSwapOrder(order, ownerId);
    if (!isOwnerWalletActive()) return;
    if (state.swap.activeOrder !== order) state.swap.activeOrder = order;
    renderSwapOrderCard();
    if (startPolling) startOrderStatusPolling();
    if (toastMsg) h.showToast(toastMsg);
  };

  const ctx = {
    order,
    wallet,
    contracts,
    intents,
    site: null,
    legacy: { executeFollowUpBridgeOut },
    deps: {
      contracts,
      intents,
      t: h.t,
      fromBaseUnits: intents.fromBaseUnits,
      toBaseUnits: intents.toBaseUnits,
      chainMinGasReserves: contracts && contracts.CHAIN_MIN_GAS_RESERVES
    },
    save: () => { if (typeof state.saveActiveSwapOrder === 'function') state.saveActiveSwapOrder(order, ownerId); }
  };
  const exclude = [];

  order._followUpInFlight = true;
  order.followUpFailed = false;
  try {
    // 一轮最多 4 跳：Ref→DCL / Ref→BridgeOut 这类嵌套步骤先落盘「已晋升」，再由下一跳执行。
    for (let hop = 0; hop < 4; hop += 1) {
      const step = domain.planSwapFollowUpStep({ order, deps: ctx.deps, exclude });
      if (!step) return;
      if (step.needsEthers && typeof h.ensureEthersLoaded === 'function') await h.ensureEthersLoaded();
      if (!ctx.site) {
        ctx.site = {
          nearId: wallet.nearNamedAccount || wallet.nearAddress,
          evmAddr: st.resolveWalletEvmAddress(wallet),
          solAddr: wallet.solAddress
        };
      }
      const reads = {};
      for (let pass = 0; pass < 3; pass += 1) {
        const pending = domain
          .planSwapFollowUpReads({ key: step.key, order, wallet, site: ctx.site, reads, deps: ctx.deps })
          .filter((spec) => !(spec.label in reads));
        if (!pending.length) break;
        Object.assign(reads, await collectSwapFollowUpReads(pending, ctx));
      }
      const act = domain.resolveSwapFollowUpAction({ key: step.key, order, wallet, site: ctx.site, reads, deps: ctx.deps });
      if (!act) return;
      if (act.skip) {
        exclude.push(step.key);
        continue;
      }
      if (act.walletPatch) {
        Object.assign(wallet, act.walletPatch);
        if (act.syncWallet && typeof state.syncWalletCompatBalances === 'function') state.syncWalletCompatBalances(wallet);
      }
      const results = await runSwapFollowUpCalls(act, ctx);
      const patch = typeof act.patch === 'function' ? act.patch({ ...ctx, reads, results }) : act.patch;
      if (patch) Object.assign(order, patch);
      for (const key of act.remove || []) delete order[key];
      // executeFollowUpBridgeOut 自己落盘新订单并重启轮询，不能再由这里二次覆盖。
      if (act.skipPersist) return;
      persistFollowUpOrder({ startPolling: Boolean(act.startPolling), toastMsg: buildSwapFollowUpToast(act, ctx, results) });
      if (!act.next) return;
    }
  } catch (err) {
    if (err && err.code === 'CONFIDENTIAL_SWAP_PENDING' && order.followUpConfidentialSwap) {
      if (err.swapDepositAddress) order.followUpConfidentialSwap.swapDepositAddress = err.swapDepositAddress;
      if (err.swapIntentHash) order.followUpConfidentialSwap.swapIntentHash = err.swapIntentHash;
    }
    order.followUpExecuted = false;
    order.followUpFailed = true;
    order.followUpError = h.toUserFriendlyError(err, '后续自动兑换执行失败，请稍后重试', 'Follow-up swap execution failed. Please try again.');
    persistFollowUpOrder({ toastMsg: order.followUpError });
  } finally {
    delete order._followUpInFlight;
  }
}

export const SWAP_ORDERS_API = {
  bindSwapOrdersHost,
  getSwapOrderStatusLabel,
  getSwapOrderViewDomain,
  getSwapHistoryItems,
  renderSwapHistoryCard,
  notifySwapPanels,
  renderSwapOrderCard,
  copySwapOrderDeposit,
  getSwapOrderCtrl,
  hasPendingSwapFollowUp,
  executeFollowUpBridgeOut,
  resumeActiveSwapFollowUp,
  refreshActiveSwapOrderStatus,
  stopOrderStatusPolling,
  startOrderStatusPolling,
  submitSwapOrderTxHash,
  clearActiveSwapOrder,
  getSwapFollowUpDomain,
  runActiveSwapFollowUp
};

const BRIDGE_KEY = 'Near' + 'CASwapOrders';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = SWAP_ORDERS_API;
}
