// Domain 层 · Intents NEP-413 发布：签名归一、消息体、发布决策（冷却回落）与发布编排。
// 依赖规则：不得依赖 UI / State / Infra / 具体链；签名器与 relay HTTP 由上层以端口注入。
// 红线：发布失败必须如实返回错误，冷却期内没有私钥就拒绝，绝不伪造 relay 成功结果。

/** relay HTTP 信封（Infra 注入的 fetch 结果）。 */
interface RelayHttpResponse {
  ok?: boolean;
  status?: unknown;
  statusText?: string;
  data?: {
    error?: { message?: string; [field: string]: unknown } | null;
    result?: unknown;
    [field: string]: unknown;
  } | null;
}

/** 签名器输出（nonce 可能是 string / Uint8Array，统一交给 toBase64）。 */
export interface IntentSignedResult {
  nonceBase64?: string;
  nonce?: unknown;
  signature?: unknown;
  [field: string]: unknown;
}

/** 发布端口集合（relay HTTP + 链上回落）。 */
export interface IntentPublishPorts {
  publishIntent?: (args: { signedData: unknown; quoteHashes: unknown[] }) => Promise<RelayHttpResponse | null | undefined>;
  executeOnChain?: () => unknown;
  [field: string]: unknown;
}

/** 发布决策。 */
export interface IntentPublishDecision {
  mode: string;
  reason: string;
  allowed: unknown;
}

/** Solver Relay 403 冷却时长（10 分钟）。 */
export const RELAY_PUBLISH_COOLDOWN_MS = 10 * 60 * 1000;

export function nextRelayCooldownUntil({ status = 0, now = Date.now(), cooldownMs = RELAY_PUBLISH_COOLDOWN_MS }: { status?: unknown; now?: unknown; cooldownMs?: unknown } = {}): number {
  return Number(status) === 403 ? Number(now) + Number(cooldownMs) : 0;
}

/**
 * NEP-413 发布决策：显式 onchain；冷却期内有私钥则回落 onchain，否则拒绝（绝不假成功）。
 */
export function planIntentPublish({
  executionMode = 'relay',
  hasPrivateKey = false,
  fallbackOnChain = false,
  cooldownUntil = 0,
  now = Date.now()
}: { executionMode?: unknown; hasPrivateKey?: unknown; fallbackOnChain?: unknown; cooldownUntil?: unknown; now?: unknown } = {}): IntentPublishDecision {
  if (String(executionMode) === 'onchain') {
    return { mode: 'onchain', reason: hasPrivateKey ? 'explicit_onchain' : 'onchain_requires_private_key', allowed: hasPrivateKey };
  }
  if (Number(now) < Number(cooldownUntil || 0)) {
    if (fallbackOnChain && hasPrivateKey) return { mode: 'onchain', reason: 'cooldown_fallback', allowed: true };
    return { mode: 'reject', reason: 'solver_relay_cooldown', allowed: false };
  }
  return { mode: 'relay', reason: 'relay_available', allowed: true };
}

/** NEP-413 消息体（字段顺序固定，保证不同端生成的 payload 一致）。 */
export function buildIntentMessage({ nearAccountId = '', intentActions = [], deadlineIso = null, now = Date.now(), ttlMs = 10 * 60 * 1000 }: { nearAccountId?: unknown; intentActions?: unknown; deadlineIso?: unknown; now?: unknown; ttlMs?: unknown } = {}): string {
  return JSON.stringify({
    signer_id: nearAccountId,
    deadline: deadlineIso || new Date(Number(now) + Number(ttlMs)).toISOString(),
    intents: Array.isArray(intentActions) ? intentActions : []
  });
}

/** 签名结果归一：nonce 转 base64、signature 补 `ed25519:` 前缀（toBase64 由上层注入）。 */
export function normalizeIntentSignature(signed: IntentSignedResult = {}, { toBase64 = null }: { toBase64?: ((nonce: unknown) => string) | null } = {}): { nonceBase64: string; signature: string } {
  const nonceBase64 = signed.nonceBase64
    || (typeof signed.nonce === 'string' ? signed.nonce : '')
    || (signed.nonce && typeof toBase64 === 'function' ? toBase64(signed.nonce) : '');
  const rawSignature = String(signed.signature || '');
  const signature = rawSignature.startsWith('ed25519:') ? rawSignature : `ed25519:${rawSignature}`;
  return { nonceBase64, signature };
}

