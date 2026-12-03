// Domain 层 · Swap 执行路由共用收口与目标链 Follow-up 构建器（纯编排，无私钥/DOM/直接 RPC）。
import { buildSwapActivityRecord } from './execution.ts';
import { buildSwapOrder as buildSwapOrderRaw, buildSwapFollowUpFailure as buildSwapFollowUpFailureRaw, buildDestDexFollowUp as buildDestDexFollowUpRaw } from './recovery.mjs';
import type { SwapExecContext, SwapExecPorts, SwapQuote, SwapSourcedQuote, SwapTxResult } from './exec-runner-types.ts';

type TrFn = (zh: string, en: string) => string;

/** 执行上下文（在共享类型之上补上收口读写到的编排字段）。 */
export interface RunnerCtx extends SwapExecContext {
  wallet: SwapExecContext['wallet'] & { id?: string };
  quoteData: RunnerQuote;
  activeQuote: RunnerQuote;
  constants: SwapExecContext['constants'] & { ARC_USDC_CONTRACT: string; BASE_USDC_EVM: string; BASE_USDC_1CLICK_ID: string };
  stepper: { finish: (ok: boolean, opts: Record<string, unknown>) => void };
  execSeq: { canRun: (index: number) => boolean } | null | undefined;
}

/** 执行期报价（在共享 SwapQuote 之上补上复合路由分支读取的字段）。 */
export interface RunnerQuote extends SwapQuote {
  bridgeQuote?: { provider?: string; transactionRequest?: unknown; amountOut?: string } | null;
  stage1DexQuote?: SwapSourcedQuote | null;
  stage3Quote?: unknown;
  baseOutRaw?: string;
  baseBridgeRaw?: string;
  [field: string]: unknown;
}

/** 执行端口（在共享端口之上补上收口使用的副作用端口）。 */
export interface RunnerPorts extends SwapExecPorts {
  now?: () => number;
  shortenAddr?: (addr: string | undefined) => string;
  setActiveOrder: (order: unknown) => void;
  saveActiveOrder: (order: unknown, ownerId?: string) => void;
  submitExternalDepositTxHash: (args: Record<string, unknown>) => Promise<unknown>;
  isCurrentActiveWallet: (walletId: string | undefined) => boolean;
  renderOrderCard: () => void;
  startPolling: (order: unknown) => void;
  showToast: (message: string) => void;
  refreshBalances: (force: boolean) => void;
  getEvmChainId?: (chain: string, fallback?: number) => number;
  hasExecuteEvmRawSteps?: boolean;
  hasEnsureNearNep141StorageRegistered?: boolean;
  hasConfidentialDeposit?: boolean;
  executeSolanaNativeTransfer?: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteRelayBridge?: (args: Record<string, unknown>) => Promise<RelayBridgeQuote>;
  executeEvmRawSteps?: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  ensureNearNep141StorageRegistered?: (args: Record<string, unknown>) => Promise<unknown>;
  runPrlRoutes?: (ctx: RunnerCtx) => Promise<{ handled: boolean; route?: string } | null | undefined>;
  runRelayRoutes?: (ctx: RunnerCtx) => Promise<{ handled: boolean; route?: string } | null | undefined>;
}

/** 中继桥报价（只读字段）。 */
export interface RelayBridgeQuote {
  ok?: boolean;
  error?: string;
  steps?: unknown[];
  amountOut?: string;
  [field: string]: unknown;
}

/** 跨链转出收口的入参。 */
export interface CommitInTransitOpts {
  depositAddress?: unknown;
  memo?: unknown;
  originTxHash?: string;
  status?: string;
  followUp?: Record<string, unknown> | null;
  stepIdx?: number;
  stepChain?: string;
  activateNext?: boolean;
  guardCanRun?: boolean;
  orderFromSymbol?: string;
  orderToSymbol?: string;
  activityToSymbol?: string;
  activityChain?: string;
  toastText?: string;
  checkActiveWallet?: boolean;
  saveWithWalletId?: boolean;
}

// 同层 .mjs 的 1:1 调用契约（recovery.mjs 属另一迁移批次，这里按实际调用形状收窄）。
const buildSwapOrder = buildSwapOrderRaw as unknown as (args: Record<string, unknown>) => unknown;
const buildSwapFollowUpFailure = buildSwapFollowUpFailureRaw as unknown as (args: Record<string, unknown>) => unknown;
const buildDestDexFollowUp = buildDestDexFollowUpRaw as unknown as (args: Record<string, unknown>) => Record<string, unknown>;

const DEFAULT_T: TrFn = (zh, en) => String(zh || en || '');
const DEFAULT_SHORTEN = (addr: string | undefined) => String(addr || '');

/** 跨链转出成功后的统一收口（推进 stepper / 落盘订单 / 记录流水 / 上报 hash / 轮询）。 */
export async function commitInTransitSwapOrder(ctx: RunnerCtx, ports: RunnerPorts, opts: CommitInTransitOpts = {}): Promise<unknown> {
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
export function finishSameChainSwapSuccess(ctx: RunnerCtx, ports: RunnerPorts, { txHash, chain, stepIdx = 0 }: { txHash?: string; chain?: string; stepIdx?: number } = {}): void {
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
export function recordSwapStageFailureAndThrow(ctx: RunnerCtx, ports: RunnerPorts, { originTxHash, fallbackPrefix, errorText, followUp, cause }: { originTxHash?: string; fallbackPrefix: string; errorText: string; followUp?: Record<string, unknown>; cause: unknown }): never {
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
export async function buildDestDexFollowUpPayload(ctx: RunnerCtx, ports: RunnerPorts, { chain, expectedInRaw, isNewSolAta = null }: { chain?: string; expectedInRaw?: string | number | null; isNewSolAta?: boolean | null } = {}): Promise<Record<string, unknown>> {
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
