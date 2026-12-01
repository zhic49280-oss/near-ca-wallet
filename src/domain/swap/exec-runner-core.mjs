// Domain 层 · Swap 主执行控制器（前置校验 → 报价/TTL → 风险/授权 → 签名与路由分发 → 失败中止与清理）。
// 不触碰 DOM、私钥/助记词、存储键；一切副作用通过注入 ports 执行。
import {
  planSwapPreflight,
  describeSwapPreflightError,
  assessSwapRisk,
  describeSwapRiskLines,
  buildSwapImpactPromptSuffix
} from './preflight.mjs';
import { shouldBlockThirdPartySwap } from './route-plan.mjs';
import { shouldBlockNewSwap } from './recovery.mjs';
import { resolveExecStageKeys, createSwapExecJournal } from './exec-sequence.mjs';
import {
  runSameChainSwapRoute,
  runConfidentialSwapRoute,
  runSmartHubSwapRoute
} from './exec-runner-smart.mjs';

const DEFAULT_T = (zh, en) => String(zh || en || '');
const DEFAULT_SHORTEN = (addr) => String(addr || '');
const QUOTE_TTL_MS = 30_000;

/**
 * 执行一笔兑换：
 * 1) 本地余额/Gas/Base 中继前置校验（失败直接提示，不锁 UI、不发网络）；
 * 2) 报价拉取与 30 秒 TTL 校验、第三方收款拦截、实时 Gas 重算；
 * 3) 预览弹窗 → 高风险二次确认 → 生物识别/系统锁屏验证 → 二次 Gas/TTL 校验；
 * 4) 初始化 stepper 与执行日志 → 分发至同链 / 机密 / Smart Hub / PRL / Relay & 1Click。
 */
export async function runSwapExecutionCore({ input, ports }) {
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
  let execSeq = null;
  let stepper = null;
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

    const reconcileGas = async (afterAuth) => {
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
        originGasOverride = { gasBuffer: gChk.gasPlan.gasBuffer, meta: (gChk.gasPlan.liveGas && gChk.gasPlan.liveGas.meta) || {} };
      }
      if (Number.isFinite(gChk.effectiveAvail)) effectiveAvail = gChk.effectiveAvail;
      if (gChk.trimmed) {
        amt = gChk.amt;
        amtStr = gChk.amtStr;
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
    let execKeys = null;
    try {
      execKeys = resolveExecStageKeys({ quote: quoteData || {}, minSteps: flowPlan.steps.length, fallbackSteps: flowPlan.steps }).stages;
    } catch (err) {
      throw new Error(ports.toUserFriendlyError(err, '暂不支持该智能路由阶段', 'Unsupported smart route stage'));
    }
    execSeq = createSwapExecJournal({ stages: execKeys || flowPlan.steps, minStages: 3 });
    const advanceStep = (idx, status, opts) => {
      if (execSeq && status !== 'error') execSeq.mark(idx, status, opts || {});
      activeStepIdx = idx;
      stepper.setStep(idx, status, opts);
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
    };

    if (sameChainDex) {
      const sameRes = await runSameChainSwapRoute(ctx, ports);
      if (sameRes && sameRes.handled) return { executed: true, route: 'same_chain' };
    }

    const rawRecipient = recipientInput || defaultToRecipient;
    if (!rawRecipient) throw new Error(tr('请填写目标链收款地址', 'Destination address required'));
    const refundTo = defaultFromRecipient || ctx.nearId;
    let activeQuote = quoteData;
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

    ctx.activeQuote = activeQuote;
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
    const friendly = ports.toUserFriendlyError(err, '兑换失败，请稍后重试', 'Swap failed. Please try again.');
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
