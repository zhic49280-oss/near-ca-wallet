// Domain 层 · near.com Confidential Intents (1CS) 会话/报价/入金客户端（原 045-nearcom-confidential）。
// 纯编排：HTTP/Capacitor/签名/Chains/Domain/本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import * as confidentialDefault from './confidential.mjs';
import {
  INTENTS_CONFIDENTIAL_VERIFYING_CONTRACT,
  INTENTS_CONTRACT_ID,
  INTENTS_DEFAULT_REFERRAL_ACCOUNT,
  NEARCOM_CLI_VERSION,
  NEARCOM_ORIGIN
} from './intents-constants.mjs';
import { executeConfidentialSwapAndWithdrawClient } from './intents-confidential-exec.mjs';

function nearcomQuoteSelectionError(code, t) {
  if (code === 'invalid-amount') return t('兑换数量无效', 'Invalid swap amount');
  if (code === 'unsupported-token') return t('机密路由不支持该代币', 'Token not supported on confidential route');
  if (code === 'same-asset') return 'same-asset';
  return t('机密路由询价失败', 'Confidential quote failed');
}

export async function nearcomApiRequestClient(apiPath, {
  method = 'POST',
  body = undefined,
  accessToken = '',
  signal = null,
  timeoutMs = 0
} = {}, {
  domain = confidentialDefault,
  fetchJson,
  win = typeof window !== 'undefined' ? window : null
} = {}) {
  const budget = timeoutMs > 0 ? timeoutMs : domain.resolveNearcomRequestTimeout('default');
  const isGet = String(method || 'GET').toUpperCase() === 'GET';
  const headers = {
    Accept: 'application/json',
    'x-nearcom-cli-version': NEARCOM_CLI_VERSION
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (!isGet && body !== undefined) headers['Content-Type'] = 'application/json';

  const isNativeCap = Boolean(
    win &&
    win.Capacitor &&
    typeof win.Capacitor.isNativePlatform === 'function' &&
    win.Capacitor.isNativePlatform() &&
    win.Capacitor.Plugins &&
    win.Capacitor.Plugins.CapacitorHttp &&
    typeof win.Capacitor.Plugins.CapacitorHttp.request === 'function'
  );
  const directUrl = `${NEARCOM_ORIGIN}${apiPath}`;
  if (isNativeCap) {
    const capRes = await win.Capacitor.Plugins.CapacitorHttp.request({
      url: directUrl,
      method: isGet ? 'GET' : 'POST',
      headers,
      data: !isGet && body !== undefined ? body : undefined,
      connectTimeout: budget,
      readTimeout: budget
    });
    const parsed = typeof capRes.data === 'string'
      ? (() => { try { return JSON.parse(capRes.data); } catch (_) { return null; } })()
      : capRes.data;
    return { ok: capRes.status >= 200 && capRes.status < 300, status: capRes.status || 0, data: parsed };
  }

  const isDevServer = Boolean(
    win &&
    win.location &&
    (win.location.hostname === 'localhost' || win.location.hostname === '127.0.0.1') &&
    win.location.port
  );
  const url = isDevServer ? `/nearcom-proxy?path=${encodeURIComponent(apiPath)}` : directUrl;
  const reqOpts = { method: isGet ? 'GET' : 'POST', headers, signal };
  if (!isGet && body !== undefined) reqOpts.body = typeof body === 'string' ? body : JSON.stringify(body);
  return fetchJson(url, reqOpts, budget);
}

export function createNearcomConfidentialClient(ports = {}) {
  const getDomain = () => (typeof ports.getDomain === 'function' ? ports.getDomain() : null) || confidentialDefault;
  const getChains = () => (typeof ports.getChains === 'function' ? ports.getChains() : null);
  const t = ports.translate || ((_zh, en) => en);
  const getFetchRef = ports.getFetchRef || (() => (typeof globalThis !== 'undefined' && globalThis.fetch) || null);
  const defaultReferral = ports.defaultReferral || INTENTS_DEFAULT_REFERRAL_ACCOUNT;
  const minFeeUsdDefault = Number(ports.appFeeMinUsd) || confidentialDefault.CONFIDENTIAL_MIN_FEE_USD;

  let sessionManager = null;

  const apiRequest = (apiPath, opts) => nearcomApiRequestClient(apiPath, opts, {
    domain: getDomain(),
    fetchJson: ports.fetchJson,
    win: ports.win
  });

  const getSessionManager = () => {
    if (sessionManager) return sessionManager;
    const domain = getDomain();
    sessionManager = domain.createNearcomSessionManager({
      defaultRecipient: INTENTS_CONTRACT_ID,
      translate: t,
      request: (apiPath, opts) => apiRequest(apiPath, opts),
      signChallenge: ({ message, recipient, nonce, nearPrivateSeedHex, nearPublicKey }) => {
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

  const resolveCreds = (walletOrParams = {}) => getDomain().resolveNearcomSignerIdentity(walletOrParams);

  function authenticateSession(walletOrParams = {}, { forceRefresh = false, signal = null } = {}) {
    const { signerId, nearPrivateSeedHex, nearPublicKey } = resolveCreds(walletOrParams);
    return getSessionManager().authenticate(
      { signerId, nearPrivateSeedHex, nearPublicKey, fetchRef: getFetchRef() },
      { forceRefresh, signal }
    );
  }

  async function authedRequest(walletOrParams, apiPath, { method = 'POST', body = undefined, signal = null, timeoutMs = 0 } = {}) {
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

  async function fetchBalances(wallet) {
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
    slippageBps = 100,
    nearPrivateSeedHex = '',
    nearPublicKey = '',
    nearImplicitAddress = '',
    nearAddress = '',
    nearAccountId = '',
    wallet = null,
    appFeeBps = 25,
    dry = true,
    signal = null
  } = {}) {
    try {
      const domain = getDomain();
      const chains = getChains();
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
      const destDecimals = typeof toToken.decimals === 'number'
        ? toToken.decimals
        : ports.resolveTokenDecimals(confDestAsset, toBc);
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
      return { ok: false, error: err && err.message ? err.message : t('机密路由询价失败', 'Confidential quote failed') };
    }
  }

  async function requestDeposit({ wallet, fromToken, originAsset = '', originChain = '', amountRaw } = {}) {
    const domain = getDomain();
    const chains = getChains();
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
      }),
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

  async function fetchDepositStatus({ wallet, proof } = {}) {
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
  } = {}) {
    const chains = getChains();
    const creds = resolveCreds(wallet);
    const cryptoEngine = typeof ports.getCryptoEngine === 'function' ? ports.getCryptoEngine() : null;
    const signNep413 = cryptoEngine && typeof cryptoEngine.signNep413IntentMessageAsync === 'function'
      ? (opts) => cryptoEngine.signNep413IntentMessageAsync(opts)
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

  function executeSwapAndWithdraw(params = {}) {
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
