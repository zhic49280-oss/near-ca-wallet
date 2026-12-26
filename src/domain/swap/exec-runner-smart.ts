// Domain 层 · Swap 同链 DEX / near.com 机密兑换 / Smart Hub 组合路由执行器。
//
// 类型口径：ctx/ports 形状见 ./exec-runner-types.ts；阶段金额一律经 planStageSweep 守恒核对，
// 任何分支都不在这里改金额精度或补偿默认值（缺数据即 fail-closed）。
import { buildSwapActivityRecord as buildSwapActivityRecordRaw } from './execution.ts';
import { planSameChainSwapExecution as planSameChainSwapExecutionRaw } from './route-plan.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import { planBridgeStageAmount as planBridgeStageAmountRaw, describeStageBalanceError } from './stage-amount.ts';
import { planStageSweep } from './exec-sequence.ts';
import { requireSwapTxHash as requireSwapTxHashRaw, requireBridgeDeposit as requireBridgeDepositRaw } from './exec-guard.ts';
import {
  commitInTransitSwapOrder as commitInTransitSwapOrderRaw,
  finishSameChainSwapSuccess as finishSameChainSwapSuccessRaw,
  recordSwapStageFailureAndThrow as recordSwapStageFailureAndThrowRaw,
  buildDestDexFollowUpPayload as buildDestDexFollowUpPayloadRaw
} from './exec-runner-shared.ts';
import type {
  SwapExecContext,
  SwapExecPorts,
  SwapIntentQuote,
  SwapQuote,
  SwapQuoteStage,
  SwapRefQuote,
  SwapRouteResult,
  SwapSolBalances,
  SwapEvmBalances,
  SwapToken,
  SwapTxResult
} from './exec-runner-types.ts';

type TrFn = (zh: string, en: string) => string;

const DEFAULT_T: TrFn = (zh, en) => String(zh || en || '');

/** 同链分支计划（route-plan.planSameChainSwapExecution 的真实字段集）。 */
interface SameChainSwapPlan {
  branch: string;
  blockedCode?: string | null;
  useRefPath?: boolean;
  useProvidedQuote?: boolean;
  nearDexQuote?: SwapRefQuote | null;
}

/** 桥接阶段金额计划（stage-amount.planBridgeStageAmount 的真实字段集）。 */
interface BridgeStagePlan {
  ok: boolean;
  code?: string | null;
  bridgeAmtRaw: string;
  quoteAmtRaw: string;
  reserveRaw?: string;
}

// 同层 .mjs 的 1:1 调用契约：默认值会让 tsc 把参数推成 null 窄类型，这里按真实调用形状重新声明；
// 运行期仍是同一个函数对象，调用点与迁移前逐字一致。
const buildSwapActivityRecord = buildSwapActivityRecordRaw as unknown as (args: { fromSymbol?: string; toSymbol?: string; chain?: string; amount?: number | null; txHash?: string; stageLabel?: string }) => unknown;
const planSameChainSwapExecution = planSameChainSwapExecutionRaw as unknown as (args: { quote: SwapQuote; fromToken: SwapToken; toToken: SwapToken; isThirdParty?: boolean }) => SameChainSwapPlan;
const planBridgeStageAmount = planBridgeStageAmountRaw as unknown as (args: { stageAmtRaw: string; reserveRaw: string; isPostOriginDex: boolean; amountIn: number }) => BridgeStagePlan;
const requireSwapTxHash = requireSwapTxHashRaw as unknown as (result: SwapTxResult | undefined, opts: { t: TrFn; stageKey?: string; operation?: string }) => void;
const requireBridgeDeposit = requireBridgeDepositRaw as unknown as (result: SwapIntentQuote | undefined, opts: { t: TrFn; stageKey?: string; zhMessage?: string; enMessage?: string }) => void;
const commitInTransitSwapOrder = commitInTransitSwapOrderRaw as unknown as (ctx: SwapExecContext, ports: SwapExecPorts, opts: Record<string, unknown>) => Promise<unknown>;
const finishSameChainSwapSuccess = finishSameChainSwapSuccessRaw as unknown as (ctx: SwapExecContext, ports: SwapExecPorts, opts: { txHash: string; chain?: string; stepIdx?: number }) => void;
const recordSwapStageFailureAndThrow = recordSwapStageFailureAndThrowRaw as unknown as (ctx: SwapExecContext, ports: SwapExecPorts, opts: Record<string, unknown>) => never;
const buildDestDexFollowUpPayload = buildDestDexFollowUpPayloadRaw as unknown as (ctx: SwapExecContext, ports: SwapExecPorts, opts: { chain?: string; expectedInRaw?: string }) => Promise<Record<string, unknown>>;
const SOL_NATIVE_MINT = 'So11111111111111111111111111111111111111112';
const EVM_NATIVE_SENTINEL = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';

