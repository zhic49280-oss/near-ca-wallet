// Domain 层 · Send 统一转账执行编排（纯状态推进 + 端口注入）。
// 依赖规则：不 import UI / Chains / Infra；签名、提交、网络、DOM、i18n 全部由 ports 注入。
//
// 顺序与迁移前的 `080-send.part.js#executeUnifiedSend` 逐步一致：
//   余额同步中拒绝 → 本地前置校验（零网络）→ 单飞/重复提交守卫 → 签名前实时 Gas 校准
//   → 跨链 dry 报价 → 确认弹窗 → 生物识别/系统锁屏 → 签名前二次 Gas 校准 → 真实报价
//   → 源链构建/签名/提交（Chains）→ 回执/活动记录/余额刷新。
// 任一步失败只回到 toast/步骤条，绝不落回"假执行"；成功/失败都必须经过 finally 释放守卫。

import { planSendSubmission } from './submission.mjs';
import { resolveSendAvailableBalance } from './availability.mjs';
import { resolveSendLiveGasForSign } from './gas-reconcile.mjs';
import { shouldDeferStaleNativeGasCheck, classifySendFailure } from './execute.mjs';
import {
  buildSendActivityItem,
  buildCrossChainSendActivityItem,
  buildCrossChainSendOrder,
  buildSendAuthReason
} from './activity.mjs';
import { resolveSendDecimals } from './send-asset.mjs';
import { resolveNativeFeeDeductPlan } from '../amounts/fee-plan.mjs';

export const SEND_FLOW_CODES = Object.freeze({
  WALLET_MISSING: 'SEND_WALLET_MISSING',
  ASSET_MISSING: 'SEND_ASSET_MISSING',
  BALANCE_SYNCING: 'SEND_BALANCE_SYNCING',
  PREVIEW_CANCELLED: 'SEND_PREVIEW_CANCELLED',
  AUTH_CANCELLED: 'SEND_AUTH_CANCELLED',
  ACTIVITY_UNAVAILABLE: 'SEND_ACTIVITY_DOMAIN_UNAVAILABLE'
});

/** 跨链发送后 body 需要写回 activeOrder 的状态键（Domain 只给数据，写状态由 ports 完成）。 */
export const SEND_CROSS_ORDER_STATUS = 'PENDING_DEPOSIT';

/**
 * 端口装配：把旧层注入的「原始能力」（Chain 客户端、UI 副作用、状态读写）整理成
 * runUnifiedSendFlow 需要的端口形状（Gas 子端口、文案适配、订单写回顺序都在这里定）。
 * 旧层因此只剩一个 flat deps 对象，不再自己拼 gasPorts / 顺序。
 */
