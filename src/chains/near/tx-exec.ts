// Chains 层 · NEAR RPC 池调用、动作批处理、原生转账与 NEP-141 转账执行编排。
// 依赖规则：只引用同层模块，不依赖 Domain / UI；私钥/签名由注入的 cryptoEngine / signFunctionCall 端口完成。
//
// 类型口径（迁移自 tx-exec.mjs，执行顺序、金额与 Gas 零变化）：
// - 所有外部能力（RPC 池、签名引擎、余额校验、单位换算）都是显式端口类型 `Near*Port`；
// - `NearAccountChainsPort` 是 account/actions 出口面的结构契约，便于 Domain 注入真实实现或测试桩；
// - 金额只做字符串/BigInt 传递，本层不做任何浮点兜底。

import {
  NEAR_FT_STORAGE_DEPOSIT_GAS,
  NEAR_FT_TRANSFER_ATTACHED_YOCTO,
  NEAR_FT_TRANSFER_GAS,
  assertNearFtTransferTargets,
  planNearFtTransferStorage
} from './ft-transfer.mjs';
import { say } from './errors.mjs';
import type {
  NearAction,
  NearBatchOutcome,
  NearBatchOutcomeParams,
  NearEncodedActionList,
  NearSendActionsParams,
  NearSignDigest,
  NearTxResult
} from './actions.ts';
import type {
  NearAccountSummary,
  NearFtBalanceEntry,
  NearSignerCredentials,
  NearStorageBalance,
  NearWalletLike
} from './account.ts';
import type {
  NearAmountInput,
  NearBytesLike,
  NearFinalExecutionOutcome,
  NearRpcPost,
  NearTranslate,
  NearTransferAdapter
} from './transfer.ts';

/** FT 转账存储押金计划（ft-transfer.mjs 的返回值形状；该 JS 模块只能从默认值推断出 null，这里显式收窄）。 */
export interface NearFtStoragePlan {
  needsStorageDeposit: boolean;
  registered: boolean;
  storageUnknown: boolean;
  storageDepositYocto: string | null;
  nearRequired: number | null;
  nearBalance?: number | null;
}

const planNearTransferStoragePlan = planNearFtTransferStorage as unknown as (params: {
  storage?: NearStorageBalance | null;
  storageMinBound?: string | null;
  nearBalance?: number | null;
}) => NearFtStoragePlan;

/** 钱包记录（本模块额外读取 NEAR 余额与 NEP-141 缓存）。 */
export interface NearTxWallet extends NearWalletLike {
  nearBalance?: number | null;
  nearNep141Balances?: Record<string, NearFtBalanceEntry> | null;
}

/** Infra RPC 池的错误分类（accept / retry + 冷却时间）。 */
export interface NearRpcClassifyVerdict {
  accept: boolean;
  kind?: string;
  retryAfterMs?: number | null;
}

/** Infra RPC 池端口（只使用成功封装与重试信号）。 */
export interface NearRpcInfraPort {
  ERR_ABORTED: string;
  success(value: unknown): unknown;
  retry(retryAfterMs: number | null | undefined, error: Error): unknown;
}

/** Infra RPC 池：按节点轮询执行请求。 */
export interface NearRpcPoolPort {
  run(
    fn: (url: string, legSignal: AbortSignal | undefined) => Promise<unknown>,
    options: { signal?: AbortSignal | null }
  ): Promise<unknown>;
}

/** Infra fetchJson 端口（POST JSON）。 */
export type NearFetchJsonPort = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal | undefined },
  timeoutMs?: number
) => Promise<unknown>;

/** `postNearRpc` 入参。 */
export interface PostNearRpcParams {
  infra?: NearRpcInfraPort;
  pool?: NearRpcPoolPort;
  fetchJson?: NearFetchJsonPort;
  classify?: (res: unknown) => NearRpcClassifyVerdict;
  translateInfraError?: (err: unknown, infra: NearRpcInfraPort) => Error;
  payload?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal | null;
  translate?: NearTranslate;
}

/** 钱包签名引擎端口（Ed25519）。 */
export interface NearCryptoEngineLike {
  ed25519SignAsync(digestBytes: NearBytesLike, seedHex: string): Promise<NearBytesLike> | NearBytesLike;
}

