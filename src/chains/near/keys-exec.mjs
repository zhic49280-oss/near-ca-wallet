// Chains 层 · NEAR 访问密钥、命名账户注册与 v1.signer MPC 签名编排。
// 私钥解析与余额预检入口收敛于此，底层构造/编码仍由 keys.mjs / account.mjs / mpc.mjs 承担。
import { say } from './errors.mjs';

const NEAR_MPC_ERROR_TEXT = {
  NEAR_MPC_PAYLOAD_LENGTH_INVALID: ['MPC 签名载荷必须是 32 字节哈希', 'payloadHash32Bytes must be exactly 32 bytes'],
  NEAR_MPC_PAYLOAD_FORMAT_INVALID: ['无效的 MPC 32 字节载荷格式', 'Invalid payloadHash32Bytes format'],
  NEAR_MPC_EDDSA_PAYLOAD_TOO_LARGE: ['EdDSA MPC 签名载荷不能超过 1232 字节', 'EdDSA payload must not exceed 1232 bytes']
};

/** 校验并补齐 NEAR 签名凭据。 */
export async function resolveNearKeySigner({ wallet, ensureSigningKeys, getCreds, translate } = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  const resolved = await ensureSigningKeys(wallet);
  const creds = getCreds(resolved);
  if (!creds.accountId || !creds.publicKeyStr || !creds.privateKeyStr) {
    throw new Error(say(translate, '当前 NEAR 账户缺少签名密钥', 'Missing NEAR signing credentials'));
  }
  return { resolved, creds };
}

/** 包装 MPC 载荷归一调用并映射用户可见错误文案。 */
export function runNearMpcOp({ mpcChains, run, translate, formatText = null } = {}) {
  try {
    return run(mpcChains);
  } catch (err) {
    const text = err && err.code === 'NEAR_MPC_PAYLOAD_FORMAT_INVALID' && formatText
      ? formatText
      : NEAR_MPC_ERROR_TEXT[err && err.code];
    if (text) throw new Error(say(translate, text[0], text[1]));
    throw err;
  }
}

/** 新增完全权限访问密钥。 */
export async function executeAddNearAccessKey({
  keysChains,
  wallet,
  newPublicKeyStr,
  ensureSigningKeys,
  getCreds,
  validateBalance,
  rpcPost,
  explorerBase = '',
  translate
} = {}) {
  const { resolved, creds } = await resolveNearKeySigner({ wallet, ensureSigningKeys, getCreds, translate });
  return keysChains.addNearAccessKey({
    rpcPost,
    accountId: creds.accountId,
    publicKeyStr: creds.publicKeyStr,
    privateKeyStr: creds.privateKeyStr,
    newPublicKeyStr,
    translate,
    explorerBase,
    assertFunds: () => validateBalance({ wallet: resolved, chain: 'near', tokenSymbol: 'NEAR', amount: 0.002, isNative: true })
  });
}

/** 删除访问密钥（含安全检查与余额预检）。 */
export async function executeDeleteNearAccessKey({
  keysChains,
  wallet,
  targetPublicKeyStr,
  skipSafetyCheck = false,
  ensureSigningKeys,
  getCreds,
  validateBalance,
  rpcPost,
  explorerBase = '',
  translate
} = {}) {
  const { resolved, creds } = await resolveNearKeySigner({ wallet, ensureSigningKeys, getCreds, translate });
  return keysChains.deleteNearAccessKey({
    rpcPost,
    accountId: creds.accountId,
    publicKeyStr: creds.publicKeyStr,
    privateKeyStr: creds.privateKeyStr,
    currentPublicKeys: [creds.publicKeyStr, creds.publicKeyHandleStr],
    targetPublicKeyStr,
    skipSafetyCheck,
    translate,
    explorerBase,
    assertFunds: () => validateBalance({ wallet: resolved, chain: 'near', tokenSymbol: 'NEAR', amount: 0.002, isNative: true })
  });
}

