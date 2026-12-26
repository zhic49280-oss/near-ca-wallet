// Domain 层 · Swap PRL 复合路由执行器（Sub-route A / P / B / C）。
//
// 类型口径：ctx/ports 形状见 ./exec-runner-types.ts；阶段金额经 planStageSweep 守恒核对，
// 失败一律走 recordSwapStageFailureAndThrow 落 follow-up（可续接），不在这里吞错或补默认金额。
import { buildSwapActivityRecord as buildSwapActivityRecordRaw, planNep141DepositAmount as planNep141DepositAmountRaw } from './execution.ts';
import { isOneClickRoute as isOneClickRouteRaw } from './route-plan.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import { buildDestDexFollowUp as buildDestDexFollowUpRaw, buildPearlBridgeFollowUp as buildPearlBridgeFollowUpRaw } from './recovery.ts';
import { describeStageBalanceError } from './stage-amount.ts';
import { planStageSweep } from './exec-sequence.ts';
import { requireSwapTxHash as requireSwapTxHashRaw, requireBridgeDeposit as requireBridgeDepositRaw } from './exec-guard.ts';
import {
  commitInTransitSwapOrder as commitInTransitSwapOrderRaw,
  finishSameChainSwapSuccess as finishSameChainSwapSuccessRaw,
  recordSwapStageFailureAndThrow as recordSwapStageFailureAndThrowRaw
} from './exec-runner-shared.ts';
import type {
  SwapDclQuote,
  SwapEvmBalances,
  SwapExecConstants,
  SwapExecContext,
  SwapExecPorts,
  SwapIntentQuote,
  SwapNep141Map,
  SwapQuote,
  SwapRouteResult,
  SwapSolBalances,
  SwapToken,
  SwapTxResult
} from './exec-runner-types.ts';

type TrFn = (zh: string, en: string) => string;

/** NEP-141 存款金额计划（execution.planNep141DepositAmount 的真实字段集）。 */
interface Nep141DepositPlan {
  ok: boolean;
  code?: string | null;
  amountRaw?: string;
  amountHuman: string;
  availableHuman: number | null;
}

// 同层 .mjs 的 1:1 调用契约：默认值会让 tsc 把参数推成 null 窄类型，这里按真实调用形状重新声明；
// 运行期仍是同一个函数对象，调用点与迁移前逐字一致。
const buildSwapActivityRecord = buildSwapActivityRecordRaw as unknown as (args: { fromSymbol?: string; toSymbol?: string; chain?: string; amount?: number | null; txHash?: string; stageLabel?: string }) => unknown;
const planNep141DepositAmount = planNep141DepositAmountRaw as unknown as (args: { amountRaw: string | null | undefined; decimals: number; availableHuman: number | null }) => Nep141DepositPlan;
const isOneClickRoute = isOneClickRouteRaw as unknown as (quote: SwapQuote) => boolean;
const buildDestDexFollowUp = buildDestDexFollowUpRaw as unknown as (args: { chain: string; toToken: SwapToken; expectedInRaw: string; reserve: string; preSolLamports: string | number | null | undefined; preNativeRaw: string | number | null | undefined; slippageBps: number }) => Record<string, unknown>;
const buildPearlBridgeFollowUp = buildPearlBridgeFollowUpRaw as unknown as (args: { originAsset: string; hubContract: string; destinationAsset: string; recipient: string; expectedInRaw: string | null | undefined; slippageBps: number; toSymbol: string }) => Record<string, unknown>;
const requireSwapTxHash = requireSwapTxHashRaw as unknown as (result: SwapTxResult | undefined, opts: { t: TrFn; stageKey?: string; operation?: string }) => void;
const requireBridgeDeposit = requireBridgeDepositRaw as unknown as (result: SwapIntentQuote | undefined, opts: { t: TrFn; stageKey?: string; zhMessage?: string; enMessage?: string }) => void;
const commitInTransitSwapOrder = commitInTransitSwapOrderRaw as unknown as (ctx: SwapExecContext, ports: SwapExecPorts, opts: Record<string, unknown>) => Promise<unknown>;
const finishSameChainSwapSuccess = finishSameChainSwapSuccessRaw as unknown as (ctx: SwapExecContext, ports: SwapExecPorts, opts: { txHash: string; chain?: string; stepIdx?: number }) => void;
const recordSwapStageFailureAndThrow = recordSwapStageFailureAndThrowRaw as unknown as (ctx: SwapExecContext, ports: SwapExecPorts, opts: Record<string, unknown>) => never;

