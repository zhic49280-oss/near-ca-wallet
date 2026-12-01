// Domain 层 · near.com 机密兑换（1CS confidential）的金额/费用/前置校验/状态机与请求体构造。
// 纯函数 + 显式入参：不发网络请求、不持私钥、不做 i18n（文案由旧分片按 error code 本地化）。
// 红线：金额一律 BigInt 比较，缺失即 null；不伪造价格、汇率或成交额。

/** 机密兑换订单的复合路由类型（旧分片与执行层共用同一个字符串）。 */
export const CONFIDENTIAL_SWAP_COMPOSITE = 'NEARCOM_CONFIDENTIAL_SWAP';

/** 机密交换状态（near.com /api/swap/status 的归一化结果）。 */
export const CONFIDENTIAL_SWAP_STATUS = Object.freeze({
  SETTLED: 'SETTLED',
  FAILED: 'FAILED',
  REFUNDED: 'REFUNDED',
  PENDING: 'PENDING'
});

/** 待处理错误码：调用方据此提示“仍在处理中”并保留可续查的会话字段。 */
export const CONFIDENTIAL_SWAP_PENDING = 'CONFIDENTIAL_SWAP_PENDING';

/** 手续费低于 0.01 USD 时不收取（避免微尘转账）。 */
export const CONFIDENTIAL_MIN_FEE_USD = 0.01;

/** 报价/提现订单有效期。 */
export const CONFIDENTIAL_QUOTE_TTL_MS = 5 * 60 * 1000;
export const CONFIDENTIAL_DEPOSIT_TTL_MS = 72 * 3600 * 1000;

/** 会话在到期前 60s 内必须刷新。 */
export const NEARCOM_SESSION_MIN_VALIDITY_MS = 60_000;
export const NEARCOM_SESSION_DEFAULT_TTL_MS = 14 * 60 * 1000;

const NEP141_RE = /^(nep141:|nep245:)/i;
const RAW_AMOUNT_RE = /^\d+$/;
const MIN_CONFIDENTIAL_FEE_BPS = 0;

function toBig(value) {
  if (value === null || value === undefined || value === '') return null;
  try {
    return BigInt(typeof value === 'bigint' ? value : String(value));
  } catch (_) {
    return null;
  }
}

function positiveBig(value) {
  const big = toBig(value);
  return big !== null && big > 0n ? big : null;
}

/** 费率归一：非有限值回退默认值，负数归零，四舍五入取整。 */
export function normalizeConfidentialFeeBps(feeBps, fallback = 25) {
  const num = Number(feeBps);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_CONFIDENTIAL_FEE_BPS, Math.round(num));
}

/** 滑点归一：与 near.com 客户端一致——0/缺失/非数字一律回落 100bps。 */
export function normalizeConfidentialSlippageBps(slippageBps) {
  const num = Number(slippageBps);
  return num || 100;
}

/** 正整数原始金额校验。 */
export function isValidConfidentialRawAmount(amountRaw) {
  const str = String(amountRaw === null || amountRaw === undefined ? '' : amountRaw).trim();
  return RAW_AMOUNT_RE.test(str) && BigInt(str) > 0n;
}

/**
 * 机密报价选择校验：金额 → 资产可用性 → 同资产拦截。
 * 顺序与旧实现一致，便于两侧比对；错误码由调用方翻译。
 */
export function validateConfidentialQuoteSelection({
  amountRaw = '0',
  originAsset = '',
  destinationAsset = '',
  fromBlockchain = '',
  toBlockchain = ''
} = {}) {
  const amount = String(amountRaw === null || amountRaw === undefined ? '' : amountRaw).trim();
  if (!RAW_AMOUNT_RE.test(amount) || BigInt(amount) <= 0n) {
    return { ok: false, error: 'invalid-amount' };
  }
  if (!NEP141_RE.test(String(originAsset || '')) || !NEP141_RE.test(String(destinationAsset || ''))) {
    return { ok: false, error: 'unsupported-token' };
  }
  if (String(originAsset).toLowerCase() === String(destinationAsset).toLowerCase()
    && String(fromBlockchain || '').toLowerCase() === String(toBlockchain || '').toLowerCase()) {
    return { ok: false, error: 'same-asset' };
  }
  return { ok: true, amountRaw: amount };
}

