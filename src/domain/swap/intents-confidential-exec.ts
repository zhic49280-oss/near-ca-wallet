import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · near.com Confidential Intents (1CS) 3-Step 兑换与提现执行状态机。
// 纯编排：认证请求/余额/签名/Domain/Chains/本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import * as confidentialDefault from './confidential.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';

/** i18n 端口。 */
type TrFn = (zh: string, en: string) => string;

/** 机密兑换结果载荷（readConfidentialPayload 的 ok 段）。 */
interface ConfidentialPayloadOk {
  intent?: unknown;
  intentHash?: unknown;
  quote?: { depositAddress?: string; amountOut?: unknown; amountOutUsd?: unknown; [field: string]: unknown } | null;
  status?: unknown;
  amountOut?: unknown;
  [field: string]: unknown;
}

/** confidential Domain 端口（纯逻辑集合，实现在 ./confidential.ts）。 */
interface ConfidentialDomainPort {
  buildConfidentialIntentBody(args: Record<string, unknown>): unknown;
  resolveNearcomRequestTimeout(kind: string): number;
  readConfidentialPayload(res: unknown): { ok?: ConfidentialPayloadOk | null; error?: unknown; [field: string]: unknown };
  restoreConfidentialSwapProgress(args: Record<string, unknown>): {
    depositAddress?: string;
    intentHash?: string;
    settledOut?: string;
    settled?: unknown;
    [field: string]: unknown;
  };
  resolveConfidentialSwapInputAmount(args: Record<string, unknown>): {
    ok?: unknown;
    amountRaw?: { toString(): string };
    error?: unknown;
    [field: string]: unknown;
  };
  buildConfidentialSwapQuoteBody(args: Record<string, unknown>): unknown;
  parseConfidentialQuoteResponse(res: unknown): {
    ok?: unknown;
    raw?: { quote?: ConfidentialPayloadOk['quote']; [field: string]: unknown } | null;
    error?: unknown;
    [field: string]: unknown;
  };
  planConfidentialSwapPollStep(args: Record<string, unknown>): { action?: string; delayMs?: number; [field: string]: unknown };
  decideConfidentialSwapPoll(args: Record<string, unknown>): { action?: string; kind?: unknown; [field: string]: unknown };
  isValidConfidentialRawAmount(value: unknown): unknown;
  computeConfidentialWithdrawAmount(args: Record<string, unknown>): {
    ok?: unknown;
    amountRaw?: { toString(): string };
    [field: string]: unknown;
  };
  decideConfidentialFeeCollection(args: Record<string, unknown>): { shouldCollect?: unknown; targetFeeRaw?: bigint; [field: string]: unknown };
  buildConfidentialFeeWithdrawQuoteBody(args: Record<string, unknown>): unknown;
  buildConfidentialWithdrawQuoteBody(args: Record<string, unknown>): unknown;
  CONFIDENTIAL_SWAP_POLL_DEADLINE_MS: number;
  CONFIDENTIAL_SWAP_PENDING: string;
  [field: string]: unknown;
}

/** chains 端口（机密路由资源换算与幂等 key）。 */
interface ConfidentialChainsPort {
  generateConfidentialUuidV4(): string;
  toConfidentialRoutingAsset(assetId: unknown, chain: unknown): unknown;
  [field: string]: unknown;
}

/** 机密凭据（调用方解析后注入）。 */
interface ConfidentialCreds {
  signerId?: string;
  nearPrivateSeedHex?: string;
  nearPublicKey?: string;
  [field: string]: unknown;
}

/** 认证请求端口。 */
type AuthedRequestFn = (creds: unknown, path: string, opts: Record<string, unknown>) => Promise<{ res: unknown }>;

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
}: Record<string, unknown>, { getDomain, authedRequest, signNep413Intent, translate }: Record<string, unknown>) {
  const domain = (getDomain as () => ConfidentialDomainPort)();
  const t: TrFn = (translate || ((_zh: string, en: string) => en)) as TrFn;
  const { res: intentRes } = await (authedRequest as AuthedRequestFn)(creds, intentPath as string, {
    method: 'POST',
    body: domain.buildConfidentialIntentBody({ depositAddress, signerId: (creds as ConfidentialCreds).signerId, quote }),
    timeoutMs: domain.resolveNearcomRequestTimeout(intentKind as string)
  });
  const intentRead = domain.readConfidentialPayload(intentRes);
  if (!intentRead.ok || !intentRead.ok.intent) {
    throw new Error((intentRead.error || t(intentZh as string, intentEn as string)) as string);
  }
  const signedIntent = await (signNep413Intent as (args: Record<string, unknown>) => Promise<unknown>)({
    wallet,
    generatedIntent: intentRead.ok.intent,
    expectedRecipient: depositAddress
  });
  const { res: submitRes } = await (authedRequest as AuthedRequestFn)(creds, submitPath as string, {
    method: 'POST',
    body: includeDepositInSubmit ? { depositAddress, signedIntent } : { signedIntent },
    timeoutMs: domain.resolveNearcomRequestTimeout(submitKind as string)
  });
  const submitRead = domain.readConfidentialPayload(submitRes);
  if (!submitRead.ok || !submitRead.ok.intentHash) {
    throw new Error((submitRead.error || t(submitZh as string, submitEn as string)) as string);
  }
  return submitRead.ok.intentHash;
}