/** 组装 NEP-413 signed_data（nonce/signature 归一由 normalizeIntentSignature 统一处理）。 */
export function buildNep413SignedData({ message = '', signed = {}, publicKey = '', recipient = '', toBase64 = null }: { message?: unknown; signed?: IntentSignedResult; publicKey?: unknown; recipient?: unknown; toBase64?: ((nonce: unknown) => string) | null } = {}): { payload: { message: unknown; nonce: string; recipient: unknown }; standard: string; signature: string; public_key: unknown } {
  const normalized = normalizeIntentSignature(signed, { toBase64 });
  return {
    payload: { message, nonce: normalized.nonceBase64, recipient },
    standard: 'nep413',
    signature: normalized.signature,
    public_key: publicKey
  };
}

function relayPublishError(resp: RelayHttpResponse | null | undefined): string | null {
  if (!resp) return 'HTTP 0: Solver relay unavailable';
  if (resp.data && resp.data.error) {
    return resp.data.error.message || JSON.stringify(resp.data.error);
  }
  if (!resp.ok || !resp.data) return `HTTP ${resp.status}: ${resp.statusText || 'Solver relay failed'}`;
  return null;
}

async function runOnChainPort(ports: IntentPublishPorts): Promise<unknown> {
  if (!ports || typeof ports.executeOnChain !== 'function') {
    throw new Error('RELAY_ONCHAIN_PORT_REQUIRED');
  }
  return ports.executeOnChain();
}

/**
 * NEP-413 发布编排（含冷却回落）：发布决策在 planIntentPublish，这里只按决策调用注入的端口。
 * 端口：{ publishIntent({signedData, quoteHashes}) -> {ok,status,statusText,data}, executeOnChain() -> relayResult }
 * 返回 { ok, mode, reason, relayResult, error, cooldownUntil }；绝不把失败包装成成功。
 */
export async function publishIntentWithFallback({
  signedData = null,
  quoteHashes = [],
  executionMode = 'relay',
  hasPrivateKey = false,
  fallbackOnChain = false,
  cooldownUntil = 0,
  now = Date.now,
  ports = {}
}: {
  signedData?: unknown;
  quoteHashes?: unknown;
  executionMode?: unknown;
  hasPrivateKey?: unknown;
  fallbackOnChain?: unknown;
  cooldownUntil?: unknown;
  now?: () => unknown;
  ports?: IntentPublishPorts;
} = {}) {
  const decision = planIntentPublish({ executionMode, hasPrivateKey, fallbackOnChain, cooldownUntil, now: now() });
  if (decision.mode === 'onchain') {
    const relayResult = await runOnChainPort(ports);
    return { ok: true, mode: 'onchain', reason: decision.reason, relayResult, error: null, cooldownUntil };
  }
  if (decision.mode === 'reject') {
    return {
      ok: false,
      mode: 'reject',
      reason: decision.reason,
      relayResult: null,
      error: 'HTTP 403: Solver relay cooldown active',
      cooldownUntil
    };
  }

  let resp = null;
  try {
    resp = await (ports.publishIntent as (args: { signedData: unknown; quoteHashes: unknown[] }) => Promise<RelayHttpResponse | null | undefined>)({ signedData, quoteHashes: Array.isArray(quoteHashes) ? quoteHashes : [] });
  } catch (err) {
    if (fallbackOnChain && hasPrivateKey) {
      const relayResult = await runOnChainPort(ports);
      return { ok: true, mode: 'onchain', reason: 'error_fallback', relayResult, error: null, cooldownUntil };
    }
    throw err;
  }

  const nextCooldown = Number(resp && resp.status) === 403
    ? nextRelayCooldownUntil({ status: 403, now: now() })
    : cooldownUntil;
  const error = relayPublishError(resp);
  if (error) {
    if (fallbackOnChain && hasPrivateKey) {
      const relayResult = await runOnChainPort(ports);
      return { ok: true, mode: 'onchain', reason: 'error_fallback', relayResult, error: null, cooldownUntil: nextCooldown };
    }
    return { ok: false, mode: 'relay', reason: 'publish_failed', relayResult: null, error, cooldownUntil: nextCooldown };
  }
  const published = resp as { data: { result?: unknown; [field: string]: unknown } };
  return {
    ok: true,
    mode: 'relay',
    reason: 'published',
    relayResult: published.data.result !== undefined ? published.data.result : published.data,
    error: null,
    cooldownUntil: nextCooldown
  };
}