/** 报价输出拆分：gross → 平台手续费 → net（不足扣费时净额等于毛额）。 */
export function computeConfidentialQuoteSplit({ grossOutRaw = '0', feeBps = 0 } = {}) {
  const grossStr = String(grossOutRaw === null || grossOutRaw === undefined ? '' : grossOutRaw);
  const grossOut = positiveBig(grossStr);
  if (grossOut === null) return { ok: false, error: 'invalid-gross-out' };
  const bps = normalizeConfidentialFeeBps(feeBps, 0);
  const feeRaw = bps > 0 ? (grossOut * BigInt(bps)) / 10000n : 0n;
  const netOut = grossOut > feeRaw ? grossOut - feeRaw : grossOut;
  return { ok: true, grossOut, feeRaw, netOut, feeBps: bps };
}

/** 净输出 USD 展示值：无有效 USD 报价时原样（或 null），绝不编造。 */
export function computeConfidentialNetUsd({ grossOutUsd = null, feeBps = 0 } = {}) {
  const bps = normalizeConfidentialFeeBps(feeBps, 0);
  const usdNum = grossOutUsd ? Number(grossOutUsd) : NaN;
  if (Number.isFinite(usdNum) && usdNum > 0) {
    return (usdNum * (1 - bps / 10000)).toFixed(4);
  }
  return grossOutUsd || null;
}

/**
 * 机密兑换入金金额前置校验：金额与机密账户可用余额取较小值，
 * 避免小额入金偏差触发 RPC 侧余额不足。余额未知时保留原金额。
 */
export function resolveConfidentialSwapInputAmount({
  amountRaw = '0',
  balances = null,
  originAsset = ''
} = {}) {
  const requested = positiveBig(amountRaw);
  if (requested === null) return { ok: false, error: 'invalid-amount' };
  let swapIn = requested;
  if (Array.isArray(balances)) {
    const target = String(originAsset || '').toLowerCase();
    const hit = balances.find((b) => b && String(b.tokenId || '').toLowerCase() === target);
    const available = hit && RAW_AMOUNT_RE.test(String(hit.available)) ? BigInt(String(hit.available)) : null;
    if (available !== null && available > 0n && available < swapIn) swapIn = available;
  }
  if (swapIn <= 0n) return { ok: false, error: 'insufficient-confidential-balance' };
  return { ok: true, amountRaw: swapIn };
}

/** 续跑状态：已有 depositAddress/intentHash/settledOut 时跳过 Step A 的已成交部分。 */
export function restoreConfidentialSwapProgress({
  swapDepositAddress = '',
  swapIntentHash = '',
  settledOutRaw = ''
} = {}) {
  const settled = positiveBig(settledOutRaw) !== null;
  return {
    depositAddress: String(swapDepositAddress || '').trim(),
    intentHash: String(swapIntentHash || '').trim(),
    settledOut: settled ? String(settledOutRaw) : '0',
    settled
  };
}

/** near.com 状态字符串归一。 */
export function classifyConfidentialSwapStatus(status) {
  const upper = String(status || '').toUpperCase();
  if (upper === 'SUCCESS') return CONFIDENTIAL_SWAP_STATUS.SETTLED;
  if (upper === 'FAILED') return CONFIDENTIAL_SWAP_STATUS.FAILED;
  if (upper === 'REFUNDED') return CONFIDENTIAL_SWAP_STATUS.REFUNDED;
  return CONFIDENTIAL_SWAP_STATUS.PENDING;
}

/** 轮询决策：settled / failed / timeout / continue。 */
export function decideConfidentialSwapPoll({ status = '', now = Date.now(), deadline = 0 } = {}) {
  const kind = classifyConfidentialSwapStatus(status);
  if (kind === CONFIDENTIAL_SWAP_STATUS.SETTLED) return { action: 'settled', kind };
  if (kind === CONFIDENTIAL_SWAP_STATUS.FAILED || kind === CONFIDENTIAL_SWAP_STATUS.REFUNDED) {
    return { action: 'failed', kind };
  }
  if (deadline > 0 && now >= deadline) return { action: 'timeout', kind };
  return { action: 'continue', kind };
}

/**
 * 平台手续费收取决策：费率、USD 下限、收款人是否等于签名人、目标金额是否为 0 全部前置判定。
 * 返回的 targetFeeRaw 只在 shouldCollect 时有意义。
 */
