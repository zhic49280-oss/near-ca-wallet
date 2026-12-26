import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · near.com Confidential Intents (1CS) 会话/报价/入金客户端（原 045-nearcom-confidential）。
// 纯编排：HTTP/Capacitor/签名/Chains/Domain/本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。
//
// 类型口径：Domain/Chains 端口用显式接口描述（真实实现由上层装配注入），HTTP 响应统一 NearcomApiResponse；
// 报价结果沿用 confidential.ts 的 ConfidentialQuoteResult，金额/滑点原样透传，不做本地换算。

import * as confidentialDefault from './confidential.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import {
  INTENTS_CONFIDENTIAL_VERIFYING_CONTRACT,
  INTENTS_CONTRACT_ID,
  INTENTS_DEFAULT_REFERRAL_ACCOUNT,
  NEARCOM_CLI_VERSION,
  NEARCOM_ORIGIN
} from './intents-constants.ts';
import { executeConfidentialSwapAndWithdrawClient } from './intents-confidential-exec.ts';
import type { NearcomApiResponse, SwapQuotePayload, SwapTokenLike, TrFn } from './client-types.ts';
import type { ConfidentialQuoteResult } from './confidential.ts';

/** Capacitor 原生 HTTP 端口（仅声明本层调用的形状）。 */
interface CapacitorHttpPlugin {
  request(opts: {
    url: string;
    method: string;
    headers: Record<string, string>;
    data?: unknown;
    connectTimeout?: number;
    readTimeout?: number;
  }): Promise<{ status?: number; data?: unknown }>;
}

interface CapacitorGlobal {
  isNativePlatform?(): boolean;
  Plugins?: { CapacitorHttp?: CapacitorHttpPlugin } & Record<string, unknown>;
}

/** 宿主 window（含 Capacitor 桥；浏览器里没有 Capacitor 字段）。 */
export interface NearcomWindow {
  Capacitor?: CapacitorGlobal;
  location?: { hostname?: string; port?: string };
}

/** near.com 会话（accessToken + 签名人身份）。 */
export interface NearcomSession {
  accessToken: string;
  signerId: string;
  [field: string]: unknown;
}

/** 会话管理器端口（confidential-session.mjs 的真实实现）。 */
export interface NearcomSessionManager {
  authenticate(
    creds: { signerId: string; nearPrivateSeedHex: string; nearPublicKey: string; fetchRef?: unknown },
    opts: { forceRefresh?: boolean; signal?: AbortSignal | null }
  ): Promise<NearcomSession>;
  invalidate(signerId: string): void;
}

/** Confidential Domain 端口（confidential.ts 的真实导出面）。 */
export interface ConfidentialDomain {
  resolveNearcomRequestTimeout(kind: string): number;
  createNearcomSessionManager(args: Record<string, unknown>): NearcomSessionManager;
  resolveNearcomSignerIdentity(walletOrParams: unknown): { signerId: string; nearPrivateSeedHex: string; nearPublicKey: string };
  planNearcomAuthRetry(res: NearcomApiResponse): { retry: boolean };
  parseConfidentialBalancesResponse(res: NearcomApiResponse): { ok: boolean; balances: unknown[]; error?: string };
  validateConfidentialQuoteSelection(args: Record<string, unknown>): { ok: boolean; amountRaw?: string; error?: string };
  normalizeConfidentialFeeBps(feeBps: unknown): number;
  buildConfidentialSwapQuoteBody(args: Record<string, unknown>): Record<string, unknown>;
  buildConfidentialDepositQuoteBody(args: Record<string, unknown>): Record<string, unknown>;
  parseConfidentialQuoteResponse(res: NearcomApiResponse): { ok: boolean; raw?: unknown; error?: string };
  buildConfidentialQuoteResult(args: Record<string, unknown>): ConfidentialQuoteResult;
  parseConfidentialDepositQuoteResponse(res: NearcomApiResponse): {
    ok: boolean;
    depositAddress?: string;
    memo?: string | null;
    amountOut?: string;
    proof?: unknown;
    error?: string;
  };
  parseConfidentialDepositStatusResponse(res: NearcomApiResponse): { ok: boolean; status?: unknown; error?: string };
  CONFIDENTIAL_MIN_FEE_USD: number;
}

