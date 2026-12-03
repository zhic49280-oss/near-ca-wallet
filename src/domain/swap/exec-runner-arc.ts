// Domain 层 · Swap Arc 主网跨链中继执行器（EVM->Arc / CrossChain->Base->Arc / Arc->Base->CrossChain）。
import { buildSwapActivityRecord, planArcDestSwap, resolveRelayRecipient } from './execution.ts';
import { planArcUsdcBridgeAmount, shiftArcNativeToUsdc6, describeStageBalanceError } from './stage-amount.ts';
import { requireSwapTxHash, requireBridgeDeposit } from './exec-guard.ts';
import { commitInTransitSwapOrder, recordSwapStageFailureAndThrow } from './exec-runner-shared.ts';
import type { RunnerCtx, RunnerPorts } from './exec-runner-shared.ts';

type TrFn = (zh: string, en: string) => string;

const DEFAULT_T: TrFn = (zh, en) => String(zh || en || '');
const DEFAULT_SHORTEN = (addr: string) => String(addr || '');

function stageUnconfirmedMessage(txHash: string | undefined, tr: TrFn): string {
  return tr(
    `第一阶段交易尚未确认，已暂停第二阶段以保护既有余额 (Tx: ${txHash})`,
    `Stage 1 tx not yet confirmed on-chain; Stage 2 paused to protect existing balance (Tx: ${txHash})`
  );
}

export async function runEvmToArcMainnet(ctx: RunnerCtx, ports: RunnerPorts): Promise<void> {
  const tr = ports.t || DEFAULT_T;
  const shorten = ports.shortenAddr || DEFAULT_SHORTEN;
  const { wallet, fromToken, toToken, amt, amountRaw, avail, isNative, gasBuf, slippageBps, activeQuote, recipient, constants } = ctx;
  await ports.ensureEthersLoaded();
  const evmAddr = wallet.evmAddress;
  if (!evmAddr) throw new Error(tr('缺少 EVM 收款地址', 'Missing EVM address'));
  const origChain = String(fromToken.blockchain || '').toLowerCase();
  const bQuote = activeQuote.bridgeQuote;
  const needsArcDexSwap = planArcDestSwap({ destContract: toToken.contractAddress, arcUsdcContract: constants.ARC_USDC_CONTRACT }).needsDexSwap;
  const preArcRes = needsArcDexSwap ? await ports.fetchEvmBalances('arc', evmAddr).catch(() => null) : null;
  if (needsArcDexSwap && !preArcRes) {
    throw new Error(tr('无法读取 Arc 网络初始余额，请稍后重试', 'Failed to read pre-bridge Arc balance; please retry'));
  }

  let bridgeResTx = null;
  ctx.advanceStep(0, 'active');
  if (bQuote && bQuote.provider === 'LI.FI' && bQuote.transactionRequest) {
    bridgeResTx = await ports.executeEvmDexSwap({
      chainKey: origChain,
      routeSource: 'lifi',
      routeData: bQuote,
      srcToken: fromToken.contractAddress || '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
      destToken: constants.ARC_USDC_CONTRACT,
      amountRaw,
      srcDecimals: fromToken.decimals,
      slippageBps,
      tokenBalance: avail,
      gasBuffer: isNative ? gasBuf : null
    });
  } else {
    const relayRecip = resolveRelayRecipient({ recipient, selfAddress: evmAddr, needsSelfRecipient: needsArcDexSwap }).recipient;
    const liveRelay = await ports.quoteRelayBridge!({
      user: evmAddr,
      recipient: relayRecip,
      originChainId: ports.getEvmChainId!(origChain, 8453),
      destinationChainId: 5042,
      originCurrency: fromToken.contractAddress || '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
      destinationCurrency: constants.ARC_USDC_CONTRACT,
      amount: amountRaw
    });
    if (!liveRelay.ok || !liveRelay.steps?.length) throw new Error(liveRelay.error || tr('跨链服务暂时不可用，请稍后重试', 'Cross-chain service temporarily unavailable'));
    bridgeResTx = await ports.executeEvmRawSteps!({ chainKey: origChain, steps: liveRelay.steps });
  }
  requireSwapTxHash(bridgeResTx, { t: tr, stageKey: 'evm_bridge' });

  if (needsArcDexSwap) {
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: bridgeResTx.txHash,
      originTxHash: bridgeResTx.txHash,
      status: 'PENDING_ARC_BRIDGE',
      stepIdx: 0,
      stepChain: origChain,
      activateNext: true,
      followUp: {
        followUpArcDexSwap: {
          destContract: toToken.contractAddress,
          destDecimals: typeof toToken.decimals === 'number' ? toToken.decimals : 18,
          toSymbol: toToken.symbol,
          expectedArcUsdcRaw: String(bQuote?.amountOut || '0'),
          preArcUsdcRaw: String(preArcRes?.nativeRaw || '0'),
          slippageBps
        }
      }
    });
    return;
  }

  ctx.advanceStep(0, 'done', { txHash: bridgeResTx.txHash, chain: origChain });
  if (ctx.stepsCount > 1) ctx.advanceStep(1, 'active');
  ctx.stepper.finish(true, {
    text: tr('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'),
    inTransit: true,
    doneTitle: tr('已转出，等待到账', 'Sent · Waiting for Arrival')
  });
  ports.recordActivity(buildSwapActivityRecord({
    fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, chain: fromToken.blockchain, amount: amt, txHash: bridgeResTx.txHash
  }));
  ports.showToast(`✅ ${tr('跨链处理中，预计几分钟到账', 'Cross-chain swap processing, arriving in a few minutes')}: ${shorten(bridgeResTx.txHash)}`);
  ports.refreshBalances(false);
}