export function decideConfidentialFeeCollection({
  settledOutRaw = '0',
  feeBps = 0,
  quoteOutUsd = null,
  minFeeUsd = CONFIDENTIAL_MIN_FEE_USD,
  feeRecipient = '',
  signerId = ''
} = {}) {
  const settled = positiveBig(settledOutRaw);
  const bps = normalizeConfidentialFeeBps(feeBps, 0);
  const usdNum = quoteOutUsd ? Number(quoteOutUsd) : NaN;
  const estFeeUsd = Number.isFinite(usdNum) && bps > 0 ? (usdNum * bps) / 10000 : null;
  const minUsd = Number.isFinite(Number(minFeeUsd)) ? Number(minFeeUsd) : CONFIDENTIAL_MIN_FEE_USD;
  const aboveMin = estFeeUsd === null || estFeeUsd >= minUsd;
  const selfRecipient = Boolean(feeRecipient) && String(feeRecipient).toLowerCase() === String(signerId).toLowerCase();
  const targetFeeRaw = settled !== null && bps > 0 ? (settled * BigInt(bps)) / 10000n : 0n;
  const shouldCollect = Boolean(bps > 0 && aboveMin && feeRecipient && !selfRecipient && targetFeeRaw > 0n);
  return { shouldCollect, targetFeeRaw, estFeeUsd, feeBps: bps };
}

/** 提现金额 = 已结算输出 − 已实收手续费；必须为正。 */
export function computeConfidentialWithdrawAmount({ settledOutRaw = '0', feeSentRaw = '0' } = {}) {
  const settled = toBig(settledOutRaw);
  if (settled === null || settled <= 0n) return { ok: false, error: 'invalid-settled-out' };
  const feeSent = toBig(feeSentRaw);
  const sent = feeSent !== null && feeSent > 0n ? feeSent : 0n;
  const amountRaw = settled - sent;
  if (amountRaw <= 0n) return { ok: false, error: 'non-positive-withdraw' };
  return { ok: true, amountRaw };
}

/** 机密交换报价请求体（dry 报价不带幂等键；真实下单必须带）。 */
export function buildConfidentialSwapQuoteBody({
  dry = true,
  originAsset = '',
  destinationAsset = '',
  amountRaw = '0',
  slippageBps = 100,
  userAddress = '',
  idempotencyKey = '',
  now = Date.now()
} = {}) {
  const body = {
    dry: Boolean(dry),
    swapType: 'EXACT_INPUT',
    originAsset,
    destinationAsset,
    amount: String(amountRaw),
    slippageTolerance: normalizeConfidentialSlippageBps(slippageBps),
    deadline: new Date(now + CONFIDENTIAL_QUOTE_TTL_MS).toISOString(),
    userAddress,
    authMethod: 'near'
  };
  if (!dry && idempotencyKey) body.idempotencyKey = idempotencyKey;
  return body;
}

/** 机密入金报价请求体（origin 与 destination 走同一个路由资产）。 */
export function buildConfidentialDepositQuoteBody({
  routingAsset = '',
  originChain = '',
  accountId = '',
  amountRaw = '0',
  now = Date.now()
} = {}) {
  return {
    originAsset: routingAsset,
    destinationAsset: routingAsset,
    originChain,
    accountId,
    amount: String(amountRaw),
    deadline: new Date(now + CONFIDENTIAL_DEPOSIT_TTL_MS).toISOString()
  };
}

/** 机密提现（到目标链收款人）请求体。 */
export function buildConfidentialWithdrawQuoteBody({
  originAsset = '',
  destinationAsset = '',
  amountRaw = '0',
  slippageBps = 100,
  userAddress = '',
  recipient = '',
  destinationChainName = '',
  now = Date.now()
} = {}) {
  return {
    dry: false,
    slippageTolerance: normalizeConfidentialSlippageBps(slippageBps),
    originAsset,
    destinationAsset,
    amount: String(amountRaw),
    deadline: new Date(now + CONFIDENTIAL_QUOTE_TTL_MS).toISOString(),
    userAddress,
    authMethod: 'near',
    swapType: 'EXACT_INPUT',
    displayRecipient: recipient,
    recipient,
    recipientType: 'DESTINATION_CHAIN',
    destinationChainName,
    isConfidential: true
  };
}

