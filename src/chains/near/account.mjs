// Chains 层 · NEAR 账户：账户/合约视图查询整形、钱包凭据整形、命名账户注册与隐式账户清理。
// 设计要点：
// - 错误与 RPC 分类在 errors.mjs（leaf），Borsh action 编码与签名广播在 actions.mjs，
//   访问密钥在 keys.mjs，质押调用构造在 staking.mjs；本模块只做「读链 + 整形 + 出口聚合」；
// - 本模块 re-export 上述实现，是因为过渡期唯一桥接面 `globalThis.NearCAExecution.nearAccount`
//   （旧分片是经典脚本，无法 import ESM）要拿到同一份实现；删除 src/parts 后移除这些 re-export；
// - 网络一律走注入的 `rpcPost`；不依赖 UI / Domain / 旧全局；私钥只在签名流程内出现。

import { NEAR_EXPLORER_TX, bytesToBase64 } from './transfer.mjs';
import { assertValidNearNamedAccount, buildDeleteAccountAction } from './keys.mjs';
import { NearAccountError, assertRpcPost, classifyNearRpcResponse, formatNearRpcError, say } from './errors.mjs';
import { encodeFunctionCallAction, encodeTransferAction, sendNearActions } from './actions.mjs';

export * from './errors.mjs';
export {
  encodeActionList,
  encodeFunctionCallAction,
  encodeNearPublicKeyBorsh,
  encodeTransferAction,
  nearAmountToYoctoString,
  nearSeedHex,
  queryNearAccessKey,
  sendNearActions,
  shapeNearBatchOutcome
} from './actions.mjs';
export * from './ft-transfer.mjs';
export {
  NEAR_LOCK_CONVERT_TARGET,
  NEAR_STAKE_GAS,
  NEAR_STAKE_LOCK_TIERS,
  NearStakeError,
  buildFtTransferCallCall,
  buildLockConvertMsg,
  buildNativeStakeCall,
  buildNearDepositCall,
  resolveStakeLockTier
} from './staking.mjs';

// ==================== 视图查询（call_function / view_account） ====================

/**
 * 合约只读调用：解码 `result.result` 的 JSON。查询失败返回 null（与旧层一致，由调用方决定回退）。
 */
export async function viewNearContractCall(params = {}) {
  const snapshot = await viewNearContractCallSnapshot(params);
  return snapshot.fetched ? snapshot.value : null;
}

/**
 * 同上，但保留「是否拿到响应」：`{ fetched, value }`。
 * 调用方需要区分「确认未注册（value = null）」与「查询失败（fetched = false）」时用这个。
 */
async function viewNearContractCallSnapshot({
  rpcPost,
  contractId,
  methodName,
  args = {},
  timeoutMs = 5000,
  signal = null
} = {}) {
  assertRpcPost(rpcPost);
  const cid = String(contractId || '').trim();
  if (!cid || !methodName) return { fetched: false, value: null };
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: `${cid}-${methodName}`,
      method: 'query',
      params: {
        request_type: 'call_function',
        finality: 'final',
        account_id: cid,
        method_name: methodName,
        args_base64: bytesToBase64(new TextEncoder().encode(JSON.stringify(args)))
      }
    },
    timeoutMs,
    signal
  ).catch(() => null);
  const bytes = res && res.result && res.result.result;
  if (!Array.isArray(bytes)) return { fetched: false, value: null };
  try {
    return { fetched: true, value: JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))) };
  } catch (_) {
    return { fetched: false, value: null };
  }
}

/**
 * 账户信息查询与整形：把链上 `view_account` 结果转成结构事实（金额、存储、代码哈希）。
 * 账户不存在（确定性错误）返回 null，调用方据此走“未激活”分支；其它失败照常抛出。
 */
export async function queryNearAccount({ rpcPost, accountId, timeoutMs = 8000, translate } = {}) {
  assertRpcPost(rpcPost, translate);
  const acct = String(accountId || '').trim();
  if (!acct) {
    throw new NearAccountError('NEAR_ACCOUNT_ID_REQUIRED', say(translate, '缺少 NEAR 账户 ID', 'Missing NEAR account ID'));
  }
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'account',
      method: 'query',
      params: { request_type: 'view_account', finality: 'final', account_id: acct }
    },
    timeoutMs
  );
  const classification = classifyNearRpcResponse(res);
  const account = res && res.result;
  if (!account || account.amount === undefined) {
    if (classification.kind === 'deterministic') return null;
    throw new NearAccountError(
      'NEAR_ACCOUNT_QUERY_FAILED',
      formatNearRpcError(res && res.error, say(translate, 'NEAR 账户信息查询失败', 'NEAR account query failed')),
      { kind: classification.kind }
    );
  }
  return summarizeNearAccount({ accountId: acct, account });
}