const DEFAULT_T: TrFn = (zh, en) => String(zh || en || '');

function buildPearlFollowUp(constants: SwapExecConstants, toToken: SwapToken, recipient: string, expectedInRaw: string | null | undefined, slippageBps: number): Record<string, unknown> {
  return buildPearlBridgeFollowUp({
    originAsset: constants.PRL_NEAR_ASSET_ID,
    hubContract: constants.PRL_NEAR_CONTRACT,
    destinationAsset: constants.PRL_PEARL_ASSET_ID,
    recipient,
    expectedInRaw,
    slippageBps,
    toSymbol: toToken.symbol
  });
}

/** PRL 多段路由执行（A: NEAR->PRL(L1), P: PRL->NEAR Ref, B: PRL(NEAR)->外链/DCL, C: 外链->PRL）。 */
export async function runPrlSwapRoutes(ctx: SwapExecContext, ports: SwapExecPorts): Promise<SwapRouteResult> {
  const tr = ports.t || DEFAULT_T;
  const {
    wallet, nearId, fromToken, toToken, amt, amtStr, amountRaw, avail,
    originGasOverride, slippageBps, gasReserveMode, activeQuote, recipient, refundTo,
    originIsPrl, destIsPrl, constants
  } = ctx;

  const isDirect1ClickPrl = Boolean((originIsPrl !== destIsPrl) && activeQuote && isOneClickRoute(activeQuote));
  if (isDirect1ClickPrl) return { handled: false };

  // Sub-route A: NEAR Token -> PRL (Pearl L1) via Ref Finance -> 1Click bridge
  if (!originIsPrl && destIsPrl && toToken.blockchain === 'prl' && fromToken.blockchain === 'near') {
    ctx.advanceStep(0, 'active');
    const refRes = await ports.executeNearRefFinanceSwap({
      tokenIn: fromToken.contractAddress || 'wrap.near',
      tokenOut: constants.PRL_NEAR_CONTRACT,
      amountRaw,
      slippageBps,
      tokenBalance: avail,
      inputDecimals: fromToken.decimals,
      tokenSymbol: fromToken.symbol
    });
    ctx.advanceStep(0, 'done', { txHash: refRes.txHash, chain: 'near' });
    ctx.advanceStep(1, 'active');
    const prlOutRaw = refRes.amountOut || (activeQuote && activeQuote.refQuote && activeQuote.refQuote.amountOut);
    const bridgeQuote = await ports.quoteIntentSwapOrWithdraw({
      originAsset: constants.PRL_NEAR_ASSET_ID,
      destinationAsset: constants.PRL_PEARL_ASSET_ID,
      amountRaw: prlOutRaw,
      slippageBps,
      recipient,
      refundTo: nearId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry: false
    }).catch((err) => ({ ok: false, error: err && err.message ? err.message : 'Bridge quote failed' } as SwapIntentQuote));
    if (!bridgeQuote.ok || !bridgeQuote.depositAddress) {
      const followUp = buildPearlFollowUp(constants, toToken, recipient, prlOutRaw, slippageBps);
      const routeErr = new Error(ports.toUserFriendlyError!(bridgeQuote.error, '获取 PRL 跨链桥路由失败，请点击订单卡片中的“继续执行下一步”重试', 'Failed to get PRL bridge route; tap Resume in the order card'));
      recordSwapStageFailureAndThrow(ctx, ports, {
        originTxHash: refRes.txHash,
        fallbackPrefix: 'near_prl',
        errorText: ports.toUserFriendlyError!(bridgeQuote.error, '获取 PRL 跨链桥路由失败，请点击继续重试', 'Failed to get PRL bridge route; tap Resume to retry'),
        followUp,
        cause: routeErr
      });
    }
    const realPrlBal = await ports.readNearNep141Balance(constants.PRL_NEAR_CONTRACT, 8);
    const prlDeposit = planNep141DepositAmount({ amountRaw: prlOutRaw, decimals: 8, availableHuman: realPrlBal });
    if (!prlDeposit.ok) {
      throw new Error(prlDeposit.code === 'SWAP_DEPOSIT_BALANCE_SHORT'
        ? tr(`PRL 余额不足 (当前可用: ${prlDeposit.availableHuman}，需要: ${prlDeposit.amountHuman})`, `Insufficient PRL (available: ${prlDeposit.availableHuman}, required: ${prlDeposit.amountHuman})`)
        : tr('兑换后未获得预期 PRL 数量', 'Missing PRL amount after swap'));
    }
    let sendBridge!: SwapTxResult;
    try {
      sendBridge = await ports.executeNearNep141Transfer({
        tokenContract: constants.PRL_NEAR_CONTRACT,
        receiverId: bridgeQuote.depositAddress,
        amount: prlDeposit.amountHuman,
        decimals: 8,
        tokenSymbol: 'PRL',
        tokenBalance: realPrlBal
      });
    } catch (bridgeErr) {
      recordSwapStageFailureAndThrow(ctx, ports, {
        originTxHash: refRes.txHash,
        fallbackPrefix: 'near_prl',
        errorText: ports.describeStage2PrlBridgeFailure
          ? ports.describeStage2PrlBridgeFailure(bridgeErr)
          : ports.toUserFriendlyError!(bridgeErr, '第一阶段已换出 PRL，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to PRL; tap Resume for Stage 2'),
        followUp: buildPearlFollowUp(constants, toToken, recipient, prlOutRaw, slippageBps),
        cause: bridgeErr
      });
    }
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: bridgeQuote.depositAddress,
      originTxHash: sendBridge.txHash,
      orderFromSymbol: 'PRL',
      orderToSymbol: 'PRL',
      stepIdx: 1,
      stepChain: 'near',
      activateNext: false
    });
    return { handled: true, route: 'prl_a' };
  }

  // Sub-route P: PRL -> NEAR-chain token via Ref multi-hop
  if (originIsPrl && !destIsPrl && toToken.blockchain === 'near' && toToken.contractAddress
      && activeQuote?.compositeType === 'PRL_TO_NEAR_REF' && activeQuote.refQuote) {
    const refQ = activeQuote.refQuote;
    if (fromToken.blockchain === 'near') {
      ctx.advanceStep(0, 'active');
      const res = await ports.executeNearRefFinanceSwap({
        routeData: refQ.routeData,
        actions: refQ.actions,
        poolIds: refQ.poolIds,
        minAmountOut: refQ.minAmountOut,
        tokenIn: constants.PRL_NEAR_CONTRACT,
        tokenOut: toToken.contractAddress,
        amountRaw,
        slippageBps,
        tokenBalance: avail,
        inputDecimals: 8,
        tokenSymbol: 'PRL'
      });
      finishSameChainSwapSuccess(ctx, ports, { txHash: res.txHash, chain: 'near' });
      return { handled: true, route: 'prl_p_near' };
    }
    const bridgeLive = await ports.quoteIntentSwapOrWithdraw({
      originAsset: fromToken.assetId,
      destinationAsset: constants.PRL_NEAR_ASSET_ID,
      amountRaw,
      slippageBps,
      recipient: nearId,
      refundTo,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry: false
    });
    requireBridgeDeposit(bridgeLive, { t: tr, stageKey: 'prl_origin_deposit', zhMessage: '创建 PRL 跨链订单失败', enMessage: 'Failed to create PRL bridge order' });
    ctx.advanceStep(0, 'active');
    const bridgeTx = await ports.broadcastOriginDepositTx({
      fromToken, amt: amtStr, avail, depositAddress: bridgeLive.depositAddress, gasOverride: originGasOverride
    });
    requireSwapTxHash(bridgeTx, { t: tr, stageKey: 'prl_origin_deposit' });
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: bridgeLive.depositAddress,
      memo: bridgeLive.memo || null,
      originTxHash: bridgeTx.txHash,
      stepIdx: 0,
      stepChain: fromToken.blockchain,
      activateNext: true,
      followUp: {
        followUpRefSwap: {
          tokenIn: constants.PRL_NEAR_CONTRACT,
          tokenOut: toToken.contractAddress,
          amountUsdcRaw: bridgeLive.amountOut,
          slippageBps,
          inputDecimals: 8,
          tokenSymbol: 'PRL'
        }
      }
    });
    return { handled: true, route: 'prl_p_bridge' };
  }

  // Sub-route B: PRL (NEAR) -> External chain or NEAR DCL (QTC)
  if (originIsPrl && !destIsPrl && fromToken.blockchain === 'near') {
    const preUsdc = await ports.fetchNearNep141Balances(nearId, { usdc: constants.NEAR_USDC_CONTRACT }).catch(() => null);
    const preUsdcEntry = preUsdc && preUsdc.usdc;
    const preUsdcRaw = preUsdcEntry && preUsdcEntry.raw != null ? BigInt(preUsdcEntry.raw) : null;
    const step1Q = (activeQuote && activeQuote.refQuote)
      ? activeQuote.refQuote
      : await ports.quoteNearRefFinanceSwap({
          tokenIn: constants.PRL_NEAR_CONTRACT,
          tokenOut: constants.NEAR_USDC_CONTRACT,
          amountRaw,
          slippageBps
        });
    if (!step1Q.ok || !step1Q.amountOut) {
      throw new Error(step1Q.error || tr('暂无可用兑换路径', 'No swap route available'));
    }
    ctx.advanceStep(0, 'active');
    const refPrlRes = await ports.executeNearRefFinanceSwap({
      routeData: step1Q.routeData,
      actions: step1Q.actions,
      tokenIn: constants.PRL_NEAR_CONTRACT,
      tokenOut: constants.NEAR_USDC_CONTRACT,
      amountRaw,
      slippageBps,
      tokenBalance: avail,
      inputDecimals: 8,
      tokenSymbol: 'PRL'
    });
    ctx.advanceStep(0, 'done', { txHash: refPrlRes.txHash, chain: 'near' });
    if (ctx.stepsCount > 1) ctx.advanceStep(1, 'active');
    ports.recordActivity(buildSwapActivityRecord({
      fromSymbol: fromToken.symbol, toSymbol: 'USDC', chain: 'near', amount: amt, txHash: refPrlRes.txHash, stageLabel: 'Stage 1'
    }));

    const postUsdc = await ports.fetchNearNep141Balances(nearId, { usdc: constants.NEAR_USDC_CONTRACT }).catch(() => null);
    const stageUsdc = planStageSweep({ preRaw: preUsdcRaw, postRaw: postUsdc?.usdc?.raw, expectedRaw: step1Q.amountOut || step1Q.minAmountOut || '0' });
    if (!stageUsdc.ok) throw new Error(describeStageBalanceError({ subject: 'USDC', txHash: refPrlRes?.txHash }, tr));
    const sendUsdcRaw = stageUsdc.sendRaw;

    if ((activeQuote?.compositeType === 'PRL_TO_NEAR_DCL' || toToken.assetId === constants.QTC_NEAR_ASSET_ID) && ports.hasNearDclPoolSwap) {
      const dclCheck = await ports.quoteNearDclPoolSwap({
        tokenIn: constants.NEAR_USDC_CONTRACT,
        tokenOut: constants.QTC_NEAR_CONTRACT,
        amountRaw: sendUsdcRaw,
        slippageBps
      }).catch(() => null);
      if (dclCheck && dclCheck.ok) {
        try {
          const realUsdcBal = await ports.readNearNep141Balance(constants.NEAR_USDC_CONTRACT, 6);
          const dclRes = await ports.executeNearDclPoolSwap({
            poolIds: dclCheck.poolIds,
            tokenIn: constants.NEAR_USDC_CONTRACT,
            tokenOut: constants.QTC_NEAR_CONTRACT,
            amountRaw: sendUsdcRaw,
            minAmountOut: dclCheck.minAmountOut,
            slippageBps,
            tokenBalance: realUsdcBal,
            inputDecimals: 6,
            tokenSymbol: 'USDC'
          });
          finishSameChainSwapSuccess(ctx, ports, { txHash: dclRes.txHash, chain: 'near', stepIdx: 1 });
          return { handled: true, route: 'prl_b_dcl' };
        } catch (dclErr) {
          recordSwapStageFailureAndThrow(ctx, ports, {
            originTxHash: refPrlRes.txHash,
            fallbackPrefix: 'near_dcl',
            errorText: ports.toUserFriendlyError!(dclErr, '后续兑换暂未完成，请点击继续重试', 'Follow-up swap incomplete; tap Resume to retry'),
            followUp: {
              followUpDclSwap: {
                tokenIn: constants.NEAR_USDC_CONTRACT,
                tokenOut: constants.QTC_NEAR_CONTRACT,
                amountRaw: sendUsdcRaw,
                slippageBps,
                toSymbol: toToken.symbol
              }
            },
            cause: dclErr
          });
        }
      }
    }

    const isRelaySolDex = activeQuote?.compositeType === 'CROSS_CHAIN_TO_SOL_DEX';
    const isRelayEvmDex = activeQuote?.compositeType === 'CROSS_CHAIN_TO_EVM_DEX';
    const step2DestAsset = (isRelaySolDex || isRelayEvmDex) ? activeQuote.intermediaryAssetId : toToken.assetId;
    const step2Recip = isRelaySolDex ? wallet.solAddress : (isRelayEvmDex ? wallet.evmAddress : recipient);
    if (!step2Recip) throw new Error(tr('缺少目标链接收地址', 'Missing destination address'));

    const preSolSnapshot = isRelaySolDex ? await ports.fetchSolanaBalances(step2Recip, []).catch(() => null) : null;
    const preEvmSnapshot = isRelayEvmDex ? await ports.fetchEvmBalances(toToken.blockchain, step2Recip).catch(() => null) : null;

    let step2Live!: SwapIntentQuote;
    let sendTx!: SwapTxResult;
    try {
      step2Live = await ports.quoteIntentSwapOrWithdraw({
        originAsset: constants.NEAR_USDC_ASSET_ID,
        destinationAsset: step2DestAsset,
        amountRaw: sendUsdcRaw,
        slippageBps,
        recipient: step2Recip,
        refundTo: nearId,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: false
      });
      requireBridgeDeposit(step2Live, { t: tr, stageKey: 'near_swap', zhMessage: '创建跨链订单失败，请重试', enMessage: 'Failed to create cross-chain order' });
      const realStep2UsdcBal = await ports.readNearNep141Balance(constants.NEAR_USDC_CONTRACT, 6);
      const step2Deposit = planNep141DepositAmount({ amountRaw: sendUsdcRaw, decimals: 6, availableHuman: realStep2UsdcBal });
      if (!step2Deposit.ok) {
        throw new Error(step2Deposit.code === 'SWAP_DEPOSIT_BALANCE_SHORT'
          ? tr(`NEAR USDC 余额不足 (当前可用: ${step2Deposit.availableHuman}，需要: ${step2Deposit.amountHuman})`, `Insufficient NEAR USDC (available: ${step2Deposit.availableHuman}, required: ${step2Deposit.amountHuman})`)
          : tr('第一阶段换出的 USDC 数量不完整', 'Stage 1 USDC amount is incomplete'));
      }
      sendTx = await ports.executeNearNep141Transfer({
        tokenContract: constants.NEAR_USDC_CONTRACT,
        receiverId: step2Live.depositAddress,
        amount: step2Deposit.amountHuman,
        decimals: 6,
        tokenSymbol: 'USDC',
        tokenBalance: realStep2UsdcBal
      });
    } catch (s2Err) {
      const s2Reserve = ports.getTargetChainGasReserveInfo(gasReserveMode || 'auto', activeQuote).selectedReserve;
      const relayFollow = (isRelaySolDex || isRelayEvmDex) ? buildDestDexFollowUp({
        chain: isRelaySolDex ? 'sol' : String(toToken.blockchain || '').toLowerCase(),
        toToken,
        expectedInRaw: String(step2Live?.amountOut || activeQuote?.intermediaryRaw || '0'),
        reserve: s2Reserve,
        preSolLamports: isRelaySolDex ? preSolSnapshot?.nativeLamports : null,
        preNativeRaw: isRelayEvmDex ? preEvmSnapshot?.nativeRaw : null,
        slippageBps
      }) : {};
      recordSwapStageFailureAndThrow(ctx, ports, {
        originTxHash: refPrlRes.txHash,
        fallbackPrefix: 'near_usdc_bridge',
        errorText: ports.toUserFriendlyError!(s2Err, '第一阶段已换出 NEAR USDC，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to NEAR USDC; tap Resume for Stage 2'),
        followUp: {
          followUpBridgeOut: {
            originAsset: constants.NEAR_USDC_ASSET_ID,
            hubContract: constants.NEAR_USDC_CONTRACT,
            hubDecimals: 6,
            destinationAsset: step2DestAsset,
            recipient: step2Recip,
            expectedInRaw: sendUsdcRaw,
            slippageBps,
            toSymbol: toToken.symbol,
            ...relayFollow
          }
        },
        cause: s2Err
      });
    }

    const subBReserve = ports.getTargetChainGasReserveInfo(gasReserveMode || 'auto', activeQuote).selectedReserve;
    const destFollow = (isRelaySolDex || isRelayEvmDex) ? buildDestDexFollowUp({
      chain: isRelaySolDex ? 'sol' : String(toToken.blockchain || '').toLowerCase(),
      toToken,
      expectedInRaw: String(step2Live.amountOut || '0'),
      reserve: subBReserve,
      preSolLamports: isRelaySolDex ? String(preSolSnapshot?.nativeLamports || '0') : null,
      preNativeRaw: isRelayEvmDex ? String(preEvmSnapshot?.nativeRaw || '0') : null,
      slippageBps
    }) : {};
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: step2Live.depositAddress,
      memo: step2Live.memo || null,
      originTxHash: sendTx.txHash,
      orderFromSymbol: 'PRL',
      followUp: destFollow,
      stepIdx: 1,
      stepChain: 'near',
      activateNext: false
    });
    return { handled: true, route: 'prl_b_bridge' };
  }

  // Sub-route C: Non-Ref token -> PRL
  if (!originIsPrl && destIsPrl && (fromToken.blockchain !== 'near' || activeQuote?.compositeType === 'EXTERNAL_TO_PRL')) {
    const destNeedsPearlBridge = toToken.blockchain === 'prl';
    const liveQuote = await ports.quoteIntentSwapOrWithdraw({
      originAsset: fromToken.assetId,
      destinationAsset: constants.NEAR_USDC_ASSET_ID,
      amountRaw,
      slippageBps,
      recipient: nearId,
      refundTo,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      appFeeBps: PLATFORM_FEE_BPS,
      dry: false
    });
    requireBridgeDeposit(liveQuote, { t: tr, stageKey: 'origin_deposit', zhMessage: '创建跨链第一步订单失败', enMessage: 'Failed to create step 1 cross-chain order' });
    ctx.advanceStep(0, 'active');
    const txRes = await ports.broadcastOriginDepositTx({
      fromToken, amt: amtStr, avail, depositAddress: liveQuote.depositAddress, gasOverride: originGasOverride
    });
    requireSwapTxHash(txRes, { t: tr, stageKey: 'origin_deposit' });
    await commitInTransitSwapOrder(ctx, ports, {
      depositAddress: liveQuote.depositAddress,
      memo: liveQuote.memo || null,
      originTxHash: txRes.txHash,
      orderToSymbol: toToken.symbol || 'PRL',
      activityToSymbol: toToken.symbol || 'PRL',
      stepIdx: 0,
      stepChain: fromToken.blockchain,
      activateNext: true,
      followUp: {
        followUpRefSwap: {
          tokenIn: constants.NEAR_USDC_CONTRACT,
          tokenOut: constants.PRL_NEAR_CONTRACT,
          amountUsdcRaw: liveQuote.amountOut,
          slippageBps,
          inputDecimals: 6,
          tokenSymbol: 'USDC',
          followUpBridgeOut: destNeedsPearlBridge ? {
            originAsset: constants.PRL_NEAR_ASSET_ID,
            destinationAsset: constants.PRL_PEARL_ASSET_ID,
            hubContract: constants.PRL_NEAR_CONTRACT,
            hubDecimals: 8,
            hubSymbol: 'PRL',
            recipient
          } : null
        }
      }
    });
    return { handled: true, route: 'prl_c' };
  }

  return { handled: false };
}
