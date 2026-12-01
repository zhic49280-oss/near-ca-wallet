// Chains 层 · NEAR RPC 池调用、动作批处理、原生转账与 NEP-141 转账执行编排。
// 依赖规则：只引用同层模块，不依赖 Domain / UI；私钥/签名由注入的 cryptoEngine / signFunctionCall 端口完成。
import {
  NEAR_FT_STORAGE_DEPOSIT_GAS,
  NEAR_FT_TRANSFER_ATTACHED_YOCTO,
  NEAR_FT_TRANSFER_GAS,
  assertNearFtTransferTargets,
  planNearFtTransferStorage
} from './ft-transfer.mjs';
import { say } from './errors.mjs';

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
} = {}) {
  const body = JSON.stringify(payload);
  try {
    return await pool.run(
      async (url, legSig) => {
        const res = await fetchJson(
          url,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: legSig },
          timeoutMs
        );
        const verdict = classify(res);
        if (verdict.accept) return infra.success(res);
        const errText = res && res.error
          ? String(res.error.message || JSON.stringify(res.error))
          : `NEAR RPC ${verdict.kind}`;
        return infra.retry(verdict.retryAfterMs, new Error(errText));
      },
      { signal }
    );
  } catch (err) {
    if (err && infra && err.code === infra.ERR_ABORTED) {
      throw translateInfraError(err, infra);
    }
    throw err || new Error(say(translate, 'NEAR 网络节点请求失败，请稍后重试', 'NEAR network request failed. Please try again.'));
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
} = {}) {
  if (!cryptoEngine || typeof cryptoEngine.ed25519SignAsync !== 'function') {
    throw new Error(say(translate, '钱包签名引擎不可用', 'Wallet signing engine unavailable'));
  }
  const outcome = await accountChains.sendNearActions({
    rpcPost,
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId,
    actionsBytes,
    actionCount,
    translate,
    signDigest: (digestBytes, seedHex) => cryptoEngine.ed25519SignAsync(digestBytes, seedHex)
  });
  const shaped = {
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
} = {}) {
  const resolvedWallet = wallet ? await ensureSigningKeys(wallet) : null;
  const creds = accountChains.shapeNearSignerCredentials(resolvedWallet);
  const sender = accountId || creds.accountId;
  const pub = publicKeyStr || creds.publicKeyStr;
  const priv = privateKeyStr || creds.privateKeyStr;
  if (!sender || !pub || !priv || !receiverId) {
    throw new Error(say(translate, '缺少 NEAR 交易签名参数', 'Missing NEAR transaction signing parameters'));
  }
  const encoded = accountChains.encodeActionList(actions, {
    receiverId,
    defaultPublicKeyStr: pub,
    translate
  });
  const out = await sendActionsWithOutcome({
    accountId: sender,
    publicKeyStr: pub,
    privateKeyStr: priv,
    receiverId,
    actionsBytes: encoded.bytes,
    actionCount: encoded.count
  });
  const finalOutcome = accountChains.shapeNearBatchOutcome({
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
} = {}) {
  if (!receiverId) {
    throw new Error(say(translate, '缺少 NEAR 收款账户参数', 'Missing NEAR recipient account'));
  }
  if (wallet || (availableBalanceNear !== null && availableBalanceNear !== undefined)) {
    validateBalance({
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

  const resolvedWallet = wallet ? await ensureSigningKeys(wallet) : null;
  const creds = accountChains.shapeNearSignerCredentials(resolvedWallet);
  const sender = accountId || creds.accountId;
  const pub = publicKeyStr || creds.publicKeyStr;
  const priv = privateKeyStr || creds.privateKeyStr;
  if (!sender || !pub || !priv) {
    throw new Error(say(translate, '缺少 NEAR 账户签名凭据', 'Missing NEAR account signing credentials'));
  }
  const yoctoAmount = toBaseUnits(amountNear, 24);
  if (BigInt(yoctoAmount) <= 0n) {
    throw new Error(say(translate, '转账数量过小', 'Transfer amount too small'));
  }

  const out = await accountChains.createNearTransferAdapter({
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
} = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  let targets;
  try {
    targets = assertNearFtTransferTargets({ contractId: tokenContract, receiverId });
  } catch (err) {
    throw new Error(
      String((err && err.code) || '').endsWith('_REQUIRED')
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
    validateBalance({ wallet, chain: 'near', tokenSymbol, amount, isNative: false, tokenBalance: cachedBal });
  }
  validateBalance({
    wallet,
    chain: 'near',
    tokenSymbol: 'NEAR',
    amount: 0.005,
    isNative: false,
    tokenBalance: resolveChainBalance(wallet, 'near')
  });

  const resolvedWallet = await ensureSigningKeys(wallet);
  const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
  if (!sender || !resolvedWallet.nearPublicKey || !resolvedWallet.nearPrivateKey) {
    throw new Error(say(translate, '缺少 NEAR 转账账户签名凭据', 'Missing NEAR signing credentials'));
  }

  if (cachedBal === null) {
    const rawFt = await accountChains.queryNearFtBalance({ rpcPost, contractId: contract, accountId: sender }).catch(() => null);
    if (rawFt === null || rawFt === undefined) {
      throw new Error(say(translate, '暂时无法确认代币余额，请刷新后重试', 'Unable to verify token balance; please refresh and retry'));
    }
    const liveBal = Number(fromBaseUnits(String(rawFt), decimals));
    validateBalance({ wallet: resolvedWallet, chain: 'near', tokenSymbol, amount, isNative: false, tokenBalance: liveBal });
  }

  const rawAmount = toBaseUnits(amount, decimals);
  if (BigInt(rawAmount) <= 0n) {
    throw new Error(say(translate, '转账数量过小', 'Transfer amount too small'));
  }

  if (!skipStorageCheck) {
    let storageDepositAttempted = false;
    try {
      const storage = await accountChains.queryNearStorageBalance({ rpcPost, contractId: contract, accountId: dest, timeoutMs: 6000 });
      const curNearBal = resolveChainBalance(wallet, 'near');
      const minBound = storage.fetched && storage.total === null
        ? await accountChains.queryNearStorageMinimum({ rpcPost, contractId: contract, methodName: 'storage_balance_bounds' }).catch(() => null)
        : null;
      const plan = planNearFtTransferStorage({ storage, storageMinBound: minBound, nearBalance: curNearBal });
      if (plan.needsStorageDeposit) {
        if (curNearBal !== null && plan.nearRequired !== null && curNearBal < plan.nearRequired) {
          throw new Error(say(
            translate,
            `NEAR 余额不足以支付收款方代币存储押金 (需约 ${plan.nearRequired.toFixed(4)} NEAR)`,
            `Insufficient NEAR for recipient token storage deposit (~${plan.nearRequired.toFixed(4)} NEAR)`
          ));
        }
        const creds = accountChains.shapeNearSignerCredentials(resolvedWallet);
        storageDepositAttempted = true;
        await signFunctionCall({
          accountId: sender,
          publicKeyStr: creds.publicKeyStr,
          privateKeyStr: creds.privateKeyStr,
          receiverId: contract,
          methodName: 'storage_deposit',
          argsJson: JSON.stringify({ account_id: dest, registration_only: true }),
          gas: NEAR_FT_STORAGE_DEPOSIT_GAS,
          depositYocto: plan.storageDepositYocto
        });
      }
    } catch (storageErr) {
      if (storageDepositAttempted || (storageErr && /Insufficient NEAR|storage/i.test(String(storageErr.message || '')))) {
        throw storageErr;
      }
    }
  }

  const creds = accountChains.shapeNearSignerCredentials(resolvedWallet);
  const txHash = await signFunctionCall({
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
