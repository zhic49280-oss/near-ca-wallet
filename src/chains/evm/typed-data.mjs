// Chains 层 · EVM EIP-712 类型化数据签名（WalletConnect / DApp / Hyperliquid 共用）。
// 依赖规则：私钥只在本模块内读取并交给 ethers.Wallet；MPC 回调只收到 32 字节摘要、path、domainId。
// 返回的签名对象只含签名与地址，不携带私钥；不产生假签名：MPC 必须能复原出发送地址。
import { EvmTransferError, hexToBytes, isValidEvmAddress } from './transfer.mjs';
import { EVM_MPC_SIGN_PATH, normalizeMpcSignature } from './signer.mjs';

/** 去掉 EIP712Domain：ethers 从 domain 参数自行推导该类型，重复声明会报 ambiguous。 */
export function normalizeEvmTypedDataTypes(types) {
  const out = {};
  const source = types && typeof types === 'object' ? types : {};
  for (const [key, value] of Object.entries(source)) {
    if (key !== 'EIP712Domain') out[key] = value;
  }
  return out;
}

/** ethers Signature → 统一签名整形（v / yParity / r / s / serialized）。 */
export function shapeEvmTypedDataSignature({ ethers, signature, signerAddress, mode = 'local' } = {}) {
  if (!ethers || typeof ethers.Signature !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  const sig = ethers.Signature.from(signature);
  return {
    signature: sig.serialized,
    r: sig.r,
    s: sig.s,
    v: sig.v,
    yParity: sig.yParity,
    signerAddress,
    mode
  };
}

/** 本地私钥签名 EIP-712（私钥不出本模块）。 */
export async function signEvmTypedDataLocal({ ethers, privateKey, domain, types, value } = {}) {
  if (!ethers || typeof ethers.Wallet !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  const key = String(privateKey || '').trim();
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
    throw new EvmTransferError('EVM_PRIVATE_KEY_REQUIRED', 'EVM private key is required');
  }
  const signer = new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`);
  const rawSig = await signer.signTypedData(domain, normalizeEvmTypedDataTypes(types), value);
  return shapeEvmTypedDataSignature({ ethers, signature: rawSig, signerAddress: signer.address, mode: 'local' });
}

/**
 * MPC 路径：把 EIP-712 摘要交给 NEAR MPC（v1.signer），再用 verifyTypedData 复原地址校验。
 * yParity 先按 MPC 返回的 recovery_id，复原失败则翻一位重试；两次都对不上即抛错（绝不回到调用方）。
 */
export async function signEvmTypedDataWithMpc({
  ethers,
  domain,
  types,
  value,
  mpcSignature,
  fromAddress,
  verify = true
} = {}) {
  if (!ethers || typeof ethers.TypedDataEncoder !== 'function' || typeof ethers.verifyTypedData !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  if (!isValidEvmAddress(fromAddress)) {
    throw new EvmTransferError('EVM_FROM_INVALID', 'MPC EVM address unavailable');
  }
  const cleanTypes = normalizeEvmTypedDataTypes(types);
  const base = normalizeMpcSignature(mpcSignature);
  const expected = String(fromAddress).trim();
  const candidates = verify ? [base.yParity, base.yParity ^ 1] : [base.yParity];
  for (const yParity of candidates) {
    const sig = ethers.Signature.from({ r: base.r, s: base.s, yParity });
    if (!verify) return shapeEvmTypedDataSignature({ ethers, signature: sig.serialized, signerAddress: expected, mode: 'mpc' });
    const recovered = ethers.verifyTypedData(domain, cleanTypes, value, sig.serialized);
    if (String(recovered || '').toLowerCase() === expected.toLowerCase()) {
      return shapeEvmTypedDataSignature({ ethers, signature: sig.serialized, signerAddress: recovered, mode: 'mpc' });
    }
  }
  throw new EvmTransferError('EVM_SIGNER_MISMATCH', 'MPC signature recovered address mismatch', {
    fromAddress: expected
  });
}

/**
 * 统一入口（旧 signEvmTypedDataUnified 的唯一实现）：
 * 有本地私钥走本地签名，否则用注入的 MPC 回调对摘要签名并校验复原地址。
 * wallet 只在本函数内被读取，返回值不含私钥。
 */
export async function signEvmTypedData({
  ethers,
  wallet,
  domain,
  types,
  value,
  path = EVM_MPC_SIGN_PATH,
  requestMpcSignature = null
} = {}) {
  if (!wallet) throw new EvmTransferError('EVM_WALLET_REQUIRED', 'Wallet is required');
  if (!ethers) throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'EVM signer library ethers unavailable');
  const localKey = String(wallet.evmPrivateKey || '').trim();
  if (localKey) return signEvmTypedDataLocal({ ethers, privateKey: localKey, domain, types, value });

  const fromAddress = String(wallet.mpcEvmAddress || wallet.evmAddress || '').trim();
  if (!fromAddress) throw new EvmTransferError('EVM_FROM_INVALID', 'MPC EVM address unavailable');
  if (typeof requestMpcSignature !== 'function') {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'NEAR MPC signature callback is required');
  }
  const digestHex = ethers.TypedDataEncoder.hash(domain, normalizeEvmTypedDataTypes(types), value);
  const digestBytes = hexToBytes(digestHex.replace(/^0x/i, ''));
  const mpcRes = await requestMpcSignature({ payloadHash32Bytes: digestBytes, path, domainId: 0 });
  return signEvmTypedDataWithMpc({
    ethers,
    domain,
    types,
    value,
    mpcSignature: mpcRes && mpcRes.mpcSignature,
    fromAddress
  });
}
