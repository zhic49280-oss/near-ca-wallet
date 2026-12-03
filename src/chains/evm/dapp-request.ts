// Chains 层 · EVM DApp 请求处理（读请求 + 授权后的签名/广播）。
// 迁移自 src/dapp-browser.js（已删除）。私钥/MPC 签名、EIP-712、yParity 恢复与
// eth_sendTransaction 广播只存在于本文件；调用方必须先完成 Domain 授权裁决与设备验证。
import {
  getContractsLib, getCryptoLib, getEthersLib, buildRpcError,
  normalizeOriginLabel, ensureApproval, ensureDAppWalletReadyAsync,
  ensureBiometricAuth, parseHexBigInt,
  type DappChainCfg, type DappRequest, type DappRequestCtx
} from '../shared/dapp-request-core.ts';

/** MPC 签名返回结构（NEAR v1.signer）。 */
interface EvmMpcSignatureShape {
  big_r?: { affine_point?: unknown } | null;
  s?: { scalar?: unknown } | null;
  recovery_id?: unknown;
}

/** 注入的 ethers 表面：只声明 DApp 处理真正调用的成员。 */
interface EvmDappEthersLib {
  Wallet?: new (privateKey: string) => {
    address: string;
    signMessage(message: string | Uint8Array): Promise<string>;
    signTypedData(domain: Record<string, unknown>, types: Record<string, unknown>, value: Record<string, unknown>): Promise<string>;
    connect(provider: unknown): { sendTransaction(tx: Record<string, unknown>): Promise<{ hash?: string }> };
  };
  JsonRpcProvider?: new (url: string, chainId: number) => unknown;
  Signature?: Function & {
    from(signature: { r: string; s: string; yParity: number }): { serialized: string };
  };
  getBytes?: (hex: string) => Uint8Array;
  toUtf8String?: (bytes: Uint8Array) => string;
  hashMessage?: (message: string | Uint8Array) => string;
  recoverAddress?: (digest: string, signature: unknown) => string;
}

/** 注入的合约宿主（旧分片组合根提供的能力面）。 */
interface EvmDappContractsLike {
  EVM_CHAINS?: Record<string, DappChainCfg>;
  callEvmRpc?: (chainKey: string, payload: unknown) => Promise<unknown>;
  resolveWalletEvmSender?: (wallet: unknown, ethersLib?: unknown) => string;
  ensureWalletSigningKeysAsync?: (wallet: unknown) => Promise<unknown>;
  requestNearMpcChainSignature?: (opts: Record<string, unknown>) => Promise<{ mpcSignature?: EvmMpcSignatureShape } | null | undefined>;
  signEvmTypedDataUnified?: (opts: Record<string, unknown>) => Promise<{ signature: string }>;
  executeEvmRawSteps?: (opts: Record<string, unknown>) => Promise<{ txHash?: string; hash?: string } | null | undefined>;
  sendEvmMpcSignedTransaction?: (opts: Record<string, unknown>) => Promise<{ txHash?: string; hash?: string } | null | undefined>;
  fromBaseUnits?: (raw: string, decimals: number) => string;
  validateSufficientChainBalance?: (opts: Record<string, unknown>) => unknown;
  toUserFriendlyError?: (desc: string, fallback: string) => string;
}

/** DApp 处理读到的钱包字段。 */
interface EvmDappWallet {
  evmPrivateKey?: string | null;
  evmAddress?: string | null;
  mpcEvmAddress?: string | null;
  [field: string]: unknown;
}

/** 解密后的授权明细（approve / setApprovalForAll）。 */
export interface EvmApprovalDecoded {
  type: 'erc20_approve' | 'nft_setApprovalForAll';
  spender?: string;
  operator?: string;
  amountBig?: bigint;
  isUnlimited?: boolean;
  approved?: boolean;
  isHighRisk: boolean;
  summaryLines: string[];
  riskWarning: string;
}

/** 解析出的活跃链。 */
export interface EvmDappChain {
  key: string;
  cfg: DappChainCfg;
}

