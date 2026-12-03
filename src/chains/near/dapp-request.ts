// Chains 层 · NEAR DApp 请求处理（读请求 + NEP-413 签名 + 交易签名/广播）。
// 迁移自 src/dapp-browser.js（已删除）。NEAR seed / public key 只在本文件内交给 contracts。
import {
  getContractsLib, getCryptoLib, buildRpcError,
  normalizeOriginLabel, ensureApproval, ensureDAppWalletReadyAsync, ensureBiometricAuth
} from '../shared/dapp-request-core.ts';
import type { DappRequest, DappRequestCtx } from '../shared/dapp-request-core.ts';

/** 通用 JSON 形状收窄（本模块只按字段名读取注入端口返回的对象）。 */
type NearDappRecord = Record<string, unknown>;

/** 钱包记录（只读取 NEAR 私钥种子字段）。 */
interface NearDappWallet {
  nearPrivateSeedHex?: unknown;
  nearPrivateKeyHex?: unknown;
  [field: string]: unknown;
}

/** NEAR 签名凭据（chains/account 的整形结果）。 */
interface NearDappCreds {
  accountId?: string;
  publicKeyStr?: string;
  privateKeyStr?: string;
}

/** 注入的 contracts 出口面（DApp 请求实际调用的方法）。 */
interface NearDappContractsPort {
  _lastNearOutcome?: NearDappRecord | null;
  fromBaseUnits: (value: string, decimals: number) => unknown;
  getWalletNearSignerCredentials: (wallet: unknown) => NearDappCreds;
  signAndSendNearActionsBatch?: (params: NearDappRecord) => Promise<unknown>;
  signAndSendNearTransfer: (params: NearDappRecord) => Promise<{ txHash?: unknown }>;
  signAndSendNearFunctionCall: (params: NearDappRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** 最终执行回执（与旧层同形状：status / transaction / receipts_outcome / txHash）。 */
interface NearDappOutcome {
  status: unknown;
  transaction: NearDappRecord;
  transaction_outcome: unknown;
  receipts_outcome: unknown[];
  txHash: string;
  transactionHashes: unknown[];
  [field: string]: unknown;
}

/** 注入的 crypto 出口面（DApp 请求实际调用的方法）。 */
interface NearDappCryptoPort {
  base64ToBytes: (b64: string) => Uint8Array;
  bytesToBase64: (bytes: Uint8Array) => string;
  base58Decode: (text: string) => Uint8Array;
  signNep413IntentMessageAsync: (params: {
    message: string;
    recipient: string;
    nonceBytes: unknown;
    callbackUrl?: string | null;
    nearPrivateSeedHex: unknown;
    nearPublicKey: unknown;
  }) => Promise<{ signature?: unknown; publicKey?: unknown; [field: string]: unknown }>;
}

function formatNearActionsPreview(actions: unknown): string {
  try {
    return JSON.stringify(actions || [], (_k: string, val: unknown) => {
      if (typeof val === 'bigint') return val.toString();
      if (val instanceof Uint8Array) {
        if (typeof TextDecoder !== 'undefined') {
          try {
            const txt = new TextDecoder().decode(val);
            if (/^[\x20-\x7e\t\r\n]+$/.test(txt)) return txt;
          } catch (_) {}
        }
        return `<Uint8Array:${val.length}B>`;
      }
      return val;
    }).slice(0, 500);
  } catch (_) {
    return `${Array.isArray(actions) ? actions.length : 0} action(s)`;
  }
}

function buildFinalExecutionOutcome(contracts: NearDappContractsPort | null | undefined, creds: NearDappCreds | null | undefined, receiverId: string, rawOutcome: unknown, extraHashes?: unknown[]): NearDappOutcome {
  const isObj = rawOutcome && typeof rawOutcome === 'object';
  let txHash = isObj
    ? String((rawOutcome as NearDappRecord).txHash || ((rawOutcome as NearDappRecord).transaction && ((rawOutcome as NearDappRecord).transaction as NearDappRecord).hash) || '')
    : String(rawOutcome || '');
  if (!txHash && Array.isArray(extraHashes) && extraHashes.length) {
    txHash = String(extraHashes[extraHashes.length - 1] || '');
  }
  const cachedOutcome = contracts && contracts._lastNearOutcome && (!txHash || contracts._lastNearOutcome.txHash === txHash)
    ? contracts._lastNearOutcome
    : null;
  const rpcRes: NearDappRecord | null = (isObj && (rawOutcome as NearDappRecord).transaction && (rawOutcome as NearDappRecord).status ? (rawOutcome as NearDappRecord) : null)
    || (isObj && (rawOutcome as NearDappRecord).result && typeof (rawOutcome as NearDappRecord).result === 'object' ? (rawOutcome as NearDappRecord).result as NearDappRecord : null)
    || (cachedOutcome && cachedOutcome.result && typeof cachedOutcome.result === 'object' ? cachedOutcome.result as NearDappRecord : null);
  const resolvedHash = String((rpcRes && rpcRes.transaction && (rpcRes.transaction as NearDappRecord).hash) || txHash || '');
  const defaultStatus = (cachedOutcome && typeof cachedOutcome.successValueB64 === 'string')
    ? { SuccessValue: cachedOutcome.successValueB64 }
    : { SuccessValue: '' };
  const status = (rpcRes && rpcRes.status) || defaultStatus;
  const transaction = (rpcRes && (rpcRes.transaction as NearDappRecord)) || {
    signer_id: (creds && creds.accountId) || '',
    public_key: (creds && creds.publicKeyStr) || '',
    receiver_id: receiverId || '',
    hash: resolvedHash,
    actions: []
  };
  const transactionOutcome = (rpcRes && rpcRes.transaction_outcome) || {
    id: resolvedHash,
    outcome: {
      status,
      logs: [],
      receipt_ids: [],
      gas_burnt: 0
    }
  };
  const receiptsOutcome = Array.isArray(rpcRes && rpcRes.receipts_outcome) ? rpcRes!.receipts_outcome as unknown[] : [];
  const txHashes = Array.isArray(extraHashes) && extraHashes.length
    ? extraHashes.filter(Boolean)
    : (resolvedHash ? [resolvedHash] : []);
  return {
    ...(rpcRes && typeof rpcRes === 'object' ? rpcRes : {} as NearDappRecord),
    status,
    transaction,
    transaction_outcome: transactionOutcome,
    receipts_outcome: receiptsOutcome,
    txHash: resolvedHash,
    transactionHashes: txHashes
  };
}

async function executeSingleNearTx(contracts: NearDappContractsPort, creds: NearDappCreds, wallet: NearDappWallet, txObj: NearDappRecord): Promise<NearDappOutcome> {
  const receiverId = String((txObj && txObj.receiverId) || '');
  const actions = Array.isArray(txObj && txObj.actions) ? txObj.actions as unknown[] : [];
  if (!receiverId || !actions.length) {
    throw buildRpcError(-32602, 'NEAR transaction requires receiverId and actions');
  }
  if (typeof contracts.signAndSendNearActionsBatch === 'function') {
    const batchRes = await contracts.signAndSendNearActionsBatch({
      accountId: creds.accountId,
      publicKeyStr: creds.publicKeyStr,
      privateKeyStr: creds.privateKeyStr,
      receiverId,
      actions,
      wallet
    });
    return buildFinalExecutionOutcome(contracts, creds, receiverId, batchRes);
  }
  const hashes = [];
  for (const act of actions as NearDappRecord[]) {
    const kind = String((act && (act.type || (act.functionCall ? 'FunctionCall' : (act.transfer ? 'Transfer' : '')))) || '').toLowerCase();
    const body = ((act && (act.params || act.functionCall || act.transfer || act)) || {}) as NearDappRecord;
    if (kind === 'transfer') {
      const yocto = String(body.deposit || body.amountYocto || '0');
      const amountNear = body.amountNear !== undefined
        ? String(body.amountNear)
        : contracts.fromBaseUnits(yocto, 24);
      const res = await contracts.signAndSendNearTransfer({
        accountId: creds.accountId,
        publicKeyStr: creds.publicKeyStr,
        privateKeyStr: creds.privateKeyStr,
        receiverId,
        amountNear,
        wallet
      });
      hashes.push(res.txHash);
    } else {
      const methodName = String(body.methodName || '');
      if (!methodName) throw buildRpcError(-32602, 'Unsupported NEAR action without methodName');
      const argsVal = body.args !== undefined ? body.args : (body.argsJson || '{}');
      let argsJson;
      if (argsVal instanceof Uint8Array) {
        argsJson = typeof TextDecoder !== 'undefined'
          ? new TextDecoder().decode(argsVal)
          : Array.from(argsVal).map((b) => String.fromCharCode(b)).join('');
      } else {
        argsJson = typeof argsVal === 'string' ? argsVal : JSON.stringify(argsVal);
      }
      const txHash = await contracts.signAndSendNearFunctionCall({
        accountId: creds.accountId,
        publicKeyStr: creds.publicKeyStr,
        privateKeyStr: creds.privateKeyStr,
        receiverId,
        methodName,
        argsJson,
        gas: String(body.gas || '50000000000000'),
        depositYocto: String(body.deposit || '0')
      });
      hashes.push(txHash);
    }
  }
  return buildFinalExecutionOutcome(contracts, creds, receiverId, hashes[hashes.length - 1] || '', hashes);
}

async function handleNearRequest(req: DappRequest, ctx: DappRequestCtx | null | undefined): Promise<unknown> {
  const contracts = ((ctx && ctx.contracts) || getContractsLib(ctx)) as NearDappContractsPort | null;
  const crypto = ((ctx && ctx.crypto) || getCryptoLib(ctx)) as NearDappCryptoPort;
  const wallet = ctx && ctx.wallet;
  if (!wallet || !contracts || !crypto) throw buildRpcError(4900, 'Wallet or crypto unavailable');
  await ensureDAppWalletReadyAsync(wallet, contracts, ctx);

  const creds = contracts.getWalletNearSignerCredentials(wallet);
  const method = String(req.method || '').trim();
  const params = Array.isArray(req.params) ? req.params : [];
  const arg0 = (params[0] || {}) as NearDappRecord;

  if (method === 'getAccountId') {
    const origin = normalizeOriginLabel(req, ctx);
    const isConn = Boolean(ctx && typeof ctx.isOriginConnected === 'function' && ctx.isOriginConnected(origin, 'near'));
    const isDisconnected = Boolean(ctx && typeof ctx.isOriginDisconnected === 'function' && ctx.isOriginDisconnected(origin, 'near'));
    if (!isConn && (!(ctx && ctx.autoConnectOrigin) || isDisconnected)) {
      return '';
    }
    return creds.accountId || '';
  }

  if (method === 'getAccounts') {
    const origin = normalizeOriginLabel(req, ctx);
    const isConn = Boolean(ctx && typeof ctx.isOriginConnected === 'function' && ctx.isOriginConnected(origin, 'near'));
    const isDisconnected = Boolean(ctx && typeof ctx.isOriginDisconnected === 'function' && ctx.isOriginDisconnected(origin, 'near'));
    if (!isConn && (!(ctx && ctx.autoConnectOrigin) || isDisconnected)) {
      return [];
    }
    return creds.accountId
      ? [{ accountId: creds.accountId, publicKey: creds.publicKeyStr || '' }]
      : [];
  }

  if (method === 'requestSignIn') {
    const origin = normalizeOriginLabel(req, ctx);
    const alreadyConnected = Boolean(ctx && typeof ctx.isOriginConnected === 'function' && ctx.isOriginConnected(origin, 'near'));
    const isDisconnected = Boolean(ctx && typeof ctx.isOriginDisconnected === 'function' && ctx.isOriginDisconnected(origin, 'near'));
    if (!alreadyConnected && (!(ctx && ctx.autoConnectOrigin) || isDisconnected)) {
      const isImplicit = /^[0-9a-f]{64}$/i.test(String(creds.accountId || ''));
      await ensureApproval(req, ctx, {
        kind: 'connect',
        chainLabel: 'NEAR',
        account: creds.accountId || '',
        summary: `Connect NEAR account (${creds.accountId || '--'}${isImplicit ? ' · Implicit' : ''})`
      });
    }
    if (ctx && typeof ctx.markOriginConnected === 'function') {
      ctx.markOriginConnected(origin, 'near');
    }
    return { accountId: creds.accountId, publicKey: creds.publicKeyStr };
  }

  if (method === 'signOut') {
    const origin = normalizeOriginLabel(req, ctx);
    if (ctx && typeof ctx.markOriginDisconnected === 'function') {
      ctx.markOriginDisconnected(origin, 'near');
    }
    return true;
  }

  if (method === 'signMessage') {
    const message = String(arg0.message || '');
    const recipient = String(arg0.recipient || normalizeOriginLabel(req, ctx));
    let nonceBytes;
    if (typeof arg0.nonce === 'string') {
      nonceBytes = crypto.base64ToBytes(arg0.nonce);
    } else if (arg0.nonce instanceof Uint8Array) {
      nonceBytes = arg0.nonce;
    } else if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(arg0.nonce)) {
      nonceBytes = new Uint8Array(arg0.nonce.buffer, arg0.nonce.byteOffset, arg0.nonce.byteLength);
    } else if (Array.isArray(arg0.nonce)) {
      nonceBytes = Uint8Array.from(arg0.nonce, (b) => Number(b) & 0xff);
    } else if (arg0.nonce && typeof arg0.nonce === 'object' && Array.isArray((arg0.nonce as { data?: unknown }).data)) {
      nonceBytes = Uint8Array.from((arg0.nonce as { data?: unknown }).data as ArrayLike<number>, (b) => Number(b) & 0xff);
    } else {
      nonceBytes = new Uint8Array(32);
    }
    await ensureApproval(req, ctx, {
      kind: 'signMessage',
      chainLabel: 'NEAR',
      account: creds.accountId || '',
      summary: `Recipient: ${recipient}\nMessage: ${message.slice(0, 500)}`
    });
    await ensureBiometricAuth(req, ctx);
    const sigRes = await crypto.signNep413IntentMessageAsync({
      message,
      recipient,
      nonceBytes,
      callbackUrl: (arg0.callbackUrl as string | undefined) || '',
      nearPrivateSeedHex: wallet.nearPrivateSeedHex || wallet.nearPrivateKeyHex,
      nearPublicKey: creds.publicKeyStr
    });
    let signatureBase64 = sigRes.signature || '';
    if (typeof signatureBase64 === 'string' && signatureBase64.startsWith('ed25519:') && typeof crypto.base58Decode === 'function' && typeof crypto.bytesToBase64 === 'function') {
      try {
        const rawSigBytes = crypto.base58Decode(signatureBase64.slice('ed25519:'.length));
        if (rawSigBytes && rawSigBytes.length === 64) {
          signatureBase64 = crypto.bytesToBase64(rawSigBytes);
        }
      } catch (_) {}
    }
    return {
      ...sigRes,
      accountId: creds.accountId || '',
      publicKey: sigRes.publicKey || creds.publicKeyStr || '',
      signature: signatureBase64,
      signatureBase58: sigRes.signature,
      ...(arg0.state !== undefined ? { state: arg0.state } : {})
    };
  }

  if (method === 'signAndSendTransaction') {
    await ensureApproval(req, ctx, {
      kind: 'sendTransaction',
      chainLabel: 'NEAR',
      account: creds.accountId || '',
      summary: `To: ${arg0.receiverId || '--'}\nActions: ${formatNearActionsPreview(arg0.actions)}`
    });
    await ensureBiometricAuth(req, ctx);
    return executeSingleNearTx(contracts, creds, wallet, arg0);
  }

  if (method === 'signAndSendTransactions') {
    const txs = Array.isArray(arg0.transactions) ? arg0.transactions : (Array.isArray(arg0) ? arg0 : []);
    if (!txs.length) throw buildRpcError(-32602, 'Missing transactions list');
    await ensureApproval(req, ctx, {
      kind: 'sendTransactions',
      chainLabel: 'NEAR',
      account: creds.accountId || '',
      summary: `Batch ${txs.length} NEAR transactions (${txs.map((t: NearDappRecord) => t.receiverId).join(', ')})`
    });
    await ensureBiometricAuth(req, ctx);
    const results = [];
    for (const txItem of txs) {
      results.push(await executeSingleNearTx(contracts, creds, wallet, txItem));
    }
    return results;
  }

  throw buildRpcError(4200, `Unsupported NEAR method: ${method}`);
}

export { handleNearRequest };
