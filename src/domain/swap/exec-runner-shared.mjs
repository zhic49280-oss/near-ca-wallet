// Domain 层 · Swap 执行路由共用收口与目标链 Follow-up 构建器（纯编排，无私钥/DOM/直接 RPC）。
import { buildSwapActivityRecord } from './execution.mjs';
import { buildSwapOrder, buildSwapFollowUpFailure, buildDestDexFollowUp } from './recovery.mjs';

const DEFAULT_T = (zh, en) => String(zh || en || '');
const DEFAULT_SHORTEN = (addr) => String(addr || '');

/** 跨链转出成功后的统一收口（推进 stepper / 落盘订单 / 记录流水 / 上报 hash / 轮询）。 */
export async function commitInTransitSwapOrder(ctx, ports, opts = {}) {
  const tr = ports.t || DEFAULT_T;
  const {
    depositAddress,
    memo = null,
    originTxHash,
    status = 'PENDING_DEPOSIT',
    followUp = null,
    stepIdx = 0,
    stepChain = ctx.fromToken.blockchain,
    activateNext = true,
    guardCanRun = false,
    orderFromSymbol = ctx.fromToken.symbol,
    orderToSymbol = ctx.toToken.symbol,
    activityToSymbol = ctx.toToken.symbol,
    activityChain = ctx.fromToken.blockchain,
    toastText = '',
    checkActiveWallet = false,
    saveWithWalletId = false
  } = opts;

  if (!guardCanRun || !ctx.execSeq || ctx.execSeq.canRun(stepIdx)) {
    ctx.advanceStep(stepIdx, 'done', { txHash: originTxHash, chain: stepChain });
  }
  if (activateNext && stepIdx + 1 < ctx.stepsCount) {
    ctx.advanceStep(stepIdx + 1, 'active');
  }
  ctx.stepper.finish(true, {
    text: tr('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'),
    inTransit: true,
    doneTitle: tr('已转出，等待到账', 'Sent · Waiting for Arrival')
  });

  const nowMs = typeof ports.now === 'function' ? ports.now() : Date.now();
  const order = buildSwapOrder({
    walletId: ctx.wallet.id,
    depositAddress,
    memo: memo || null,
    status,
    fromSymbol: orderFromSymbol,
    toSymbol: orderToSymbol,
    originTxHash,
    followUp: followUp || {},
    nowMs
  });

  if (!checkActiveWallet) ports.setActiveOrder(order);
  ports.saveActiveOrder(order, saveWithWalletId ? ctx.wallet.id : undefined);
  ports.recordActivity(buildSwapActivityRecord({
    fromSymbol: ctx.fromToken.symbol,
    toSymbol: activityToSymbol,
    chain: activityChain,
    amount: ctx.amt,
    txHash: originTxHash
  }));
  await ports.submitExternalDepositTxHash({
    depositAddress,
    txHash: originTxHash,
    nearSenderAccount: ctx.nearId
  }).catch(() => {});

  const msg = toastText || `✅ ${tr('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min')}`;
  if (!checkActiveWallet || ports.isCurrentActiveWallet(ctx.wallet.id)) {
    if (checkActiveWallet) ports.setActiveOrder(order);
    ports.renderOrderCard();
    ports.startPolling(order);
    ports.showToast(msg);
  }
  return order;
}

/** 同链兑换成功后的统一收口。 */
export function finishSameChainSwapSuccess(ctx, ports, { txHash, chain, stepIdx = 0 } = {}) {
  const tr = ports.t || DEFAULT_T;
  const shorten = ports.shortenAddr || DEFAULT_SHORTEN;
  ctx.advanceStep(stepIdx, 'done', { txHash, chain: chain || ctx.fromToken.blockchain });
  ctx.stepper.finish(true, { text: tr('兑换成功', 'Swap completed'), doneTitle: tr('兑换成功', 'Swap Completed') });
  ports.recordActivity(buildSwapActivityRecord({
    fromSymbol: ctx.fromToken.symbol,
    toSymbol: ctx.toToken.symbol,
    chain: ctx.fromToken.blockchain,
    amount: ctx.amt,
    txHash
  }));
  ports.showToast(`✅ ${tr('兑换成功', 'Swap completed')}: ${shorten(txHash)}`);
  ports.refreshBalances(false);
}

/** 后续阶段失败：先落盘可恢复订单并刷新卡片，再向上抛出原始错误。 */
export function recordSwapStageFailureAndThrow(ctx, ports, { originTxHash, fallbackPrefix, errorText, followUp, cause }) {
  const nowMs = typeof ports.now === 'function' ? ports.now() : Date.now();
  const order = buildSwapFollowUpFailure({
    walletId: ctx.wallet.id,
    fromSymbol: ctx.fromToken.symbol,
    toSymbol: ctx.toToken.symbol,
    originTxHash: originTxHash || '',
    fallbackDepositAddress: `${fallbackPrefix}_${nowMs}`,
    followUpError: errorText,
    followUp,
    nowMs
  });
  ports.setActiveOrder(order);
  ports.saveActiveOrder(order);
  ports.renderOrderCard();
  throw cause;
}

/** 构建目标链 DEST_DEX 后续交付载荷（SOL / EVM 统一入口）。 */
export async function buildDestDexFollowUpPayload(ctx, ports, { chain, expectedInRaw, isNewSolAta = null } = {}) {
  const targetChain = String(chain || '').toLowerCase();
  const gasMode = ctx.gasReserveMode || 'auto';
  const info = ports.getTargetChainGasReserveInfo(gasMode, ctx.activeQuote);
  const common = {
    chain: targetChain,
    toToken: ctx.toToken,
    expectedInRaw: String(expectedInRaw ?? '0'),
    reserve: info.selectedReserve,
    gasReserveMode: gasMode,
    slippageBps: ctx.slippageBps
  };
  if (targetChain === 'sol') {
    const preSol = ctx.wallet.solAddress
      ? await ports.fetchSolanaBalances(ctx.wallet.solAddress, []).catch(() => null)
      : null;
    return buildDestDexFollowUp({
      ...common,
      preSolLamports: String(preSol?.nativeLamports || '0'),
      isNewSolAta: isNewSolAta === null ? Boolean(info.isNewSolAta) : Boolean(isNewSolAta)
    });
  }
  const evmAddr = ctx.wallet.evmAddress;
  const preEvm = evmAddr ? await ports.fetchEvmBalances(targetChain, evmAddr).catch(() => null) : null;
  return buildDestDexFollowUp({
    ...common,
    preNativeRaw: String(preEvm?.nativeRaw || '0')
  });
}