/** Confidential Chains 端口（链名映射、机密资产 id、NEP-413 签名）。 */
export interface ConfidentialChains {
  toConfidentialAssetId(token: unknown, chain: string | null | undefined, resolveOneClickAssetId?: unknown): string;
  generateConfidentialUuidV4(): string;
  mapNearcomChainName(chain: unknown): string;
  toConfidentialRoutingAsset(asset: string, chain: string): string;
  signConfidentialNep413Intent(args: Record<string, unknown>): unknown;
  CONFIDENTIAL_VERIFYING_CONTRACT?: string;
}

/** 加密引擎端口（只声明 NEP-413 签名入口）。 */
export interface Nep413CryptoEngine {
  signNep413IntentMessageAsync(args: Record<string, unknown>): unknown;
}

/** 客户端装配端口。 */
export interface ConfidentialClientPorts {
  getDomain?: () => ConfidentialDomain | null;
  getChains?: () => ConfidentialChains | null;
  translate?: TrFn;
  getFetchRef?: () => unknown;
  defaultReferral?: string;
  appFeeMinUsd?: number;
  fetchJson?: (url: string, opts: Record<string, unknown>, timeoutMs?: number) => Promise<NearcomApiResponse>;
  win?: NearcomWindow | null;
  getCryptoEngine?: () => Nep413CryptoEngine | null;
  resolveTokenDecimals?: (assetId: string, chain?: string) => number;
  fromBaseUnits?: (raw: string, decimals: number) => string;
  resolveOneClickAssetId?: unknown;
}

const domainPort = confidentialDefault as unknown as ConfidentialDomain;

function nearcomQuoteSelectionError(code: string | undefined, t: TrFn): string {
  if (code === 'invalid-amount') return t('兑换数量无效', 'Invalid swap amount');
  if (code === 'unsupported-token') return t('机密路由不支持该代币', 'Token not supported on confidential route');
  if (code === 'same-asset') return 'same-asset';
  return t('机密路由询价失败', 'Confidential quote failed');
}

export async function nearcomApiRequestClient(apiPath: string, {
  method = 'POST',
  body = undefined,
  accessToken = '',
  signal = null,
  timeoutMs = 0
}: {
  method?: string;
  body?: unknown;
  accessToken?: string;
  signal?: AbortSignal | null;
  timeoutMs?: number;
} = {}, {
  domain = domainPort,
  fetchJson,
  win = typeof window !== 'undefined' ? (window as NearcomWindow) : null
}: {
  domain?: ConfidentialDomain;
  fetchJson: (url: string, opts: Record<string, unknown>, timeoutMs?: number) => Promise<NearcomApiResponse>;
  win?: NearcomWindow | null;
}): Promise<NearcomApiResponse> {
  const budget = timeoutMs > 0 ? timeoutMs : domain.resolveNearcomRequestTimeout('default');
  const isGet = String(method || 'GET').toUpperCase() === 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-nearcom-cli-version': NEARCOM_CLI_VERSION
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (!isGet && body !== undefined) headers['Content-Type'] = 'application/json';

  const capacitor = win && win.Capacitor ? win.Capacitor : null;
  const isNativeCap = Boolean(
    capacitor &&
    typeof capacitor.isNativePlatform === 'function' &&
    capacitor.isNativePlatform() &&
    capacitor.Plugins &&
    capacitor.Plugins.CapacitorHttp &&
    typeof capacitor.Plugins.CapacitorHttp.request === 'function'
  );
  const directUrl = `${NEARCOM_ORIGIN}${apiPath}`;
  if (isNativeCap && capacitor && capacitor.Plugins && capacitor.Plugins.CapacitorHttp) {
    const capRes = await capacitor.Plugins.CapacitorHttp.request({
      url: directUrl,
      method: isGet ? 'GET' : 'POST',
      headers,
      data: !isGet && body !== undefined ? body : undefined,
      connectTimeout: budget,
      readTimeout: budget
    });
    const parsed = typeof capRes.data === 'string'
      ? (() => { try { return JSON.parse(capRes.data as string); } catch (_) { return null; } })()
      : capRes.data;
    const status = capRes.status || 0;
    return { ok: status >= 200 && status < 300, status, data: parsed };
  }

  const location = win ? win.location : undefined;
  const isDevServer = Boolean(
    location &&
    (location.hostname === 'localhost' || location.hostname === '127.0.0.1') &&
    location.port
  );
  const url = isDevServer ? `/nearcom-proxy?path=${encodeURIComponent(apiPath)}` : directUrl;
  const reqOpts: Record<string, unknown> = { method: isGet ? 'GET' : 'POST', headers, signal };
  if (!isGet && body !== undefined) reqOpts.body = typeof body === 'string' ? body : JSON.stringify(body);
  return fetchJson(url, reqOpts, budget);
}