export async function executeConfidentialSwapAndWithdrawClient({
  wallet,
  originAsset,
  destinationAsset,
  destinationChain,
  amountInRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  recipient,
  feeBps = PLATFORM_FEE_BPS,
  feeRecipient,
  swapDepositAddress: existingSwapDepositAddress = '',
  swapIntentHash: existingSwapIntentHash = '',
  settledOutRaw: existingSettledOutRaw = '',
  onStepASettled = null
}: Record<string, unknown> = {}, ports: Record<string, unknown> = {}) {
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
  const t: TrFn = (translate || ((_zh: string, en: string) => en)) as TrFn;
  const domain = (getDomain as () => ConfidentialDomainPort)();
  const chains = (getChains as () => ConfidentialChainsPort)();
  const creds = (resolveCreds as (wallet: unknown) => ConfidentialCreds)(wallet);
  if (!creds.signerId || !creds.nearPrivateSeedHex || !creds.nearPublicKey) {
    throw new Error(t('缺少 NEAR 签名凭据', 'Missing NEAR signing credentials'));
  }
  const activeFeeRecipient = feeRecipient || defaultReferral;

  const submitIntent = (opts: Record<string, unknown>) => signAndSubmitConfidentialIntent(opts, {
    getDomain,
    authedRequest,
    signNep413Intent,
    translate: t
  });

  let swapQuoteOk: { quote?: ConfidentialPayloadOk['quote']; [field: string]: unknown } | null = null;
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
      const balRes = await (fetchBalances as (wallet: unknown) => Promise<{ ok?: unknown; balances?: unknown }>)(wallet).catch(() => null);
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

      const { res: swapQRes } = await (authedRequest as AuthedRequestFn)(creds, '/api/swap/quote', {
        method: 'POST',
        body: domain.buildConfidentialSwapQuoteBody({
          dry: false,
          originAsset,
          destinationAsset,
          amountRaw: (input.amountRaw as { toString(): string }).toString(),
          slippageBps,
          userAddress: creds.signerId,
          idempotencyKey: chains.generateConfidentialUuidV4()
        }),
        timeoutMs: domain.resolveNearcomRequestTimeout('quoteLive')
      });
      const parsedQ = domain.parseConfidentialQuoteResponse(swapQRes);
      if (!parsedQ.ok) {
        throw new Error((parsedQ.error || t('创建机密兑换订单失败', 'Failed to create confidential swap quote')) as string);
      }
      swapQuoteOk = parsedQ.raw as { quote?: ConfidentialPayloadOk['quote']; [field: string]: unknown };
      swapDepositAddr = (swapQuoteOk.quote as { depositAddress: string }).depositAddress;

      swapIntentHash = (await submitIntent({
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
      })) as string;
      settledOutStr = String((swapQuoteOk.quote as Record<string, unknown>).amountOut || '0');
    }

    const pollDeadline = Date.now() + domain.CONFIDENTIAL_SWAP_POLL_DEADLINE_MS;
    while (true) {
      const step = domain.planConfidentialSwapPollStep({ now: Date.now(), deadline: pollDeadline });
      if (step.action === 'timeout') break;
      const { res: stRes } = await (authedRequest as AuthedRequestFn)(creds, '/api/swap/status', {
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
      await new Promise((r: (value?: unknown) => void) => setTimeout(r, step.delayMs as number));
    }

    if (!swapSettled) {
      const pendingErr = new Error(
        t('机密兑换仍在处理中，请稍后刷新查看状态', 'Confidential swap is still processing. Please refresh status shortly.')
      ) as Error & { code?: string; swapIntentHash?: string; swapDepositAddress?: string };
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
      const { res: feeQRes } = await (authedRequest as AuthedRequestFn)(creds, '/api/withdraw/quote', {
        method: 'POST',
        body: domain.buildConfidentialFeeWithdrawQuoteBody({
          assetId: destinationAsset,
          amountRaw: (feePlan.targetFeeRaw as bigint).toString(),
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
        actualFeeSentBig = feePlan.targetFeeRaw as bigint;
      }
    } catch (_) {}
  }

  const withdrawPlan = domain.computeConfidentialWithdrawAmount({
    settledOutRaw: settledOutStr,
    feeSentRaw: actualFeeSentBig.toString()
  });
  if (!withdrawPlan.ok) throw new Error(t('机密兑换输出金额无效', 'Invalid confidential swap settled output'));

  const withdrawDestAsset = chains.toConfidentialRoutingAsset(destinationAsset, destinationChain);
  const { res: wdQRes } = await (authedRequest as AuthedRequestFn)(creds, '/api/withdraw/quote', {
    method: 'POST',
    body: domain.buildConfidentialWithdrawQuoteBody({
      originAsset: destinationAsset,
      destinationAsset: withdrawDestAsset,
      amountRaw: (withdrawPlan.amountRaw as { toString(): string }).toString(),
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
    throw new Error((wdRead.error || t('创建机密提现订单失败', 'Failed to create confidential withdrawal quote')) as string);
  }
  const wdDepositAddr = wdQuoteOk.quote.depositAddress;

  const withdrawIntentHash = (await submitIntent({
    wallet,
    creds,
    intentPath: '/api/withdraw/intent',
    submitPath: '/api/withdraw/submit',
    depositAddress: wdDepositAddr,
    intentZh: '生成机密提现签名失败',
    intentEn: 'Failed to generate confidential withdrawal intent',
    submitZh: '提交机密提现失败',
    submitEn: 'Failed to submit confidential withdrawal'
  })) as string;

  return {
    ok: true,
    swapIntentHash,
    withdrawIntentHash,
    withdrawDepositAddress: wdDepositAddr,
    amountOut: wdQuoteOk.quote.amountOut,
    feeAmountRaw: actualFeeSentBig.toString()
  };
}