/** 批量 action 的出口面（account/actions 真实实现或测试桩）。 */
export interface NearAccountChainsPort {
  sendNearActions(params: NearSendActionsParams): Promise<NearTxResult>;
  shapeNearSignerCredentials(wallet: NearWalletLike | null | undefined): NearSignerCredentials;
  encodeActionList(
    actions: NearAction[],
    options: { receiverId?: string | null; defaultPublicKeyStr?: string | null; translate?: NearTranslate }
  ): NearEncodedActionList;
  shapeNearBatchOutcome(params: NearBatchOutcomeParams): NearBatchOutcome;
  createNearTransferAdapter(options: { rpcPost?: NearRpcPost; explorerBase?: string }): NearTransferAdapter;
  queryNearFtBalance(params: { rpcPost?: NearRpcPost; contractId?: string | null; accountId?: string | null }): Promise<string | null>;
  queryNearStorageBalance(params: {
    rpcPost?: NearRpcPost;
    contractId?: string | null;
    accountId?: string | null;
    timeoutMs?: number;
  }): Promise<NearStorageBalance>;
  queryNearStorageMinimum(params: {
    rpcPost?: NearRpcPost;
    contractId?: string | null;
    methodName?: string;
  }): Promise<string | null>;
}

/** 签名并广播后的动作结果（供上层回调记录）。 */
export interface NearActionOutcome {
  txHash: string;
  successValueB64: string | null;
  result: NearFinalExecutionOutcome;
}

/** 按需补齐派生私钥的端口。 */
export type NearEnsureSigningKeysPort = (wallet: NearWalletLike) => Promise<NearTxWallet> | NearTxWallet;

/** 本地余额前置校验端口（必须在任何 RPC 之前调用）。 */
export type NearValidateBalancePort = (args: {
  wallet: NearWalletLike;
  chain: string;
  tokenSymbol: string;
  amount: unknown;
  isNative: boolean;
  tokenBalance?: unknown;
  gasBuffer?: unknown;
}) => void;

/** 金额 → 最小单位端口。 */
export type NearToBaseUnitsPort = (amount: unknown, decimals: number) => string | number | bigint;

/** 最小单位 → 金额端口。 */
export type NearFromBaseUnitsPort = (raw: string, decimals: number) => string | number;

/** 读取钱包某链原生余额端口。 */
export type NearResolveChainBalancePort = (wallet: NearWalletLike, chain: string) => number;

/** FunctionCall 签名广播端口。 */
export type NearSignFunctionCallPort = (params: {
  accountId: string;
  publicKeyStr: string;
  privateKeyStr: string;
  receiverId: string;
  methodName: string;
  argsJson: string;
  gas: string;
  depositYocto: string;
}) => Promise<string>;

/** `sendNearActionsWithOutcome` 入参。 */
export interface SendNearActionsWithOutcomeParams {
  accountChains?: NearAccountChainsPort;
  cryptoEngine?: NearCryptoEngineLike | null;
  rpcPost?: NearRpcPost;
  accountId?: string | null;
  publicKeyStr?: string | null;
  privateKeyStr?: string | null;
  receiverId?: string | null;
  actionsBytes?: NearBytesLike | null;
  actionCount?: number;
  translate?: NearTranslate;
  onOutcome?: ((outcome: NearActionOutcome) => void) | null;
}

/** `executeNearActionsBatch` 入参。 */
export interface ExecuteNearActionsBatchParams {
  accountChains?: NearAccountChainsPort;
  ensureSigningKeys?: NearEnsureSigningKeysPort;
  sendActionsWithOutcome?: (params: SendNearActionsWithOutcomeParams) => Promise<NearActionOutcome>;
  explorerBase?: string;
  accountId?: string | null;
  publicKeyStr?: string | null;
  privateKeyStr?: string | null;
  receiverId?: string | null;
  actions?: NearAction[];
  wallet?: NearWalletLike | null;
  translate?: NearTranslate;
}

/** `executeNearActionsBatch` 结果。 */
export interface NearBatchExecResult {
  txHash: string;
  explorerUrl: string;
  successValueB64: string | null;
  outcome: NearBatchOutcome;
  result: NearBatchOutcome;
}

/** `executeNearNativeTransfer` 入参。 */
export interface ExecuteNearNativeTransferParams {
  accountChains?: NearAccountChainsPort;
  ensureSigningKeys?: NearEnsureSigningKeysPort;
  validateBalance?: NearValidateBalancePort;
  toBaseUnits?: NearToBaseUnitsPort;
  rpcPost?: NearRpcPost;
  explorerBase?: string;
  accountId?: string | null;
  publicKeyStr?: string | null;
  privateKeyStr?: string | null;
  receiverId?: string | null;
  amountNear?: string | number | null;
  wallet?: NearWalletLike | null;
  availableBalanceNear?: number | null;
  gasBuffer?: unknown;
  translate?: NearTranslate;
}