function resolveEvmChainByIdOrKey(
  contracts: EvmDappContractsLike | null,
  chainIdOrKey: unknown,
  fallbackKey = 'eth'
): EvmDappChain | null {
  const chains = (contracts && contracts.EVM_CHAINS) || {};
  if (typeof chainIdOrKey === 'number' || (typeof chainIdOrKey === 'string' && /^(0x[0-9a-f]+|\d+)$/i.test(chainIdOrKey.trim()))) {
    const targetNum = typeof chainIdOrKey === 'number'
      ? chainIdOrKey
      : (chainIdOrKey.trim().toLowerCase().startsWith('0x')
        ? parseInt(chainIdOrKey.trim(), 16)
        : Number(chainIdOrKey.trim()));
    if (Number.isFinite(targetNum) && targetNum > 0) {
      const hit = Object.entries(chains).find(([, cfg]) => Number(cfg && cfg.chainId) === targetNum);
      if (hit) return { key: hit[0], cfg: hit[1] };
      return null;
    }
  }
  const cleanKey = String(chainIdOrKey || fallbackKey || 'eth').trim().toLowerCase();
  if (chains[cleanKey]) return { key: cleanKey, cfg: chains[cleanKey] };
  return chains[fallbackKey] ? { key: fallbackKey, cfg: chains[fallbackKey] } : null;
}

export const EVM_READ_ONLY_METHODS: ReadonlySet<string> = new Set([
  'eth_blockNumber',
  'eth_getBalance',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_feeHistory',
  'eth_maxPriorityFeePerGas',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getCode',
  'eth_getStorageAt',
  'eth_getLogs',
  'eth_getBlockByNumber',
  'eth_getBlockByHash',
  'web3_clientVersion'
]);

function parsePersonalSignParams(reqParams: unknown[] | null | undefined): unknown {
  const p0 = reqParams && reqParams[0];
  const p1 = reqParams && reqParams[1];
  const isAddr = (v: unknown) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v.trim());
  if (isAddr(p0) && typeof p1 === 'string' && !isAddr(p1)) {
    return p1;
  }
  return p0 !== undefined ? p0 : '';
}

function parseEthSignParams(reqParams: unknown[] | null | undefined): unknown {
  const p0 = reqParams && reqParams[0];
  const p1 = reqParams && reqParams[1];
  const isAddr = (v: unknown) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v.trim());
  if (isAddr(p1) && p0 !== undefined && !isAddr(p0)) {
    return p0;
  }
  if (isAddr(p0) && p1 !== undefined && !isAddr(p1)) {
    return p1;
  }
  return p1 !== undefined ? p1 : (p0 !== undefined ? p0 : '');
}

export function decodeEvmApprovalCalldata(dataHex: unknown): EvmApprovalDecoded | null {
  const raw = String(dataHex || '').trim();
  const lower = raw.toLowerCase();
  if (lower.startsWith('0x095ea7b3') && raw.length >= 138) {
    const spender = `0x${raw.slice(34, 74)}`;
    let amountBig = 0n;
    try {
      amountBig = BigInt(`0x${raw.slice(74, 138)}`);
    } catch (_) {
      amountBig = 0n;
    }
    const isUnlimited = amountBig >= (1n << 255n);
    const allowanceText = isUnlimited
      ? 'Unlimited Approval (无限授权)'
      : amountBig.toString();
    return {
      type: 'erc20_approve',
      spender,
      amountBig,
      isUnlimited,
      isHighRisk: isUnlimited,
      summaryLines: [
        'Approval: ERC-20 approve',
        `Spender: ${spender}`,
        `Allowance: ${allowanceText}`
      ],
      riskWarning: isUnlimited
        ? '⚠️ High-risk unlimited token approval (无限授权): spender can transfer all of this token from your wallet.'
        : ''
    };
  }
  if (lower.startsWith('0xa22cb465') && raw.length >= 138) {
    const operator = `0x${raw.slice(34, 74)}`;
    let approved = false;
    try {
      approved = BigInt(`0x${raw.slice(74, 138)}`) !== 0n;
    } catch (_) {
      approved = false;
    }
    const statusText = approved ? 'Enabled (All)' : 'Revoked';
    return {
      type: 'nft_setApprovalForAll',
      operator,
      approved,
      isHighRisk: approved,
      summaryLines: [
        'Approval: NFT setApprovalForAll',
        `Operator: ${operator}`,
        `Approved: ${statusText}`
      ],
      riskWarning: approved
        ? '⚠️ High-risk NFT full approval (全部资产授权): operator can transfer all NFTs in this collection.'
        : ''
    };
  }
  return null;
}

