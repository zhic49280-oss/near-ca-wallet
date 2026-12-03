// Infra 层 · NEAR v1.signer MPC 密钥材料派生内核（Additive Key Derivation）。
//
// 归属说明（重要）：这是**纯确定性密钥材料计算**——对 NEAR 账户 ID + 派生路径做 sha3-256 tweak，
// 再在曲线点上做加法；不发起任何 RPC、不读链上状态、不持私钥，因此落在 Infra（最底层）。
// 链语义策略（网络枚举、signer 合约、domain_id 语义、账户 ID 合法性）在 `src/chains/near/mpc.ts`，
// 由它复用这里的同一个实现，避免出现第二份派生公式（AGENTS §7）。
//
// 依赖规则：只依赖 ./bytes.ts / ./hash.ts / ./encoding.ts / ./secp256k1.ts / ./ed25519.ts。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 返回结构用 type 别名（不是 interface），以便上层按 Record<string, unknown> 接收时保持既有兼容；
// - 派生公式、hash 选择、epsilon 取法与缓存键拼装一律不动。

import { bytesToHex, hexToBytes } from './bytes.ts';
import { sha256Bytes, sha3_256Bytes, keccak256Bytes } from './hash.ts';
import { base58Encode, base58Decode, eip55ChecksumAddress, encodeBech32m } from './encoding.ts';
import { SECP256K1_N, secpPointAdd, secpPointMultiply } from './secp256k1.ts';
import {
  ED_L,
  ED_BASE_POINT,
  edAdd,
  edDecodePoint,
  edEncodePoint,
  edPointScalarMult,
  bytesToLeBigInt
} from './ed25519.ts';

/** MPC 派生选项（链策略由上层注入，Infra 只当数据用）。 */
interface MpcOptions {
  network?: string;
  signerContract?: string;
  rootPublicKey?: string;
  hashAlg?: string;
  evmPath?: string;
  solPath?: string;
  includeLegacy?: boolean;
  pearlPath?: string;
  btcPath?: string;
}

/** secp256k1 域（domain_id: 0）派生结果。 */
type MpcSecpResult = {
  predecessorId: string;
  path: string;
  domainId: number;
  signerContract: string;
  xBytes: Uint8Array;
  derivedXyBytes: Uint8Array;
  derivedPublicKey: string;
  epsilonHex: string;
};

/** EVM 地址派生结果。 */
type MpcEvmResult = {
  mpcEvmAddress: string;
  predecessorId: string;
  path: string;
  domainId: number;
  signerContract: string;
  derivedPublicKey: string;
  epsilonHex: string;
};

/** Solana 地址派生结果。 */
type MpcSolResult = {
  mpcSolAddress: string;
  predecessorId: string;
  path: string;
  domainId: number;
  signerContract: string;
  derivedPublicKey: string;
  epsilonHex: string;
};

/** 历史 Pearl 地址派生结果（仅展示用）。 */
type MpcPearlResult = {
  mpcPearlAddress: string;
  predecessorId: string;
  path: string;
  domainId: number;
  signerContract: string;
  derivedPublicKey: string;
  epsilonHex: string;
};

/** 历史 BTC 地址派生结果（仅展示用）。 */
type MpcBtcResult = {
  mpcBtcAddress: string;
  predecessorId: string;
  path: string;
  domainId: number;
  signerContract: string;
  derivedPublicKey: string;
  epsilonHex: string;
};

/** 一次性派生的外部链地址聚合。 */
type MpcAllAddresses = {
  nearAccountId: string;
  evmAddress: string;
  solAddress: string;
  details: {
    evm: MpcEvmResult;
    sol: MpcSolResult;
    pearl?: MpcPearlResult;
    btc?: MpcBtcResult;
  };
  pearlAddress?: string;
  btcAddress?: string;
};

// 线上 NEAR 主网 v1.signer.public_key() 根 secp256k1 公钥（domain_id: 0）
export const NEAR_MPC_MAINNET_ROOT_KEY =
  'secp256k1:3tFRbMqmoa6AAALMrEFAYCEoHcqKxeW38YptwowBVBtXK1vo36HDbUWuR6EZmoK4JcH6HDkNMGGqP1ouV7VZUWya';
// 线上 NEAR 测试网 v1.signer-prod.testnet.public_key() 根 secp256k1 公钥（domain_id: 0）
export const NEAR_MPC_TESTNET_ROOT_KEY =
  'secp256k1:4NfTiv3UsGahebgTaHyD9vF8KYKMBnfd6kh94mK6xv8fGBiJB8TBtFMP5WWXz6B89Ac1fbpzPwAvoyQebemHFwx3';
