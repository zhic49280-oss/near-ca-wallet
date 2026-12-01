// Domain 层 · near.com Confidential Intents (1CS) 3-Step 兑换与提现执行状态机。
// 纯编排：认证请求/余额/签名/Domain/Chains/本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import * as confidentialDefault from './confidential.mjs';

export async function signAndSubmitConfidentialIntent({
  wallet,
  creds,
  intentPath,
  submitPath,
  depositAddress,
  quote = null,
  includeDepositInSubmit = false,
  intentKind = 'intent',
  submitKind = 'submit',
  intentZh,
  intentEn,
  submitZh,
  submitEn
}, { getDomain, authedRequest, signNep413Intent, translate }) {
  const domain = getDomain();
  const t = translate || ((_zh, en) => en);
  const { res: intentRes } = await authedRequest(creds, intentPath, {
    method: 'POST',
    body: domain.buildConfidentialIntentBody({ depositAddress, signerId: creds.signerId, quote }),
    timeoutMs: domain.resolveNearcomRequestTimeout(intentKind)
  });
  const intentRead = domain.readConfidentialPayload(intentRes);
  if (!intentRead.ok || !intentRead.ok.intent) {
    throw new Error(intentRead.error || t(intentZh, intentEn));
  }
  const signedIntent = await signNep413Intent({
    wallet,
    generatedIntent: intentRead.ok.intent,
    expectedRecipient: depositAddress
  });
  const { res: submitRes } = await authedRequest(creds, submitPath, {
    method: 'POST',
    body: includeDepositInSubmit ? { depositAddress, signedIntent } : { signedIntent },
    timeoutMs: domain.resolveNearcomRequestTimeout(submitKind)
  });
  const submitRead = domain.readConfidentialPayload(submitRes);
  if (!submitRead.ok || !submitRead.ok.intentHash) {
    throw new Error(submitRead.error || t(submitZh, submitEn));
  }
  return submitRead.ok.intentHash;
}

