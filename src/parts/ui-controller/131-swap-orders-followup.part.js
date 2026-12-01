  // 后续交付（Stage 2/3）的步骤优先级、读前准备、取额/Gas 预留、调用参数、订单补丁与中英文案
  // 全部在 Domain 的动作描述符表（src/domain/swap/followup-*.mjs）；
  // 这里只做「按描述符读链 → 调子 → 落盘 → 轮询」，不判断金额、不拼业务分支。
  let _swapFollowUpDomainCache;
  function getSwapFollowUpDomain() {
    if (_swapFollowUpDomainCache) return _swapFollowUpDomainCache;
    const exec = typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.swap;
    if (exec && typeof exec.planSwapFollowUpStep === 'function' && typeof exec.resolveFollowUpSpendAmount === 'function') {
      return (_swapFollowUpDomainCache = exec);
    }
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.planSwapFollowUpStep === 'function' && typeof fw.resolveFollowUpSpendAmount === 'function') {
      return (_swapFollowUpDomainCache = fw);
    }
    const actions = safeRequire('./domain/swap/followup-actions.mjs');
    const spend = safeRequire('./domain/swap/order-followup.mjs');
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

  // 描述符里的 calls 只有「调谁、传什么」：contracts/intents 是旧层已有的链上实现，legacy 是同片函数。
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
    const tx = typeof act.toastTx === 'function' ? act.toastTx({ ...ctx, results }) : '';
    return `✅ ${t(act.toast.zh, act.toast.en)}${tx ? `: ${shortenAddr(tx)}` : ''}`;
  }

  async function runActiveSwapFollowUp(order) {
    const st = getState();
    const intents = getIntents();
    const contracts = getContracts();
    const domain = getSwapFollowUpDomain();
    if (!order || order._followUpInFlight || !domain.planSwapFollowUpSteps(order).hasFollowUp) return;

    const wallet = order.walletId
      ? (Array.isArray(st.wallets) ? st.wallets.find((w) => w.id === order.walletId) : null)
      : st.getActiveWallet();
    if (!wallet) return;
    const ownerId = order.walletId || wallet.id;
    if (ownerId && !order.walletId) order.walletId = ownerId;
    const isOwnerWalletActive = () => {
      const activeW = st.getActiveWallet();
      return Boolean(activeW && activeW.id === wallet.id && (!ownerId || activeW.id === ownerId));
    };
    const persistFollowUpOrder = ({ startPolling = false, toastMsg = '' } = {}) => {
      if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(order, ownerId);
      if (!isOwnerWalletActive()) return;
      if (st.swap.activeOrder !== order) st.swap.activeOrder = order;
      renderSwapOrderCard();
      if (startPolling) startOrderStatusPolling();
      if (toastMsg) showToast(toastMsg);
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
        t,
        fromBaseUnits: intents.fromBaseUnits,
        toBaseUnits: intents.toBaseUnits,
        chainMinGasReserves: contracts && contracts.CHAIN_MIN_GAS_RESERVES
      },
      save: () => { if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(order, ownerId); }
    };
    const exclude = [];

    order._followUpInFlight = true;
    order.followUpFailed = false;
    try {
      // 一轮最多 4 跳：Ref→DCL / Ref→BridgeOut 这类嵌套步骤先落盘「已晋升」，再由下一跳执行。
      for (let hop = 0; hop < 4; hop += 1) {
        const step = domain.planSwapFollowUpStep({ order, deps: ctx.deps, exclude });
        if (!step) return;
        if (step.needsEthers) await ensureEthersLoaded();
        if (!ctx.site) {
          ctx.site = {
            nearId: wallet.nearNamedAccount || wallet.nearAddress,
            evmAddr: resolveWalletEvmAddress(wallet),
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
          if (act.syncWallet && typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(wallet);
        }
        const results = await runSwapFollowUpCalls(act, ctx);
        const patch = typeof act.patch === 'function' ? act.patch({ ...ctx, reads, results }) : act.patch;
        if (patch) Object.assign(order, patch);
        for (const key of act.remove || []) delete order[key];
        // 130 的 executeFollowUpBridgeOut 自己落盘新订单并重启轮询，不能再由这里二次覆盖。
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
      order.followUpError = toUserFriendlyError(err, '后续自动兑换执行失败，请稍后重试', 'Follow-up swap execution failed. Please try again.');
      persistFollowUpOrder({ toastMsg: order.followUpError });
    } finally {
      delete order._followUpInFlight;
    }
  }
