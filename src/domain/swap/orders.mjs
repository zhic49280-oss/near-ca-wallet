// Domain 层 · Swap 多段订单（Stage 2/3）后续交付执行引擎（迁自 legacy/modules/swap-orders.mjs）。
//
// 职责边界：
// - 判断「该做什么、金额多少、到账没到账」全部在 followup-*.mjs / order-followup.mjs（纯函数）；
// - 本模块只按描述符执行「读链 → 调子 → 落盘 → 重启轮询」，链上命名空间、状态写入、面板刷新、
//   Toast 与定时器一律由调用方端口注入（与 order-controller.mjs 同一约定），因此零 DOM、零全局。
// - 订单轮询/状态机在 ./order-controller.mjs；视图模型在 ./order-view.mjs。
import * as followupActions from './followup-actions.mjs';
import * as orderFollowup from './order-followup.mjs';

/** 后续交付 Domain 命名空间（步骤优先级 / 读前声明 / 动作描述符 / 取额规则）。 */
export const SWAP_FOLLOWUP_DOMAIN = Object.freeze(Object.assign({}, orderFollowup, followupActions));

/** 一轮最多 4 跳：Ref→DCL / Ref→BridgeOut 这类嵌套步骤先落盘「已晋升」，再由下一跳执行。 */
export const SWAP_FOLLOWUP_MAX_HOPS = 4;
/** 读前准备最多 3 遍：第二遍拿到的 reads 会让 Domain 追加条件读（实时 Gas / ATA）。 */
export const SWAP_FOLLOWUP_MAX_READ_PASSES = 3;

/**
 * 创建后续交付执行器。
 *
 * @param {object} deps 端口集合：
 *   getState / getContracts / getIntents（链与状态）、t / shortenAddr / showToast / toUserFriendlyError（文案）、
 *   ensureEthersLoaded、renderOrderCard、startOrderStatusPolling、resolveWalletEvmAddress、
 *   executeFollowUpBridgeOut（二段跨链，走订单控制器同一实现）、domain（可选，测试注入）
 */
export function createSwapFollowUpRunner(deps = {}) {
  const _deps = deps && typeof deps === 'object' ? deps : null;

  function host() {
    if (!_deps) throw new Error('SWAP_ORDERS_HOST_MISSING');
    return _deps;
  }

  function getDomain() {
    const custom = _deps && _deps.domain;
    return custom && typeof custom === 'object' ? custom : SWAP_FOLLOWUP_DOMAIN;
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

  // 描述符里的 calls 只有「调谁、传什么」：contracts/intents 是链上实现，legacy 是同簇回调。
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

  /**
   * 执行当前订单的下一步后续交付（可多跳直到没有下一步）。
   * 失败即落 `followUpFailed` + 用户可读原因，并把后续步骤留给「继续」按钮重试（fail-closed）。
   */
  async function runActiveSwapFollowUp(order) {
    const h = host();
    const domain = getDomain();
    const state = h.getState();
    const intents = h.getIntents();
    const contracts = h.getContracts();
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
      if (typeof h.renderOrderCard === 'function') h.renderOrderCard();
      if (startPolling && typeof h.startOrderStatusPolling === 'function') h.startOrderStatusPolling();
      if (toastMsg && typeof h.showToast === 'function') h.showToast(toastMsg);
    };

    const ctx = {
      order,
      wallet,
      contracts,
      intents,
      site: null,
      legacy: {
        executeFollowUpBridgeOut: (...args) => (
          typeof h.executeFollowUpBridgeOut === 'function' ? h.executeFollowUpBridgeOut(...args) : undefined
        )
      },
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
      for (let hop = 0; hop < SWAP_FOLLOWUP_MAX_HOPS; hop += 1) {
        const step = domain.planSwapFollowUpStep({ order, deps: ctx.deps, exclude });
        if (!step) return;
        if (step.needsEthers && typeof h.ensureEthersLoaded === 'function') await h.ensureEthersLoaded();
        if (!ctx.site) {
          ctx.site = {
            nearId: wallet.nearNamedAccount || wallet.nearAddress,
            evmAddr: typeof h.resolveWalletEvmAddress === 'function' ? h.resolveWalletEvmAddress(wallet) : '',
            solAddr: wallet.solAddress
          };
        }
        const reads = {};
        for (let pass = 0; pass < SWAP_FOLLOWUP_MAX_READ_PASSES; pass += 1) {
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
      order.followUpError = typeof h.toUserFriendlyError === 'function'
        ? h.toUserFriendlyError(err, '后续自动兑换执行失败，请稍后重试', 'Follow-up swap execution failed. Please try again.')
        : String(err && err.message ? err.message : err);
      persistFollowUpOrder({ toastMsg: order.followUpError });
    } finally {
      delete order._followUpInFlight;
    }
  }

  return {
    runActiveSwapFollowUp,
    getSwapFollowUpDomain: getDomain,
    collectSwapFollowUpReads,
    runSwapFollowUpCalls,
    buildSwapFollowUpToast
  };
}