// 线上 NEAR 主网 v1.signer 根 Ed25519 公钥（domain_id: 1）
export const NEAR_MPC_MAINNET_ED25519_ROOT_KEY = 'ed25519:G9hwngxWNKdmqMCmU1Yt6LPhFpayJeKFxyAV1HqMNLtF';

export function parseSecp256k1NearPublicKey(keyStr: string): { x: bigint; y: bigint } {
  const clean = String(keyStr || '')
    .trim()
    .replace(/^secp256k1:/, '');
  const bytes = base58Decode(clean);
  if (bytes.length !== 64) {
    throw new Error(`Expected 64-byte uncompressed NEAR secp256k1 public key, got ${bytes.length}`);
  }
  const hex = bytesToHex(bytes);
  return {
    x: BigInt('0x' + hex.slice(0, 64)),
    y: BigInt('0x' + hex.slice(64, 128))
  };
}

export function deriveNearMpcSecp256k1Point(
  nearAccountId: string,
  path = 'ethereum-1',
  options: MpcOptions = {}
): MpcSecpResult {
  const predecessorId = String(nearAccountId || '')
    .trim()
    .toLowerCase();
  if (!predecessorId) {
    throw new Error('nearAccountId is required for MPC address derivation');
  }
  const cleanPath = String(path || 'ethereum-1');
  const network = options && options.network === 'testnet' ? 'testnet' : 'mainnet';
  const signerContract =
    (options && options.signerContract) ||
    (network === 'testnet' ? 'v1.signer-prod.testnet' : 'v1.signer');
  const rootKeyStr =
    (options && options.rootPublicKey) ||
    (signerContract === 'v1.signer-prod.testnet' || network === 'testnet'
      ? NEAR_MPC_TESTNET_ROOT_KEY
      : NEAR_MPC_MAINNET_ROOT_KEY);
  const hashAlg = (options && options.hashAlg) || 'sha3-256';

  const rootPoint = parseSecp256k1NearPublicKey(rootKeyStr);
  const derivationInput = `near-mpc-recovery v0.1.0 epsilon derivation:${predecessorId},${cleanPath}`;
  const tweakBytes = hashAlg === 'sha256' ? sha256Bytes(derivationInput) : sha3_256Bytes(derivationInput);

  const epsilonHex = bytesToHex(tweakBytes);
  const epsilon = BigInt('0x' + epsilonHex) % SECP256K1_N;
  const derivedPoint = secpPointAdd(rootPoint, secpPointMultiply(epsilon));
  if (!derivedPoint) {
    throw new Error('Derived MPC point at infinity');
  }

  const xHex = derivedPoint.x.toString(16).padStart(64, '0');
  const yHex = derivedPoint.y.toString(16).padStart(64, '0');
  const derivedXyBytes = hexToBytes(xHex + yHex);
  return {
    predecessorId,
    path: cleanPath,
    domainId: 0,
    signerContract,
    xBytes: hexToBytes(xHex),
    derivedXyBytes,
    derivedPublicKey: `secp256k1:${base58Encode(derivedXyBytes)}`,
    epsilonHex
  };
}

/**
 * 派生由 NEAR MPC（v1.signer, domain_id: 0）控制的确定性 EVM 地址。
 */
export function deriveNearMpcEvmAddress(
  nearAccountId: string,
  path = 'ethereum-1',
  options: MpcOptions = {}
): MpcEvmResult {
  const pt = deriveNearMpcSecp256k1Point(nearAccountId, path || 'ethereum-1', options);
  const evmHash = keccak256Bytes(pt.derivedXyBytes);
  const mpcEvmAddress = eip55ChecksumAddress(bytesToHex(evmHash.slice(12)));

  return {
    mpcEvmAddress,
    predecessorId: pt.predecessorId,
    path: pt.path,
    domainId: 0,
    signerContract: pt.signerContract,
    derivedPublicKey: pt.derivedPublicKey,
    epsilonHex: pt.epsilonHex
  };
}

/**
 * 派生由 NEAR MPC（v1.signer, domain_id: 1）控制的确定性 Solana 地址：
 * Ed25519 加法密钥派生，epsilon 取 sha3_256 的小端字节并模 ED_L。
 */