/** 平台手续费提现（机密内部转账，滑点固定 0，收款方为机密账户）。 */
export function buildConfidentialFeeWithdrawQuoteBody({
  assetId = '',
  amountRaw = '0',
  userAddress = '',
  feeRecipient = '',
  now = Date.now()
} = {}) {
  return {
    dry: false,
    slippageTolerance: 0,
    originAsset: assetId,
    destinationAsset: assetId,
    amount: String(amountRaw),
    deadline: new Date(now + CONFIDENTIAL_QUOTE_TTL_MS).toISOString(),
    userAddress,
    authMethod: 'near',
    swapType: 'EXACT_INPUT',
    displayRecipient: `nearcom:${feeRecipient}`,
    recipient: feeRecipient,
    recipientType: 'CONFIDENTIAL_INTENTS',
    isConfidential: true
  };
}

/** 机密意图请求体；交换报价需附带去掉平台 appFee 的 quote（避免二次计费）。 */
export function buildConfidentialIntentBody({ depositAddress = '', signerId = '', quote = null } = {}) {
  const body = { depositAddress, signerId, standard: 'nep413' };
  if (quote && typeof quote === 'object') {
    const { appFee: _ignoredAppFee, ...quoteWithoutAppFee } = quote;
    body.quote = quoteWithoutAppFee;
  }
  return body;
}

/** 机密余额响应整形（错误文案由调用方本地化）。 */
export function parseConfidentialBalancesResponse(res) {
  const ok = Boolean(res && res.ok && res.data && Array.isArray(res.data.balances));
  if (!ok) {
    return {
      ok: false,
      balances: [],
      error: String((res && res.data && (res.data.error || res.data.message)) || '')
    };
  }
  return { ok: true, balances: res.data.balances };
}

/** 机密交换报价响应整形（只认 res.data.ok.quote）。 */
export function parseConfidentialQuoteResponse(res) {
  const quoteOk = res && res.ok && res.data && res.data.ok && res.data.ok.quote ? res.data.ok : null;
  if (!quoteOk) {
    return {
      ok: false,
      error: String((res && res.data && (res.data.err || res.data.error || res.data.message)) || '')
    };
  }
  return { ok: true, raw: quoteOk };
}

/** 机密入金报价响应整形（必须带 depositAddress）。 */
export function parseConfidentialDepositQuoteResponse(res) {
  const quote = res && res.ok && res.data && res.data.quote ? res.data.quote : null;
  if (!quote || !quote.depositAddress) {
    return {
      ok: false,
      error: String((res && res.data && (res.data.error || res.data.message)) || '')
    };
  }
  return { ok: true, depositAddress: quote.depositAddress, memo: quote.depositMemo || null, amountOut: quote.amountOut || null, proof: res.data };
}

/** 机密入金状态响应整形。 */
export function parseConfidentialDepositStatusResponse(res) {
  const ok = Boolean(res && res.ok && res.data && res.data.status);
  if (!ok) {
    return { ok: false, status: null, error: String((res && res.data && res.data.error) || '') };
  }
  return { ok: true, status: res.data.status };
}

/** 登录挑战校验：message 必须是字符串，nonce 必须是 32 字节数组。 */
export function validateNearcomAuthChallenge(data) {
  const message = data && data.message;
  const valid = Boolean(
    message &&
    typeof message.message === 'string' &&
    Array.isArray(message.nonce) &&
    message.nonce.length === 32
  );
  return valid ? { ok: true, message } : { ok: false, message: null };
}

/** 会话动作：复用 / 刷新 / 重新认证（与旧实现的三段 if 顺序一致）。 */
export function decideNearcomSessionAction({ cached = null, now = Date.now(), forceRefresh = false, fetchRef = null } = {}) {
  const sameFetch = Boolean(cached && cached.fetchRef === fetchRef);
  if (!forceRefresh && sameFetch && cached.accessToken && Number(cached.expiresAt) > now + NEARCOM_SESSION_MIN_VALIDITY_MS) {
    return 'reuse';
  }
  if (!forceRefresh && sameFetch && cached.refreshToken) return 'refresh';
  return 'authenticate';
}

/** 会话整形（expiresAt 缺失时按 14 分钟兜底，与服务端约定一致）。 */
export function buildNearcomSession({ signerId = '', data = null, fetchRef = null, now = Date.now() } = {}) {
  const payload = data || {};
  return {
    signerId,
    accessToken: payload.accessToken || '',
    refreshToken: payload.refreshToken || '',
    expiresAt: Number(payload.expiresAt) || (now + NEARCOM_SESSION_DEFAULT_TTL_MS),
    fetchRef
  };
}