/** 同链 DEX 执行分支（NEAR Ref/DCL、Solana Jupiter、EVM 聚合器）。 */
export async function runSameChainSwapRoute(ctx: SwapExecContext, ports: SwapExecPorts): Promise<SwapRouteResult> {
  const tr = ports.t || DEFAULT_T;
  const { fromToken, toToken, quoteData, isThirdParty, amountRaw, avail, effectiveAvail, isNative, gasBuf, slippageBps } = ctx;
  const plan = planSameChainSwapExecution({ quote: quoteData, fromToken, toToken, isThirdParty });

  if (plan.branch === 'near') {
    if (!plan.useRefPath) return { handled: false };
    const refQ = plan.useProvidedQuote
      ? plan.nearDexQuote
      : await ports.quoteNearRefFinanceSwap({
          tokenIn: fromToken.contractAddress,
          tokenOut: toToken.contractAddress,
          amountRaw,
          slippageBps
        });
    if (refQ && refQ.ok && (refQ.actions?.length || (refQ.isDcl && refQ.poolIds?.length))) {
      ctx.advanceStep(0, 'active');
      const res = await ports.executeNearRefFinanceSwap({
        routeData: refQ.routeData,
        actions: refQ.actions,
        poolIds: refQ.poolIds,
        minAmountOut: refQ.minAmountOut,
        tokenIn: fromToken.contractAddress,
        tokenOut: toToken.contractAddress,
        amountRaw,
        slippageBps,
        tokenBalance: effectiveAvail,
        inputDecimals: fromToken.decimals,
        tokenSymbol: fromToken.symbol,
        gasBuffer: isNative ? gasBuf : null
      });
      finishSameChainSwapSuccess(ctx, ports, { txHash: res.txHash, chain: 'near' });
      return { handled: true };
    }
    return { handled: false };
  }

  if (plan.blockedCode === 'SWAP_THIRD_PARTY_RECIPIENT_UNSUPPORTED') {
    throw new Error(tr('当前路由不支持发往第三方地址，请改回本人地址后重试', 'Current route cannot send to a third-party address; switch recipient to your own address'));
  }

  if (plan.branch === 'sol') {
    const quoteResp = plan.useProvidedQuote
      ? quoteData
      : await ports.quoteSolanaJupiterSwap({
          inputMint: fromToken.contractAddress,
          outputMint: toToken.contractAddress,
          amountRaw,
          slippageBps
        });
    ctx.advanceStep(0, 'active');
    const res = await ports.executeSolanaJupiterSwap({
      quoteResponse: quoteResp,
      wrapAndUnwrapSol: true,
      tokenBalance: avail,
      inputDecimals: fromToken.decimals,
      gasBuffer: isNative ? gasBuf : null
    });
    finishSameChainSwapSuccess(ctx, ports, { txHash: res.txHash, chain: 'sol' });
    return { handled: true };
  }

  await ports.ensureEthersLoaded();
  const q = plan.useProvidedQuote
    ? quoteData
    : await ports.quoteEvmDexSwap({
        chainKey: fromToken.blockchain,
        srcToken: fromToken.contractAddress,
        destToken: toToken.contractAddress,
        amountRaw,
        srcDecimals: fromToken.decimals,
        destDecimals: toToken.decimals,
        slippageBps,
        fromAddress: ctx.wallet.evmAddress
      });
  if (!q.ok || !q.routeData) throw new Error(q.error || tr('获取 EVM 路由失败', 'EVM route unavailable'));
  ctx.advanceStep(0, 'active');
  const res = await ports.executeEvmDexSwap({
    chainKey: fromToken.blockchain,
    routeSource: q.routeSource,
    routeData: q.routeData,
    srcToken: fromToken.contractAddress,
    destToken: toToken.contractAddress,
    amountRaw,
    srcDecimals: fromToken.decimals,
    slippageBps,
    tokenBalance: avail,
    gasBuffer: isNative ? gasBuf : null
  });
  finishSameChainSwapSuccess(ctx, ports, { txHash: res.txHash });
  return { handled: true };
}