/** `view_account` 结果 → 结构事实（不做任何展示文案）。 */
export function summarizeNearAccount({ accountId, account } = {}) {
  const src = account && typeof account === 'object' ? account : {};
  const amountYocto = String(src.amount === undefined ? '0' : src.amount);
  let amountNear = null;
  if (/^\d+$/.test(amountYocto)) {
    const whole = BigInt(amountYocto) / 10n ** 24n;
    const frac = (BigInt(amountYocto) % 10n ** 24n).toString().padStart(24, '0');
    amountNear = Number(`${whole}.${frac}`);
  }
  return {
    accountId: String(accountId || ''),
    amountYocto,
    amountNear,
    storageUsage: src.storage_usage === undefined ? null : Number(src.storage_usage),
    storagePaidYocto: src.storage_paid === undefined ? null : String(src.storage_paid),
    codeHash: src.code_hash === undefined ? '' : String(src.code_hash),
    blockHeight: src.block_height === undefined ? null : Number(src.block_height),
    blockHash: src.block_hash === undefined ? '' : String(src.block_hash)
  };
}

/** NEP-141 余额（原始最小单位字符串）；查询失败返回 null。 */
export async function queryNearFtBalance({ rpcPost, contractId, accountId } = {}) {
  const raw = await viewNearContractCall({
    rpcPost,
    contractId,
    methodName: 'ft_balance_of',
    args: { account_id: String(accountId || '').trim() }
  });
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  return /^\d+$/.test(text) ? text : null;
}

/** `storage_balance_of` 查询整形：`fetched` 区分「查询失败」与「确认未注册」，两者不能混用。 */
export async function queryNearStorageBalance({ rpcPost, contractId, accountId, timeoutMs = 5000 } = {}) {
  const res = await viewNearContractCallSnapshot({
    rpcPost,
    contractId,
    methodName: 'storage_balance_of',
    args: { account_id: String(accountId || '').trim() },
    timeoutMs
  });
  if (!res.fetched) return { fetched: false, registered: false, total: null, available: null };
  const raw = res.value;
  if (raw === null || typeof raw !== 'object') return { fetched: true, registered: false, total: null, available: null };
  const text = String(raw.total === undefined || raw.total === null ? '0' : raw.total);
  const registered = /^\d+$/.test(text) && BigInt(text) > 0n;
  return { fetched: true, registered, total: raw.total === undefined ? null : raw.total, available: raw.available === undefined ? null : raw.available };
}

/** 代币存储押金下限（yocto 字符串）；查不到返回 null。兼容 bounds.min 与 min/minimum 两种返回。 */
export async function queryNearStorageMinimum({ rpcPost, contractId, methodName = 'storage_minimum_balance' } = {}) {
  const raw = await viewNearContractCall({ rpcPost, contractId, methodName, args: {} });
  const scalar = raw && typeof raw === 'object'
    ? (raw.min !== undefined ? raw.min : (raw.minimum !== undefined ? raw.minimum : null))
    : raw;
  if (scalar === null || scalar === undefined || !/^\d+$/.test(String(scalar))) return null;
  return String(scalar);
}

// ==================== 钱包凭据整形 ====================

/**
 * 钱包记录 → NEAR 签名凭据。
 * 命名账户优先，其次 discoveredNearAccounts 里的非隐式账户，最后 nearAddress（可能是 64 位隐式地址）。
 */
export function shapeNearSignerCredentials(wallet) {
  if (!wallet) return { accountId: '', publicKeyStr: '', privateKeyStr: '' };
  const discoveredNamed = Array.isArray(wallet.discoveredNearAccounts)
    ? wallet.discoveredNearAccounts.find((a) => a && !/^[0-9a-f]{64}$/i.test(String(a).trim()))
    : '';
  return {
    accountId: String(wallet.nearNamedAccount || discoveredNamed || wallet.nearAddress || '').trim(),
    publicKeyStr: String(wallet.nearPublicKey || '').trim(),
    privateKeyStr: String(wallet.nearPrivateKey || '').trim()
  };
}