export async function runCrossChainToArcMainnet(ctx: RunnerCtx, ports: RunnerPorts): Promise<void> {
  const tr = ports.t || DEFAULT_T;
  const { wallet, nearId, fromToken, toToken, amtStr, amountRaw, avail, originGasOverride, slippageBps, activeQuote, recipient, refundTo, constants } = ctx;
  const evmRecip = wallet.evmAddress;
  if (!evmRecip) throw new Error(tr('缺少 EVM 收款地址', 'Missing EVM address'));
  const preBaseRes = await ports.fetchEvmBalances('base', evmRecip, constants.BASE_USDC_EVM, 6).catch(() => null);
  const liveQuote = await ports.quoteIntentSwapOrWithdraw({
    originAsset: fromToken.assetId,
    destinationAsset: constants.BASE_USDC_1CLICK_ID,
    amountRaw,
    slippageBps,
    recipient: evmRecip,
    refundTo,
    nearAccountId: nearId,
    depositType: 'ORIGIN_CHAIN',
    recipientType: 'DESTINATION_CHAIN',
    dry: false
  });
  requireBridgeDeposit(liveQuote, { t: tr, stageKey: 'origin_deposit', zhMessage: '创建 Base USDC 中转订单失败', enMessage: 'Failed to create Base USDC stage 1 order' });
  ctx.advanceStep(0, 'active');
  const txRes = await ports.broadcastOriginDepositTx({
    fromToken, amt: amtStr, avail, depositAddress: liveQuote.depositAddress, gasOverride: originGasOverride
  });
  requireSwapTxHash(txRes, { t: tr, stageKey: 'origin_deposit' });
  const needsArcDexSwap = planArcDestSwap({ destContract: toToken.contractAddress, arcUsdcContract: constants.ARC_USDC_CONTRACT }).needsDexSwap;
  const arcRelayRecipient = resolveRelayRecipient({ recipient, selfAddress: evmRecip, needsSelfRecipient: needsArcDexSwap }).recipient;
  await commitInTransitSwapOrder(ctx, ports, {
    depositAddress: liveQuote.depositAddress,
    memo: liveQuote.memo,
    originTxHash: txRes.txHash,
    stepIdx: 0,
    stepChain: fromToken.blockchain,
    activateNext: true,
    followUp: {
      followUpArcRelay: {
        direction: 'base_to_arc',
        destContract: toToken.contractAddress || constants.ARC_USDC_CONTRACT,
        destDecimals: typeof toToken.decimals === 'number' ? toToken.decimals : 6,
        toSymbol: toToken.symbol,
        recipient: arcRelayRecipient,
        expectedBaseRaw: String(liveQuote.amountOut || activeQuote.baseBridgeRaw || '0'),
        preBaseRaw: String(preBaseRes?.tokenRaw || '0'),
        slippageBps
      }
    }
  });
}