export function pruneEip712Types(rawTypes: unknown, primaryType: unknown): Record<string, unknown> {
  if (!rawTypes || typeof rawTypes !== 'object' || Array.isArray(rawTypes)) {
    return {};
  }
  const sourceTypes: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawTypes as Record<string, unknown>)) {
    if (k !== 'EIP712Domain') sourceTypes[k] = v;
  }
  const rootType = typeof primaryType === 'string' ? primaryType.trim() : '';
  if (!rootType || rootType === 'EIP712Domain' || !Object.prototype.hasOwnProperty.call(sourceTypes, rootType)) {
    return sourceTypes;
  }
  const pruned: Record<string, unknown> = {};
  const visited = new Set<string>();
  const queue: string[] = [rootType];
  while (queue.length > 0) {
    const typeName = queue.shift() as string;
    if (visited.has(typeName)) continue;
    const fields = sourceTypes[typeName];
    if (!Array.isArray(fields)) continue;
    visited.add(typeName);
    pruned[typeName] = fields;
    for (const field of fields as Array<Record<string, unknown>>) {
      const rawFieldType = field && typeof field.type === 'string' ? field.type.trim() : '';
      const baseType = rawFieldType.replace(/(\s*\[\s*\d*\s*\])+$/, '');
      if (baseType && baseType !== 'EIP712Domain' && Object.prototype.hasOwnProperty.call(sourceTypes, baseType) && !visited.has(baseType)) {
        queue.push(baseType);
      }
    }
  }
  return pruned;
}