/** near.com 机密兑换执行分支。 */
export async function runConfidentialSwapRoute(ctx: SwapExecContext, ports: SwapExecPorts): Promise<SwapRouteResult> {
  const tr = ports.t || DEFAULT_T;
  const { activeQuote, fromToken, toToken, amountRaw, amtStr, avail, originGasOverride, slippageBps, recipient } = ctx;
  ctx.advanceStep(0, 'active');
  const depRes = await ports.requestNearcomConfidentialDeposit({
    fromToken,
    originAsset: activeQuote.originAsset,
    originChain: activeQuote.originChain,
    amountRaw
  });
  if (!depRes || !depRes.ok || !depRes.depositAddress) {
    throw new Error((depRes && depRes.error) || tr('创建 near.com 机密入金订单失败', 'Failed to create confidential deposit order'));
  }
  const inTx = await ports.broadcastOriginDepositTx({
    fromToken,
    amt: amtStr,
    avail,
    depositAddress: depRes.depositAddress,
    gasOverride: originGasOverride
  });
  requireSwapTxHash(inTx, { t: tr, stageKey: 'origin_deposit' });
  await commitInTransitSwapOrder(ctx, ports, {
    depositAddress: depRes.depositAddress,
    memo: depRes.memo || null,
    originTxHash: inTx.txHash,
    stepIdx: 0,
    stepChain: fromToken.blockchain,
    activateNext: true,
    followUp: {
      followUpConfidentialSwap: {
        depositProof: depRes.proof,
        originAsset: activeQuote.originAsset,
        destinationAsset: activeQuote.destinationAsset,
        destinationChain: activeQuote.destinationChain,
        destinationBlockchain: toToken.blockchain,
        amountInRaw: amountRaw,
        slippageBps,
        recipient,
        feeBps: activeQuote.serviceFeeBps !== undefined ? activeQuote.serviceFeeBps : PLATFORM_FEE_BPS,
        feeRecipient: ctx.constants.DEFAULT_REFERRAL_ACCOUNT
      }
    }
  });
  return { handled: true };
}

