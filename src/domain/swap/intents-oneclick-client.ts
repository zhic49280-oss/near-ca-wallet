import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · 1Click 基础报价与存款地址客户端（原 040-oneclick + 030 存款地址请求）。
// 纯编排：HTTP/本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import * as relayExecDefault from './relay-exec.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import {
  INTENTS_DEFAULT_REFERRAL_ACCOUNT,
  INTENTS_DEFAULT_TIMEOUT_MS,
  INTENTS_ONECLICK_API_URL,
  QTC_NEAR_ASSET_ID,
  QTC_ORIGIN_ASSET_ID,
  isPrlAssetId
} from './intents-constants.ts';

/** i18n 端口。 */
type TrFn = (zh: string, en: string) => string;

/** 1Click 报价服务端口（Infra 注入）。 */
interface OneClickQuoteService {
  quote(args: Record<string, unknown>): Promise<{ ok?: unknown; errorCode?: unknown; minAmountHuman?: unknown; amountOut?: unknown; [field: string]: unknown }>;
  [field: string]: unknown;
}

/** relay-exec Domain 端口（1Click 校验与组合路由比选）。 */
interface OneClickExecDomainPort {
  classifyOneClickQuoteRequest(args: Record<string, unknown>): { ok?: unknown; code?: string; amountRaw?: string; [field: string]: unknown };
  isPositiveQuoteAmount(value: unknown): unknown;
  pickPreferredCompositeQuote(args: Record<string, unknown>): { choice?: string; [field: string]: unknown };
  [field: string]: unknown;
}

/** 跨链收款地址响应的字段。 */
interface OneClickHttpEnvelope {
  ok?: unknown;
  status?: unknown;
  data?: { quote?: Record<string, unknown> | null; depositAddress?: unknown; message?: unknown; error?: unknown; [field: string]: unknown } | null;
  [field: string]: unknown;
}

export function emptyOneClickQuote(error: unknown): Record<string, unknown> {
  return {
    ok: false,
    quote: null,
    depositAddress: null,
    memo: null,
    amountOut: null,
    amountOutFormatted: null,
    amountInUsd: null,
    amountOutUsd: null,
    serviceFeeBps: PLATFORM_FEE_BPS,
    error
  };
}

export async function quoteRawOneClickClient(params: Record<string, unknown> = {}, { getOneClickService, warnUnavailable, translate }: Record<string, unknown> = {}) {
  const t: TrFn = (translate || ((_zh: string, en: string) => en)) as TrFn;
  const service = (typeof getOneClickService === 'function' ? (getOneClickService as () => OneClickQuoteService | null)() : null) as OneClickQuoteService | null;
  if (!service) {
    if (typeof warnUnavailable === 'function') (warnUnavailable as () => void)();
    return emptyOneClickQuote(t('1Click 报价服务不可用', '1Click quote service unavailable'));
  }
  const result = await service.quote(params);
  if (result && result.errorCode === 'ONECLICK_AMOUNT_TOO_LOW' && result.minAmountHuman) {
    return {
      ...result,
      error: t(
        `跨链金额过低，最低需约 ${result.minAmountHuman}`,
        `Amount too low for bridge (min ~${result.minAmountHuman})`
      )
    };
  }
  return result;
}

export async function requestCrossChainDepositAddressClient({
  originAsset = QTC_ORIGIN_ASSET_ID,
  destinationAsset = QTC_NEAR_ASSET_ID,
  amountRaw = '1000000000000',
  nearAccountId
}: Record<string, unknown> = {}, {
  oneClickApiUrl = INTENTS_ONECLICK_API_URL,
  defaultReferral = INTENTS_DEFAULT_REFERRAL_ACCOUNT,
  timeoutMs = INTENTS_DEFAULT_TIMEOUT_MS,
  fetchJson,
  fromBaseUnits,
  resolveTokenDecimals,
  translate
}: Record<string, unknown> = {}) {
  const t: TrFn = (translate || ((_zh: string, en: string) => en)) as TrFn;
  const nearAcct = String(nearAccountId || '').trim();
  if (!nearAcct) {
    return { ok: false, depositAddress: null, deadline: null, minAmountInFormatted: null, error: t('缺少 NEAR 收款账户', 'Missing nearAccountId') };
  }
  try {
    const body = {
      dry: false,
      swapType: 'EXACT_INPUT',
      slippageTolerance: 100,
      originAsset,
      depositType: 'ORIGIN_CHAIN',
      destinationAsset,
      amount: String(amountRaw),
      refundTo: nearAcct,
      refundType: 'INTENTS',
      recipient: nearAcct,
      recipientType: 'DESTINATION_CHAIN',
      deadline: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
      referral: defaultReferral
    };
    const resp = await (fetchJson as (url: string, opts: Record<string, unknown>, timeoutMs: unknown) => Promise<OneClickHttpEnvelope>)(
      `${oneClickApiUrl}/quote`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      timeoutMs
    );
    const data = resp.data || {};
    const q = data.quote || {};
    const depositAddress = q.depositAddress || data.depositAddress || null;
    if (resp.ok && depositAddress) {
      return {
        ok: true,
        depositAddress,
        deadline: q.deadline || body.deadline,
        minAmountInFormatted: q.minAmountInFormatted || q.amountInFormatted || (fromBaseUnits as (raw: unknown, decimals: unknown) => unknown)(q.minAmountIn || amountRaw, (resolveTokenDecimals as (assetId: unknown) => unknown)(originAsset)),
        amountInFormatted: q.amountInFormatted || null,
        amountOutFormatted: q.amountOutFormatted || null,
        error: null
      };
    }
    const errMsg = data.message || data.error || `HTTP ${resp.status || 'ERR'}`;
    return { ok: false, depositAddress: null, deadline: null, minAmountInFormatted: null, error: String(errMsg) };
  } catch (err) {
    return {
      ok: false,
      depositAddress: null,
      deadline: null,
      minAmountInFormatted: null,
      error: err && (err as { message?: unknown }).message ? (err as { message?: unknown }).message : t('获取跨链收款地址失败', 'Failed to obtain cross-chain deposit address')
    };
  }
}

