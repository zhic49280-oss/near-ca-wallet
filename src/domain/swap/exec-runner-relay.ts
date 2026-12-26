import { SOL_1CLICK_ASSET_ID } from '../../shared/assets.ts';
// Domain 层 · Swap 超级聚合中继路由（SOL/EVM DEX ↔ Cross-Chain / Arc 委托）与直连 1Click 执行器。
import { buildSwapActivityRecord } from './execution.ts';
import { isOneClickRoute } from './route-plan.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import { buildPearlCrossChainFollowUp as buildPearlCrossChainFollowUpRaw } from './recovery.ts';
import { computeSolBridgeAmount, describeStageBalanceError } from './stage-amount.ts';
import { classifyPearlOriginFollowUp } from './exec-sequence.ts';
import { requireSwapTxHash, requireBridgeDeposit } from './exec-guard.ts';
import {
  commitInTransitSwapOrder,
  recordSwapStageFailureAndThrow,
  buildDestDexFollowUpPayload
} from './exec-runner-shared.ts';
import type { RunnerCtx, RunnerPorts } from './exec-runner-shared.ts';
import {
  runEvmToArcMainnet,
  runCrossChainToArcMainnet,
  runArcMainnetToCrossChain
} from './exec-runner-arc.ts';

type TrFn = (zh: string, en: string) => string;

// 同层 .mjs 的 1:1 调用契约（recovery.mjs 属另一迁移批次，这里按实际调用形状收窄）。
const buildPearlCrossChainFollowUp = buildPearlCrossChainFollowUpRaw as unknown as (args: Record<string, unknown>) => Record<string, unknown>;

const DEFAULT_T: TrFn = (zh, en) => String(zh || en || '');
const SOL_NATIVE_MINT = 'So11111111111111111111111111111111111111112';