/** `executeNearNep141TransferFlow` 入参。 */
export interface ExecuteNearNep141TransferFlowParams {
  accountChains?: NearAccountChainsPort;
  ensureSigningKeys?: NearEnsureSigningKeysPort;
  validateBalance?: NearValidateBalancePort;
  resolveChainBalance?: NearResolveChainBalancePort;
  toBaseUnits?: NearToBaseUnitsPort;
  fromBaseUnits?: NearFromBaseUnitsPort;
  rpcPost?: NearRpcPost;
  signFunctionCall?: NearSignFunctionCallPort;
  explorerBase?: string;
  translate?: NearTranslate;
  wallet?: NearTxWallet | null;
  tokenContract?: string | null;
  receiverId?: string | null;
  amount?: NearAmountInput | null;
  decimals?: number;
  tokenSymbol?: string;
  tokenBalance?: unknown;
  skipStorageCheck?: boolean;
}

/** 通过 Infra RPC 池发送 NEAR JSON-RPC 请求，仅对限流/超时/网络错做重试。 */
export async function postNearRpc({
  infra,
  pool,
  fetchJson,
  classify,
  translateInfraError,
  payload,
  timeoutMs = 8000,
  signal = null,
  translate
}: PostNearRpcParams = {}): Promise<unknown> {
  const body = JSON.stringify(payload);
  try {
    return await (pool as NearRpcPoolPort).run(
      async (url, legSig) => {
        const res = await (fetchJson as NearFetchJsonPort)(
          url,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: legSig },
          timeoutMs
        );
        const verdict = (classify as (res: unknown) => NearRpcClassifyVerdict)(res);
        if (verdict.accept) return (infra as NearRpcInfraPort).success(res);
        const errText = res && (res as { error?: { message?: unknown } }).error
          ? String((res as { error: { message?: unknown } }).error.message || JSON.stringify((res as { error: unknown }).error))
          : `NEAR RPC ${verdict.kind}`;
        return (infra as NearRpcInfraPort).retry(verdict.retryAfterMs, new Error(errText));
      },
      { signal }
    );
  } catch (err) {
    const errObj = err as { code?: unknown } | null;
    if (errObj && infra && errObj.code === infra.ERR_ABORTED) {
      throw (translateInfraError as (err: unknown, infra: NearRpcInfraPort) => Error)(err, infra);
    }
    if (err) throw err;
    throw new Error(say(translate, 'NEAR 网络节点请求失败，请稍后重试', 'NEAR network request failed. Please try again.'));
  }
}

/** 签名并广播 NEAR 动作列表，返回 `{ txHash, successValueB64, result }` 并可选回调记录最近回执。 */
export async function sendNearActionsWithOutcome({
  accountChains,
  cryptoEngine,
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  actionsBytes,
  actionCount = 1,
  translate,
  onOutcome = null
}: SendNearActionsWithOutcomeParams = {}): Promise<NearActionOutcome> {
  if (!cryptoEngine || typeof cryptoEngine.ed25519SignAsync !== 'function') {
    throw new Error(say(translate, '钱包签名引擎不可用', 'Wallet signing engine unavailable'));
  }
  const outcome = await (accountChains as NearAccountChainsPort).sendNearActions({
    rpcPost,
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId,
    actionsBytes,
    actionCount,
    translate,
    signDigest: ((digestBytes: NearBytesLike, seedHex: string) => cryptoEngine.ed25519SignAsync(digestBytes, seedHex)) as NearSignDigest
  });
  const shaped: NearActionOutcome = {
    txHash: outcome.txHash,
    successValueB64: outcome.successValueB64,
    result: outcome.result
  };
  if (typeof onOutcome === 'function') onOutcome(shaped);
  return shaped;
}

/** 编码并广播多条 NEAR Actions 批处理，返回标准回执结构。 */
export async function executeNearActionsBatch({
  accountChains,
  ensureSigningKeys,
  sendActionsWithOutcome,
  explorerBase = '',
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  actions = [],
  wallet = null,
  translate
}: ExecuteNearActionsBatchParams = {}): Promise<NearBatchExecResult> {
  const chains = accountChains as NearAccountChainsPort;
  const resolvedWallet = wallet ? await (ensureSigningKeys as NearEnsureSigningKeysPort)(wallet) : null;
  const creds = chains.shapeNearSignerCredentials(resolvedWallet);
  const sender = accountId || creds.accountId;
  const pub = publicKeyStr || creds.publicKeyStr;
  const priv = privateKeyStr || creds.privateKeyStr;
  if (!sender || !pub || !priv || !receiverId) {
    throw new Error(say(translate, '缺少 NEAR 交易签名参数', 'Missing NEAR transaction signing parameters'));
  }
  const encoded = chains.encodeActionList(actions, {
    receiverId,
    defaultPublicKeyStr: pub,
    translate
  });
  const out = await (sendActionsWithOutcome as (params: SendNearActionsWithOutcomeParams) => Promise<NearActionOutcome>)({
    accountId: sender,
    publicKeyStr: pub,
    privateKeyStr: priv,
    receiverId,
    actionsBytes: encoded.bytes,
    actionCount: encoded.count
  });
  const finalOutcome = chains.shapeNearBatchOutcome({
    result: out && out.result,
    txHash: out.txHash,
    successValueB64: out.successValueB64,
    signerId: sender,
    receiverId
  });
  return {
    txHash: out.txHash,
    explorerUrl: out.txHash ? `${explorerBase}${out.txHash}` : '',
    successValueB64: out.successValueB64,
    outcome: finalOutcome,
    result: finalOutcome
  };
}