export async function quoteIntentSwapOrWithdrawClient(params: Record<string, unknown> = {}, ports: Record<string, unknown> = {}) {
  const t: TrFn = (ports.translate || ((_zh: string, en: string) => en)) as TrFn;
  const exec = (ports.execDomain || relayExecDefault) as unknown as OneClickExecDomainPort;
  const quoteRawOneClick = ports.quoteRawOneClick as (args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  const quoteCompositePrl = ports.quoteCompositePrl as (args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  const {
    originAsset,
    destinationAsset,
    amountRaw,
    slippageBps = DEFAULT_SLIPPAGE_BPS,
    recipient,
    refundTo,
    dry = true,
    signal = null
  } = params;

  const requestCheck = exec.classifyOneClickQuoteRequest({ originAsset, destinationAsset, amountRaw, recipient });
  if (requestCheck.code === 'missing_assets') return emptyOneClickQuote(t('缺少源资产或目标资产标识', 'Missing originAsset or destinationAsset'));
  if (requestCheck.code === 'invalid_amount') return emptyOneClickQuote(t('兑换数量必须大于 0', 'Quote amountRaw must be a positive integer string'));
  if (requestCheck.code === 'module_unavailable') return emptyOneClickQuote(t('跨链路由模块不可用，请更新应用后重试', 'Cross-chain route module unavailable; please update the app'));
  if (!requestCheck.ok) return emptyOneClickQuote(t('缺少目标收款地址', 'Missing recipient address'));

  const amountStr = requestCheck.amountRaw;
  const originIsPrl = isPrlAssetId(originAsset);
  const destIsPrl = isPrlAssetId(destinationAsset);
  if (dry !== false && (originIsPrl !== destIsPrl)) {
    const [directSettled, compSettled] = await Promise.allSettled([
      quoteRawOneClick({ ...params, amountRaw: amountStr }),
      quoteCompositePrl({
        originAsset,
        destinationAsset,
        amountRaw: amountStr,
        slippageBps,
        recipient,
        refundTo,
        nearAccountId: params.nearAccountId,
        signal
      })
    ]);
    const directRes = directSettled.status === 'fulfilled' ? directSettled.value : null;
    const compRes = compSettled.status === 'fulfilled' ? compSettled.value : null;
    const directOk = Boolean(directRes && directRes.ok && exec.isPositiveQuoteAmount(directRes.amountOut));
    const compOk = Boolean(compRes && compRes.ok && exec.isPositiveQuoteAmount(compRes.amountOut));
    if (directOk) {
      const directOut = {
        ...directRes,
        routeSource: 'NEAR_INTENTS_1CLICK',
        bestSource: '1Click Solver',
        routeLabel: (directRes as Record<string, unknown>).routeLabel || '⚡ 1Click Direct'
      };
      if (!compOk) return directOut;
      const picked = exec.pickPreferredCompositeQuote({ primary: directRes, alternative: compRes });
      if (picked.choice !== 'alternative') return directOut;
      return compRes;
    }
    return compRes || emptyOneClickQuote(t('PRL 路由询价失败', 'PRL route quote failed'));
  }

  try {
    return await quoteRawOneClick({ ...params, amountRaw: amountStr });
  } catch (err) {
    return emptyOneClickQuote(err && (err as { message?: unknown }).message ? (err as { message?: unknown }).message : t('询价请求失败', 'Quote request failed'));
  }
}