/** 轮换 NEAR 账户主密钥（先加新钥上链确认，再删旧钥）。 */
export async function executeRotateNearAccountKey({
  keysChains,
  cryptoEngine,
  wallet,
  newMnemonic,
  deleteOldKey = true,
  ensureSigningKeys,
  getCreds,
  validateBalance,
  rpcPost,
  explorerBase = '',
  translate
} = {}) {
  const { resolved, creds } = await resolveNearKeySigner({ wallet, ensureSigningKeys, getCreds, translate });
  const newDerived = await cryptoEngine.deriveNearFromSeedAsync(newMnemonic, 0);
  const rotated = await keysChains.rotateNearAccessKey({
    rpcPost,
    accountId: creds.accountId,
    publicKeyStr: creds.publicKeyStr,
    privateKeyStr: creds.privateKeyStr,
    newPublicKeyStr: newDerived.nearPublicKey,
    newPrivateKeyStr: newDerived.nearPrivateKey,
    deleteOldKey,
    translate,
    explorerBase,
    assertFunds: () => validateBalance({ wallet: resolved, chain: 'near', tokenSymbol: 'NEAR', amount: 0.005, isNative: true })
  }).catch((err) => {
    if (err && err.code === 'NEAR_KEYS_ROTATE_UNCONFIRMED') {
      throw new Error(say(translate, '新密钥已提交但尚未在链上确认，已中止删除旧密钥以确保安全', 'New key not yet confirmed on-chain; aborted removing old key for safety'));
    }
    throw err;
  });

  return {
    addTxHash: rotated.addTxHash,
    deleteTxHash: rotated.deleteTxHash,
    newDerived,
    explorerUrl: rotated.explorerUrl
  };
}

/** 注册 `.near` 命名账户并按需将隐式账户余额归集到命名账户。 */
export async function executeRegisterNearNamedAccount({
  accountChains,
  wallet = null,
  implicitAccountId,
  publicKeyStr,
  privateKeyStr,
  newAccountId,
  availableBalanceNear = null,
  sweepImplicitToNamed = true,
  ensureSigningKeys,
  validateBalance,
  fromBaseUnits,
  rpcPost,
  fetchAccountFtTokens,
  cryptoEngine,
  explorerBase = '',
  translate
} = {}) {
  const resolvedWallet = wallet ? await ensureSigningKeys(wallet) : null;
  const sender = implicitAccountId || (resolvedWallet && (resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress));
  const pub = publicKeyStr || (resolvedWallet && resolvedWallet.nearPublicKey);
  const priv = privateKeyStr || (resolvedWallet && resolvedWallet.nearPrivateKey);
  const domain = String(newAccountId || '').trim().toLowerCase();

  if (!/^[a-z0-9_-]{2,59}\.near$/.test(domain)) {
    throw new Error(say(translate, '请输入有效的 .near 域名（如 alice.near）', 'Enter a valid .near account ID (e.g. alice.near)'));
  }
  if (!sender || !pub || !priv) {
    throw new Error(say(translate, '缺少 NEAR 账户签名凭据', 'Missing NEAR account signing credentials'));
  }

  let knownBal = availableBalanceNear;
  if ((knownBal === null || knownBal === undefined) && resolvedWallet && typeof resolvedWallet.nearBalance === 'number') {
    knownBal = resolvedWallet.nearBalance;
  }
  if (knownBal === null || knownBal === undefined) {
    const balRes = await rpcPost(
      { jsonrpc: '2.0', id: 'reg-bal', method: 'query', params: { request_type: 'view_account', finality: 'final', account_id: sender } },
      8000
    );
    knownBal = balRes && balRes.result && balRes.result.amount !== undefined
      ? Number(fromBaseUnits(String(balRes.result.amount), 24))
      : 0;
  }

  const assertFunds = () => validateBalance({
    wallet: { nearBalance: knownBal },
    chain: 'near',
    tokenSymbol: 'NEAR',
    amount: 0.05,
    isNative: true,
    gasBuffer: 0.005
  });
  assertFunds();

  try {
    return await accountChains.registerNearNamedAccount({
      rpcPost,
      sender,
      publicKeyStr: pub,
      privateKeyStr: priv,
      newAccountId: domain,
      sweepImplicitToNamed,
      localFtBalances: (resolvedWallet && resolvedWallet.nearNep141Balances) || {},
      fetchAccountFtTokens,
      signDigest: cryptoEngine && typeof cryptoEngine.ed25519SignAsync === 'function'
        ? (digest, seedHex) => cryptoEngine.ed25519SignAsync(digest, seedHex)
        : null,
      translate,
      explorerBase,
      assertFunds
    });
  } catch (err) {
    if (err && err.code === 'NEAR_ACCOUNT_ID_INVALID') {
      throw new Error(say(translate, '请输入有效的 .near 域名（如 alice.near）', 'Enter a valid .near account ID (e.g. alice.near)'));
    }
    throw err;
  }
}