/**
 * near.com 机密会话状态机（复用 / 刷新 / 重新认证 / 并发去重 / 401 失效重建）。
 * 网络与签名全部注入：`request(path, { body, signal, timeoutMs })`、`signChallenge(...)`；
 * 本模块不发请求、不持私钥，只维护会话生命周期。
 */
export function createNearcomSessionManager({
  request,
  signChallenge,
  defaultRecipient = 'intents.far',
  now = Date.now,
  translate = null
} = {}) {
  const sessions = new Map();
  const inflight = new Map();
  const tr = (zh, en) => (typeof translate === 'function' ? translate(zh, en) : en);

  async function authenticate({ signerId = '', nearPrivateSeedHex = '', nearPublicKey = '', fetchRef = null } = {}, { forceRefresh = false, signal = null } = {}) {
    if (!signerId || !nearPrivateSeedHex || !nearPublicKey) {
      throw new Error(tr('缺少 NEAR 签名凭据，无法登录机密意图账户', 'Missing NEAR signing credentials for confidential intents'));
    }
    const cached = sessions.get(signerId);
    const action = decideNearcomSessionAction({ cached, now: now(), forceRefresh, fetchRef });
    if (action === 'reuse') return cached;

    const running = inflight.get(signerId);
    if (!forceRefresh && running && running.fetchRef === fetchRef) return running.promise;

    const run = (async () => {
      if (action === 'refresh') {
        const refRes = await request('/api/auth/refresh', {
          body: { address: signerId, authMethod: 'near', refreshToken: cached.refreshToken },
          signal,
          timeoutMs: 8000
        }).catch(() => null);
        if (refRes && refRes.ok && refRes.data && refRes.data.accessToken) {
          const next = buildNearcomSession({ signerId, data: refRes.data, fetchRef, now: now() });
          if (!refRes.data.refreshToken) next.refreshToken = cached.refreshToken;
          sessions.set(signerId, next);
          return next;
        }
      }

      const msgRes = await request('/api/auth/message', {
        body: { address: signerId, authMethod: 'near' },
        signal,
        timeoutMs: 8000
      });
      const challenge = validateNearcomAuthChallenge(msgRes && msgRes.data);
      if (!challenge.ok) {
        throw new Error(
          (msgRes && msgRes.data && (msgRes.data.error || msgRes.data.message))
          || tr('获取 near.com 登录挑战失败', 'Failed to obtain near.com auth challenge')
        );
      }
      const msgObj = challenge.message;
      const recipient = msgObj.recipient || defaultRecipient;
      const signed = await signChallenge({
        message: msgObj.message,
        recipient,
        nonce: msgObj.nonce,
        nearPrivateSeedHex,
        nearPublicKey
      });
      const authRes = await request('/api/auth/authenticate', {
        body: {
          address: signerId,
          authMethod: 'near',
          signedData: {
            standard: 'nep413',
            payload: { message: msgObj.message, nonce: signed.nonceBase64, recipient },
            signature: signed.signature,
            public_key: signed.publicKey
          }
        },
        signal,
        timeoutMs: 8000
      });
      if (!authRes || !authRes.ok || !authRes.data || !authRes.data.accessToken) {
        throw new Error(
          (authRes && authRes.data && (authRes.data.error || authRes.data.message))
          || tr('near.com 机密账户认证失败', 'near.com confidential auth failed')
        );
      }
      const session = buildNearcomSession({ signerId, data: authRes.data, fetchRef, now: now() });
      sessions.set(signerId, session);
      return session;
    })().finally(() => {
      const cur = inflight.get(signerId);
      if (cur && cur.promise === run) inflight.delete(signerId);
    });

    inflight.set(signerId, { fetchRef, promise: run });
    return run;
  }

  function invalidate(signerId) {
    sessions.delete(signerId);
  }

  return { authenticate, invalidate, sessions };
}

// ===== 网络编排参数与响应读取（原 045 旧分片里的超时/重试 if 链） =====
/** 各 near.com 端点请求超时预算（唯一实现；旧分片按 kind 取值，不在分片里散落魔法数）。 */
export const NEARCOM_REQUEST_TIMEOUT_MS = Object.freeze({
  default: 15_000,
  quoteDry: 7_000,
  quoteLive: 12_000,
  balances: 8_000,
  depositQuote: 12_000,
  depositStatus: 8_000,
  swapStatus: 8_000,
  withdrawQuote: 12_000,
  feeQuote: 8_000,
  intent: 12_000,
  submit: 15_000,
  feeIntent: 8_000,
  feeSubmit: 10_000
});

