// Chains 层 · NEAR 访问密钥只读查询、动作编码与本地安全校验。

import {
  concatBytes,
  encodeBorshString,
  encodeNearPublicKey,
  encodeU64LE
} from './transfer.ts';
import type { NearBytes, NearRpcPost, NearRpcResponse } from './transfer.ts';

export class NearKeysError extends Error {
  declare code: string;
  declare details: Record<string, unknown>;
  [key: string]: unknown;

  constructor(code: string, message?: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'NearKeysError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

const NEAR_ACCOUNT_ID_RE = /^[a-z0-9_-]{2,59}\.near$/;
export const FULL_ACCESS_SENTINEL = 'FullAccess';

const defaultTranslate = (zh: string, en: string): string => String(en || zh || '');

export function sayKeysText(translate: unknown, zh: string, en: string): string {
  const fn = typeof translate === 'function' ? translate : defaultTranslate;
  return fn(zh, en);
}

/** NEAR 账户 ID 归一化（链上查询/交易一律小写）。 */
export function normalizeNearAccountId(accountId: unknown): string {
  return String(accountId || '').trim().toLowerCase();
}

export function isValidNearNamedAccount(accountId: unknown): boolean {
  return NEAR_ACCOUNT_ID_RE.test(normalizeNearAccountId(accountId));
}

/** 本地校验命名账户（`.near`），不合法直接抛错，绝不发网络请求。 */
export function assertValidNearNamedAccount(accountId: unknown, { translate }: { translate?: unknown } = {}): string {
  const clean = normalizeNearAccountId(accountId);
  if (!NEAR_ACCOUNT_ID_RE.test(clean)) {
    throw new NearKeysError(
      'NEAR_ACCOUNT_ID_INVALID',
      sayKeysText(translate, '请输入有效的 .near 域名（如 alice.near）', 'Enter a valid .near account ID (e.g. alice.near)')
    );
  }
  return clean;
}

/** 链上 access_key.permission 既可能是字符串 'FullAccess'，也可能是对象形态。 */
export function isFullAccessPermission(permission: unknown): boolean {
  if (!permission) return false;
  if (typeof permission === 'string') return permission === FULL_ACCESS_SENTINEL;
  if (typeof permission === 'object') return (permission as { FullAccess?: unknown; fullAccess?: unknown }).FullAccess !== undefined || (permission as { FullAccess?: unknown; fullAccess?: unknown }).fullAccess !== undefined;
  return false;
}

/** 把链上 `view_access_key_list` 的单条记录整形为结构事实（不做任何展示文案）。 */
/** `view_access_key_list` 单条记录整形结果（结构事实，不含展示文案）。 */
export interface NearAccessKeyRecord {
  publicKey: string;
  permissionKind: 'full' | 'functionCall';
  isFullAccess: boolean;
  receiverId: string;
  methodNames: string[];
  nonce: number | null;
}

/** 访问密钥汇总视图。 */
export interface NearAccessKeySummary {
  total: number;
  fullAccessCount: number;
  functionCallCount: number;
  publicKeys: string[];
  keys: NearAccessKeyRecord[];
}

export function normalizeAccessKeyRecord(record: unknown): NearAccessKeyRecord | null {
  if (!record || typeof record !== 'object') return null;
  const publicKey = String((record as Record<string, unknown>).public_key || (record as Record<string, unknown>).publicKey || '');
  if (!publicKey) return null;
  const accessKey = (record as Record<string, unknown>).access_key && typeof (record as Record<string, unknown>).access_key === 'object' ? (record as Record<string, unknown>).access_key as Record<string, unknown> : {};
  const permission = accessKey.permission;
  const isFull = isFullAccessPermission(permission);
  const fnPerm = permission && typeof permission === 'object' ? ((permission as Record<string, unknown>).FunctionCall || (permission as Record<string, unknown>).functionCall || {}) as Record<string, unknown> : {};
  return {
    publicKey,
    permissionKind: isFull ? 'full' : 'functionCall',
    isFullAccess: isFull,
    receiverId: fnPerm && fnPerm.receiver_id ? String(fnPerm.receiver_id) : '',
    methodNames: fnPerm && Array.isArray(fnPerm.method_names) ? fnPerm.method_names.map(String) : [],
    nonce: typeof accessKey.nonce === 'number' ? accessKey.nonce : null
  };
}

export function summarizeNearAccessKeys(keys: unknown): NearAccessKeySummary {
  const list = Array.isArray(keys) ? keys.map(normalizeAccessKeyRecord).filter(Boolean) as NearAccessKeyRecord[] : [];
  const fullAccessCount = list.filter((k) => k.isFullAccess).length;
  return {
    total: list.length,
    fullAccessCount,
    functionCallCount: list.length - fullAccessCount,
    publicKeys: list.map((k) => k.publicKey),
    keys: list
  };
}

/** Action::AddKey（仅支持完全权限；FunctionCall 权限暂不提供，避免静默降权）。 */
export function buildAddKeyAction({ newPublicKeyStr, permission = FULL_ACCESS_SENTINEL, translate }: { newPublicKeyStr?: unknown; permission?: unknown; translate?: unknown } = {}): NearBytes {
  if (permission !== FULL_ACCESS_SENTINEL) {
    throw new NearKeysError(
      'NEAR_KEYS_PERMISSION_UNSUPPORTED',
      sayKeysText(translate, '暂仅支持添加完全权限密钥', 'Only full-permission keys are supported')
    );
  }
  const pubBorsh = encodeNearPublicKey(newPublicKeyStr as string | null | undefined);
  // AccessKey { nonce: u64(0), permission: AccessKeyPermission::FullAccess (tag 1) }
  return concatBytes(
    new Uint8Array([5]), // Action::AddKey
    pubBorsh,
    encodeU64LE(0n),
    new Uint8Array([1])
  );
}

/** Action::DeleteKey */
export function buildDeleteKeyAction({ targetPublicKeyStr }: { targetPublicKeyStr?: unknown } = {}): NearBytes {
  return concatBytes(
    new Uint8Array([6]), // Action::DeleteKey
    encodeNearPublicKey(targetPublicKeyStr as string | null | undefined)
  );
}

/** Action::DeleteAccount */
export function buildDeleteAccountAction({ beneficiaryId, translate }: { beneficiaryId?: unknown; translate?: unknown } = {}): NearBytes {
  const beneficiary = normalizeNearAccountId(beneficiaryId);
  if (!beneficiary) {
    throw new NearKeysError(
      'NEAR_DELETE_ACCOUNT_BENEFICIARY_REQUIRED',
      sayKeysText(translate, '缺少注销受益账户', 'Missing beneficiary account for account closure')
    );
  }
  return concatBytes(
    new Uint8Array([7]), // Action::DeleteAccount
    encodeBorshString(beneficiary)
  );
}

/**
 * 删除访问密钥的本地安全拦截（纯函数，零网络）：
 * 1. 不能删除当前钱包正在使用的密钥（否则立即丧失控制权）；
 * 2. 不能删除账户上最后一把完全权限密钥（否则账户永久锁死）。
 * 任何一条命中都必须在发起 RPC 之前抛错。
 */
/** `assertNearKeyRemovalSafe` 入参（纯本地安全校验，零网络）。 */
export interface NearKeyRemovalParams {
  targetPublicKeyStr?: unknown;
  currentPublicKeys?: unknown;
  accessKeys?: unknown;
  skipSafetyCheck?: boolean;
  translate?: unknown;
}

/** 删除密钥的安全校验结果（当前完全权限密钥数量 / 删除后剩余）。 */
export interface NearKeyRemovalSafety {
  target: string;
  fullAccessCount: number;
  remainingFullAccess: number;
}

export function assertNearKeyRemovalSafe({
  targetPublicKeyStr,
  currentPublicKeys = [],
  accessKeys = [],
  skipSafetyCheck = false,
  translate
}: NearKeyRemovalParams = {}): NearKeyRemovalSafety {
  const target = String(targetPublicKeyStr || '').trim();
  if (!target) {
    throw new NearKeysError(
      'NEAR_KEYS_TARGET_REQUIRED',
      sayKeysText(translate, '缺少要删除的公钥', 'Missing target public key')
    );
  }
  if (skipSafetyCheck) return { target, fullAccessCount: 0, remainingFullAccess: 0 };

  const current = (Array.isArray(currentPublicKeys) ? currentPublicKeys : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  if (current.includes(target)) {
    throw new NearKeysError(
      'NEAR_KEYS_SELF_DELETE_BLOCKED',
      sayKeysText(
        translate,
        '安全拦截：不能删除当前钱包正在使用的私钥，否则将立即丧失账户控制权',
        'Safety block: Cannot delete the key currently in use by this wallet'
      )
    );
  }

  const fullKeys = (Array.isArray(accessKeys) ? accessKeys : [])
    .map(normalizeAccessKeyRecord)
    .filter((k) => k && k.isFullAccess) as NearAccessKeyRecord[];
  const remaining = fullKeys.filter((k) => k.publicKey !== target);
  if (fullKeys.length > 0 && remaining.length === 0) {
    throw new NearKeysError(
      'NEAR_KEYS_LAST_FULL_KEY_BLOCKED',
      sayKeysText(
        translate,
        '安全拦截：不能删除账户上最后一把完全权限密钥，否则账户将永久锁死',
        'Safety block: Cannot delete the last full-permission key on this account'
      )
    );
  }
  return { target, fullAccessCount: fullKeys.length, remainingFullAccess: remaining.length };
}

/** 供上层判断“这把密钥是否属于本钱包”的统一入口（当前公钥 + 句柄形式）。 */
export function nearKeyBelongsToWallet(publicKey: unknown, currentPublicKeys: unknown = []): boolean {
  const target = String(publicKey || '').trim();
  if (!target) return false;
  return (Array.isArray(currentPublicKeys) ? currentPublicKeys : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .includes(target);
}

/** `view_access_key_list`；账户不存在返回 exists:false（不是错误），其余错误按 code 抛出。 */
/** `fetchNearAccessKeys` 入参。 */
export interface NearAccessKeysQueryParams {
  rpcPost?: NearRpcPost;
  accountId?: unknown;
  timeoutMs?: number;
  translate?: unknown;
}

/** `view_access_key_list` 查询结果（账户不存在时 exists:false，不抛错）。 */
export interface NearAccessKeysQueryResult {
  accountId: string;
  exists: boolean;
  keys: unknown[];
  summary: NearAccessKeySummary;
}

export async function fetchNearAccessKeys({ rpcPost, accountId, timeoutMs = 8000, translate }: NearAccessKeysQueryParams = {}): Promise<NearAccessKeysQueryResult> {
  if (typeof rpcPost !== 'function') throw new NearKeysError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  const cleanId = normalizeNearAccountId(accountId);
  if (!cleanId) {
    throw new NearKeysError('NEAR_ACCOUNT_ID_REQUIRED', sayKeysText(translate, '缺少 NEAR 账户 ID', 'Missing NEAR account ID'));
  }
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'ak-list',
      method: 'query',
      params: { request_type: 'view_access_key_list', finality: 'final', account_id: cleanId }
    },
    timeoutMs
  );
  if (!res || res.error || !res.result) {
    const errCause = res && res.error && res.error.cause ? String((res.error.cause as { name?: unknown }).name || '') : '';
    const msg = (res && res.error && (res.error.data || res.error.message)) || '';
    if (errCause === 'UNKNOWN_ACCOUNT' || /does not exist|unknown account/i.test(String(msg))) {
      return { accountId: cleanId, exists: false, keys: [], summary: summarizeNearAccessKeys([]) };
    }
    throw new NearKeysError(
      'NEAR_KEYS_QUERY_FAILED',
      String(msg || sayKeysText(translate, '查询 NEAR 账户密钥失败', 'Failed to query NEAR account keys'))
    );
  }
  const keys = Array.isArray((res.result as { keys?: unknown }).keys) ? (res.result as { keys?: unknown }).keys as unknown[] : [];
  return { accountId: cleanId, exists: true, keys, summary: summarizeNearAccessKeys(keys) };
}

/** 单个密钥可见性（轮换时确认新密钥已上链，再删旧密钥）。 */
/** `viewNearAccessKey` 入参。 */
export interface NearViewAccessKeyParams {
  rpcPost?: NearRpcPost;
  accountId?: unknown;
  publicKeyStr?: unknown;
  timeoutMs?: number;
}

/** 单个密钥可见性结果。 */
export interface NearAccessKeyVisibility {
  visible: boolean;
  permission: unknown;
  raw: NearRpcResponse | null;
}

export async function viewNearAccessKey({ rpcPost, accountId, publicKeyStr, timeoutMs = 6000 }: NearViewAccessKeyParams = {}): Promise<NearAccessKeyVisibility> {
  const res = await rpcPost!(
    {
      jsonrpc: '2.0',
      id: 'ak-view',
      method: 'query',
      params: {
        request_type: 'view_access_key',
        finality: 'final',
        account_id: normalizeNearAccountId(accountId),
        public_key: publicKeyStr
      }
    },
    timeoutMs
  );
  const permission = res && res.result ? (res.result as { permission?: unknown }).permission : null;
  return { visible: Boolean(permission), permission, raw: res };
}

/** 轮询等待新密钥在链上可见；`sleep` 可注入以便测试（默认真实等待）。 */
/** `waitForNearAccessKeyVisible` 入参（sleep 可注入，默认真实等待）。 */
export interface NearWaitAccessKeyParams {
  rpcPost?: NearRpcPost;
  accountId?: unknown;
  publicKeyStr?: unknown;
  attempts?: unknown;
  delayMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
}

export async function waitForNearAccessKeyVisible({
  rpcPost,
  accountId,
  publicKeyStr,
  attempts = 5,
  delayMs = 900,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}: NearWaitAccessKeyParams = {}): Promise<{ visible: boolean; attempts: number; permission: unknown }> {
  const max = Math.max(1, Number(attempts) || 1);
  for (let attempt = 0; attempt < max; attempt += 1) {
    try {
      const seen = await viewNearAccessKey({ rpcPost, accountId, publicKeyStr, timeoutMs: 6000 });
      if (seen.visible) return { visible: true, attempts: attempt + 1, permission: seen.permission };
    } catch (_) {
      // 节点未就绪/超时都继续重试；最终未确认由调用方按失败处理。
    }
    if (attempt < max - 1) await sleep(delayMs);
  }
  return { visible: false, attempts: max, permission: null };
}

/** `view_account`：返回可用性与余额（yocto 字符串原样返回，不在这里换算成浮点）。 */
/** `queryNearAccount` 入参。 */
export interface NearQueryAccountParams {
  rpcPost?: NearRpcPost;
  accountId?: unknown;
  timeoutMs?: number;
}

/** `view_account` 查询结果（yocto 原样返回，不换算浮点）。 */
export interface NearAccountQueryResult {
  accountId: string;
  exists: boolean;
  amountYocto: string | null;
  unknownAccount: boolean;
  error: unknown;
}

export async function queryNearAccountSimple({ rpcPost, accountId, timeoutMs = 8000 }: NearQueryAccountParams = {}): Promise<NearAccountQueryResult> {
  const cleanId = normalizeNearAccountId(accountId);
  const res = await rpcPost!(
    {
      jsonrpc: '2.0',
      id: 'view-account',
      method: 'query',
      params: { request_type: 'view_account', finality: 'final', account_id: cleanId }
    },
    timeoutMs
  );
  const amount = res && res.result && (res.result as { amount?: unknown }).amount !== undefined ? String((res.result as { amount?: unknown }).amount) : null;
  const errText = JSON.stringify((res && res.error) || '');
  return {
    accountId: cleanId,
    exists: amount !== null,
    amountYocto: amount,
    unknownAccount: /UNKNOWN_ACCOUNT|does not exist/i.test(errText),
    error: res && res.error ? res.error : null
  };
}

/** 命名账户可用性：本地先校验域名格式，再查一次链。 */
/** `checkNearAccountAvailability` 入参。 */
export interface NearCheckAvailabilityParams {
  rpcPost?: NearRpcPost;
  accountId?: unknown;
  timeoutMs?: number;
  translate?: unknown;
}

export async function checkNearAccountAvailability({ rpcPost, accountId, timeoutMs = 8000, translate }: NearCheckAvailabilityParams = {}): Promise<{ ok: boolean; available: boolean; exists: boolean; accountId: string }> {
  const domain = assertValidNearNamedAccount(accountId, { translate });
  const account = await queryNearAccountSimple({ rpcPost, accountId: domain, timeoutMs });
  if (account.exists) return { ok: true, available: false, exists: true, accountId: domain };
  if (account.unknownAccount) return { ok: true, available: true, exists: false, accountId: domain };
  throw new NearKeysError(
    'NEAR_ACCOUNT_QUERY_FAILED',
    ((account.error && (account.error as { message?: string }).message) || sayKeysText(translate, '无法查询该账户状态', 'Failed to query account availability')) as string
  );
}

/** 兼容别名：queryNearAccount（语义名 queryNearAccountSimple）。 */
export { queryNearAccountSimple as queryNearAccount };
