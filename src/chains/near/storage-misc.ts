// Chains 层 · NEAR 存储押金扫描/回收执行 + NEAR 验证节点 / LST / Burrow / Rhea oRHEA 退出执行。
// 依赖规则：不依赖 Domain / UI；纯规划与错误描述能力由调用方经 ports 注入。
import { say } from './errors.ts';

/** 通用对象形状（注入端口返回的链上/工具结果）。 */
type NearMiscRecord = Record<string, unknown>;

/** 钱包记录（只读取 NEAR 签名凭据字段）。 */
interface NearMiscWallet {
  nearNamedAccount?: unknown;
  nearAddress?: unknown;
  nearPublicKey?: unknown;
  nearPrivateKey?: unknown;
  [field: string]: unknown;
}

/** 签名合约调用端口。 */
type NearMiscSignFunctionCall = (params: NearMiscRecord) => Promise<unknown>;

/** 只读合约调用端口。 */
type NearMiscViewContractCall = (contractId: unknown, methodName: string, args: NearMiscRecord) => Promise<unknown>;

/** Earn 错误描述端口。 */
interface NearEarnErrorsPort {
  describeEarnError?: (err: unknown, translate: unknown, ctx: NearMiscRecord) => unknown;
  [field: string]: unknown;
}

/** Storage 工具端口（扫描 / 回收 / 元数据）。 */
interface NearStorageToolsPort {
  describeNearStorageError?: (err: unknown, translate: unknown) => unknown;
  resolveStorageTokenMeta: (params: NearMiscRecord) => unknown;
  scanNearStorageDeposits: (params: NearMiscRecord) => Promise<unknown>;
  normalizeReclaimContracts: (contracts: unknown) => unknown;
  reclaimNearStorageDeposits: (params: NearMiscRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** Earn 退出规划端口（验证节点 / LST / Rhea）。 */
interface NearEarnExitPort {
  assertSupportedNearLstContract: (contractId: unknown) => unknown;
  assertNearLstGas: (nearBalance: unknown) => void;
  planNearLstQuote: (params: NearMiscRecord) => NearMiscRecord | null;
  planNearLstAction: (params: NearMiscRecord) => NearMiscRecord;
  assertRheaClaimGas: (nearBalance: unknown) => void;
  resolveRheaClaimableIds: (params: NearMiscRecord) => unknown;
  planRheaClaim: (params: NearMiscRecord) => NearMiscRecord;
  [field: string]: unknown;
}

/** Earn 兑换规划端口（验证节点 / Burrow / LST 计划）。 */
interface NearEarnRedeemPort {
  [field: string]: unknown;
}

function localizeEarnError(earnErrors: NearEarnErrorsPort | null | undefined, err: unknown, t: unknown, ctx: NearMiscRecord = {}): unknown {
  if (!err || !(err as { code?: unknown }).code) return err;
  const mapped = earnErrors && typeof earnErrors.describeEarnError === 'function'
    ? earnErrors.describeEarnError(err, t, ctx)
    : null;
  return mapped ? new Error(mapped as string) : err;
}

function toNearStorageToolsError(tools: NearStorageToolsPort | null | undefined, err: unknown, t: unknown): unknown {
  if (err && (err as { code?: unknown }).code === 'NEAR_TOOLS_BRIDGE_UNAVAILABLE') {
    return new Error(say(t, '工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
  }
  const mapped = tools && typeof tools.describeNearStorageError === 'function' ? tools.describeNearStorageError(err, t) : null;
  return mapped ? new Error(mapped as string) : err;
}

/** 解析 NEAR 签名凭据并返回 accountId 与签名广播闭包。 */
export async function requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate }: {
  wallet?: NearMiscWallet | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  signFunctionCall?: NearMiscSignFunctionCall | null;
  translate?: unknown;
} = {}): Promise<{ accountId: unknown; signCall: (call: NearMiscRecord) => Promise<unknown> }> {
  await ensureSigningKeys!(wallet);
  const accountId = wallet!.nearNamedAccount || wallet!.nearAddress;
  if (!accountId || !wallet!.nearPublicKey || !wallet!.nearPrivateKey) {
    throw new Error(say(translate, 'NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
  }
  return {
    accountId,
    signCall: (call: NearMiscRecord) => signFunctionCall!({
      accountId,
      publicKeyStr: wallet!.nearPublicKey,
      privateKeyStr: wallet!.nearPrivateKey,
      ...call
    })
  };
}

function resolveStorageTokenMeta(tools: NearStorageToolsPort, registry: NearMiscRecord | null | undefined, contractId: unknown) {
  const dexTokens = (registry && registry.DEX_CHAIN_TOKENS && Array.isArray((registry.DEX_CHAIN_TOKENS as NearMiscRecord).near))
    ? (registry.DEX_CHAIN_TOKENS as NearMiscRecord).near
    : [];
  return tools.resolveStorageTokenMeta({
    contractId,
    dexTokens,
    findTokenByAssetId: registry && typeof registry.findTokenByAssetId === 'function'
      ? (assetId: unknown, chain: unknown) => (registry.findTokenByAssetId as (assetId: unknown, chain: unknown) => unknown)(assetId, chain)
      : null
  });
}

/** 扫描 NEAR 账户可回收的 NEP-145 存储押金。 */
export async function executeNearStorageScan({
  tools,
  nearAccountId,
  fetchAccountFt,
  viewContractCall,
  registry,
  fromBaseUnits,
  translate
}: {
  tools?: NearStorageToolsPort | null;
  nearAccountId?: unknown;
  fetchAccountFt?: ((accountId: unknown, timeoutMs: number) => Promise<unknown>) | null;
  viewContractCall?: NearMiscViewContractCall | null;
  registry?: NearMiscRecord | null;
  fromBaseUnits?: ((value: unknown, decimals: unknown) => unknown) | null;
  translate?: unknown;
} = {}): Promise<unknown> {
  const acct = String(nearAccountId || '').trim().toLowerCase();
  if (!acct) throw new Error(say(translate, 'NEAR 账户地址不可用', 'NEAR account address unavailable'));
  try {
    return await tools!.scanNearStorageDeposits({
      accountId: acct,
      fetchAccountTokens: (accountId: unknown) => fetchAccountFt!(accountId, 4000),
      viewContractCall,
      resolveTokenMeta: (contractId: unknown) => resolveStorageTokenMeta(tools!, registry, contractId),
      fromBaseUnits
    });
  } catch (err) {
    throw toNearStorageToolsError(tools, err, translate);
  }
}

/** 注销选中的零余额 NEP-141 合约存储账本并回收押金。 */
export async function executeNearStorageReclaimFlow({
  tools,
  storageChains,
  wallet,
  contracts = [],
  ensureSigningKeys,
  resolveChainBalance,
  validateBalance,
  viewContractCall,
  signFunctionCall,
  translate
}: {
  tools?: NearStorageToolsPort | null;
  storageChains?: { sendStorageUnregister?: (params: NearMiscRecord) => Promise<unknown> } | null;
  wallet?: NearMiscWallet | null;
  contracts?: unknown;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: string) => unknown) | null;
  validateBalance?: ((params: NearMiscRecord) => Promise<unknown>) | null;
  viewContractCall?: NearMiscViewContractCall | null;
  signFunctionCall?: NearMiscSignFunctionCall | null;
  translate?: unknown;
} = {}): Promise<unknown> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  let list;
  try {
    list = tools!.normalizeReclaimContracts(contracts);
  } catch (err) {
    throw toNearStorageToolsError(tools, err, translate);
  }
  const { accountId, signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  const nearBalance = resolveChainBalance!(wallet, 'near');
  try {
    return await tools!.reclaimNearStorageDeposits({
      accountId,
      contracts: list,
      nearBalance,
      viewContractCall,
      ensureGas: (_count: unknown, requiredNear: unknown) => validateBalance!({
        wallet,
        chain: 'near',
        tokenSymbol: 'NEAR',
        amount: requiredNear,
        isNative: false,
        tokenBalance: nearBalance
      }),
      sendFunctionCall: (params: NearMiscRecord) => storageChains!.sendStorageUnregister!({
        signCall, accountId: params.accountId, contractId: params.receiverId
      })
    });
  } catch (err) {
    throw toNearStorageToolsError(tools, err, translate);
  }
}

/** 执行 NEAR 验证节点解质押（unstake_all）或提取（withdraw_all）。 */
export async function executeNearValidatorAction({
  planFn,
  wallet,
  validatorId,
  earnRedeem,
  earnErrors,
  stakeChains,
  ensureSigningKeys,
  resolveChainBalance,
  signFunctionCall,
  explorerBase = '',
  translate
}: {
  planFn?: string;
  wallet?: NearMiscWallet | null;
  validatorId?: unknown;
  earnRedeem?: Record<string, (params: NearMiscRecord) => unknown> | null;
  earnErrors?: NearEarnErrorsPort | null;
  stakeChains?: { runValidatorAction?: (params: NearMiscRecord) => Promise<unknown> } | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: string) => unknown) | null;
  signFunctionCall?: NearMiscSignFunctionCall | null;
  explorerBase?: string;
  translate?: unknown;
} = {}): Promise<unknown> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const vid = String(validatorId || '').trim();
  if (!vid) throw new Error(say(translate, '缺少验证节点合约地址', 'Missing validator contract ID'));
  const { accountId, signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  let plan;
  try {
    plan = earnRedeem![planFn as string]({ validatorId: vid, nearBalance: resolveChainBalance!(wallet, 'near') });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  return stakeChains!.runValidatorAction!({
    plan,
    accountId,
    publicKeyStr: wallet.nearPublicKey,
    privateKeyStr: wallet.nearPrivateKey,
    explorerBase,
    signCall
  });
}

/** Burrow（contract.main.burrow.near）借贷池提取本息。 */
export async function executeWithdrawFromBurrow({
  wallet,
  tokenContract,
  amount,
  decimals = 24,
  earnRedeem,
  earnErrors,
  ensureSigningKeys,
  resolveChainBalance,
  viewContractCall,
  signFunctionCall,
  explorerBase = '',
  translate
}: {
  wallet?: NearMiscWallet | null;
  tokenContract?: unknown;
  amount?: unknown;
  decimals?: number;
  earnRedeem?: { planBurrowWithdraw?: (params: NearMiscRecord) => NearMiscRecord } | null;
  earnErrors?: NearEarnErrorsPort | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: string) => number) | null;
  viewContractCall?: NearMiscViewContractCall | null;
  signFunctionCall?: NearMiscSignFunctionCall | null;
  explorerBase?: string;
  translate?: unknown;
} = {}): Promise<{ txHash: unknown; explorerUrl: string; tokenContract: string }> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const tokenId = String(tokenContract || '').trim();
  if (!tokenId) throw new Error(say(translate, '缺少 Burrow 代币合约地址', 'Missing Burrow token contract'));
  const { signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  const nearGas = resolveChainBalance!(wallet, 'near');
  const isMax = typeof amount === 'string' && amount.trim().toLowerCase() === 'max';
  const assetInfo = (!isMax && nearGas >= 0.05)
    ? await viewContractCall!('contract.main.burrow.near', 'get_asset', { token_id: tokenId }).catch(() => null)
    : null;
  let plan;
  try {
    plan = earnRedeem!.planBurrowWithdraw!({ tokenContract: tokenId, amount, decimals, assetInfo, nearBalance: nearGas });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate, { amountMessage: say(translate, '提取数量必须大于 0', 'Withdraw amount must be positive') });
  }
  const txHash = await signCall({
    receiverId: plan.receiverId, methodName: plan.methodName, argsJson: plan.argsJson, gas: plan.gas, depositYocto: plan.depositYocto
  });
  return { txHash, explorerUrl: `${explorerBase}${txHash}`, tokenContract: tokenId };
}