// ==================== 命名账户注册与隐式账户清理（sweep） ====================
// 归属：`create_account`（0.05 NEAR / 30 TGas）、DeleteAccount 全额回收、Transfer 保留 FT 两种清理动作、
// 64 位十六进制隐式账户判定，以及“确认 0 FT 才可 DeleteAccount”的链上安全规则。
// 安全：HTTP 404 / 超时 / 解析失败一律**不算**“确认无资产”，宁可不 sweep 也不误删账户。

/** 注册命名账户固定成本：0.05 NEAR 账户押金 + 30 TGas。 */
export const NEAR_NAMED_ACCOUNT_DEPOSIT_YOCTO = '50000000000000000000000';
export const NEAR_NAMED_ACCOUNT_GAS = '30000000000000';
/** sweep 时给隐式账户留存的手续费余量（NEAR）。 */
export const NEAR_IMPLICIT_SWEEP_RESERVE_NEAR = 0.005;
/** 低于该余额不做转账 sweep（保留隐式账户，避免转到一半）。 */
export const NEAR_IMPLICIT_SWEEP_MIN_NEAR = 0.015;

export function isImplicitNearAccountId(accountId) {
  return /^[0-9a-f]{64}$/i.test(String(accountId || '').trim());
}

/** 本地已知 FT 余额（钱包缓存快路径，零网络）。 */
export function hasLocalFtBalance(ftMap) {
  const map = ftMap && typeof ftMap === 'object' ? ftMap : {};
  return Object.values(map).some((entry) => {
    if (!entry) return false;
    try {
      if (entry.raw && BigInt(String(entry.raw)) > 0n) return true;
    } catch (_) {}
    return Number(entry.formatted || 0) > 0;
  });
}

/**
 * 远端 FT 余额是否**确认**为 0：只有拿到 tokens 数组才 confirmed；
 * 404 / 超时 / 无数据一律 false（防止误判后 DeleteAccount 烧掉用户的 FT）。
 */
export async function confirmRemoteFtZero({ fetchAccountFtTokens, accountId } = {}) {
  if (typeof fetchAccountFtTokens !== 'function') return { confirmed: false, reason: 'unavailable' };
  let tokens = null;
  let status = 0;
  try {
    const resp = await fetchAccountFtTokens(accountId, 4000);
    if (resp && Array.isArray(resp.tokens)) tokens = resp.tokens;
    else if (resp && resp.data && Array.isArray(resp.data.tokens)) tokens = resp.data.tokens;
    else if (resp && resp.status === 404) status = 404;
  } catch (err) {
    status = Number((err && err.status) || 0);
  }
  if (!Array.isArray(tokens)) return { confirmed: false, reason: status ? `http_${status}` : 'no_data' };
  const anyFt = tokens.some((tok) => {
    if (!tok) return false;
    try { return BigInt(String(tok.balance || '0')) > 0n; } catch (_) { return true; }
  });
  return { confirmed: !anyFt, reason: 'tokens' };
}

async function viewAccountAmountYocto({ rpcPost, accountId, timeoutMs = 8000 } = {}) {
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: `view-account-${accountId}`,
      method: 'query',
      params: { request_type: 'view_account', finality: 'final', account_id: accountId }
    },
    timeoutMs
  ).catch(() => null);
  const amount = res && res.result && res.result.amount !== undefined ? String(res.result.amount) : null;
  return amount;
}

/**
 * 注册 `.near` 命名账户，并在发送方是隐式账户时清理余额：
 * - 确认 0 FT → DeleteAccount（连同 FT 存储押金全额回收）；
 * - 存在 FT → 只转 NEAR（保留隐式账户与 FT）；
 * - NEAR 太少 → 原样保留（kept_ft_low_near）。
 * `assertFunds` 由调用方注入，必须在任何 RPC 之前执行。
 */
