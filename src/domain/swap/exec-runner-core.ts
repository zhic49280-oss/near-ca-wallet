// Domain 层 · Swap 主执行控制器（前置校验 → 报价/TTL → 风险/授权 → 签名与路由分发 → 失败中止与清理）。
// 不触碰 DOM、私钥/助记词、存储键；一切副作用通过注入 ports 执行。
import {
  planSwapPreflight,
  describeSwapPreflightError,
  assessSwapRisk,
  describeSwapRiskLines,
  buildSwapImpactPromptSuffix
} from './preflight.ts';
import type { SwapImpactLike } from './preflight.ts';
import { shouldBlockThirdPartySwap } from './route-plan.ts';
import { shouldBlockNewSwap } from './recovery.ts';
import { resolveExecStageKeys, createSwapExecJournal } from './exec-sequence.ts';
import type { StageKeyLike } from './exec-sequence.ts';
import {
  runSameChainSwapRoute,
  runConfidentialSwapRoute,
  runSmartHubSwapRoute
} from './exec-runner-smart.ts';
import type { SwapExecPorts, SwapToken } from './exec-runner-types.ts';
import type { RunnerCtx, RunnerQuote } from './exec-runner-shared.ts';

type TrFn = (zh: string, en: string) => string;

/** 执行入口的输入（exec-core 在发网络前组装完成）。 */
export interface SwapCoreInput {
  wallet: {
    id?: string;
    name?: string;
    nearNamedAccount?: string;
    nearAddress?: string;
    solAddress?: string;
    evmAddress?: string;
    [field: string]: unknown;
  };
  fromToken: SwapToken;
  toToken: SwapToken;
  amt: number;
  amtStr: string;
  avail: number;
  effectiveAvail: number;
  isNative: boolean;
  gasBuf: number | null;
  originGasOverride: { gasBuffer: number; meta: Record<string, unknown> } | null;
  deferExpiredLiveGasCheck: boolean;
  minNativeGas: number;
  nativeGasBal: number;
  baseEthBal: number;
  slippageBps: number;
  gasReserveMode: string;
  recipientInput: string;
  defaultToRecipient: string;
  defaultFromRecipient: string;
  isThirdParty: boolean;
  sameChainDex: boolean;
  originIsPrl: boolean;
  destIsPrl: boolean;
  constants: RunnerCtx['constants'];
}

/** 实时 Gas 复算结果（reconcileLiveGas 的真实输出）。 */
export interface ReconcileGasResult {
  ok: boolean;
  error?: string;
  gasPlan?: { gasBuffer: number | null; liveGas?: { meta?: Record<string, unknown> } | null } | null;
  effectiveAvail?: number;
  trimmed?: boolean;
  amt?: number;
  amtStr?: string;
  toastMsg?: string;
}

/** 交易流计划（buildTxFlowPlan 的真实输出）。 */
export interface SwapTxFlowPlan {
  previewConfig?: unknown;
  steps: Array<string | StageKeyLike>;
}

/** 交易 stepper（createTxStepperController 的真实输出）。 */
export interface SwapTxStepper {
  setStep: (index: number, status: string, opts?: unknown) => void;
  finish: (ok: boolean, opts: Record<string, unknown>) => void;
}