export async function executeConfidentialSwapAndWithdrawClient({
  wallet,
  originAsset,
  destinationAsset,
  destinationChain,
  amountInRaw,
  slippageBps = 100,
  recipient,
  feeBps = 25,
  feeRecipient,
  swapDepositAddress: existingSwapDepositAddress = '',
  swapIntentHash: existingSwapIntentHash = '',
  settledOutRaw: existingSettledOutRaw = '',
  onStepASettled = null
} = {}, ports = {}) {
  const {
    getDomain = () => confidentialDefault,
    getChains,
    resolveCreds,
    authedRequest,
    fetchBalances,
    signNep413Intent,
    defaultReferral = '',
    minFeeUsdDefault = confidentialDefault.CONFIDENTIAL_MIN_FEE_USD,
    translate
  } = ports;
  const t = translate || ((_zh, en) => en);
  const domain = getDomain();
  const chains = getChains();
  const creds = resolveCreds(wallet);
  if (!creds.signerId || !creds.nearPrivateSeedHex || !creds.nearPublicKey) {
    throw new Error(t('缺少 NEAR 签名凭据', 'Missing NEAR signing credentials'));
  }
  const activeFeeRecipient = feeRecipient || defaultReferral;

  const submitIntent = (opts) => signAndSubmitConfidentialIntent(opts, {
    getDomain,
    authedRequest,
    signNep413Intent,
    translate: t
  });

  let swapQuoteOk = null;
  const progress = domain.restoreConfidentialSwapProgress({
    swapDepositAddress: existingSwapDepositAddress,
    swapIntentHash: existingSwapIntentHash,
    settledOutRaw: existingSettledOutRaw
  });
  let swapDepositAddr = progress.depositAddress;
  let swapIntentHash = progress.intentHash;
  let settledOutStr = progress.settledOut;
  let swapSettled = progress.settled;

  if (!swapSettled) {
    if (!swapDepositAddr) {
      const balRes = await fetchBalances(wallet).catch(() => null);
      const input = domain.resolveConfidentialSwapInputAmount({
        amountRaw: amountInRaw,
        balances: balRes && balRes.ok ? balRes.balances : null,
        originAsset
      });
      if (!input.ok) {
        throw new Error(input.error === 'invalid-amount'
          ? t('兑换数量无效', 'Invalid swap amount')
          : t('机密账户余额不足以发起兑换', 'Insufficient confidential balance for swap'));
      }

      const { res: swapQRes } = await authedRequest(creds, '/api/swap/quote', {
        method: 'POST',
        body: domain.buildConfidentialSwapQuoteBody({
          dry: false,
          originAsset,
          destinationAsset,
          amountRaw: input.amountRaw.toString(),
          slippageBps,
          userAddress: creds.signerId,
          idempotencyKey: chains.generateConfidentialUuidV4()
        }),
        timeoutMs: domain.resolveNearcomRequestTimeout('quoteLive')
      });
      const parsedQ = domain.parseConfidentialQuoteResponse(swapQRes);
      if (!parsedQ.ok) {
        throw new Error(parsedQ.error || t('创建机密兑换订单失败', 'Failed to create confidential swap quote'));
      }
      swapQuoteOk = parsedQ.raw;
      swapDepositAddr = swapQuoteOk.quote.depositAddress;

      swapIntentHash = await submitIntent({
        wallet,
        creds,
        intentPath: '/api/swap/intent',
        submitPath: '/api/swap/submit',
        depositAddress: swapDepositAddr,
        quote: swapQuoteOk,
        includeDepositInSubmit: true,
        intentZh: '生成机密兑换签名失败',
        intentEn: 'Failed to generate confidential swap intent',
        submitZh: '提交机密兑换签名失败',
        submitEn: 'Failed to submit confidential swap'
      });
      settledOutStr = String(swapQuoteOk.quote.amountOut || '0');
    }

    const pollDeadline = Date.now() + domain.CONFIDENTIAL_SWAP_POLL_DEADLINE_MS;
    while (true) {
      const step = domain.planConfidentialSwapPollStep({ now: Date.now(), deadline: pollDeadline });
      if (step.action === 'timeout') break;
      const { res: stRes } = await authedRequest(creds, '/api/swap/status', {
        method: 'POST',
        body: { depositAddress: swapDepositAddr },
        timeoutMs: domain.resolveNearcomRequestTimeout('swapStatus')
      }).catch(() => ({ res: null }));
      const stOk = domain.readConfidentialPayload(stRes).ok;
      if (stOk) {
        const decision = domain.decideConfidentialSwapPoll({ status: stOk.status });
        if (decision.action === 'settled') {
          if (domain.isValidConfidentialRawAmount(stOk.amountOut)) settledOutStr = String(stOk.amountOut);
          swapSettled = true;
          break;
        }
        if (decision.action === 'failed') {
          throw new Error(t(`机密兑换未成交 (${decision.kind})`, `Confidential swap ${decision.kind}`));
        }
      }
      await new Promise((r) => setTimeout(r, step.delayMs));
    }

    if (!swapSettled) {
      const pendingErr = new Error(
        t('机密兑换仍在处理中，请稍后刷新查看状态', 'Confidential swap is still processing. Please refresh status shortly.')
      );
      pendingErr.code = domain.CONFIDENTIAL_SWAP_PENDING;
      pendingErr.swapIntentHash = swapIntentHash;
      pendingErr.swapDepositAddress = swapDepositAddr;
      throw pendingErr;
    }

    if (typeof onStepASettled === 'function') {
      try { onStepASettled({ swapDepositAddress: swapDepositAddr, swapIntentHash, settledOutRaw: settledOutStr }); } catch (_) {}
    }
  }

  const settledCheck = domain.computeConfidentialWithdrawAmount({ settledOutRaw: settledOutStr, feeSentRaw: '0' });
  if (!settledCheck.ok) throw new Error(t('机密兑换输出金额无效', 'Invalid confidential swap settled output'));

  let actualFeeSentBig = 0n;
  const feePlan = domain.decideConfidentialFeeCollection({
    settledOutRaw: settledOutStr,
    feeBps,
    quoteOutUsd: swapQuoteOk && swapQuoteOk.quote ? swapQuoteOk.quote.amountOutUsd : null,
    minFeeUsd: minFeeUsdDefault,
    feeRecipient: activeFeeRecipient,
    signerId: creds.signerId
  });
  if (feePlan.shouldCollect) {
    try {
      const { res: feeQRes } = await authedRequest(creds, '/api/withdraw/quote', {
        method: 'POST',
        body: domain.buildConfidentialFeeWithdrawQuoteBody({
          assetId: destinationAsset,
          amountRaw: feePlan.targetFeeRaw.toString(),
          userAddress: creds.signerId,
          feeRecipient: activeFeeRecipient
        }),
        timeoutMs: domain.resolveNearcomRequestTimeout('feeQuote')
      });
      const feeQuoteOk = domain.readConfidentialPayload(feeQRes).ok;
      if (feeQuoteOk && feeQuoteOk.quote && feeQuoteOk.quote.depositAddress) {
        await submitIntent({
          wallet,
          creds,
          intentPath: '/api/withdraw/intent',
          submitPath: '/api/withdraw/submit',
          depositAddress: feeQuoteOk.quote.depositAddress,
          intentKind: 'feeIntent',
          submitKind: 'feeSubmit',
          intentZh: '生成机密手续费签名失败',
          intentEn: 'Failed to generate confidential fee intent',
          submitZh: '提交机密手续费失败',
          submitEn: 'Failed to submit confidential fee'
        });
        actualFeeSentBig = feePlan.targetFeeRaw;
      }
    } catch (_) {}
  }

  const withdrawPlan = domain.computeConfidentialWithdrawAmount({
    settledOutRaw: settledOutStr,
    feeSentRaw: actualFeeSentBig.toString()
  });
  if (!withdrawPlan.ok) throw new Error(t('机密兑换输出金额无效', 'Invalid confidential swap settled output'));

  const withdrawDestAsset = chains.toConfidentialRoutingAsset(destinationAsset, destinationChain);
  const { res: wdQRes } = await authedRequest(creds, '/api/withdraw/quote', {
    method: 'POST',
    body: domain.buildConfidentialWithdrawQuoteBody({
      originAsset: destinationAsset,
      destinationAsset: withdrawDestAsset,
      amountRaw: withdrawPlan.amountRaw.toString(),
      slippageBps,
      userAddress: creds.signerId,
      recipient,
      destinationChainName: destinationChain
    }),
    timeoutMs: domain.resolveNearcomRequestTimeout('withdrawQuote')
  });
  const wdRead = domain.readConfidentialPayload(wdQRes);
  const wdQuoteOk = wdRead.ok;
  if (!wdQuoteOk || !wdQuoteOk.quote || !wdQuoteOk.quote.depositAddress) {
    throw new Error(wdRead.error || t('创建机密提现订单失败', 'Failed to create confidential withdrawal quote'));
  }
  const wdDepositAddr = wdQuoteOk.quote.depositAddress;

  const withdrawIntentHash = await submitIntent({
    wallet,
    creds,
    intentPath: '/api/withdraw/intent',
    submitPath: '/api/withdraw/submit',
    depositAddress: wdDepositAddr,
    intentZh: '生成机密提现签名失败',
    intentEn: 'Failed to generate confidential withdrawal intent',
    submitZh: '提交机密提现失败',
    submitEn: 'Failed to submit confidential withdrawal'
  });

  return {
    ok: true,
    swapIntentHash,
    withdrawIntentHash,
    withdrawDepositAddress: wdDepositAddr,
    amountOut: wdQuoteOk.quote.amountOut,
    feeAmountRaw: actualFeeSentBig.toString()
  };
}