/** NEAR 流动性质押合约解质押/提取。 */
export async function executeUnstakeFromNearLst({
  wallet,
  contractId,
  amount = null,
  action = 'unstake_all',
  requestId = null,
  earnExit,
  earnErrors,
  ensureSigningKeys,
  resolveChainBalance,
  viewContractCall,
  signFunctionCall,
  explorerBase = '',
  translate
}: {
  wallet?: NearMiscWallet | null;
  contractId?: unknown;
  amount?: unknown;
  action?: string;
  requestId?: unknown;
  earnExit?: NearEarnExitPort | null;
  earnErrors?: NearEarnErrorsPort | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: string) => unknown) | null;
  viewContractCall?: NearMiscViewContractCall | null;
  signFunctionCall?: NearMiscSignFunctionCall | null;
  explorerBase?: string;
  translate?: unknown;
} = {}): Promise<{ txHash: unknown; explorerUrl: string; contractId: unknown; action: unknown }> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  let cid;
  try {
    cid = earnExit!.assertSupportedNearLstContract(contractId);
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  const { signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  try {
    earnExit!.assertNearLstGas(resolveChainBalance!(wallet, 'near'));
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  let quoteRequest = null;
  try {
    quoteRequest = earnExit!.planNearLstQuote({ contractId: cid, action, amount });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  const estimateNearRaw = quoteRequest
    ? await viewContractCall!(quoteRequest.receiverId, quoteRequest.methodName as string, quoteRequest.argsObj as NearMiscRecord).catch(() => null)
    : null;
  let plan;
  try {
    plan = earnExit!.planNearLstAction({ contractId: cid, action, amount, requestId, estimateNearRaw });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  const txHash = await signCall({
    receiverId: cid, methodName: plan.methodName, argsJson: plan.argsJson, gas: plan.gas, depositYocto: plan.depositYocto
  });
  return { txHash, explorerUrl: `${explorerBase}${txHash}`, contractId: cid, action: plan.methodName };
}

/** Rhea oRHEA 锁仓到期领取。 */
export async function executeClaimRheaOrheaConversion({
  wallet,
  conversionIds = [],
  earnExit,
  earnErrors,
  ensureSigningKeys,
  resolveChainBalance,
  viewContractCall,
  signFunctionCall,
  ensureStorageRegistered,
  explorerBase = '',
  translate
}: {
  wallet?: NearMiscWallet | null;
  conversionIds?: unknown;
  earnExit?: NearEarnExitPort | null;
  earnErrors?: NearEarnErrorsPort | null;
  ensureSigningKeys?: ((wallet: unknown) => Promise<unknown>) | null;
  resolveChainBalance?: ((wallet: unknown, chain: string) => unknown) | null;
  viewContractCall?: NearMiscViewContractCall | null;
  signFunctionCall?: NearMiscSignFunctionCall | null;
  ensureStorageRegistered?: ((params: NearMiscRecord) => Promise<unknown>) | null;
  explorerBase?: string;
  translate?: unknown;
} = {}): Promise<{ txHash: unknown; explorerUrl: string; claimedCount: unknown; conversionIds: unknown }> {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const { accountId, signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  try {
    earnExit!.assertRheaClaimGas(resolveChainBalance!(wallet, 'near'));
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  let ids: string[] = Array.isArray(conversionIds) ? conversionIds.filter(Boolean).map((x: unknown) => String(x)) : [];
  if (ids.length === 0) {
    const orheaAcc = await viewContractCall!('orhea-conv.rhealab.near', 'get_account', { account_id: accountId }).catch(() => null);
    ids = earnExit!.resolveRheaClaimableIds({ account: orheaAcc, nowMs: Date.now() }) as string[];
  }
  let plan;
  try {
    plan = earnExit!.planRheaClaim({ accountId, conversionIds: ids });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  await ensureStorageRegistered!({ resolvedWallet: wallet, accountId, tokenContract: 'token.rhealab.near' });
  const txHash = await signCall({
    receiverId: plan.contractId, methodName: plan.methodName, argsJson: plan.argsJson, gas: plan.gas, depositYocto: plan.depositYocto
  });
  return { txHash, explorerUrl: `${explorerBase}${txHash}`, claimedCount: plan.claimedCount, conversionIds: plan.conversionIds };
}