async function runSolDexToCrossChain(ctx: RunnerCtx, ports: RunnerPorts): Promise<void> {
  const tr = ports.t || DEFAULT_T;
  const { wallet, nearId, fromToken, toToken, amt, amountRaw, avail, slippageBps, activeQuote, recipient } = ctx;
  const solAddr = wallet.solAddress;
  if (!solAddr) throw new Error(tr('缺少 Solana 收款地址', 'Missing Solana address'));
  const preSolRes = await ports.fetchSolanaBalances(solAddr, []).catch(() => null);
  const preLamports = preSolRes?.nativeLamports != null ? BigInt(preSolRes.nativeLamports) : null;

  const s1Quote = (activeQuote.stage1DexQuote && activeQuote.stage1DexQuote.outAmount)
    ? activeQuote.stage1DexQuote
    : await ports.quoteSolanaJupiterSwap({
        inputMint: fromToken.contractAddress,
        outputMint: SOL_NATIVE_MINT,
        amountRaw,
        slippageBps
      });
  ctx.advanceStep(0, 'active');
  const s1Tx = await ports.executeSolanaJupiterSwap({
    quoteResponse: s1Quote,
    wrapAndUnwrapSol: true,
    tokenBalance: avail,
    inputDecimals: fromToken.decimals
  });
  ctx.advanceStep(0, 'done', { txHash: s1Tx?.txHash, chain: 'sol' });
  ports.recordActivity(buildSwapActivityRecord({
    fromSymbol: fromToken.symbol, toSymbol: 'SOL', chain: 'sol', amount: amt, txHash: s1Tx?.txHash || '', stageLabel: 'Stage 1'
  }));

  if (s1Tx?.txHash && ports.hasWaitForSolanaTxConfirmation) {
    const s1Confirmed = await ports.waitForSolanaTxConfirmation(s1Tx.txHash, 45_000);
    if (!s1Confirmed) {
      throw new Error(tr(
        `第一阶段交易尚未确认，已暂停第二阶段以保护既有余额 (Tx: ${s1Tx.txHash})`,
        `Stage 1 tx not yet confirmed on-chain; Stage 2 paused to protect existing balance (Tx: ${s1Tx.txHash})`
      ));
    }
  }
  const postSolRes = await ports.fetchSolanaBalances(solAddr, []).catch(() => null);
  if (postSolRes && typeof postSolRes.nativeSol === 'number') {
    ports.syncWalletNativeBalance('sol', postSolRes.nativeSol);
  }
  const solGasReserve = ports.getNativeGasReserve('sol', 0.002);
  const reserveLamports = BigInt(ports.toBaseUnits(String(solGasReserve), 9));
  const solBridge = computeSolBridgeAmount({
    preLamports,
    postLamports: postSolRes?.nativeLamports,
    expectedLamports: s1Quote.outAmount || '0',
    reserveLamports: reserveLamports.toString()
  });
  if (!solBridge.ok) {
    throw new Error(solBridge.code === 'SWAP_STAGE_BALANCE_UNCHANGED'
      ? describeStageBalanceError({ subject: 'SOL', txHash: s1Tx?.txHash }, tr)
      : tr('SOL 余额不足以执行跨链第二阶段', 'Insufficient SOL for Stage 2 bridge'));
  }
  const sendLamports = BigInt(solBridge.sendLamports);

  let stage2Live;
  let sendSolTx;
  ctx.advanceStep(1, 'active');
  try {
    stage2Live = await ports.quoteIntentSwapOrWithdraw({
      originAsset: SOL_1CLICK_ASSET_ID,
      destinationAsset: toToken.assetId,
      amountRaw: sendLamports.toString(),
      slippageBps,
      recipient,
      refundTo: solAddr,
      nearAccountId: nearId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry: false
    });
    requireBridgeDeposit(stage2Live, { t: tr, stageKey: 'sol_bridge_out', zhMessage: '第二阶段跨链下单失败', enMessage: 'Stage 2 cross-chain order failed' });
    sendSolTx = await ports.executeSolanaNativeTransfer!({
      toAddress: stage2Live.depositAddress,
      amountSol: Number(ports.fromBaseUnits(sendLamports.toString(), 9)),
      gasBuffer: solGasReserve
    });
  } catch (s2Err) {
    recordSwapStageFailureAndThrow(ctx, ports, {
      originTxHash: s1Tx?.txHash,
      fallbackPrefix: 'sol_bridge',
      errorText: ports.toUserFriendlyError!(s2Err, '第一步已换出 SOL，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to SOL; tap Resume for Stage 2'),
      followUp: {
        followUpBaseOneClick: null,
        followUpSolBridgeOut: {
          destinationAsset: toToken.assetId,
          amountRaw: sendLamports.toString(),
          recipient,
          slippageBps,
          toSymbol: toToken.symbol
        }
      },
      cause: s2Err
    });
  }
  await commitInTransitSwapOrder(ctx, ports, {
    depositAddress: stage2Live.depositAddress,
    memo: stage2Live.memo,
    originTxHash: sendSolTx.txHash,
    stepIdx: 1,
    stepChain: 'sol',
    activateNext: true
  });
}