/** Confidential Intents 客户端（会话/余额/报价/入金/签名/执行）。 */
export interface ConfidentialClient {
  authenticateSession(walletOrParams?: unknown, opts?: { forceRefresh?: boolean; signal?: AbortSignal | null }): Promise<NearcomSession>;
  authedRequest(walletOrParams: unknown, apiPath: string, opts?: {
    method?: string;
    body?: unknown;
    signal?: AbortSignal | null;
    timeoutMs?: number;
  }): Promise<{ res: NearcomApiResponse; session: NearcomSession }>;
  fetchBalances(wallet: unknown): Promise<{ ok: boolean; balances: unknown[]; error?: string }>;
  quoteSwap(args?: Record<string, unknown>): Promise<SwapQuotePayload>;
  requestDeposit(args?: Record<string, unknown>): Promise<{
    ok: boolean;
    depositAddress?: string;
    memo?: string | null;
    amountOut?: string;
    proof?: unknown;
    error?: string;
  }>;
  fetchDepositStatus(args?: Record<string, unknown>): Promise<{ ok: boolean; status: unknown; error?: string }>;
  signNep413Intent(args?: Record<string, unknown>): Promise<unknown>;
  executeSwapAndWithdraw(params?: Record<string, unknown>): Promise<unknown>;
}