export async function runArcMainnetToCrossChain(ctx: RunnerCtx, ports: RunnerPorts): Promise<void> {
  const tr = ports.t || DEFAULT_T;
  const shorten = ports.shortenAddr || DEFAULT_SHORTEN;
  const { wallet, fromToken, toToken, amt, amountRaw, avail, isNative, gasBuf, slippageBps, activeQuote, recipient, constants } = ctx;
  await ports.ensureEthersLoaded();
  const evmAddr = wallet.evmAddress;
  if (!evmAddr) throw new Error(tr('缺少 EVM 收款地址', 'Missing EVM address'));
  const srcContract = (fromToken.contractAddress || constants.ARC_USDC_CONTRACT).toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    ? constants.ARC_USDC_CONTRACT
    : fromToken.contractAddress;
  const isArcSwapStage1 = srcContract.toLowerCase() !== constants.ARC_USDC_CONTRACT.toLowerCase();
  let arcUsdcRaw = (!isArcSwapStage1 && Number(fromToken.decimals) === 18) ? shiftArcNativeToUsdc6(amountRaw) : amountRaw;
  let arcStep = 0;
  let s1Tx = null;

  if (isArcSwapStage1) {
    ctx.advanceStep(arcStep, 'active');
    const preArcRes = await ports.fetchEvmBalances('arc', evmAddr).catch(() => null);
    const preArcWei = preArcRes?.nativeRaw != null ? BigInt(preArcRes.nativeRaw) : null;
    const s1Q = activeQuote.stage1DexQuote?.routeData
      ? activeQuote.stage1DexQuote
      : await ports.quoteEvmDexSwap({
          chainKey: 'arc', srcToken: srcContract, destToken: constants.ARC_USDC_CONTRACT,
          amountRaw, srcDecimals: fromToken.decimals, destDecimals: 6, slippageBps, fromAddress: evmAddr
        });
    if (!s1Q.ok || !s1Q.routeData) throw new Error(s1Q.error || tr('Arc 换出 USDC 失败', 'Arc swap to USDC failed'));
    s1Tx = await ports.executeEvmDexSwap({
      chainKey: 'arc', routeSource: s1Q.routeSource, routeData: s1Q.routeData,
      srcToken: srcContract, destToken: constants.ARC_USDC_CONTRACT, amountRaw,
      srcDecimals: fromToken.decimals, slippageBps, tokenBalance: avail, gasBuffer: isNative ? gasBuf : null
    });
    requireSwapTxHash(s1Tx, { t: tr, stageKey: 'arc_dex_swap' });
    ports.recordActivity(buildSwapActivityRecord({
      fromSymbol: fromToken.symbol, toSymbol: 'USDC', chain: 'arc', amount: amt, txHash: s1Tx?.txHash || '', stageLabel: 'Arc Stage 1'
    }));
    ports.showToast(`✅ ${tr('跨链处理中，预计几分钟到账', 'Cross-chain swap processing, arriving in a few minutes')}: ${shorten(s1Tx.txHash)}`);
    if (s1Tx?.txHash && ports.hasWaitForEvmTxConfirmation) {
      const s1Confirmed = await ports.waitForEvmTxConfirmation('arc', s1Tx.txHash, 45_000);
      if (!s1Confirmed) throw new Error(stageUnconfirmedMessage(s1Tx.txHash, tr));
    }
    const postArcRes = await ports.fetchEvmBalances('arc', evmAddr).catch(() => null);
    if (postArcRes && typeof postArcRes.nativeFormatted === 'number') {
      ports.syncWalletNativeBalance('arc', postArcRes.nativeFormatted);
    }
    const arcPlan = planArcUsdcBridgeAmount({
      amountRaw, decimals: fromToken.decimals, isArcSwapStage1: true,
      preArcWei, postArcWei: postArcRes?.nativeRaw, expectedOutUsdc6: s1Q.amountOut || '0',
      reserveWei: ports.toBaseUnits('0.02', 18)
    });
    if (!arcPlan.ok) {
      throw new Error(arcPlan.code === 'SWAP_STAGE_BALANCE_UNCHANGED'
        ? describeStageBalanceError({ subject: 'Arc USDC', txHash: s1Tx?.txHash }, tr)
        : tr('Arc 主网兑换后 USDC 余额不足以发起跨链', 'Insufficient Arc USDC after swap to bridge'));
    }
    arcUsdcRaw = arcPlan.arcUsdcRaw;
    ctx.advanceStep(arcStep, 'done', { txHash: s1Tx?.txHash, chain: 'arc' });
    arcStep += 1;
  }

  const hasStage3 = Boolean(activeQuote.stage3Quote);
  const bridgeRecip = resolveRelayRecipient({ recipient, selfAddress: evmAddr, needsSelfRecipient: hasStage3 }).recipient;
  const preBaseRes = hasStage3 ? await ports.fetchEvmBalances('base', evmAddr, constants.BASE_USDC_EVM, 6).catch(() => null) : null;
  if (hasStage3 && !preBaseRes) throw new Error(tr('无法读取 Base 链初始余额，请稍后重试', 'Failed to read pre-bridge Base balance; please retry'));

  let rTx = null;
  let bridgeOutRaw = String(activeQuote.baseOutRaw || arcUsdcRaw);
  const arcBQuote = activeQuote.bridgeQuote;
  ctx.advanceStep(arcStep, 'active');
  try {
    if (arcBQuote && arcBQuote.provider === 'LI.FI' && arcBQuote.transactionRequest && bridgeRecip.toLowerCase() === evmAddr.toLowerCase()) {
      rTx = await ports.executeEvmDexSwap({
        chainKey: 'arc', routeSource: 'lifi', routeData: arcBQuote,
        srcToken: constants.ARC_USDC_CONTRACT, destToken: constants.BASE_USDC_EVM,
        amountRaw: arcUsdcRaw, srcDecimals: 6, slippageBps,
        tokenBalance: isArcSwapStage1 ? Number(ports.fromBaseUnits(arcUsdcRaw, 6)) : avail
      });
    } else {
      const liveRelay = await ports.quoteRelayBridge!({
        user: evmAddr, recipient: bridgeRecip, originChainId: 5042, destinationChainId: 8453,
        originCurrency: constants.ARC_USDC_CONTRACT, destinationCurrency: constants.BASE_USDC_EVM, amount: arcUsdcRaw
      });
      if (!liveRelay.ok || !liveRelay.steps?.length) throw new Error(liveRelay.error || tr('跨链服务暂时不可用，请稍后重试', 'Cross-chain service temporarily unavailable'));
      bridgeOutRaw = String(liveRelay.amountOut || bridgeOutRaw);
      rTx = await ports.executeEvmRawSteps!({ chainKey: 'arc', steps: liveRelay.steps });
    }
  } catch (arcStage2Err) {
    if (srcContract.toLowerCase() !== constants.ARC_USDC_CONTRACT.toLowerCase()) {
      recordSwapStageFailureAndThrow(ctx, ports, {
        originTxHash: (s1Tx && s1Tx.txHash) || '',
        fallbackPrefix: 'arc_bridge',
        errorText: ports.toUserFriendlyError!(arcStage2Err, 'Arc 第一步已换出 USDC，跨链至 Base 失败，请重发或调整金额', 'Arc Stage 1 swapped to USDC; Stage 2 bridge failed'),
        followUp: {
          followUpArcRelay: {
            direction: 'arc_to_base', originAsset: constants.ARC_USDC_CONTRACT, destinationAsset: toToken.assetId,
            amountRaw: arcUsdcRaw, recipient: bridgeRecip, toSymbol: toToken.symbol, slippageBps
          }
        },
        cause: arcStage2Err
      });
    }
    throw arcStage2Err;
  }

  requireSwapTxHash(rTx, { t: tr, stageKey: 'arc_relay' });
  const toastMsg = `✅ ${tr('跨链处理中，预计几分钟到账', 'Cross-chain swap processing, arriving in a few minutes')}: ${shorten(rTx.txHash)}`;
  if (hasStage3) {
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: rTx.txHash, originTxHash: rTx.txHash, status: 'PENDING_BASE_BRIDGE',
      stepIdx: arcStep, stepChain: 'arc', activateNext: true, activityChain: 'arc', toastText: toastMsg,
      followUp: {
        followUpBaseOneClick: {
          destinationAsset: toToken.assetId, destBlockchain: toToken.blockchain, recipient,
          preBaseRaw: String(preBaseRes?.tokenRaw || '0'), expectedBaseRaw: bridgeOutRaw, slippageBps, toSymbol: toToken.symbol
        }
      }
    });
    return;
  }
  ctx.advanceStep(arcStep, 'done', { txHash: rTx.txHash, chain: 'arc' });
  ctx.stepper.finish(true, {
    text: tr('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'),
    inTransit: true, doneTitle: tr('已转出，等待到账', 'Sent · Waiting for Arrival')
  });
  ports.recordActivity(buildSwapActivityRecord({ fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, chain: 'arc', amount: amt, txHash: rTx.txHash }));
  ports.showToast(toastMsg);
  ports.refreshBalances(false);
}