async function runCrossChainToDestDex(ctx: RunnerCtx, ports: RunnerPorts, targetChain: string): Promise<void> {
  const tr = ports.t || DEFAULT_T;
  const { wallet, nearId, fromToken, amtStr, amountRaw, avail, originGasOverride, slippageBps, activeQuote, refundTo } = ctx;
  const isSol = targetChain === 'sol';
  const recip = isSol ? wallet.solAddress : wallet.evmAddress;
  if (!recip) throw new Error(isSol ? tr('缺少 Solana 收款地址', 'Missing Solana address') : tr('缺少 EVM 收款地址', 'Missing EVM address'));

  const destAsset = isSol ? (activeQuote.intermediaryAssetId || SOL_1CLICK_ASSET_ID) : activeQuote.intermediaryAssetId;
  const liveQuote = await ports.quoteIntentSwapOrWithdraw({
    originAsset: fromToken.assetId,
    destinationAsset: destAsset,
    amountRaw,
    slippageBps,
    recipient: recip,
    refundTo,
    nearAccountId: nearId,
    depositType: 'ORIGIN_CHAIN',
    recipientType: 'DESTINATION_CHAIN',
    dry: false
  });
  requireBridgeDeposit(liveQuote, {
    t: tr,
    stageKey: 'origin_deposit',
    zhMessage: isSol ? '创建第一阶段跨链订单失败' : '创建 EVM 第一阶段跨链订单失败',
    enMessage: isSol ? 'Failed to create Stage 1 SOL order' : 'Failed to create Stage 1 EVM order'
  });
  const followUp = await buildDestDexFollowUpPayload(ctx, ports, {
    chain: targetChain,
    expectedInRaw: String(liveQuote.amountOut || activeQuote.intermediaryRaw || '0')
  });
  ctx.advanceStep(0, 'active');
  const txRes = await ports.broadcastOriginDepositTx({
    fromToken, amt: amtStr, avail, depositAddress: liveQuote.depositAddress, gasOverride: originGasOverride
  });
  requireSwapTxHash(txRes, { t: tr, stageKey: 'origin_deposit' });
  await commitInTransitSwapOrder(ctx, ports, {
    depositAddress: liveQuote.depositAddress,
    memo: liveQuote.memo,
    originTxHash: txRes.txHash,
    followUp,
    stepIdx: 0,
    stepChain: fromToken.blockchain,
    activateNext: true
  });
}