export function createNearcomConfidentialClient(ports: ConfidentialClientPorts = {}): ConfidentialClient {
  const getDomain = (): ConfidentialDomain => (typeof ports.getDomain === 'function' ? ports.getDomain() : null) || domainPort;
  const getChains = (): ConfidentialChains | null => (typeof ports.getChains === 'function' ? ports.getChains() : null);
  const t: TrFn = ports.translate || ((_zh, en) => en);
  const getFetchRef = ports.getFetchRef || (() => (typeof globalThis !== 'undefined' && globalThis.fetch) || null);
  const defaultReferral = ports.defaultReferral || INTENTS_DEFAULT_REFERRAL_ACCOUNT;
  const minFeeUsdDefault = Number(ports.appFeeMinUsd) || confidentialDefault.CONFIDENTIAL_MIN_FEE_USD;

  let sessionManager: NearcomSessionManager | null = null;

  const apiRequest = (apiPath: string, opts?: {
    method?: string;
    body?: unknown;
    accessToken?: string;
    signal?: AbortSignal | null;
    timeoutMs?: number;
  }): Promise<NearcomApiResponse> => nearcomApiRequestClient(apiPath, opts, {
    domain: getDomain(),
    fetchJson: ports.fetchJson as (url: string, opts: Record<string, unknown>, timeoutMs?: number) => Promise<NearcomApiResponse>,
    win: ports.win
  });

  const getSessionManager = (): NearcomSessionManager => {
    if (sessionManager) return sessionManager;
    const domain = getDomain();
    sessionManager = domain.createNearcomSessionManager({
      defaultRecipient: INTENTS_CONTRACT_ID,
      translate: t,
      request: (apiPath: string, opts: Record<string, unknown>) => apiRequest(apiPath, opts),
      signChallenge: ({ message, recipient, nonce, nearPrivateSeedHex, nearPublicKey }: {
        message: string;
        recipient: string;
        nonce: number[];
        nearPrivateSeedHex: string;
        nearPublicKey: string;
      }) => {
        const cryptoEngine = typeof ports.getCryptoEngine === 'function' ? ports.getCryptoEngine() : null;
        if (!cryptoEngine || typeof cryptoEngine.signNep413IntentMessageAsync !== 'function') {
          throw new Error(t('NEP-413 签名引擎不可用', 'NEP-413 signer unavailable'));
        }
        return cryptoEngine.signNep413IntentMessageAsync({
          message,
          recipient,
          nonceBytes: Uint8Array.from(nonce),
          nearPrivateSeedHex,
          nearPublicKey
        });
      }
    });
    return sessionManager;
  };

  const resolveCreds = (walletOrParams: unknown = {}): { signerId: string; nearPrivateSeedHex: string; nearPublicKey: string } =>
    getDomain().resolveNearcomSignerIdentity(walletOrParams);

  function authenticateSession(
    walletOrParams: unknown = {},
    { forceRefresh = false, signal = null }: { forceRefresh?: boolean; signal?: AbortSignal | null } = {}
  ): Promise<NearcomSession> {
    const { signerId, nearPrivateSeedHex, nearPublicKey } = resolveCreds(walletOrParams);
    return getSessionManager().authenticate(
      { signerId, nearPrivateSeedHex, nearPublicKey, fetchRef: getFetchRef() },
      { forceRefresh, signal }
    );
  }

  async function authedRequest(
    walletOrParams: unknown,
    apiPath: string,
    { method = 'POST', body = undefined, signal = null, timeoutMs = 0 }: {
      method?: string;
      body?: unknown;
      signal?: AbortSignal | null;
      timeoutMs?: number;
    } = {}
  ): Promise<{ res: NearcomApiResponse; session: NearcomSession }> {
    const domain = getDomain();
    const budget = timeoutMs > 0 ? timeoutMs : domain.resolveNearcomRequestTimeout('default');
    let sess = await authenticateSession(walletOrParams, { signal });
    let res = await apiRequest(apiPath, { method, body, accessToken: sess.accessToken, signal, timeoutMs: budget });
    if (domain.planNearcomAuthRetry(res).retry) {
      getSessionManager().invalidate(sess.signerId);
      sess = await authenticateSession(walletOrParams, { forceRefresh: true, signal });
      res = await apiRequest(apiPath, { method, body, accessToken: sess.accessToken, signal, timeoutMs: budget });
    }
    return { res, session: sess };
  }

  async function fetchBalances(wallet: unknown): Promise<{ ok: boolean; balances: unknown[]; error?: string }> {
    const domain = getDomain();
    const { res } = await authedRequest(wallet, '/api/account/balances', {
      method: 'GET',
      timeoutMs: domain.resolveNearcomRequestTimeout('balances')
    });
    const parsed = domain.parseConfidentialBalancesResponse(res);
    if (parsed.ok) return parsed;
    return { ok: false, balances: [], error: parsed.error || 'Failed to fetch confidential balances' };
  }

  async function quoteSwap({
    fromToken,
    toToken,
    amountRaw,
    slippageBps = DEFAULT_SLIPPAGE_BPS,
    nearPrivateSeedHex = '',
    nearPublicKey = '',
    nearImplicitAddress = '',
    nearAddress = '',
    nearAccountId = '',
    wallet = null,
    appFeeBps = PLATFORM_FEE_BPS,
    dry = true,
    signal = null
  }: {
    fromToken?: SwapTokenLike | null;
    toToken?: SwapTokenLike | null;
    amountRaw?: unknown;
    slippageBps?: number;
    nearPrivateSeedHex?: string;
    nearPublicKey?: string;
    nearImplicitAddress?: string;
    nearAddress?: string;
    nearAccountId?: string;
    wallet?: unknown;
    appFeeBps?: number;
    dry?: boolean;
    signal?: AbortSignal | null;
  } = {}): Promise<SwapQuotePayload> {
    try {
      const domain = getDomain();
      const chains = getChains() as ConfidentialChains;
      const creds = resolveCreds(wallet || {
        nearPrivateSeedHex,
        nearPublicKey,
        nearImplicitAddress: nearImplicitAddress || nearAddress,
        nearAccountId
      });
      if (!creds.signerId || !creds.nearPrivateSeedHex || !creds.nearPublicKey) {
        return { ok: false, error: t('缺少 NEAR 签名凭据', 'Missing NEAR signing credentials') };
      }
      const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
      const toBc = String((toToken && toToken.blockchain) || '').toLowerCase();
      const confOriginAsset = chains.toConfidentialAssetId(fromToken, fromBc, ports.resolveOneClickAssetId);
      const confDestAsset = chains.toConfidentialAssetId(toToken, toBc, ports.resolveOneClickAssetId);
      const selection = domain.validateConfidentialQuoteSelection({
        amountRaw,
        originAsset: confOriginAsset,
        destinationAsset: confDestAsset,
        fromBlockchain: fromBc,
        toBlockchain: toBc
      });
      if (!selection.ok) return { ok: false, error: nearcomQuoteSelectionError(selection.error, t) };

      const feeBps = domain.normalizeConfidentialFeeBps(appFeeBps);
      const body = domain.buildConfidentialSwapQuoteBody({
        dry,
        originAsset: confOriginAsset,
        destinationAsset: confDestAsset,
        amountRaw: selection.amountRaw,
        slippageBps,
        userAddress: creds.signerId,
        idempotencyKey: dry ? '' : chains.generateConfidentialUuidV4()
      });

      const { res } = await authedRequest(creds, '/api/swap/quote', {
        method: 'POST',
        body,
        signal,
        timeoutMs: domain.resolveNearcomRequestTimeout(dry ? 'quoteDry' : 'quoteLive')
      });
      const parsed = domain.parseConfidentialQuoteResponse(res);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error || `Confidential quote HTTP ${res ? res.status : 'ERR'}` };
      }
      const destDecimals = typeof (toToken as SwapTokenLike).decimals === 'number'
        ? (toToken as SwapTokenLike).decimals as number
        : (ports.resolveTokenDecimals as (assetId: string, chain?: string) => number)(confDestAsset, toBc);
      const result = domain.buildConfidentialQuoteResult({
        raw: parsed.raw,
        feeBps,
        destDecimals,
        formatAmount: ports.fromBaseUnits,
        originAsset: confOriginAsset,
        destinationAsset: confDestAsset,
        originChain: chains.mapNearcomChainName(fromBc),
        destinationChain: chains.mapNearcomChainName(toBc),
        feeRecipient: defaultReferral
      });
      if (result.ok) return result;
      return { ok: false, error: t('机密路由暂无有效报价', 'No valid confidential quote') };
    } catch (err) {
      const message = err && typeof err === 'object' ? (err as { message?: unknown }).message : null;
      return { ok: false, error: typeof message === 'string' && message ? message : t('机密路由询价失败', 'Confidential quote failed') };
    }
  }

  async function requestDeposit({ wallet, fromToken, originAsset = '', originChain = '', amountRaw }: {
    wallet?: unknown;
    fromToken?: SwapTokenLike | null;
    originAsset?: string;
    originChain?: string;
    amountRaw?: unknown;
  } = {}): Promise<{
    ok: boolean;
    depositAddress?: string;
    memo?: string | null;
    amountOut?: string;
    proof?: unknown;
    error?: string;
  }> {
    const domain = getDomain();
    const chains = getChains() as ConfidentialChains;
    const creds = resolveCreds(wallet);
    const bc = originChain || chains.mapNearcomChainName(fromToken && fromToken.blockchain);
    const confAsset = originAsset || chains.toConfidentialAssetId(fromToken, fromToken && fromToken.blockchain, ports.resolveOneClickAssetId);
    const routingAsset = chains.toConfidentialRoutingAsset(confAsset, bc);

    const { res } = await authedRequest(creds, '/api/deposit/quote', {
      method: 'POST',
      body: domain.buildConfidentialDepositQuoteBody({
        routingAsset,
        originChain: bc,
        accountId: creds.signerId,
        amountRaw
      }) as unknown as Record<string, unknown>,
      timeoutMs: domain.resolveNearcomRequestTimeout('depositQuote')
    });
    const parsed = domain.parseConfidentialDepositQuoteResponse(res);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error || t('获取 near.com 机密入金地址失败', 'Failed to obtain confidential deposit address') };
    }
    return {
      ok: true,
      depositAddress: parsed.depositAddress,
      memo: parsed.memo,
      amountOut: parsed.amountOut || String(amountRaw),
      proof: parsed.proof
    };
  }

  async function fetchDepositStatus({ wallet, proof }: { wallet?: unknown; proof?: unknown } = {}): Promise<{ ok: boolean; status: unknown; error?: string }> {
    if (!proof) return { ok: false, status: null, error: 'Missing deposit proof' };
    const domain = getDomain();
    const { res } = await authedRequest(wallet, '/api/deposit/status', {
      method: 'POST',
      body: { proof },
      timeoutMs: domain.resolveNearcomRequestTimeout('depositStatus')
    });
    const parsed = domain.parseConfidentialDepositStatusResponse(res);
    if (!parsed.ok) return { ok: false, status: null, error: parsed.error || 'Deposit status check failed' };
    return { ok: true, status: parsed.status };
  }

  async function signNep413Intent({
    wallet,
    generatedIntent,
    expectedRecipient = '',
    expectedContract = INTENTS_CONFIDENTIAL_VERIFYING_CONTRACT
  }: {
    wallet?: unknown;
    generatedIntent?: unknown;
    expectedRecipient?: string;
    expectedContract?: string;
  } = {}): Promise<unknown> {
    const chains = getChains() as ConfidentialChains;
    const creds = resolveCreds(wallet);
    const cryptoEngine = typeof ports.getCryptoEngine === 'function' ? ports.getCryptoEngine() : null;
    const signNep413 = cryptoEngine && typeof cryptoEngine.signNep413IntentMessageAsync === 'function'
      ? (opts: Record<string, unknown>) => cryptoEngine.signNep413IntentMessageAsync(opts)
      : null;
    return chains.signConfidentialNep413Intent({
      generatedIntent,
      expectedRecipient,
      expectedContract: expectedContract || chains.CONFIDENTIAL_VERIFYING_CONTRACT,
      nearPrivateSeedHex: creds.nearPrivateSeedHex,
      nearPublicKey: creds.nearPublicKey,
      signNep413,
      translate: t
    });
  }

  function executeSwapAndWithdraw(params: Record<string, unknown> = {}): Promise<unknown> {
    return executeConfidentialSwapAndWithdrawClient(params, {
      getDomain,
      getChains,
      resolveCreds,
      authedRequest,
      fetchBalances,
      signNep413Intent,
      defaultReferral,
      minFeeUsdDefault,
      translate: t
    });
  }

  return {
    authenticateSession,
    authedRequest,
    fetchBalances,
    quoteSwap,
    requestDeposit,
    fetchDepositStatus,
    signNep413Intent,
    executeSwapAndWithdraw
  };
}