/** NEAR 原生转账：本地余额预检 + 按需派生私钥 + 走 accountChains 适配器广播。 */
export async function executeNearNativeTransfer({
  accountChains,
  ensureSigningKeys,
  validateBalance,
  toBaseUnits,
  rpcPost,
  explorerBase = '',
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  amountNear,
  wallet = null,
  availableBalanceNear = null,
  gasBuffer = null,
  translate
}: ExecuteNearNativeTransferParams = {}): Promise<{ txHash: string; explorerUrl: string }> {
  if (!receiverId) {
    throw new Error(say(translate, '缺少 NEAR 收款账户参数', 'Missing NEAR recipient account'));
  }
  if (wallet || (availableBalanceNear !== null && availableBalanceNear !== undefined)) {
    (validateBalance as NearValidateBalancePort)({
      wallet: wallet || { nearBalance: availableBalanceNear },
      chain: 'near',
      tokenSymbol: 'NEAR',
      amount: amountNear,
      isNative: true,
      gasBuffer
    });
  } else {
    const amt = Number(amountNear);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new Error(say(translate, '请输入有效的 NEAR 转账金额', 'Enter a valid positive NEAR amount'));
    }
  }

  const resolvedWallet = wallet ? await (ensureSigningKeys as NearEnsureSigningKeysPort)(wallet) : null;
  const chains = accountChains as NearAccountChainsPort;
  const creds = chains.shapeNearSignerCredentials(resolvedWallet);
  const sender = accountId || creds.accountId;
  const pub = publicKeyStr || creds.publicKeyStr;
  const priv = privateKeyStr || creds.privateKeyStr;
  if (!sender || !pub || !priv) {
    throw new Error(say(translate, '缺少 NEAR 账户签名凭据', 'Missing NEAR account signing credentials'));
  }
  const yoctoAmount = (toBaseUnits as NearToBaseUnitsPort)(amountNear, 24);
  if (BigInt(yoctoAmount) <= 0n) {
    throw new Error(say(translate, '转账数量过小', 'Transfer amount too small'));
  }

  const out = await chains.createNearTransferAdapter({
    rpcPost,
    explorerBase
  }).sendTransfer({ accountId: sender, publicKeyStr: pub, privateKeyStr: priv, receiverId, amountNear });
  return { txHash: out.txHash, explorerUrl: out.explorerUrl || `${explorerBase}${out.txHash}` };
}