/** Super-Aggregator 中继与直连 1Click 路由分发器。 */
export async function runRelaySwapRoutes(ctx: RunnerCtx, ports: RunnerPorts): Promise<{ handled: boolean; route: string }> {
  const tr = ports.t || DEFAULT_T;
  const { wallet, nearId, fromToken, toToken, amtStr, amountRaw, avail, originGasOverride, slippageBps, gasReserveMode, activeQuote, recipient, refundTo, originIsPrl, destIsPrl, constants } = ctx;
  const compType = activeQuote?.compositeType;

  if (compType === 'SOL_DEX_TO_CROSS_CHAIN') { await runSolDexToCrossChain(ctx, ports); return { handled: true, route: 'sol_dex_out' }; }
  if (compType === 'CROSS_CHAIN_TO_SOL_DEX') { await runCrossChainToDestDex(ctx, ports, 'sol'); return { handled: true, route: 'to_sol_dex' }; }
  if (compType === 'CROSS_CHAIN_TO_EVM_DEX') { await runCrossChainToDestDex(ctx, ports, String(toToken.blockchain || '').toLowerCase()); return { handled: true, route: 'to_evm_dex' }; }
  if (compType === 'EVM_TO_ARC_MAINNET' && ports.hasExecuteEvmRawSteps) { await runEvmToArcMainnet(ctx, ports); return { handled: true, route: 'evm_to_arc' }; }
  if (compType === 'CROSS_CHAIN_TO_ARC_MAINNET') { await runCrossChainToArcMainnet(ctx, ports); return { handled: true, route: 'to_arc' }; }
  if (compType === 'ARC_MAINNET_TO_CROSS_CHAIN' && ports.hasExecuteEvmRawSteps) { await runArcMainnetToCrossChain(ctx, ports); return { handled: true, route: 'arc_to_cross' }; }

  // Cross-Chain 1Click Route (direct L1-to-L1 or Pearl PRL origin follow-up)
  const isDirect1ClickPrl = Boolean((originIsPrl !== destIsPrl) && activeQuote && isOneClickRoute(activeQuote));
  const pearl = classifyPearlOriginFollowUp({
    originIsPrl, destIsPrl, fromBlockchain: fromToken.blockchain, toBlockchain: toToken.blockchain,
    toAssetId: toToken.assetId, toContractAddress: toToken.contractAddress,
    qtcNearAssetId: constants.QTC_NEAR_ASSET_ID, prlNearContract: constants.PRL_NEAR_CONTRACT, isDirect1Click: isDirect1ClickPrl
  });
  const effectiveDestAsset = pearl.destAssetMode === 'prl_near' ? constants.PRL_NEAR_ASSET_ID : toToken.assetId;
  const effectiveRecipient = pearl.recipientMode === 'near' ? nearId : recipient;
  const nowMs = typeof ports.now === 'function' ? ports.now() : Date.now();

  const liveQuote = await ports.quoteIntentSwapOrWithdraw({
    originAsset: fromToken.assetId, destinationAsset: effectiveDestAsset, amountRaw, slippageBps,
    recipient: effectiveRecipient, refundTo, depositType: 'ORIGIN_CHAIN', recipientType: 'DESTINATION_CHAIN',
    appFeeBps: PLATFORM_FEE_BPS,
    deadlineIso: fromToken.blockchain === 'btc' ? new Date(nowMs + 90 * 60 * 1000).toISOString() : undefined,
    dry: false
  });
  requireBridgeDeposit(liveQuote, { t: tr, stageKey: 'origin_deposit', zhMessage: '创建跨链订单失败', enMessage: 'Failed to create cross-chain order' });

  if (!pearl.followUp && toToken.blockchain === 'near' && toToken.contractAddress && effectiveRecipient === nearId && ports.hasEnsureNearNep141StorageRegistered) {
    await ports.ensureNearNep141StorageRegistered!({ accountId: nearId, tokenContract: toToken.contractAddress }).catch(() => {});
  }

  const isRelaySolDexPre = pearl.external && compType === 'CROSS_CHAIN_TO_SOL_DEX';
  const isRelayEvmDexPre = pearl.external && compType === 'CROSS_CHAIN_TO_EVM_DEX';
  const preRelaySolSnapshot = (isRelaySolDexPre && wallet.solAddress) ? await ports.fetchSolanaBalances(wallet.solAddress, []).catch(() => null) : null;
  const preRelayEvmSnapshot = (isRelayEvmDexPre && wallet.evmAddress) ? await ports.fetchEvmBalances(toToken.blockchain, wallet.evmAddress).catch(() => null) : null;

  ctx.advanceStep(0, 'active');
  const txRes = await ports.broadcastOriginDepositTx({
    fromToken, amt: amtStr, avail, depositAddress: liveQuote.depositAddress, gasOverride: originGasOverride
  });
  requireSwapTxHash(txRes, { t: tr, stageKey: 'origin_deposit' });

  const followUpRefSwap = pearl.followUp
    ? buildPearlCrossChainFollowUp({
        kind: pearl.kind,
        prlNearContract: constants.PRL_NEAR_CONTRACT,
        nearUsdcContract: constants.NEAR_USDC_CONTRACT,
        nearUsdcAssetId: constants.NEAR_USDC_ASSET_ID,
        qtcNearContract: constants.QTC_NEAR_CONTRACT,
        toToken,
        amountOut: liveQuote.amountOut,
        slippageBps,
        recipient,
        solAddress: wallet.solAddress,
        evmAddress: wallet.evmAddress,
        isRelaySolDex: compType === 'CROSS_CHAIN_TO_SOL_DEX',
        isRelayEvmDex: compType === 'CROSS_CHAIN_TO_EVM_DEX',
        intermediaryAssetId: activeQuote?.intermediaryAssetId,
        reserve: pearl.external ? ports.getTargetChainGasReserveInfo(gasReserveMode || 'auto', activeQuote).selectedReserve : 0,
        preSolLamports: preRelaySolSnapshot?.nativeLamports,
        preNativeWei: preRelayEvmSnapshot?.nativeRaw,
        intermediaryRaw: activeQuote?.intermediaryRaw || liveQuote.amountOut || '0'
      })
    : null;

  await commitInTransitSwapOrder(ctx, ports, {
    depositAddress: liveQuote.depositAddress,
    memo: liveQuote.memo || null,
    originTxHash: txRes.txHash,
    stepIdx: 0,
    stepChain: fromToken.blockchain,
    activateNext: true,
    followUp: followUpRefSwap ? { followUpRefSwap } : {}
  });
  return { handled: true, route: 'oneclick' };
}
