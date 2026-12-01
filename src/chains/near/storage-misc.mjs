// Chains 层 · NEAR 存储押金扫描/回收执行 + NEAR 验证节点 / LST / Burrow / Rhea oRHEA 退出执行。
// 依赖规则：不依赖 Domain / UI；纯规划与错误描述能力由调用方经 ports 注入。
import { say } from './errors.mjs';

function localizeEarnError(earnErrors, err, t, ctx = {}) {
  if (!err || !err.code) return err;
  const mapped = earnErrors && typeof earnErrors.describeEarnError === 'function'
    ? earnErrors.describeEarnError(err, t, ctx)
    : null;
  return mapped ? new Error(mapped) : err;
}

function toNearStorageToolsError(tools, err, t) {
  if (err && err.code === 'NEAR_TOOLS_BRIDGE_UNAVAILABLE') {
    return new Error(say(t, '工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
  }
  const mapped = tools && typeof tools.describeNearStorageError === 'function' ? tools.describeNearStorageError(err, t) : null;
  return mapped ? new Error(mapped) : err;
}

/** 解析 NEAR 签名凭据并返回 accountId 与签名广播闭包。 */
export async function requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate } = {}) {
  await ensureSigningKeys(wallet);
  const accountId = wallet.nearNamedAccount || wallet.nearAddress;
  if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
    throw new Error(say(translate, 'NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
  }
  return {
    accountId,
    signCall: (call) => signFunctionCall({
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      ...call
    })
  };
}

function resolveStorageTokenMeta(tools, registry, contractId) {
  const dexTokens = (registry && registry.DEX_CHAIN_TOKENS && Array.isArray(registry.DEX_CHAIN_TOKENS.near))
    ? registry.DEX_CHAIN_TOKENS.near
    : [];
  return tools.resolveStorageTokenMeta({
    contractId,
    dexTokens,
    findTokenByAssetId: registry && typeof registry.findTokenByAssetId === 'function'
      ? (assetId, chain) => registry.findTokenByAssetId(assetId, chain)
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
} = {}) {
  const acct = String(nearAccountId || '').trim().toLowerCase();
  if (!acct) throw new Error(say(translate, 'NEAR 账户地址不可用', 'NEAR account address unavailable'));
  try {
    return await tools.scanNearStorageDeposits({
      accountId: acct,
      fetchAccountTokens: (accountId) => fetchAccountFt(accountId, 4000),
      viewContractCall,
      resolveTokenMeta: (contractId) => resolveStorageTokenMeta(tools, registry, contractId),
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
} = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  let list;
  try {
    list = tools.normalizeReclaimContracts(contracts);
  } catch (err) {
    throw toNearStorageToolsError(tools, err, translate);
  }
  const { accountId, signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  const nearBalance = resolveChainBalance(wallet, 'near');
  try {
    return await tools.reclaimNearStorageDeposits({
      accountId,
      contracts: list,
      nearBalance,
      viewContractCall,
      ensureGas: (_count, requiredNear) => validateBalance({
        wallet,
        chain: 'near',
        tokenSymbol: 'NEAR',
        amount: requiredNear,
        isNative: false,
        tokenBalance: nearBalance
      }),
      sendFunctionCall: (params) => storageChains.sendStorageUnregister({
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
} = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const vid = String(validatorId || '').trim();
  if (!vid) throw new Error(say(translate, '缺少验证节点合约地址', 'Missing validator contract ID'));
  const { accountId, signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  let plan;
  try {
    plan = earnRedeem[planFn]({ validatorId: vid, nearBalance: resolveChainBalance(wallet, 'near') });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  return stakeChains.runValidatorAction({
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
} = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const tokenId = String(tokenContract || '').trim();
  if (!tokenId) throw new Error(say(translate, '缺少 Burrow 代币合约地址', 'Missing Burrow token contract'));
  const { signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  const nearGas = resolveChainBalance(wallet, 'near');
  const isMax = typeof amount === 'string' && amount.trim().toLowerCase() === 'max';
  const assetInfo = (!isMax && nearGas >= 0.05)
    ? await viewContractCall('contract.main.burrow.near', 'get_asset', { token_id: tokenId }).catch(() => null)
    : null;
  let plan;
  try {
    plan = earnRedeem.planBurrowWithdraw({ tokenContract: tokenId, amount, decimals, assetInfo, nearBalance: nearGas });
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
} = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  let cid;
  try {
    cid = earnExit.assertSupportedNearLstContract(contractId);
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  const { signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  try {
    earnExit.assertNearLstGas(resolveChainBalance(wallet, 'near'));
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  let quoteRequest = null;
  try {
    quoteRequest = earnExit.planNearLstQuote({ contractId: cid, action, amount });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  const estimateNearRaw = quoteRequest
    ? await viewContractCall(quoteRequest.receiverId, quoteRequest.methodName, quoteRequest.argsObj).catch(() => null)
    : null;
  let plan;
  try {
    plan = earnExit.planNearLstAction({ contractId: cid, action, amount, requestId, estimateNearRaw });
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
} = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const { accountId, signCall } = await requireNearSignerCredentials({ wallet, ensureSigningKeys, signFunctionCall, translate });
  try {
    earnExit.assertRheaClaimGas(resolveChainBalance(wallet, 'near'));
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  let ids = Array.isArray(conversionIds) ? conversionIds.filter(Boolean).map((x) => String(x)) : [];
  if (ids.length === 0) {
    const orheaAcc = await viewContractCall('orhea-conv.rhealab.near', 'get_account', { account_id: accountId }).catch(() => null);
    ids = earnExit.resolveRheaClaimableIds({ account: orheaAcc, nowMs: Date.now() });
  }
  let plan;
  try {
    plan = earnExit.planRheaClaim({ accountId, conversionIds: ids });
  } catch (err) {
    throw localizeEarnError(earnErrors, err, translate);
  }
  await ensureStorageRegistered({ resolvedWallet: wallet, accountId, tokenContract: 'token.rhealab.near' });
  const txHash = await signCall({
    receiverId: plan.contractId, methodName: plan.methodName, argsJson: plan.argsJson, gas: plan.gas, depositYocto: plan.depositYocto
  });
  return { txHash, explorerUrl: `${explorerBase}${txHash}`, claimedCount: plan.claimedCount, conversionIds: plan.conversionIds };
}