/** NEAR NEP-141 代币转账：账户语法校验 + 余额/Gas预检 + 按需 storage_deposit + ft_transfer。 */
export async function executeNearNep141TransferFlow({
  accountChains,
  ensureSigningKeys,
  validateBalance,
  resolveChainBalance,
  toBaseUnits,
  fromBaseUnits,
  rpcPost,
  signFunctionCall,
  explorerBase = '',
  translate,
  wallet,
  tokenContract,
  receiverId,
  amount,
  decimals = 8,
  tokenSymbol = 'TOKEN',
  tokenBalance = null,
  skipStorageCheck = false
}: ExecuteNearNep141TransferFlowParams = {}): Promise<{ txHash: string; explorerUrl: string }> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const chains = accountChains as NearAccountChainsPort;
  const validate = validateBalance as NearValidateBalancePort;
  const readBalance = resolveChainBalance as NearResolveChainBalancePort;
  const toRaw = toBaseUnits as NearToBaseUnitsPort;
  const fromRaw = fromBaseUnits as NearFromBaseUnitsPort;
  const signCall = signFunctionCall as NearSignFunctionCallPort;
  let targets: { contract: string; dest: string };
  try {
    targets = assertNearFtTransferTargets({ contractId: tokenContract, receiverId });
  } catch (err) {
    throw new Error(
      String((err && (err as { code?: unknown }).code) || '').endsWith('_REQUIRED')
        ? say(translate, '缺少 NEAR 代币合约地址或收款账户', 'Missing NEAR token contract or recipient account')
        : say(translate, 'NEAR 代币合约或收款账户格式无效', 'Invalid NEAR token contract or recipient account ID')
    );
  }
  const { contract, dest } = targets;
  const cachedBal =
    tokenBalance !== null && tokenBalance !== undefined
      ? tokenBalance
      : (wallet.nearNep141Balances && wallet.nearNep141Balances[contract]
          ? wallet.nearNep141Balances[contract].formatted
          : null);

  if (cachedBal !== null) {
    validate({ wallet, chain: 'near', tokenSymbol, amount, isNative: false, tokenBalance: cachedBal });
  }
  validate({
    wallet,
    chain: 'near',
    tokenSymbol: 'NEAR',
    amount: 0.005,
    isNative: false,
    tokenBalance: readBalance(wallet, 'near')
  });

  const resolvedWallet = await (ensureSigningKeys as NearEnsureSigningKeysPort)(wallet);
  const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
  if (!sender || !resolvedWallet.nearPublicKey || !resolvedWallet.nearPrivateKey) {
    throw new Error(say(translate, '缺少 NEAR 转账账户签名凭据', 'Missing NEAR signing credentials'));
  }

  if (cachedBal === null) {
    const rawFt = await chains.queryNearFtBalance({ rpcPost, contractId: contract, accountId: sender }).catch(() => null);
    if (rawFt === null || rawFt === undefined) {
      throw new Error(say(translate, '暂时无法确认代币余额，请刷新后重试', 'Unable to verify token balance; please refresh and retry'));
    }
    const liveBal = Number(fromRaw(String(rawFt), decimals));
    validate({ wallet: resolvedWallet, chain: 'near', tokenSymbol, amount, isNative: false, tokenBalance: liveBal });
  }

  const rawAmount = toRaw(amount, decimals);
  if (BigInt(rawAmount) <= 0n) {
    throw new Error(say(translate, '转账数量过小', 'Transfer amount too small'));
  }

  if (!skipStorageCheck) {
    let storageDepositAttempted = false;
    try {
      const storage = await chains.queryNearStorageBalance({ rpcPost, contractId: contract, accountId: dest, timeoutMs: 6000 });
      const curNearBal = readBalance(wallet, 'near');
      const minBound = storage.fetched && storage.total === null
        ? await chains.queryNearStorageMinimum({ rpcPost, contractId: contract, methodName: 'storage_balance_bounds' }).catch(() => null)
        : null;
      const plan = planNearTransferStoragePlan({ storage, storageMinBound: minBound, nearBalance: curNearBal });
      if (plan.needsStorageDeposit) {
        if (curNearBal !== null && plan.nearRequired !== null && curNearBal < plan.nearRequired) {
          throw new Error(say(
            translate,
            `NEAR 余额不足以支付收款方代币存储押金 (需约 ${plan.nearRequired.toFixed(4)} NEAR)`,
            `Insufficient NEAR for recipient token storage deposit (~${plan.nearRequired.toFixed(4)} NEAR)`
          ));
        }
        const creds = chains.shapeNearSignerCredentials(resolvedWallet);
        storageDepositAttempted = true;
        await signCall({
          accountId: sender,
          publicKeyStr: creds.publicKeyStr,
          privateKeyStr: creds.privateKeyStr,
          receiverId: contract,
          methodName: 'storage_deposit',
          argsJson: JSON.stringify({ account_id: dest, registration_only: true }),
          gas: NEAR_FT_STORAGE_DEPOSIT_GAS,
          depositYocto: plan.storageDepositYocto as string
        });
      }
    } catch (storageErr) {
      if (storageDepositAttempted || (storageErr && /Insufficient NEAR|storage/i.test(String((storageErr as Error).message || '')))) {
        throw storageErr;
      }
    }
  }

  const creds = chains.shapeNearSignerCredentials(resolvedWallet);
  const txHash = await signCall({
    accountId: sender,
    publicKeyStr: creds.publicKeyStr,
    privateKeyStr: creds.privateKeyStr,
    receiverId: contract,
    methodName: 'ft_transfer',
    argsJson: JSON.stringify({ receiver_id: dest, amount: rawAmount }),
    gas: NEAR_FT_TRANSFER_GAS,
    depositYocto: NEAR_FT_TRANSFER_ATTACHED_YOCTO
  });
  return { txHash, explorerUrl: `${explorerBase}${txHash}` };
}