export function deriveNearMpcSolanaAddress(
  nearAccountId: string,
  path = 'solana-1',
  options: MpcOptions = {}
): MpcSolResult {
  const predecessorId = String(nearAccountId || '')
    .trim()
    .toLowerCase();
  if (!predecessorId) {
    throw new Error('nearAccountId is required for MPC Solana address derivation');
  }
  const cleanPath = String(path || 'solana-1');
  const network = options && options.network === 'testnet' ? 'testnet' : 'mainnet';
  const signerContract =
    (options && options.signerContract) ||
    (network === 'testnet' ? 'v1.signer-prod.testnet' : 'v1.signer');
  const rootKeyStr = (options && options.rootPublicKey) || NEAR_MPC_MAINNET_ED25519_ROOT_KEY;
  const cleanRoot = String(rootKeyStr)
    .trim()
    .replace(/^ed25519:/, '');
  const rootBytes = base58Decode(cleanRoot);
  if (rootBytes.length !== 32) {
    throw new Error(`Expected 32-byte Ed25519 root public key, got ${rootBytes.length}`);
  }
  const rootPt = edDecodePoint(rootBytes);
  if (!rootPt) {
    throw new Error('Invalid Ed25519 MPC root public key point');
  }

  const derivationInput = `near-mpc-recovery v0.1.0 epsilon derivation:${predecessorId},${cleanPath}`;
  const tweakBytes = sha3_256Bytes(derivationInput);
  const epsilonHex = bytesToHex(tweakBytes);
  const scalar = bytesToLeBigInt(tweakBytes) % ED_L;
  const derivedPt = edAdd(rootPt, edPointScalarMult(scalar, ED_BASE_POINT));
  const derivedBytes = edEncodePoint(derivedPt);
  const mpcSolAddress = base58Encode(derivedBytes);

  return {
    mpcSolAddress,
    predecessorId,
    path: cleanPath,
    domainId: 1,
    signerContract,
    derivedPublicKey: `ed25519:${mpcSolAddress}`,
    epsilonHex
  };
}

/**
 * @deprecated 仅用于历史 MPC secp256k1 地址展示，切勿用于 Taproot（BIP-340 Schnorr）自托管钱包。
 */
export function deriveNearMpcPearlAddress(
  nearAccountId: string,
  path = 'pearl-1',
  options: MpcOptions = {}
): MpcPearlResult {
  const pt = deriveNearMpcSecp256k1Point(nearAccountId, path || 'pearl-1', options);
  const mpcPearlAddress = encodeBech32m('prl', 1, pt.xBytes);

  return {
    mpcPearlAddress,
    predecessorId: pt.predecessorId,
    path: pt.path,
    domainId: 0,
    signerContract: pt.signerContract,
    derivedPublicKey: pt.derivedPublicKey,
    epsilonHex: pt.epsilonHex
  };
}

/**
 * @deprecated 仅用于历史 MPC secp256k1 地址展示；钱包使用自托管 BIP-86（deriveBitcoinFromSeed）。
 */
export function deriveNearMpcBitcoinAddress(
  nearAccountId: string,
  path = 'bitcoin-1',
  options: MpcOptions = {}
): MpcBtcResult {
  const pt = deriveNearMpcSecp256k1Point(nearAccountId, path || 'bitcoin-1', options);
  const mpcBtcAddress = encodeBech32m('bc', 1, pt.xBytes);

  return {
    mpcBtcAddress,
    predecessorId: pt.predecessorId,
    path: pt.path,
    domainId: 0,
    signerContract: pt.signerContract,
    derivedPublicKey: pt.derivedPublicKey,
    epsilonHex: pt.epsilonHex
  };
}

const _mpcAllCache = new Map<string, MpcAllAddresses>();

/**
 * 一次性派生 NEAR 主账户控制的外部链地址（EVM / Solana）。
 * 历史 Pearl/BTC MPC 派生只在 options.includeLegacy === true 时计算（不进热路径）。
 */
export function deriveNearMpcAllAddresses(nearAccountId: string, options: MpcOptions = {}): MpcAllAddresses {
  const normId = String(nearAccountId || '')
    .trim()
    .toLowerCase();
  const cacheKey = `${normId}|${JSON.stringify(options || {})}`;
  const cached = _mpcAllCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const evm = deriveNearMpcEvmAddress(normId, (options && options.evmPath) || 'ethereum-1', options);
  const sol = deriveNearMpcSolanaAddress(normId, (options && options.solPath) || 'solana-1', options);
  const details: MpcAllAddresses['details'] = { evm, sol };
  const out: MpcAllAddresses = {
    nearAccountId: evm.predecessorId,
    evmAddress: evm.mpcEvmAddress,
    solAddress: sol.mpcSolAddress,
    details
  };
  if (options && options.includeLegacy === true) {
    const pearl = deriveNearMpcPearlAddress(normId, options.pearlPath || 'pearl-1', options);
    const btc = deriveNearMpcBitcoinAddress(normId, options.btcPath || 'bitcoin-1', options);
    out.pearlAddress = pearl.mpcPearlAddress;
    out.btcAddress = btc.mpcBtcAddress;
    out.details.pearl = pearl;
    out.details.btc = btc;
  }
  if (_mpcAllCache.size >= 64) _mpcAllCache.clear();
  _mpcAllCache.set(cacheKey, out);
  return out;
}