/** 通过 NEAR 主网 `v1.signer` 发起跨链 MPC 签名（Secp256k1 / EdDSA）。 */
export async function executeRequestNearMpcSignature({
  mpcChains,
  wallet,
  payloadHash32Bytes,
  payloadBytes = null,
  path = 'ethereum-1',
  domainId = null,
  keyVersion = 0,
  depositYocto = '1',
  ensureSigningKeys,
  validateBalance,
  fromBaseUnits,
  decodeBase64,
  v1SignerContract,
  explorerBase = '',
  isDirectCall,
  directCallWithOutcome,
  callSign,
  getLastOutcome,
  clearLastOutcome,
  translate
} = {}) {
  if (!wallet) throw new Error(say(translate, '钱包对象不可用', 'Wallet is required'));
  let prepared;
  try {
    prepared = mpcChains.buildMpcSignRequest({ payloadHash32Bytes, payloadBytes, path, domainId, keyVersion });
  } catch (err) {
    if (err && err.code === 'NEAR_MPC_DOMAIN_UNSUPPORTED') {
      throw new Error(say(translate, '不支持的 MPC 签名域', 'Unsupported MPC signing domain'));
    }
    throw err;
  }
  const { requestBody, isEddsa } = prepared;
  const depositNear = Number(fromBaseUnits(String(depositYocto || '1'), 24));
  validateBalance({
    wallet,
    chain: 'near',
    tokenSymbol: 'NEAR',
    amount: depositNear > 0 ? depositNear : 0.000001,
    isNative: true,
    gasBuffer: 0.005
  });

  await ensureSigningKeys(wallet);
  const accountId = wallet.nearNamedAccount || wallet.nearAddress;
  if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
    throw new Error(say(translate, 'NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
  }

  const callParams = {
    accountId,
    publicKeyStr: wallet.nearPublicKey,
    privateKeyStr: wallet.nearPrivateKey,
    receiverId: v1SignerContract,
    methodName: 'sign',
    argsJson: JSON.stringify(requestBody),
    gas: '250000000000000',
    depositYocto: String(depositYocto)
  };

  let txHash;
  let outcomeObj = null;
  if (typeof isDirectCall === 'function' && isDirectCall()) {
    outcomeObj = await directCallWithOutcome(callParams);
    txHash = outcomeObj.txHash;
  } else {
    if (typeof clearLastOutcome === 'function') clearLastOutcome();
    txHash = await callSign(callParams);
    const last = typeof getLastOutcome === 'function' ? getLastOutcome() : null;
    outcomeObj = last && last.txHash === txHash ? last : null;
  }

  let mpcSignature = null;
  if (outcomeObj && outcomeObj.successValueB64) {
    mpcSignature = mpcChains.decodeMpcSuccessValueJson(outcomeObj.successValueB64, {
      decodeBase64,
      decodeText: (bytes) => new TextDecoder().decode(bytes)
    });
  }

  return {
    txHash,
    explorerUrl: `${explorerBase}${txHash}`,
    signerContract: v1SignerContract,
    accountId,
    path: requestBody.request.path,
    domainId: isEddsa ? 1 : 0,
    keyVersion,
    mpcSignature
  };
}
