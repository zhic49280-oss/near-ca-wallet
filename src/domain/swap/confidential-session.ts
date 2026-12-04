/** Near.com confidential intents session manager, polling & response helpers. */

/** near.com HTTP 响应信封（只读字段，缺失一律 undefined）。 */
interface NearcomResponse {
  ok?: unknown;
  status?: unknown;
  data: {
    ok?: { quote?: unknown; [field: string]: unknown } | null;
    quote?: { depositAddress?: string; depositMemo?: string | null; amountOut?: string | null; [field: string]: unknown } | null;
    balances?: unknown;
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: unknown;
    error?: string;
    message?: string;
    err?: string;
    status?: unknown;
    [field: string]: unknown;
  };
  [field: string]: unknown;
}

/** 登录挑战体。 */
interface NearcomAuthChallengeBody {
  message?: string | null;
  nonce?: unknown;
  recipient?: unknown;
  [field: string]: unknown;
}

/** 会话记录（内存缓存，不落盘）。 */
interface NearcomSession {
  signerId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  fetchRef: unknown;
  [field: string]: unknown;
}
export const NEARCOM_SESSION_MIN_VALIDITY_MS = 60_000;
export const NEARCOM_SESSION_DEFAULT_TTL_MS = 14 * 60 * 1000;

/** 机密余额响应整形（错误文案由调用方本地化）。 */
export function parseConfidentialBalancesResponse(res: NearcomResponse | null | undefined) {
  const ok = Boolean(res && res.ok && res.data && Array.isArray(res.data.balances));
  if (!ok) {
    return {
      ok: false,
      balances: [],
      error: String((res && res.data && (res.data.error || res.data.message)) || '')
    };
  }
  return { ok: true, balances: (res as NearcomResponse).data.balances };
}