/** 执行核心端口（UI 组合根注入的全部副作用）。 */
export interface SwapCorePorts extends SwapExecPorts {
  now?: () => number;
  shortenAddr?: (addr: string | undefined) => string;
  toUserFriendlyError: (error: unknown, zh: string, en: string) => string;
  getQuoteData: () => RunnerQuote | null;
  clearQuoteData: () => void;
  getLastError: () => string;
  setSwapError: (message: string | undefined) => void;
  showToast: (message: string | undefined) => void;
  setExecuting: (flag: boolean) => void;
  setControlsDisabled: (flag: boolean) => void;
  updatePrimaryButtonState: () => void;
  fetchLiveQuote: () => Promise<unknown>;
  computePriceImpact: () => SwapImpactLike | null;
  doesRouteRequireSelfRecipient: (quote: RunnerQuote | null) => boolean;
  reconcileLiveGas?: (args: { amtStr: string; quoteData: RunnerQuote | null }) => Promise<ReconcileGasResult>;
  closeTxFlowModal: () => void;
  buildTxFlowPlan: (args: Record<string, unknown>) => SwapTxFlowPlan;
  openTxPreviewModalAsync: (config: unknown) => Promise<boolean>;
  showConfirmDialogAsync: (message: string, opts: Record<string, unknown>) => Promise<boolean>;
  verifySecurityAuthAsync: (prompt: string) => Promise<boolean>;
  createTxStepperController: (title: string, steps: Array<string | StageKeyLike>) => SwapTxStepper;
  ensureWalletSigningKeysAsync: () => Promise<unknown>;
  validateSufficientChainBalance: (args: Record<string, unknown>) => void;
  validateNearGasRequirement: (args: Record<string, unknown>) => void;
  quoteCrossChainWithDexRelay?: (args: Record<string, unknown>) => Promise<RunnerQuote | null>;
  hasConfidentialDeposit?: boolean;
  isActiveOrderResumable: () => boolean;
  clearSwapAmountAndQuote: () => void;
  runPrlRoutes?: (ctx: RunnerCtx) => Promise<{ handled: boolean; route?: string } | null | undefined>;
  runRelayRoutes?: (ctx: RunnerCtx) => Promise<{ handled: boolean; route?: string } | null | undefined>;
}

/** 执行结果（handled/route 决定 UI 收口，executed=false 时带 reason）。 */
export interface SwapCoreResult {
  executed: boolean;
  reason?: string;
  route?: string;
  error?: string;
}

const DEFAULT_T: TrFn = (zh, en) => String(zh || en || '');
const DEFAULT_SHORTEN = (addr: string | undefined) => String(addr || '');
const QUOTE_TTL_MS = 30_000;

/**
 * 执行一笔兑换：
 * 1) 本地余额/Gas/Base 中继前置校验（失败直接提示，不锁 UI、不发网络）；
 * 2) 报价拉取与 30 秒 TTL 校验、第三方收款拦截、实时 Gas 重算；
 * 3) 预览弹窗 → 高风险二次确认 → 生物识别/系统锁屏验证 → 二次 Gas/TTL 校验；
 * 4) 初始化 stepper 与执行日志 → 分发至同链 / 机密 / Smart Hub / PRL / Relay & 1Click。
 */