export async function handleEvmRequest(req: DappRequest, ctx: DappRequestCtx): Promise<unknown> {
  const contractsRaw = (ctx && ctx.contracts) || getContractsLib(ctx);
  const contracts = contractsRaw as EvmDappContractsLike | null;
  const crypto = ((ctx && ctx.crypto) || getCryptoLib(ctx)) as { hexToBytes?: (hex: string) => Uint8Array } | null;
  const wallet = (ctx && ctx.wallet) as EvmDappWallet | null | undefined;
  if (!wallet || !contracts) throw buildRpcError(4900, 'Wallet or contracts unavailable');

  const method = String(req.method || '').trim();
  const params = Array.isArray(req.params) ? req.params : [];
  const activeChain = resolveEvmChainByIdOrKey(
    contracts,
    (req && (req.evmChainId || req.chainKey)) || (ctx && ctx.activeEvmChainKey) || 'eth',
    (ctx && ctx.activeEvmChainKey) || 'eth'
  );
  if (!activeChain) {
    throw buildRpcError(4902, 'Unrecognized active EVM chain');
  }

  if (method === 'eth_chainId') {
    return `0x${Number(activeChain.cfg.chainId).toString(16)}`;
  }
  if (method === 'net_version') {
    return String(activeChain.cfg.chainId);
  }
  if (method === 'wallet_watchAsset') {
    return true;
  }

  if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') {
    const firstParam = params[0] as { chainId?: unknown } | undefined;
    const targetHex = firstParam && firstParam.chainId;
    const found = resolveEvmChainByIdOrKey(contracts, targetHex, '');
    if (!found) {
      throw buildRpcError(4902, `Unrecognized chain ID ${targetHex || ''}`);
    }
    if (ctx && typeof ctx.setEvmChain === 'function') {
      ctx.setEvmChain(found.key, `0x${Number(found.cfg.chainId).toString(16)}`);
    }
    if (ctx && typeof ctx.onSessionChainChanged === 'function') {
      ctx.onSessionChainChanged(`0x${Number(found.cfg.chainId).toString(16)}`, found.key);
    }
    return null;
  }

  if (EVM_READ_ONLY_METHODS.has(method)) {
    if (method === 'web3_clientVersion') return 'NexusWallet/v6.24';
    if (typeof contracts.callEvmRpc !== 'function') {
      throw buildRpcError(-32603, 'EVM RPC transport unavailable');
    }
    return contracts.callEvmRpc(activeChain.key, {
      jsonrpc: '2.0',
      id: 1,
      method,
      params
    });
  }

  await ensureDAppWalletReadyAsync(wallet as Record<string, unknown>, contracts as Record<string, unknown>, ctx);

  if (method === 'eth_accounts') {
    const origin = normalizeOriginLabel(req, ctx);
    const isConn = Boolean(ctx && typeof ctx.isOriginConnected === 'function' && ctx.isOriginConnected(origin, 'evm'));
    const isDisconnected = Boolean(ctx && typeof ctx.isOriginDisconnected === 'function' && ctx.isOriginDisconnected(origin, 'evm'));
    if (!isConn && (!(ctx && ctx.autoConnectOrigin) || isDisconnected)) {
      return [];
    }
    if (!isConn && ctx && typeof ctx.markOriginConnected === 'function') {
      ctx.markOriginConnected(origin, 'evm');
    }
    const addr = contracts.resolveWalletEvmSender ? contracts.resolveWalletEvmSender(wallet) : wallet.evmAddress;
    return addr ? [addr] : [];
  }

  if (method === 'eth_requestAccounts' || method === 'eth_coinbase') {
    const addr = contracts.resolveWalletEvmSender ? contracts.resolveWalletEvmSender(wallet) : wallet.evmAddress;
    const origin = normalizeOriginLabel(req, ctx);
    const alreadyConnected = Boolean(ctx && typeof ctx.isOriginConnected === 'function' && ctx.isOriginConnected(origin, 'evm'));
    const isDisconnected = Boolean(ctx && typeof ctx.isOriginDisconnected === 'function' && ctx.isOriginDisconnected(origin, 'evm'));
    if (!alreadyConnected && (!(ctx && ctx.autoConnectOrigin) || isDisconnected)) {
      await ensureApproval(req, ctx, {
        kind: 'connect',
        chainLabel: activeChain.cfg.name || activeChain.key.toUpperCase(),
        account: addr || '',
        summary: `Connect EVM wallet (${addr || '--'})`
      });
    }
    if (ctx && typeof ctx.markOriginConnected === 'function') {
      ctx.markOriginConnected(origin, 'evm');
    }
    if (method === 'eth_coinbase') return addr || null;
    return addr ? [addr] : [];
  }

  if (method === 'personal_sign' || method === 'eth_sign') {
    const addr = contracts.resolveWalletEvmSender ? contracts.resolveWalletEvmSender(wallet) : wallet.evmAddress;
    const isBlindSign = method === 'eth_sign';
    const msgRaw = isBlindSign ? parseEthSignParams(params) : parsePersonalSignParams(params);
    let previewText = String(msgRaw || '');
    const ethersLib = getEthersLib(ctx) as EvmDappEthersLib | null;
    if (typeof msgRaw === 'string' && msgRaw.startsWith('0x') && ethersLib && ethersLib.getBytes && ethersLib.toUtf8String) {
      try { previewText = ethersLib.toUtf8String(ethersLib.getBytes(msgRaw)); } catch (_) {}
    }

    await ensureApproval(req, ctx, {
      kind: isBlindSign ? 'blindSign' : 'signMessage',
      chainLabel: activeChain.cfg.name || activeChain.key.toUpperCase(),
      account: addr || '',
      summary: previewText.slice(0, 600),
      ...(isBlindSign ? {
        isHighRisk: true,
        requireSecondConfirm: true,
        riskWarning: '⚠️ High-risk blind sign (eth_sign): signing raw hashes can drain your wallet assets. Only continue if you fully trust this DApp. (高危盲签：eth_sign 对原始摘要签名可能导致资产被盗，仅在完全信任该应用时继续。)'
      } : {})
    });
    await ensureBiometricAuth(req, ctx);

    if (!ethersLib) throw buildRpcError(-32603, 'EVM signer unavailable');
    const msgBytes = (typeof msgRaw === 'string' && msgRaw.startsWith('0x'))
      ? (ethersLib.getBytes as (hex: string) => Uint8Array)(msgRaw)
      : String(msgRaw);

    if (wallet.evmPrivateKey) {
      const signerCtor = ethersLib.Wallet as NonNullable<EvmDappEthersLib['Wallet']>;
      return new signerCtor(wallet.evmPrivateKey).signMessage(msgBytes);
    }
    if (!crypto || typeof contracts.requestNearMpcChainSignature !== 'function') {
      throw buildRpcError(-32603, 'MPC signer unavailable');
    }
    if (typeof crypto.hexToBytes !== 'function') throw buildRpcError(-32603, 'MPC signer unavailable');
    const digestHex = (ethersLib.hashMessage as (message: string | Uint8Array) => string)(msgBytes);
    const digestBytes = crypto.hexToBytes(String(digestHex).replace(/^0x/i, ''));
    const mpcRes = await contracts.requestNearMpcChainSignature({
      wallet,
      payloadHash32Bytes: digestBytes,
      path: 'ethereum-1',
      domainId: 0
    });
    const sigObj = mpcRes && mpcRes.mpcSignature;
    if (!sigObj || !sigObj.big_r || !sigObj.big_r.affine_point || !sigObj.s || !sigObj.s.scalar) {
      throw buildRpcError(-32603, 'Invalid NEAR MPC signature');
    }
    const rHex = `0x${String(sigObj.big_r.affine_point).slice(2, 66)}`;
    const sHex = `0x${String(sigObj.s.scalar).padStart(64, '0')}`;
    const baseParity = Number(sigObj.recovery_id || 0) & 1;
    const expectedAddr = String(addr || wallet.mpcEvmAddress || wallet.evmAddress || '').toLowerCase();
    const sigCtor = ethersLib.Signature as NonNullable<EvmDappEthersLib['Signature']>;
    for (const yParity of [baseParity, baseParity ^ 1]) {
      const sig = sigCtor.from({ r: rHex, s: sHex, yParity });
      if (!expectedAddr || typeof ethersLib.recoverAddress !== 'function') return sig.serialized;
      try {
        const rec = ethersLib.recoverAddress(`0x${String(digestHex).replace(/^0x/i, '')}`, sig);
        if (rec && rec.toLowerCase() === expectedAddr) return sig.serialized;
      } catch (_) {}
    }
    return sigCtor.from({
      r: rHex,
      s: sHex,
      yParity: baseParity
    }).serialized;
  }

  if (method === 'eth_signTypedData' || method === 'eth_signTypedData_v3' || method === 'eth_signTypedData_v4') {
    const isEvmAddr = (v: unknown) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v.trim());
    const typedArg = (params[1] !== undefined && !isEvmAddr(params[1])) ? params[1] : params[0];
    let rawTyped: Record<string, unknown> = {};
    try {
      rawTyped = typeof typedArg === 'string' ? (JSON.parse(typedArg) as Record<string, unknown>) : ((typedArg || {}) as Record<string, unknown>);
    } catch (_) {
      throw buildRpcError(-32602, 'Invalid typed data');
    }
    const cleanTypes = pruneEip712Types(rawTyped.types, rawTyped.primaryType);
    const addr = contracts.resolveWalletEvmSender ? contracts.resolveWalletEvmSender(wallet) : wallet.evmAddress;

    await ensureApproval(req, ctx, {
      kind: 'signTypedData',
      chainLabel: activeChain.cfg.name || activeChain.key.toUpperCase(),
      account: addr || '',
      summary: JSON.stringify(rawTyped.message || rawTyped.domain || {}).slice(0, 800)
    });
    await ensureBiometricAuth(req, ctx);

    if (typeof contracts.signEvmTypedDataUnified === 'function') {
      const res = await contracts.signEvmTypedDataUnified({
        wallet,
        domain: rawTyped.domain || {},
        types: cleanTypes,
        value: rawTyped.message || {},
        path: 'ethereum-1'
      });
      return res.signature;
    }
    const ethersLib = getEthersLib(ctx) as EvmDappEthersLib | null;
    if (ethersLib && wallet.evmPrivateKey) {
      const signerCtor = ethersLib.Wallet as NonNullable<EvmDappEthersLib['Wallet']>;
      return new signerCtor(wallet.evmPrivateKey).signTypedData(
        (rawTyped.domain || {}) as Record<string, unknown>,
        cleanTypes,
        (rawTyped.message || {}) as Record<string, unknown>
      );
    }
    throw buildRpcError(-32603, 'Typed data signer unavailable');
  }

  if (method === 'eth_sendTransaction') {
    const txReq = (params[0] || {}) as Record<string, unknown>;
    const addr = contracts.resolveWalletEvmSender ? contracts.resolveWalletEvmSender(wallet) : wallet.evmAddress;
    const txChain = txReq.chainId
      ? (resolveEvmChainByIdOrKey(contracts, txReq.chainId, activeChain.key) || activeChain)
      : activeChain;
    const valBig = parseHexBigInt(txReq.value);
    const dataHex = (typeof txReq.data === 'string' && txReq.data.length > 0) ? txReq.data : '0x';
    const nativeSym = (txChain.cfg && txChain.cfg.symbol) || 'ETH';
    const formattedVal = typeof contracts.fromBaseUnits === 'function'
      ? contracts.fromBaseUnits(valBig.toString(), 18)
      : ((Number(valBig) / 1e18).toFixed(6).replace(/\.?0+$/, '') || '0');
    const valNative = Number(formattedVal);
    const gasRaw = txReq.gasLimit || txReq.gas;
    const gasBig = gasRaw ? parseHexBigInt(gasRaw) : 0n;
    const reqGasLimit = gasBig > 0n ? gasBig.toString() : undefined;

    if (typeof contracts.validateSufficientChainBalance === 'function') {
      contracts.validateSufficientChainBalance({
        wallet,
        chain: txChain.key,
        tokenSymbol: nativeSym,
        amount: Number.isFinite(valNative) ? valNative : 0,
        isNative: true,
        allowZeroAmount: true
      });
    }

    const decodedApproval = decodeEvmApprovalCalldata(dataHex);
    const approvalDetailLines = decodedApproval ? decodedApproval.summaryLines.join('\n') : '';
    const txSummary = [
      `To: ${txReq.to || '(Contract Creation)'}`,
      `Value: ${formattedVal} ${nativeSym}`,
      approvalDetailLines,
      `Data: ${dataHex.slice(0, 128)}${dataHex.length > 128 ? '...' : ''}`
    ].filter(Boolean).join('\n');

    await ensureApproval(req, ctx, {
      kind: 'sendTransaction',
      chainLabel: `${txChain.cfg.name || txChain.key.toUpperCase()} (${txChain.cfg.chainId})`,
      account: addr || '',
      summary: txSummary,
      ...(decodedApproval && decodedApproval.isHighRisk ? { isHighRisk: true } : {}),
      ...(decodedApproval && decodedApproval.riskWarning ? { riskWarning: decodedApproval.riskWarning } : {})
    });
    await ensureBiometricAuth(req, ctx);

    let txHash = '';
    if (txReq.to && typeof contracts.executeEvmRawSteps === 'function') {
      const res = await contracts.executeEvmRawSteps({
        wallet,
        chainKey: txChain.key,
        steps: [{
          chainId: txChain.cfg.chainId,
          to: txReq.to,
          data: dataHex,
          value: valBig.toString(),
          ...(reqGasLimit ? { gasLimit: reqGasLimit } : {})
        }]
      });
      txHash = (res && res.txHash) || '';
    } else if (typeof contracts.sendEvmMpcSignedTransaction === 'function' && !wallet.evmPrivateKey) {
      const res = await contracts.sendEvmMpcSignedTransaction({
        wallet,
        chainKey: txChain.key,
        to: txReq.to || null,
        data: dataHex,
        value: valBig.toString(),
        ...(reqGasLimit ? { gasLimit: reqGasLimit } : {}),
        path: 'ethereum-1'
      });
      txHash = (res && (res.txHash || res.hash)) || '';
    } else {
      const ethersLib = getEthersLib(ctx) as EvmDappEthersLib | null;
      if (ethersLib && wallet.evmPrivateKey) {
        const providerCtor = ethersLib.JsonRpcProvider as NonNullable<EvmDappEthersLib['JsonRpcProvider']>;
        const walletCtor = ethersLib.Wallet as NonNullable<EvmDappEthersLib['Wallet']>;
        const provider = new providerCtor(txChain.cfg.rpc || '', Number(txChain.cfg.chainId));
        const sent = await new walletCtor(wallet.evmPrivateKey).connect(provider).sendTransaction({
          to: txReq.to || null,
          data: dataHex,
          value: valBig,
          ...(gasBig > 0n ? { gasLimit: gasBig } : {})
        });
        txHash = sent.hash || '';
      } else {
        throw buildRpcError(-32603, 'EVM transaction executor unavailable');
      }
    }

    const recordFn = (ctx && typeof ctx.recordActivity === 'function')
      ? ctx.recordActivity
      : (ctx && typeof ctx.recordWalletActivity === 'function' ? ctx.recordWalletActivity : null);
    if (txHash && recordFn) {
      recordFn(wallet, {
        type: 'send',
        symbol: nativeSym,
        chain: txChain.key,
        amount: Number.isFinite(valNative) ? valNative : 0,
        to: txReq.to || '',
        txHash,
        title: `DApp · ${nativeSym}`
      });
    }
    return txHash;
  }

  throw buildRpcError(4200, `Unsupported EVM method: ${method}`);
}

export {
  resolveEvmChainByIdOrKey,
  parsePersonalSignParams,
  parseEthSignParams
};