/** 机密交换报价响应整形（只认 res.data.ok.quote）。 */
export function parseConfidentialQuoteResponse(res: NearcomResponse | null | undefined) {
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
export function parseConfidentialDepositQuoteResponse(res: NearcomResponse | null | undefined) {
  const quote = res && res.ok && res.data && res.data.quote ? res.data.quote : null;
  if (!quote || !quote.depositAddress) {
    return {
      ok: false,
      error: String((res && res.data && (res.data.error || res.data.message)) || '')
    };
  }
  return { ok: true, depositAddress: quote.depositAddress, memo: quote.depositMemo || null, amountOut: quote.amountOut || null, proof: (res as NearcomResponse).data };
}

/** 机密入金状态响应整形。 */
export function parseConfidentialDepositStatusResponse(res: NearcomResponse | null | undefined) {
  const ok = Boolean(res && res.ok && res.data && res.data.status);
  if (!ok) {
    return { ok: false, status: null, error: String((res && res.data && res.data.error) || '') };
  }
  return { ok: true, status: (res as NearcomResponse).data.status };
}

/** 登录挑战校验：message 必须是字符串，nonce 必须是 32 字节数组。 */
export function validateNearcomAuthChallenge(data: { message?: unknown; [field: string]: unknown } | null | undefined): { ok: true; message: NearcomAuthChallengeBody } | { ok: false; message: null } {
  const message = (data && data.message) as NearcomAuthChallengeBody | null | undefined;
  const valid = Boolean(
    message &&
    typeof message.message === 'string' &&
    Array.isArray(message.nonce) &&
    message.nonce.length === 32
  );
  return valid ? { ok: true, message: message as NearcomAuthChallengeBody } : { ok: false, message: null };
}

/** 会话动作：复用 / 刷新 / 重新认证（与旧实现的三段 if 顺序一致）。 */
export function decideNearcomSessionAction({ cached = null, now = Date.now(), forceRefresh = false, fetchRef = null }: { cached?: NearcomSession | null; now?: number; forceRefresh?: unknown; fetchRef?: unknown } = {}): string {
  const sameFetch = Boolean(cached && cached.fetchRef === fetchRef);
  if (!forceRefresh && sameFetch && (cached as NearcomSession).accessToken && Number((cached as NearcomSession).expiresAt) > now + NEARCOM_SESSION_MIN_VALIDITY_MS) {
    return 'reuse';
  }
  if (!forceRefresh && sameFetch && (cached as NearcomSession).refreshToken) return 'refresh';
  return 'authenticate';
}

/** 会话整形（expiresAt 缺失时按 14 分钟兜底，与服务端约定一致）。 */
export function buildNearcomSession({ signerId = '', data = null, fetchRef = null, now = Date.now() }: { signerId?: string; data?: { accessToken?: string; refreshToken?: string; expiresAt?: unknown; [field: string]: unknown } | null; fetchRef?: unknown; now?: number } = {}): NearcomSession {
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
 */
export function createNearcomSessionManager({
  request,
  signChallenge,
  defaultRecipient = 'intents.far',
  now = Date.now,
  translate = null
}: {
  request: (path: string, opts: { body: unknown; signal?: unknown; timeoutMs?: number }) => Promise<NearcomResponse | null>;
  signChallenge: (args: {
    message: unknown;
    recipient: unknown;
    nonce: unknown;
    nearPrivateSeedHex: string;
    nearPublicKey: string;
  }) => Promise<{ nonceBase64?: unknown; signature?: unknown; publicKey?: unknown }>;
  defaultRecipient?: string;
  now?: () => number;
  translate?: ((zh: string, en: string) => string) | null;
} = {} as {
  request: (path: string, opts: { body: unknown; signal?: unknown; timeoutMs?: number }) => Promise<NearcomResponse | null>;
  signChallenge: (args: {
    message: unknown;
    recipient: unknown;
    nonce: unknown;
    nearPrivateSeedHex: string;
    nearPublicKey: string;
  }) => Promise<{ nonceBase64?: unknown; signature?: unknown; publicKey?: unknown }>;
  defaultRecipient?: string;
  now?: () => number;
  translate?: ((zh: string, en: string) => string) | null;
}) {
  const sessions: Map<string, NearcomSession> = new Map();
  const inflight: Map<string, { fetchRef: unknown; promise: Promise<NearcomSession> }> = new Map();
  const tr = (zh: string, en: string) => (typeof translate === 'function' ? translate(zh, en) : en);

  async function authenticate({ signerId = '', nearPrivateSeedHex = '', nearPublicKey = '', fetchRef = null }: { signerId?: string; nearPrivateSeedHex?: string; nearPublicKey?: string; fetchRef?: unknown } = {}, { forceRefresh = false, signal = null }: { forceRefresh?: unknown; signal?: unknown } = {}) {
    if (!signerId || !nearPrivateSeedHex || !nearPublicKey) {
      throw new Error(tr('缺少 NEAR 签名凭据，无法登录机密意图账户', 'Missing NEAR signing credentials for confidential intents'));
    }
    const cached = sessions.get(signerId) as NearcomSession;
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

  function invalidate(signerId: string) {
    sessions.delete(signerId);
  }

  return { authenticate, invalidate, sessions };
}

/** 各 near.com 端点请求超时预算。 */
export const NEARCOM_REQUEST_TIMEOUT_MS: Readonly<Record<string, number>> = Object.freeze({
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

/** kind → 超时毫秒；未知 kind 用 default。 */
export function resolveNearcomRequestTimeout(kind: string): number {
  return NEARCOM_REQUEST_TIMEOUT_MS[kind] || NEARCOM_REQUEST_TIMEOUT_MS.default;
}

/** 机密兑换状态轮询节奏：最多追 45s，每 1.5s 一次。 */
export const CONFIDENTIAL_SWAP_POLL_DEADLINE_MS = 45_000;
export const CONFIDENTIAL_SWAP_POLL_INTERVAL_MS = 1_500;

/** 轮询步进：到点即 timeout，否则下一次延迟固定 interval。 */
export function planConfidentialSwapPollStep({ now = Date.now(), deadline = 0 }: { now?: unknown; deadline?: unknown } = {}) {
  if (Number(now) >= Number(deadline)) return { action: 'timeout', delayMs: 0 };
  return { action: 'poll', delayMs: CONFIDENTIAL_SWAP_POLL_INTERVAL_MS };
}

/** 401 失效重建决策：只有 401 才作废会话并原样重试一次。 */
export function planNearcomAuthRetry(res: NearcomResponse | null | undefined) {
  const status = Number(res && res.status) || 0;
  const retry = status === 401;
  return { invalidate: retry, retry };
}

/** 机密接口响应 → { ok, error }。 */
export function readConfidentialPayload(res: NearcomResponse | null | undefined) {
  const ok = res && res.ok && res.data && res.data.ok ? res.data.ok : null;
  const error = String((res && res.data && (res.data.err || res.data.error || res.data.message)) || '');
  return { ok, error };
}

/** 签名者身份解析。 */
export function resolveNearcomSignerIdentity(params: Record<string, unknown> = {}) {
  const source = params || {};
  // near.com 的账户身份是「命名账户」（xxx.near）或 passkey；implicit 十六进制地址只是钱包地址，
  // 用 implicit 地址建会话会拿到 SESSION_IDENTITY_REQUIRED（账户视为未验证），
  // 所以命名账户优先，implicit 只在没有命名账户时兜底。
  const signerId = String(
    source.signerId
      || source.nearNamedAccount
      || source.nearAccountId
      || source.nearImplicitAddress
      || source.nearAddress
      || ''
  ).trim().toLowerCase();
  return {
    signerId,
    nearPrivateSeedHex: String(source.nearPrivateSeedHex || '').trim(),
    nearPublicKey: String(source.nearPublicKey || '').trim()
  };
}