async function runSmartHubOriginDexLeg(ctx: SwapExecContext, ports: SwapExecPorts, origStage: SwapQuoteStage, smartStep: number): Promise<string> {
  const tr = ports.t || DEFAULT_T;
  const { fromToken, amountRaw, amt, avail, slippageBps, wallet } = ctx;
  const isSol = origStage.chain === 'sol';
  ctx.advanceStep(smartStep, 'active');
  if (!isSol) await ports.ensureEthersLoaded();

  const addr = (isSol ? wallet.solAddress : wallet.evmAddress)!;
  const preRes = isSol
    ? await ports.fetchSolanaBalances(addr, []).catch(() => null)
    : await ports.fetchEvmBalances(origStage.chain!, addr).catch(() => null);
  const preNative = isSol ? (preRes as SwapSolBalances | null)?.nativeLamports : (preRes as SwapEvmBalances | null)?.nativeRaw;
  const preRaw = preNative != null ? BigInt(preNative) : null;

  const s0Quote = origStage.quote || (isSol
    ? await ports.quoteSolanaJupiterSwap({ inputMint: fromToken.contractAddress, outputMint: SOL_NATIVE_MINT, amountRaw, slippageBps })
    : await ports.quoteEvmDexSwap({ chainKey: origStage.chain, srcToken: fromToken.contractAddress, destToken: EVM_NATIVE_SENTINEL, amountRaw, srcDecimals: fromToken.decimals, destDecimals: 18, slippageBps, fromAddress: addr }));

  const origTx = isSol
    ? await ports.executeSolanaJupiterSwap({ quoteResponse: s0Quote, wrapAndUnwrapSol: true, tokenBalance: avail, inputDecimals: fromToken.decimals })
    : await ports.executeEvmDexSwap({ chainKey: origStage.chain, routeSource: s0Quote.routeSource, routeData: s0Quote.routeData, srcToken: fromToken.contractAddress, destToken: EVM_NATIVE_SENTINEL, amountRaw, srcDecimals: fromToken.decimals, slippageBps, tokenBalance: avail });

  const stageSymbol = isSol ? 'SOL' : String(origStage.chain || '').toUpperCase();
  ports.recordActivity(buildSwapActivityRecord({
    fromSymbol: fromToken.symbol, toSymbol: stageSymbol, chain: origStage.chain, amount: amt, txHash: origTx?.txHash || '', stageLabel: 'Stage 1'
  }));

  if (origTx?.txHash && (isSol ? ports.hasWaitForSolanaTxConfirmation : ports.hasWaitForEvmTxConfirmation)) {
    const confirmed = isSol
      ? await ports.waitForSolanaTxConfirmation(origTx.txHash, 45_000)
      : await ports.waitForEvmTxConfirmation(origStage.chain!, origTx.txHash, 45_000);
    if (!confirmed) {
      throw new Error(tr(
        `第一阶段交易尚未确认，已暂停第二阶段以保护既有余额 (Tx: ${origTx.txHash})`,
        `Stage 1 tx not yet confirmed on-chain; Stage 2 paused to protect existing balance (Tx: ${origTx.txHash})`
      ));
    }
  }

  const postRes = isSol
    ? await ports.fetchSolanaBalances(addr, []).catch(() => null)
    : await ports.fetchEvmBalances(origStage.chain!, addr).catch(() => null);
  const formatted = isSol ? (postRes as SwapSolBalances | null)?.nativeSol : (postRes as SwapEvmBalances | null)?.nativeFormatted;
  if (postRes && typeof formatted === 'number') {
    ports.syncWalletNativeBalance(origStage.chain!, formatted);
  }
  const stageOut = planStageSweep({
    preRaw,
    postRaw: isSol ? (postRes as SwapSolBalances | null)?.nativeLamports : (postRes as SwapEvmBalances | null)?.nativeRaw,
    expectedRaw: (isSol ? s0Quote.outAmount : s0Quote.amountOut) || '0'
  });
  if (!stageOut.ok) throw new Error(describeStageBalanceError({ subject: stageSymbol, txHash: origTx?.txHash }, tr));
  ctx.advanceStep(smartStep, 'done', { txHash: origTx?.txHash, chain: origStage.chain });
  return stageOut.sendRaw;
}