/** kind → 超时毫秒；未知 kind 用 default（不返回 0，避免“无超时”的意外挂死）。 */
export function resolveNearcomRequestTimeout(kind) {
  return NEARCOM_REQUEST_TIMEOUT_MS[kind] || NEARCOM_REQUEST_TIMEOUT_MS.default;
}
/** 机密兑换状态轮询节奏：最多追 45s，每 1.5s 一次。 */
export const CONFIDENTIAL_SWAP_POLL_DEADLINE_MS = 45_000;
export const CONFIDENTIAL_SWAP_POLL_INTERVAL_MS = 1_500;
/** 轮询步进：到点即 timeout（交回用户），否则下一次延迟固定 interval。 */
export function planConfidentialSwapPollStep({ now = Date.now(), deadline = 0 } = {}) {
  if (Number(now) >= Number(deadline)) return { action: 'timeout', delayMs: 0 };
  return { action: 'poll', delayMs: CONFIDENTIAL_SWAP_POLL_INTERVAL_MS };
}
/** 401 失效重建决策：只有 401 才作废会话并原样重试一次（403/5xx 不重试）。 */
export function planNearcomAuthRetry(res) {
  const status = Number(res && res.status) || 0;
  const retry = status === 401;
  return { invalidate: retry, retry };
}
/** 机密接口响应 → { ok, error }：只认 res.ok && data.ok；error 原文交调用方本地化兜底。 */
export function readConfidentialPayload(res) {
  const ok = res && res.ok && res.data && res.data.ok ? res.data.ok : null;
  const error = String((res && res.data && (res.data.err || res.data.error || res.data.message)) || '');
  return { ok, error };
}
/**
 * 签名者身份解析（唯一实现）：signerId 优先级 signerId → nearImplicitAddress → nearAddress →
 * nearAccountId → nearNamedAccount，统一小写去空白；私钥/公钥只做 trim，不做任何推断。
 */
export function resolveNearcomSignerIdentity(params = {}) {
  const source = params || {};
  const signerId = String(
    source.signerId
      || source.nearImplicitAddress
      || source.nearAddress
      || source.nearAccountId
      || source.nearNamedAccount
      || ''
  ).trim().toLowerCase();
  return {
    signerId,
    nearPrivateSeedHex: String(source.nearPrivateSeedHex || '').trim(),
    nearPublicKey: String(source.nearPublicKey || '').trim()
  };
}
/**
 * 机密报价结果拼装（净额/费用/文案唯一实现；十进制格式化由调用方注入 formatAmount）。
 * 毛额缺失或非正数直接 ok:false，绝不给出 0 成交的“成功”报价。
 */
export function buildConfidentialQuoteResult({
  raw = null,
  feeBps = 0,
  destDecimals = 0,
  formatAmount = null,
  originAsset = '',
  destinationAsset = '',
  originChain = '',
  destinationChain = '',
  feeRecipient = ''
} = {}) {
  const quote = raw && raw.quote ? raw.quote : null;
  if (!quote) return { ok: false, error: 'invalid-quote' };
  const split = computeConfidentialQuoteSplit({ grossOutRaw: quote.amountOut, feeBps });
  if (!split.ok) return { ok: false, error: split.error };
  const netOutStr = split.netOut.toString();
  return {
    ok: true,
    compositeType: CONFIDENTIAL_SWAP_COMPOSITE,
    routeSource: 'NEARCOM_CONFIDENTIAL_1CS',
    bestSource: 'near.com 1CS',
    routeLabel: '⚡ Confidential Intents',
    depositAddress: null,
    memo: null,
    amountOut: netOutStr,
    grossAmountOut: split.grossOut.toString(),
    feeAmountOut: split.feeRaw.toString(),
    feeRecipient,
    amountOutFormatted: typeof formatAmount === 'function' ? formatAmount(netOutStr, destDecimals) : null,
    amountInUsd: quote.amountInUsd || null,
    amountOutUsd: computeConfidentialNetUsd({ grossOutUsd: quote.amountOutUsd, feeBps }),
    serviceFeeBps: split.feeBps,
    confidentialQuote: raw,
    originAsset, destinationAsset, originChain, destinationChain,
    error: null
  };
}