export async function runSwapExecutionCore({ input, ports }: { input: SwapCoreInput; ports: SwapCorePorts }): Promise<SwapCoreResult> {
  const tr = ports.t || DEFAULT_T;
  const nowFn = typeof ports.now === 'function' ? ports.now : Date.now;
  const {
    wallet,
    fromToken,
    toToken,
    avail,
    isNative,
    deferExpiredLiveGasCheck,
    minNativeGas,
    nativeGasBal,
    baseEthBal,
    slippageBps,
    gasReserveMode,
    recipientInput,
    defaultToRecipient,
    defaultFromRecipient,
    isThirdParty,
    sameChainDex,
    constants
  } = input;

  let { amt, amtStr, gasBuf, originGasOverride, effectiveAvail } = input;
  let quoteData = ports.getQuoteData();

  const preflight = planSwapPreflight({
    amountIn: amt,
    effectiveAvail,
    isNative,
    deferExpiredLiveGasCheck,
    gasBuffer: gasBuf,
    minNativeGas,
    nativeGasBal,
    chain: String(fromToken.blockchain || '').toLowerCase(),
    quoteData: quoteData || null,
    baseEthBal
  });
  try {
    if (preflight.balanceCheck.required) {
      ports.validateSufficientChainBalance({
        chain: fromToken.blockchain,
        tokenSymbol: fromToken.symbol,
        amount: amt,
        isNative: preflight.balanceCheck.isNative,
        tokenBalance: effectiveAvail,
        gasBuffer: preflight.balanceCheck.gasBuffer
      });
    }
    if (!deferExpiredLiveGasCheck) ports.validateNearGasRequirement({ quoteData, amountIn: amt });
    if (preflight.nativeGasError) throw new Error(describeSwapPreflightError(preflight.nativeGasError, tr));
    if (preflight.relayError) throw new Error(describeSwapPreflightError(preflight.relayError, tr));
  } catch (err) {
    const friendly = ports.toUserFriendlyError(err, '兑换校验失败，请检查后重试', 'Swap validation failed. Please check and retry.');
    ports.setSwapError(friendly);
    ports.showToast(friendly);
    return { executed: false, reason: 'preflight_failed' };
  }

  ports.setExecuting(true);
  ports.setControlsDisabled(true);
  ports.updatePrimaryButtonState();
  let abortedOrFailed = false;
  let execSeq: ReturnType<typeof createSwapExecJournal> | null = null;
  let stepper: SwapTxStepper | null = null;
  let activeStepIdx = 0;

  try {
    if (!quoteData) {
      await ports.fetchLiveQuote();
      quoteData = ports.getQuoteData();
      if (!quoteData) {
        abortedOrFailed = true;
        const errText = ports.getLastError() || tr('暂无可用报价，请稍后重试', 'No quote available. Please try again.');
        ports.setSwapError(errText);
        ports.showToast(errText);
        return { executed: false, reason: 'no_quote' };
      }
    }
    if (quoteData?.quotedAt && (nowFn() - Number(quoteData.quotedAt)) > QUOTE_TTL_MS) {
      await ports.fetchLiveQuote();
      abortedOrFailed = true;
      ports.showToast(tr('报价已超过 30 秒并已刷新，请确认新报价后再次点击闪兑', 'Quote expired (>30s) and refreshed; confirm new rate and tap Swap again'));
      return { executed: false, reason: 'quote_expired' };
    }

    const authImpact = quoteData ? ports.computePriceImpact() : null;
    const impactPromptSuffix = buildSwapImpactPromptSuffix(authImpact, tr);
    const selfRequiredPre = ports.doesRouteRequireSelfRecipient(quoteData || null);
    if (shouldBlockThirdPartySwap({
      sameChainDex,
      fromChain: String(fromToken.blockchain || '').toLowerCase(),
      quote: quoteData || null,
      selfRequired: selfRequiredPre,
      isThirdParty
    })) {
      const msg = tr('当前路由不支持发往第三方地址，请改回本人地址后重试', 'Current route cannot send to a third-party address; switch recipient to your own address');
      ports.setSwapError(msg);
      ports.showToast(msg);
      abortedOrFailed = true;
      return { executed: false, reason: 'third_party_blocked' };
    }

    const reconcileGas = async (afterAuth: boolean): Promise<boolean> => {
      if (!isNative || typeof ports.reconcileLiveGas !== 'function') return true;
      const gChk = await ports.reconcileLiveGas({ amtStr, quoteData: quoteData || null });
      if (!gChk.ok) {
        if (afterAuth) ports.closeTxFlowModal();
        abortedOrFailed = true;
        ports.setSwapError(gChk.error);
        ports.showToast(gChk.error);
        return false;
      }
      if (gChk.gasPlan) {
        gasBuf = gChk.gasPlan.gasBuffer;
        originGasOverride = { gasBuffer: gChk.gasPlan.gasBuffer as number, meta: (gChk.gasPlan.liveGas && gChk.gasPlan.liveGas.meta) || {} };
      }
      if (Number.isFinite(gChk.effectiveAvail)) effectiveAvail = gChk.effectiveAvail as number;
      if (gChk.trimmed) {
        amt = gChk.amt as number;
        amtStr = gChk.amtStr as string;
        if (gChk.toastMsg) ports.showToast(gChk.toastMsg);
        ports.clearQuoteData();
        await ports.fetchLiveQuote().catch(() => null);
        quoteData = ports.getQuoteData();
      }
      return true;
    };

    if (!(await reconcileGas(false))) return { executed: false, reason: 'gas_reconcile_failed' };

    const thirdPartySuffix = isThirdParty ? ` → ${(ports.shortenAddr || DEFAULT_SHORTEN)(recipientInput)}` : '';
    const fullRecipient = recipientInput || defaultToRecipient;
    const flowPlan = ports.buildTxFlowPlan({ amtStr, quoteData: quoteData || null, isThirdParty, recipient: fullRecipient });
    if (!(await ports.openTxPreviewModalAsync(flowPlan.previewConfig))) {
      abortedOrFailed = true;
      return { executed: false, reason: 'preview_cancelled' };
    }

    const risk = assessSwapRisk({ impact: authImpact, slippageBps: Number(slippageBps || 100), isThirdParty });
    if (risk.needsConfirm) {
      const riskLines = describeSwapRiskLines(risk, { t: tr, recipient: fullRecipient, impact: authImpact, slippageBps: Number(slippageBps || 100) });
      const confirmed = await ports.showConfirmDialogAsync(
        `${tr('检测到以下高风险兑换参数，请核对后确认：', 'High-risk swap parameters detected. Please review carefully:')}\n\n${riskLines.join('\n')}`,
        {
          danger: risk.danger,
          title: tr('⚠️ 高风险兑换二次确认', '⚠️ High-Risk Swap Confirmation'),
          confirmText: tr('我已知晓风险，继续', 'I Understand, Continue'),
          cancelText: tr('取消', 'Cancel')
        }
      );
      if (!confirmed) {
        ports.closeTxFlowModal();
        abortedOrFailed = true;
        return { executed: false, reason: 'risk_cancelled' };
      }
    }

    if (!(await ports.verifySecurityAuthAsync(`${tr('确认兑换', 'Confirm swap')} ${amtStr} ${fromToken.symbol} → ${toToken.symbol}${impactPromptSuffix}${thirdPartySuffix}`))) {
      ports.closeTxFlowModal();
      abortedOrFailed = true;
      return { executed: false, reason: 'auth_cancelled' };
    }
    if (!(await reconcileGas(true))) return { executed: false, reason: 'gas_reconcile_post_auth_failed' };

    quoteData = ports.getQuoteData();
    if (quoteData?.quotedAt && (nowFn() - Number(quoteData.quotedAt)) > QUOTE_TTL_MS) {
      ports.closeTxFlowModal();
      await ports.fetchLiveQuote();
      abortedOrFailed = true;
      ports.showToast(tr('验证期间报价已过期并已刷新，请确认新报价后再次点击闪兑', 'Quote expired during auth and refreshed; confirm new rate and tap Swap again'));
      return { executed: false, reason: 'quote_expired_during_auth' };
    }

    ports.setSwapError('');
    stepper = ports.createTxStepperController(tr('正在执行兑换', 'Executing Swap'), flowPlan.steps);
    let execKeys: Array<string | StageKeyLike> | null = null;
    try {
      execKeys = resolveExecStageKeys({ quote: quoteData || {}, minSteps: flowPlan.steps.length, fallbackSteps: flowPlan.steps }).stages;
    } catch (err) {
      throw new Error(ports.toUserFriendlyError(err, '暂不支持该智能路由阶段', 'Unsupported smart route stage'));
    }
    execSeq = createSwapExecJournal({ stages: execKeys || flowPlan.steps, minStages: 3 });
    const advanceStep = (idx: number, status: string, opts?: { txHash?: string; chain?: string; error?: string }): void => {
      if (execSeq && status !== 'error') execSeq.mark(idx, status, opts || {});
      activeStepIdx = idx;
      stepper!.setStep(idx, status, opts);
    };

    await ports.ensureWalletSigningKeysAsync();
    const amountRaw = ports.toBaseUnits(amtStr, fromToken.decimals);
    const ctx = {
      wallet,
      nearId: wallet.nearNamedAccount || wallet.nearAddress,
      fromToken,
      toToken,
      amt,
      amtStr,
      amountRaw,
      avail,
      effectiveAvail,
      isNative,
      gasBuf,
      originGasOverride,
      slippageBps,
      gasReserveMode,
      isThirdParty,
      quoteData,
      activeQuote: quoteData,
      constants,
      stepper,
      execSeq,
      stepsCount: flowPlan.steps.length,
      advanceStep
    } as unknown as RunnerCtx;

    if (sameChainDex) {
      const sameRes = await runSameChainSwapRoute(ctx, ports);
      if (sameRes && sameRes.handled) return { executed: true, route: 'same_chain' };
    }

    const rawRecipient = recipientInput || defaultToRecipient;
    if (!rawRecipient) throw new Error(tr('请填写目标链收款地址', 'Destination address required'));
    const refundTo = defaultFromRecipient || ctx.nearId;
    let activeQuote: RunnerQuote | null = quoteData;
    let recipient = (!isThirdParty && ports.doesRouteRequireSelfRecipient(activeQuote))
      ? (defaultToRecipient || rawRecipient)
      : rawRecipient;
    if (!activeQuote && typeof ports.quoteCrossChainWithDexRelay === 'function') {
      activeQuote = await ports.quoteCrossChainWithDexRelay({
        fromToken,
        toToken,
        amountRaw,
        slippageBps,
        recipient,
        refundTo,
        requireThirdPartyRecipient: isThirdParty
      }).catch(() => null);
    }
    if (isThirdParty && ports.doesRouteRequireSelfRecipient(activeQuote)) {
      throw new Error(tr('当前路由不支持发往第三方地址，请改回本人地址后重试', 'Current route cannot send to a third-party address; switch recipient to your own address'));
    }
    if (!isThirdParty && ports.doesRouteRequireSelfRecipient(activeQuote)) {
      recipient = defaultToRecipient || recipient;
    }
    ports.validateNearGasRequirement({ quoteData: activeQuote, amountIn: amt });

    ctx.activeQuote = activeQuote as RunnerQuote;
    ctx.recipient = recipient;
    ctx.refundTo = refundTo;
    ctx.originIsPrl = Boolean(input.originIsPrl);
    ctx.destIsPrl = Boolean(input.destIsPrl);

    if (activeQuote?.compositeType === 'NEARCOM_CONFIDENTIAL_SWAP' && ports.hasConfidentialDeposit) {
      await runConfidentialSwapRoute(ctx, ports);
      return { executed: true, route: 'confidential' };
    }
    if (activeQuote?.compositeType === 'SMART_HUB_ROUTE' && Array.isArray(activeQuote.stages) && activeQuote.stages.length > 0) {
      const smartRes = await runSmartHubSwapRoute(ctx, ports);
      if (smartRes?.aborted) abortedOrFailed = true;
      return { executed: !abortedOrFailed, route: 'smart_hub' };
    }
    if (typeof ports.runPrlRoutes === 'function') {
      const prlRes = await ports.runPrlRoutes(ctx);
      if (prlRes && prlRes.handled) return { executed: true, route: prlRes.route || 'prl' };
    }
    if (typeof ports.runRelayRoutes === 'function') {
      const relayRes = await ports.runRelayRoutes(ctx);
      if (relayRes && relayRes.handled) return { executed: true, route: relayRes.route || 'relay' };
    }
    return { executed: false, reason: 'unhandled_route' };
  } catch (err) {
    abortedOrFailed = true;
    ports.setExecuting(false);
    let friendly = ports.toUserFriendlyError(err, '兑换失败，请稍后重试', 'Swap failed. Please try again.');
    const fallbackZh = '兑换失败，请稍后重试';
    const fallbackEn = 'Swap failed. Please try again.';
    if (friendly === fallbackZh || friendly === fallbackEn) {
      const errObj = err && typeof err === 'object' ? err as { code?: unknown; name?: unknown; message?: unknown } : null;
      const hint = String((errObj && (errObj.code || errObj.message)) || '').trim();
      if (hint) friendly = friendly === fallbackEn ? `${friendly} (${hint.slice(0, 120)})` : `${friendly}（${hint.slice(0, 120)}）`;
    }
    if (execSeq) execSeq.fail(activeStepIdx, friendly);
    if (stepper) {
      stepper.setStep(activeStepIdx, 'error', { error: friendly });
      stepper.finish(false, { text: friendly, resumable: Boolean(ports.isActiveOrderResumable()) });
    }
    ports.setSwapError(friendly);
    ports.showToast(friendly);
    return { executed: false, error: friendly };
  } finally {
    if (!abortedOrFailed) ports.clearSwapAmountAndQuote();
    ports.setExecuting(false);
    ports.setControlsDisabled(false);
    ports.updatePrimaryButtonState();
  }
}

export { shouldBlockNewSwap };