export async function registerNearNamedAccount({
  rpcPost,
  sender,
  publicKeyStr,
  privateKeyStr,
  newAccountId,
  sweepImplicitToNamed = true,
  localFtBalances = null,
  fetchAccountFtTokens = null,
  assertFunds = null,
  signDigest = null,
  translate,
  explorerBase = NEAR_EXPLORER_TX,
  domainVerifyAttempts = 3,
  domainVerifyDelayMs = 50,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
} = {}) {
  assertRpcPost(rpcPost, translate);
  const domain = assertValidNearNamedAccount(newAccountId, { translate });
  const from = String(sender || '').trim().toLowerCase();
  const pub = String(publicKeyStr || '').trim();
  const priv = String(privateKeyStr || '').trim();
  if (!from || !pub || !priv) {
    throw new NearAccountError('NEAR_TX_PARAMS_MISSING', say(translate, '缺少 NEAR 账户签名凭据', 'Missing NEAR account signing credentials'));
  }
  if (typeof assertFunds === 'function') await assertFunds();

  const send = (receiverId, actionsBytes) => sendNearActions({
    rpcPost,
    accountId: from,
    publicKeyStr: pub,
    privateKeyStr: priv,
    receiverId,
    actionsBytes,
    actionCount: 1,
    explorerBase,
    signDigest,
    translate
  });

  const created = await send('near', encodeFunctionCallAction({
    methodName: 'create_account',
    argsJson: JSON.stringify({ new_account_id: domain, new_public_key: pub }),
    gas: NEAR_NAMED_ACCOUNT_GAS,
    depositYocto: NEAR_NAMED_ACCOUNT_DEPOSIT_YOCTO,
    translate
  }));
  const txHash = created && created.txHash;
  if (!txHash) {
    throw new NearAccountError('NEAR_TX_HASH_MISSING', 'create_account did not return a transaction hash');
  }

  let sweepTxHash = null;
  let sweptMode = 'create_only';
  let sweepError = '';

  if (sweepImplicitToNamed !== false && isImplicitNearAccountId(from) && from !== domain) {
    try {
      let domainExists = false;
      const attempts = Math.max(1, Number(domainVerifyAttempts) || 1);
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const amount = await viewAccountAmountYocto({ rpcPost, accountId: domain, timeoutMs: 5000 });
        if (amount !== null) {
          domainExists = true;
          break;
        }
        if (attempt < attempts - 1) await sleep(domainVerifyDelayMs);
      }

      if (domainExists) {
        const noLocalFt = !hasLocalFtBalance(localFtBalances);
        const remote = noLocalFt ? await confirmRemoteFtZero({ fetchAccountFtTokens, accountId: from }) : { confirmed: false };
        if (noLocalFt && remote.confirmed) {
          const swept = await send(from, buildDeleteAccountAction({ beneficiaryId: domain, translate }));
          if (!swept || !swept.txHash) {
            throw new NearAccountError('NEAR_TX_HASH_MISSING', 'DeleteAccount sweep did not return a transaction hash');
          }
          sweepTxHash = swept.txHash;
          sweptMode = 'delete_account_full_sweep';
        } else {
          const remainingYocto = await viewAccountAmountYocto({ rpcPost, accountId: from, timeoutMs: 6000 });
          const remainingNear = remainingYocto === null ? 0 : Number(remainingYocto) / 1e24;
          const sendable = Number((remainingNear - NEAR_IMPLICIT_SWEEP_RESERVE_NEAR).toFixed(5));
          if (remainingNear > NEAR_IMPLICIT_SWEEP_MIN_NEAR && sendable > 0) {
            const amountYocto = BigInt(Math.round(sendable * 1e6)) * 10n ** 18n;
            const swept = await send(domain, encodeTransferAction(amountYocto));
            if (!swept || !swept.txHash) {
              throw new NearAccountError('NEAR_TX_HASH_MISSING', 'Transfer sweep did not return a transaction hash');
            }
            sweepTxHash = swept.txHash;
            sweptMode = 'transfer_kept_ft';
          } else {
            sweptMode = 'kept_ft_low_near';
          }
        }
      }
    } catch (err) {
      sweptMode = 'sweep_skipped';
      sweepError = err && err.message ? err.message : String(err || 'sweep failed');
    }
  }

  return { txHash, sweepTxHash, sweptMode, sweepError, accountId: domain, explorerUrl: `${explorerBase}${sweepTxHash || txHash}` };
}