export function buildSendFlowPorts({ wallet = null, asset = null, deps = {} } = {}) {
  const contracts = deps.contracts || null;
  const crypto = deps.crypto || null;
  const chain = String((asset && asset.blockchain) || '');
  const walletKey = (wallet && (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default')) || 'default';
  const fromBaseUnits = typeof deps.fromBaseUnits === 'function'
    ? deps.fromBaseUnits
    : (contracts && typeof contracts.fromBaseUnits === 'function'
      ? (raw, dec) => contracts.fromBaseUnits(raw, dec)
      : null);
  const resolveFeePlan = (args) => resolveNativeFeeDeductPlan({
    wallet,
    chain,
    amount: args.amount,
    avail: args.avail,
    isNative: true,
    gasBuffer: args.gasBuffer,
    decimals: resolveSendDecimals(asset, 6),
    rawBaseUnits: args.rawBaseUnits,
    exactFeeBaseUnits: args.exactFeeBaseUnits
  });
  return {
    t: deps.t,
    toast: deps.toast,
    describeError: deps.describeError,
    friendlyError: deps.friendlyError,
    shortenAddress: deps.shortenAddress,
    formatAmount: deps.formatAmount,
    detectNetwork: crypto && typeof crypto.detectAddressNetwork === 'function' ? (address) => crypto.detectAddressNetwork(address) : null,
    validateAddress: deps.validateAddress || null,
    resolveDestAsset: deps.resolveDestAsset || null,
    hasPendingFollowUp: deps.hasPendingFollowUp || null,
    nativeGasReserve: (gasChain) => (contracts && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(gasChain) : 0),
    resolveWalletChainBalance: (target, chainKey) => (contracts && typeof contracts.resolveWalletChainBalance === 'function'
      ? contracts.resolveWalletChainBalance(target, chainKey)
      : Number((target.nativeBalances && target.nativeBalances[chainKey]) ?? 0)),
    fromBaseUnits,
    resolveGasPlan: deps.resolveGasPlan,
    gasPorts: {
      walletKey,
      fromBaseUnits,
      readLiveGasCache: deps.readLiveGasCache,
      prefetchLiveGas: deps.prefetchLiveGas,
      resolveGasPlan: deps.resolveGasPlan,
      resolveFeePlan
    },
    applyTrimmedAmount: deps.applyAmount || null,
    refreshAmountHint: deps.refreshAmountHint || null,
    quoteCrossChain: deps.quoteCrossChain || null,
    resolveQuoteOutHuman: deps.resolveQuoteOutHuman || null,
    buildPreviewPlan: deps.buildPreviewPlan || null,
    confirmPreview: deps.confirmPreview || null,
    authorize: deps.authorize || null,
    closeTxFlow: deps.closeTxFlow || null,
    startStepper: deps.startStepper || null,
    ensureEthers: deps.ensureEthers || null,
    ensureSigningKeys: deps.ensureSigningKeys || null,
    dispatch: deps.dispatch || null,
    applyOptimisticSpend: deps.applyOptimisticSpend || null,
    recordActivity: deps.recordActivity || null,
    submitDepositHash: deps.submitDepositHash || null,
    applyCrossChainOrder: deps.applyOrder || null,
    showReceipt: deps.showReceipt || null,
    resetForm: deps.resetForm || null,
    refreshBalances: deps.refreshBalances || null,
    setBusy: deps.setBusy || null,
    guard: deps.guard || null
  };
}

function toText(value) {
  return String(value === undefined || value === null ? '' : value);
}

/**
 * 统一转账执行。
 *
 * input（UI 在点击瞬间采集的快照，全部来自状态/视图模型，不读 DOM）：
 * - wallet / asset / recipientText / amountText / avail / isMaxSweep / liveGasCache
 * - pendingOrder / walletId / evmChainKeys / targetEvmChain / oneClickSupported
 *
 * ports（副作用与能力）：
 * - t, toast, describeError, friendlyError, shortenAddress, formatAmount
 * - detectNetwork, validateAddress, resolveDestAsset, hasPendingFollowUp
 * - nativeGasReserve, resolveWalletChainBalance
 * - resolveGasPlan, gasPorts{ walletKey, readLiveGasCache, prefetchLiveGas, resolveGasPlan, fromBaseUnits, resolveFeePlan }
 * - applyTrimmedAmount, refreshAmountHint
 * - quoteCrossChain, resolveQuoteOutHuman
 * - buildPreviewPlan, confirmPreview, authorize, closeTxFlow, startStepper
 * - ensureEthers, ensureSigningKeys, dispatch
 * - applyOptimisticSpend, recordActivity, submitDepositHash, applyCrossChainOrder
 * - showReceipt, resetForm, refreshBalances, setBusy, guard
 */
export async function runUnifiedSendFlow({ input = {}, ports = {} } = {}) {
  const t = typeof ports.t === 'function' ? ports.t : (zh) => zh;
  const shorten = typeof ports.shortenAddress === 'function' ? ports.shortenAddress : (value) => toText(value);
  const toast = (msg) => { if (msg && typeof ports.toast === 'function') ports.toast(msg); };
  const describe = (res) => (typeof ports.describeError === 'function' ? ports.describeError(res) || '' : '');
  const friendly = (err, zh, en) => (
    typeof ports.friendlyError === 'function'
      ? ports.friendlyError(err, zh, en)
      : toText((err && err.message) || zh)
  );
  const closeTxFlow = (onlyIfOpen = false) => {
    if (typeof ports.closeTxFlow === 'function') ports.closeTxFlow(Boolean(onlyIfOpen));
  };

  const wallet = input.wallet || null;
  const asset = input.asset || null;
  if (!wallet) return { ok: false, code: SEND_FLOW_CODES.WALLET_MISSING };
  if (!asset) return { ok: false, code: SEND_FLOW_CODES.ASSET_MISSING };

  let rawAmtStr = toText(input.amountText).trim();
  let amountNum = Number(rawAmtStr || 0);

  // 余额同步中绝不发请求；保持空/未同步语义。
  const avail = input.avail;
  if (avail === null || avail === undefined) {
    toast(t('余额同步中，请稍候重试', 'Balance syncing, please wait'));
    return { ok: false, code: SEND_FLOW_CODES.BALANCE_SYNCING };
  }

  const fromBaseUnits = typeof ports.fromBaseUnits === 'function' ? ports.fromBaseUnits : null;
  let gasPlan = typeof ports.resolveGasPlan === 'function' ? ports.resolveGasPlan() : null;
  const isNativeGas = Boolean(gasPlan && gasPlan.isNative);
  let gasBuf = isNativeGas ? gasPlan.gasBuffer : null;
  let gasMeta = (gasPlan && gasPlan.liveGas && gasPlan.liveGas.meta) || {};
  let effectiveAvail = resolveSendAvailableBalance({
    asset,
    avail,
    gasPlan: isNativeGas ? gasPlan : null,
    fromBaseUnits
  }).effectiveAvail;

  const chainKey = String(asset.blockchain || '').toLowerCase();
  const walletKey = wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default';
  const walletId = wallet.id || wallet.nearNamedAccount || '';
  const cacheKey = `${walletKey}:${chainKey}:transfer`;
  const isMaxSweep = Boolean(input.isMaxSweep);
  const liveGasCache = input.liveGasCache || null;
  const deferStaleGasCheck = shouldDeferStaleNativeGasCheck({ isNative: isNativeGas, isMaxSweep, liveGas: liveGasCache, cacheKey });

  // 收款地址（含多收款人去重）→ 金额精度 → 余额/Gas 预留 → 跨链能力，全部本地判定，零网络。
  const submission = planSendSubmission({
    asset,
    recipient: toText(input.recipientText),
    rawAmount: rawAmtStr,
    detectNetwork: ports.detectNetwork || null,
    validateAddress: ports.validateAddress || null,
    evmChainKeys: input.evmChainKeys || [],
    targetEvmChain: input.targetEvmChain || 'eth',
    balance: effectiveAvail,
    isNative: isNativeGas,
    gasBuffer: gasBuf,
    nativeGasReserve: !isNativeGas && typeof ports.nativeGasReserve === 'function' ? ports.nativeGasReserve(asset.blockchain) : 0,
    nativeBalance: !isNativeGas && typeof ports.resolveWalletChainBalance === 'function'
      ? ports.resolveWalletChainBalance(wallet, asset.blockchain)
      : null,
    deferStaleGasCheck,
    decimals: resolveSendDecimals(asset, 8),
    pendingOrder: input.pendingOrder || null,
    walletId,
    hasPendingFollowUp: ports.hasPendingFollowUp || null,
    oneClickSupported: Boolean(input.oneClickSupported),
    resolveDestAsset: ports.resolveDestAsset || null
  });
  if (!submission.ok) {
    if (submission.code === 'SEND_GAS_INSUFFICIENT' && typeof ports.refreshAmountHint === 'function') ports.refreshAmountHint();
    const msg = describe(submission);
    if (msg) toast(msg);
    return { ok: false, code: submission.code || '', params: submission.params || {} };
  }

  const recipient = submission.recipient;
  rawAmtStr = submission.amount.text;
  amountNum = submission.amount.value;
  const detectedNet = submission.network;
  const isSameChain = submission.route.isSameChain;
  const isEvmOrigin = submission.route.isEvmOrigin;
  const targetEvmChain = submission.route.targetChain;
  const destAsset = submission.destAsset;

  // 幂等/重复提交拦截：同一意图在途或刚成功过则直接拒绝（本地，零网络）。
  const guard = ports.guard || null;
  if (guard && typeof guard.begin === 'function') {
    const begin = guard.begin({ walletId, chain: chainKey, assetId: asset.assetId, recipient, amount: rawAmtStr });
    if (!begin.ok) {
      const blocked = describe(begin);
      if (blocked) toast(blocked);
      return { ok: false, code: begin.code || '' };
    }
  }

  let sendSucceeded = false;
  let stepper = null;
  if (typeof ports.setBusy === 'function') ports.setBusy(true);

  try {
    // 实时 Gas 自动微调：余额仍覆盖但预留变高时，把金额下调到「最大可花」并提示。
    const applyGas = (gas) => {
      if (!gas || !gas.trimmed || !gas.applyAmountStr) return;
      rawAmtStr = gas.amtStr;
      amountNum = gas.amt;
      if (typeof ports.applyTrimmedAmount === 'function') ports.applyTrimmedAmount(gas.applyAmountStr);
      toast(t(
        `Gas 略有上涨，已自动将发送数量微调为 ${gas.applyAmountStr} ${asset.symbol}`,
        `Gas increased slightly; auto-adjusted amount to ${gas.applyAmountStr} ${asset.symbol}`
      ));
    };
    const liveGasPorts = { ...(ports.gasPorts || {}), describeError: describe };
    const reconcileGas = (amountText) => resolveSendLiveGasForSign({
      asset,
      avail,
      rawAmtStr: String(amountText),
      isNative: true,
      isMaxSweep,
      gasPlan,
      liveDecimals: resolveSendDecimals(asset, 18),
      ports: liveGasPorts
    });

    if (isNativeGas) {
      const preGas = await reconcileGas(rawAmtStr);
      if (!preGas.ok) {
        if (preGas.code === 'SEND_GAS_INSUFFICIENT' && typeof ports.refreshAmountHint === 'function') ports.refreshAmountHint();
        throw new Error(preGas.error);
      }
      ({ gasPlan, gasBuf, gasMeta, effectiveAvail } = preGas.gas);
      applyGas(preGas.gas);
    }

    let exactAmt = rawAmtStr || amountNum;
    let preQuotedCross = null;

    if (!isSameChain) {
      if (typeof ports.ensureSigningKeys === 'function') await ports.ensureSigningKeys();
      const preQuote = typeof ports.quoteCrossChain === 'function'
        ? await ports.quoteCrossChain({ amountText: exactAmt, dry: true, destAsset, recipient })
        : null;
      if (!preQuote || !preQuote.plan) throw new Error(t('跨链金额无效，请重新输入', 'Invalid cross-chain amount'));
      preQuotedCross = preQuote.quote;
      if (!preQuotedCross || !preQuotedCross.ok) {
        throw new Error(friendly(preQuotedCross && preQuotedCross.error, '获取跨链转账路由失败，请重试', 'Failed to obtain cross-chain route'));
      }
    }

    const outHuman = preQuotedCross && typeof ports.resolveQuoteOutHuman === 'function'
      ? ports.resolveQuoteOutHuman(preQuotedCross, destAsset)
      : null;
    const authReason = buildSendAuthReason({
      isCrossChain: !isSameChain,
      amountText: exactAmt,
      asset,
      destAsset,
      outHuman,
      t,
      formatAmount: typeof ports.formatAmount === 'function' ? ports.formatAmount : undefined
    });

    const sendPlan = typeof ports.buildPreviewPlan === 'function'
      ? ports.buildPreviewPlan({
        asset,
        exactAmt,
        amountNum,
        recipient,
        isSameChain,
        detectedNet,
        targetEvmChain,
        preDestAsset: destAsset,
        preQuotedCross,
        gasPlan
      })
      : null;
    if (sendPlan && typeof ports.confirmPreview === 'function' && !(await ports.confirmPreview(sendPlan.previewConfig))) {
      return { ok: false, code: SEND_FLOW_CODES.PREVIEW_CANCELLED };
    }

    // 生物识别 / 系统锁屏确认（应用内 PIN 体系禁止，见 AGENTS.md §9）。
    if (typeof ports.authorize === 'function' && !(await ports.authorize(authReason))) {
      closeTxFlow();
      return { ok: false, code: SEND_FLOW_CODES.AUTH_CANCELLED };
    }

    if (isNativeGas) {
      const postGas = await reconcileGas(String(exactAmt));
      if (!postGas.ok) {
        closeTxFlow();
        throw new Error(postGas.error);
      }
      ({ gasPlan, gasBuf, gasMeta, effectiveAvail } = postGas.gas);
      if (postGas.gas.trimmed) {
        exactAmt = postGas.gas.amtStr;
        amountNum = postGas.gas.amt;
      }
      applyGas(postGas.gas);
    }

    stepper = sendPlan && typeof ports.startStepper === 'function'
      ? ports.startStepper(t('正在发送转账', 'Sending Transfer'), sendPlan.steps)
      : null;
    if (stepper) stepper.setStep(0, 'active');
    if (isEvmOrigin && typeof ports.ensureEthers === 'function') await ports.ensureEthers();
    if (typeof ports.ensureSigningKeys === 'function') await ports.ensureSigningKeys();

    if (!isSameChain) {
      const realQuote = typeof ports.quoteCrossChain === 'function'
        ? await ports.quoteCrossChain({ amountText: exactAmt, dry: false, destAsset, recipient })
        : null;
      if (!realQuote || !realQuote.plan) throw new Error(t('跨链金额无效，请重新输入', 'Invalid cross-chain amount'));
      preQuotedCross = realQuote.quote;
      if (!preQuotedCross || !preQuotedCross.ok || !preQuotedCross.depositAddress) {
        throw new Error(friendly(preQuotedCross && preQuotedCross.error, '获取跨链转账路由失败，请重试', 'Failed to obtain cross-chain route'));
      }
    }

    // 构建/签名/提交只经 Chains（旧层注入的 dispatch 端口），Domain 不碰私钥。
    const dispatchTo = async (toAddress) => (typeof ports.dispatch === 'function'
      ? ports.dispatch({ wallet, asset, isEvmOrigin, isNativeGas, toAddress, exactAmt, avail: effectiveAvail, gasBuf, gasMeta })
      : null);

    if (isSameChain) {
      const sent = await dispatchTo(recipient);
      if (!sent || !sent.txHash) throw new Error(t('暂不支持该代币的同链转账', 'Direct transfer is not supported for this token yet'));
      const activityItem = buildSendActivityItem({
        asset,
        recipient,
        txHash: sent.txHash,
        amount: amountNum,
        fee: sent.fee,
        netSent: sent.netSent,
        t,
        shortenAddress: shorten
      });
      if (!activityItem) throw new Error(SEND_FLOW_CODES.ACTIVITY_UNAVAILABLE);
      const isUtxo = asset.blockchain === 'prl' || asset.blockchain === 'btc';
      if (isUtxo && typeof ports.applyOptimisticSpend === 'function') {
        ports.applyOptimisticSpend(asset.blockchain, activityItem.amount, activityItem.fee || 0, sent.txHash);
      }
      if (typeof ports.recordActivity === 'function') ports.recordActivity(activityItem);
      const sentMsg = t('转账已发出', 'Transfer sent');
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: sent.txHash, chain: asset.blockchain });
        stepper.finish(true, { text: sentMsg, doneTitle: t('转账已发出', 'Transfer Sent') });
      }
      if (typeof ports.showReceipt === 'function') {
        ports.showReceipt({
          chain: asset.blockchain,
          symbol: asset.symbol,
          amount: activityItem.amount,
          recipient,
          txHash: sent.txHash,
          statusText: sentMsg,
          activityItem
        });
      }
      if (typeof ports.resetForm === 'function') ports.resetForm();
      sendSucceeded = true;
      toast(`✅ ${sentMsg}: ${shorten(sent.txHash)}`);
      if (typeof ports.refreshBalances === 'function') ports.refreshBalances();
      return { ok: true, code: '', kind: 'same_chain', txHash: sent.txHash, amount: activityItem.amount, activityItem };
    }

    // 跨链：源链转出到 1Click 充值地址 → 提交 txHash → 写 activeOrder → 等待目标链结算。
    const quote = preQuotedCross;
    const crossSent = await dispatchTo(quote.depositAddress);
    const depositTxHash = (crossSent && crossSent.txHash) || '';
    const depositFeeNum = (crossSent && crossSent.fee !== null && crossSent.fee !== undefined && Number.isFinite(Number(crossSent.fee)))
      ? Number(crossSent.fee)
      : null;
    if (depositTxHash && (asset.blockchain === 'prl' || asset.blockchain === 'btc') && typeof ports.applyOptimisticSpend === 'function') {
      ports.applyOptimisticSpend(asset.blockchain, amountNum, depositFeeNum || 0, depositTxHash);
    }
    if (!depositTxHash) {
      throw new Error(t(
        `暂不支持从 ${String(asset.blockchain || '').toUpperCase()} 发起跨链发送`,
        `Cross-chain send from ${String(asset.blockchain || '').toUpperCase()} is unavailable`
      ));
    }

    if (stepper) {
      stepper.setStep(0, 'done', { txHash: depositTxHash, chain: asset.blockchain });
      stepper.setStep(1, 'active');
    }
    const nearSenderAccount = wallet.nearNamedAccount || wallet.nearAddress;
    if (typeof ports.submitDepositHash === 'function') {
      await ports.submitDepositHash({ depositAddress: quote.depositAddress, txHash: depositTxHash, nearSenderAccount });
    }

    const order = buildCrossChainSendOrder({ wallet, asset, destAsset, quote, depositTxHash });
    if (order && typeof ports.applyCrossChainOrder === 'function') ports.applyCrossChainOrder(order);

    const crossActivityItem = buildCrossChainSendActivityItem({
      asset,
      recipient,
      txHash: depositTxHash,
      amount: amountNum,
      fee: depositFeeNum,
      t,
      shortenAddress: shorten
    });
    if (!crossActivityItem) throw new Error(SEND_FLOW_CODES.ACTIVITY_UNAVAILABLE);
    if (typeof ports.recordActivity === 'function') ports.recordActivity(crossActivityItem);

    const crossMsg = t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min');
    if (stepper) {
      stepper.setStep(1, 'active');
      stepper.finish(true, { text: crossMsg, inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
    }
    if (typeof ports.showReceipt === 'function') {
      ports.showReceipt({
        chain: asset.blockchain,
        symbol: asset.symbol,
        amount: amountNum,
        recipient,
        txHash: depositTxHash,
        statusText: crossMsg,
        activityItem: crossActivityItem
      });
    }
    if (typeof ports.resetForm === 'function') ports.resetForm();
    sendSucceeded = true;
    toast(`✅ ${crossMsg}: ${shorten(depositTxHash)}`);
    if (typeof ports.refreshBalances === 'function') ports.refreshBalances();
    return {
      ok: true,
      code: '',
      kind: 'cross_chain',
      txHash: depositTxHash,
      amount: amountNum,
      activityItem: crossActivityItem,
      order
    };
  } catch (err) {
    const errMsg = friendly(err, '转账失败，请重试', 'Transfer failed. Please try again.');
    const failure = classifySendFailure({ error: err });
    if (stepper) {
      stepper.setStep(0, 'error', { error: errMsg });
      stepper.finish(false, errMsg);
    } else if (failure.closeTxFlow) {
      closeTxFlow(true);
    }
    toast(errMsg);
    return { ok: false, code: toText(err && err.code), message: errMsg };
  } finally {
    if (guard && typeof guard.finish === 'function') guard.finish({ ok: sendSucceeded });
    if (typeof ports.setBusy === 'function') ports.setBusy(false);
  }
}