/** Smart Hub 多段组合路由执行（ORIGIN_DEX / BRIDGE_IN / BRIDGE_OUT / NEAR_SWAP）。 */
export async function runSmartHubSwapRoute(ctx: SwapExecContext, ports: SwapExecPorts): Promise<SwapRouteResult> {
  const tr = ports.t || DEFAULT_T;
  const { activeQuote, fromToken, toToken, amountRaw, amt, amtStr, avail, effectiveAvail, isNative, gasBuf, originGasOverride, slippageBps, recipient, refundTo, nearId, wallet } = ctx;
  const stages = activeQuote.stages!.slice();
  let stageAmtRaw = amountRaw;
  let smartStep = 0;

  if (stages[0] && stages[0].type === 'ORIGIN_DEX') {
    stageAmtRaw = await runSmartHubOriginDexLeg(ctx, ports, stages.shift()!, smartStep);
    smartStep += 1;
  }
  const first = stages[0];
  if (!first) return { handled: true, aborted: true };

  const destDexLeg = stages.find((s) => s.type === 'DEST_DEX') || null;
  const resolveBridgeOutRecipient = (leg: SwapQuoteStage): string => {
    if (destDexLeg) return destDexLeg.chain === 'sol' ? (wallet.solAddress || recipient) : (wallet.evmAddress || recipient);
    return (leg && leg.recipient) || recipient;
  };
  const buildDestFollow = (expectedInRaw?: string): Promise<Record<string, unknown>> => (
    destDexLeg ? buildDestDexFollowUpPayload(ctx, ports, { chain: destDexLeg.chain, expectedInRaw }) : Promise.resolve({})
  );

  if (first.type === 'BRIDGE_IN') {
    const swapLeg = stages.find((s) => s.type === 'NEAR_SWAP') || null;
    const outLeg = stages.find((s) => s.type === 'BRIDGE_OUT') || null;
    const isPostOriginDex = stages.length < activeQuote.stages!.length;
    const bridgeToken: SwapToken = isPostOriginDex
      ? { blockchain: fromToken.blockchain, symbol: fromToken.blockchain === 'sol' ? 'SOL' : fromToken.blockchain.toUpperCase(), contractAddress: '', decimals: fromToken.blockchain === 'sol' ? 9 : 18 }
      : fromToken;
    const reserveRaw = BigInt(ports.toBaseUnits(String(ports.getNativeGasReserve(bridgeToken.blockchain)), bridgeToken.decimals));
    const bridgePlan = planBridgeStageAmount({ stageAmtRaw, reserveRaw: reserveRaw.toString(), isPostOriginDex, amountIn: amt });
    if (!bridgePlan.ok) throw new Error(tr('源链兑换后余额不足以支付跨链手续费', 'Post-swap balance insufficient for bridge gas'));

    const bridgeAmtStr = isPostOriginDex ? ports.fromBaseUnits(bridgePlan.bridgeAmtRaw, bridgeToken.decimals) : amtStr;
    const bridgeAvail = isPostOriginDex ? Number(ports.fromBaseUnits(stageAmtRaw, bridgeToken.decimals)) : avail;
    const liveIn = await ports.quoteIntentSwapOrWithdraw({
      originAsset: first.originAsset || fromToken.assetId,
      destinationAsset: first.destinationAsset,
      amountRaw: bridgePlan.quoteAmtRaw,
      slippageBps,
      recipient: (!swapLeg && !outLeg) ? recipient : nearId,
      refundTo,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      appFeeBps: PLATFORM_FEE_BPS,
      dry: false
    });
    requireBridgeDeposit(liveIn, { t: tr, stageKey: 'bridge_in' });
    const destFollow = outLeg ? await buildDestFollow(outLeg.expectedOut) : {};
    const bridgeOutRecip = outLeg ? resolveBridgeOutRecipient(outLeg) : recipient;
    ctx.advanceStep(smartStep, 'active');
    const inTx = await ports.broadcastOriginDepositTx({
      fromToken: bridgeToken, amt: bridgeAmtStr, avail: bridgeAvail, depositAddress: liveIn.depositAddress, gasOverride: isPostOriginDex ? null : originGasOverride
    });
    requireSwapTxHash(inTx, { t: tr, stageKey: 'bridge_in' });

    const bridgeOutPayload = outLeg ? {
      originAsset: outLeg.originAsset,
      destinationAsset: outLeg.destinationAsset,
      hubContract: outLeg.hubContract,
      hubDecimals: outLeg.hubDecimals || (swapLeg ? swapLeg.outDecimals : first.hubDecimals) || 8,
      hubSymbol: outLeg.hubSymbol || (swapLeg ? swapLeg.outSymbol : first.hubSymbol) || 'PRL',
      recipient: bridgeOutRecip,
      expectedInRaw: outLeg.expectedIn || (swapLeg ? swapLeg.expectedOut : first.expectedOut),
      ...destFollow
    } : null;
    const extraFields = swapLeg
      ? {
          followUpRefSwap: {
            tokenIn: swapLeg.tokenIn,
            tokenOut: swapLeg.tokenOut,
            isDcl: Boolean(swapLeg.isDcl),
            poolIds: Array.isArray(swapLeg.poolIds) ? swapLeg.poolIds : [],
            amountUsdcRaw: liveIn.amountOut || first.expectedOut,
            slippageBps,
            inputDecimals: swapLeg.inDecimals || first.hubDecimals || 8,
            tokenSymbol: swapLeg.inSymbol || first.hubSymbol || 'PRL',
            followUpBridgeOut: bridgeOutPayload
          }
        }
      : (outLeg ? { followUpBridgeOut: bridgeOutPayload } : {});
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: liveIn.depositAddress, memo: liveIn.memo || null, originTxHash: inTx.txHash,
      followUp: extraFields, stepIdx: smartStep, stepChain: fromToken.blockchain, activateNext: true, guardCanRun: true, checkActiveWallet: true, saveWithWalletId: true
    });
    return { handled: true };
  }

  if (first.type === 'BRIDGE_OUT') {
    const isPostOriginDex = stages.length < activeQuote.stages!.length;
    const bridgeRecip = resolveBridgeOutRecipient(first);
    const liveOut = await ports.quoteIntentSwapOrWithdraw({
      originAsset: first.originAsset || fromToken.assetId, destinationAsset: first.destinationAsset,
      amountRaw: stageAmtRaw, slippageBps, recipient: bridgeRecip, refundTo: refundTo || nearId, nearAccountId: nearId,
      depositType: 'ORIGIN_CHAIN', recipientType: 'DESTINATION_CHAIN', dry: false
    });
    requireBridgeDeposit(liveOut, { t: tr, stageKey: 'bridge_out' });
    const destFollow = await buildDestFollow(liveOut.amountOut || first.expectedOut);
    const bridgeToken = (!fromToken.contractAddress && first.hubContract && fromToken.symbol !== 'NEAR')
      ? { ...fromToken, contractAddress: first.hubContract, decimals: first.hubDecimals || fromToken.decimals, symbol: first.hubSymbol || fromToken.symbol }
      : fromToken;
    const bridgeAmtStr = isPostOriginDex ? ports.fromBaseUnits(stageAmtRaw, bridgeToken.decimals || 24) : amtStr;
    const bridgeAvail = isPostOriginDex ? Number(bridgeAmtStr) : avail;
    ctx.advanceStep(smartStep, 'active');
    const inTx = await ports.broadcastOriginDepositTx({
      fromToken: bridgeToken, amt: bridgeAmtStr, avail: bridgeAvail, depositAddress: liveOut.depositAddress, gasOverride: isPostOriginDex ? null : originGasOverride
    });
    requireSwapTxHash(inTx, { t: tr, stageKey: 'bridge_out' });
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: liveOut.depositAddress, memo: liveOut.memo || null, originTxHash: inTx.txHash,
      followUp: destFollow, stepIdx: smartStep, stepChain: fromToken.blockchain, activateNext: true, guardCanRun: true, checkActiveWallet: true, saveWithWalletId: true
    });
    return { handled: true };
  }

  if (first.type === 'NEAR_SWAP') {
    const outLeg = stages.find((s) => s.type === 'BRIDGE_OUT') || null;
    const preOutBal = outLeg ? await ports.fetchNearNep141Balances(nearId, { [first.tokenOut!]: first.outDecimals || 8 }).catch(() => null) : null;
    const preOutEntry = preOutBal ? preOutBal[first.tokenOut!] : null;
    const preOutRaw = preOutEntry && preOutEntry.raw != null ? BigInt(preOutEntry.raw) : null;
    ctx.advanceStep(smartStep, 'active');
    const swapRes = await ports.executeNearRefFinanceSwap({
      tokenIn: first.tokenIn, tokenOut: first.tokenOut, amountRaw: stageAmtRaw, slippageBps,
      tokenBalance: String(fromToken.blockchain || '').toLowerCase() === 'near' ? effectiveAvail : avail,
      inputDecimals: first.inDecimals || fromToken.decimals || 18, tokenSymbol: first.inSymbol || fromToken.symbol,
      gasBuffer: (String(fromToken.blockchain || '').toLowerCase() === 'near' && isNative) ? gasBuf : null
    });
    ctx.advanceStep(smartStep, 'done', { txHash: swapRes.txHash, chain: 'near' });
    if (!outLeg) {
      finishSameChainSwapSuccess(ctx, ports, { txHash: swapRes.txHash, chain: fromToken.blockchain, stepIdx: smartStep });
      return { handled: true };
    }
    ports.recordActivity(buildSwapActivityRecord({
      fromSymbol: fromToken.symbol, toSymbol: first.outSymbol || toToken.symbol, chain: 'near', amount: amt, txHash: swapRes.txHash, stageLabel: 'Stage 1'
    }));
    const postOutBal = await ports.fetchNearNep141Balances(nearId, { [first.tokenOut!]: first.outDecimals || 8 }).catch(() => null);
    const stageOut = planStageSweep({ preRaw: preOutRaw, postRaw: postOutBal?.[first.tokenOut!]?.raw, expectedRaw: swapRes.amountOut || first.expectedOut || '0' });
    if (!stageOut.ok) throw new Error(describeStageBalanceError({ subject: '', txHash: swapRes?.txHash }, tr));
    const bridgeInRaw = stageOut.sendRaw;
    const destFollow = await buildDestFollow(outLeg.expectedOut);
    let liveOut!: SwapIntentQuote;
    let sendBridge!: SwapTxResult;
    if (smartStep + 1 < ctx.stepsCount) ctx.advanceStep(smartStep + 1, 'active');
    try {
      liveOut = await ports.quoteIntentSwapOrWithdraw({
        originAsset: outLeg.originAsset, destinationAsset: outLeg.destinationAsset, amountRaw: bridgeInRaw, slippageBps,
        recipient: resolveBridgeOutRecipient(outLeg), refundTo: nearId, depositType: 'ORIGIN_CHAIN', recipientType: 'DESTINATION_CHAIN', dry: false
      });
      requireBridgeDeposit(liveOut, { t: tr, stageKey: 'near_swap', zhMessage: '获取第二阶段跨链桥路由失败', enMessage: 'Failed to get Stage 2 bridge route' });
      const bridgeDec = outLeg.hubDecimals || first.outDecimals || 8;
      const bridgeSym = outLeg.hubSymbol || first.outSymbol || 'PRL';
      const targetContract = outLeg.hubContract === 'wrap.near' ? 'wrap.near' : outLeg.hubContract!;
      const realHubBal = await ports.readNearNep141Balance(targetContract, targetContract === 'wrap.near' ? 24 : bridgeDec);
      sendBridge = await ports.executeNearNep141Transfer({
        tokenContract: targetContract, receiverId: liveOut.depositAddress, amount: ports.fromBaseUnits(bridgeInRaw, bridgeDec),
        decimals: targetContract === 'wrap.near' ? 24 : bridgeDec, tokenSymbol: targetContract === 'wrap.near' ? 'wNEAR' : bridgeSym, tokenBalance: realHubBal
      });
    } catch (s2Err) {
      recordSwapStageFailureAndThrow(ctx, ports, {
        originTxHash: swapRes.txHash,
        fallbackPrefix: 'near_hub_bridge',
        errorText: ports.toUserFriendlyError!(s2Err, '第一阶段已成交，第二步跨链失败，请点击继续重试', 'Stage 1 swapped; tap Resume for Stage 2 bridge'),
        followUp: {
          followUpBridgeOut: {
            originAsset: outLeg.originAsset, destinationAsset: outLeg.destinationAsset, hubContract: outLeg.hubContract,
            hubDecimals: outLeg.hubDecimals || first.outDecimals || 8, hubSymbol: outLeg.hubSymbol || first.outSymbol || 'PRL',
            recipient: resolveBridgeOutRecipient(outLeg), expectedInRaw: bridgeInRaw, slippageBps, toSymbol: toToken.symbol, ...destFollow
          }
        },
        cause: s2Err
      });
    }
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: liveOut.depositAddress, memo: liveOut.memo || null, originTxHash: sendBridge.txHash,
      followUp: destFollow, stepIdx: smartStep + 1 < ctx.stepsCount ? smartStep + 1 : smartStep,
      stepChain: 'near', activateNext: false, guardCanRun: true, checkActiveWallet: true, saveWithWalletId: true
    });
    return { handled: true };
  }

  throw new Error(tr('暂不支持该智能路由阶段', 'Unsupported smart route stage'));
}
