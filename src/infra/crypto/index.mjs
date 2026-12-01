// Infra 层 · 密码学统一出口。
//
// 这是迁移前 `src/parts/crypto-engine/`（5 片 / 2,340 行 / 零依赖）的唯一替代实现：
// - 旧全局 `NearCACrypto` 现在只是 `NearCAInfra.crypto` 的引用（见 src/parts/crypto-engine/000-core-hash-bip39.part.js）；
// - `crypto` 对象的键集合与迁移前逐字一致（60 个，见 test/unit/crypto-vectors.spec.mjs），不得增删；
// - 依赖规则：本目录只依赖自身，不 import UI / Domain / Chains，不触网、不读链上状态。
//
// 目录职责：
//   bytes.mjs     字节 / hex / base64 / 随机源 / Borsh 原语
//   hash.mjs      SHA-256 / SHA-512 / Keccak-256 / SHA3-256 / HMAC-SHA512 / tagged hash
//   bip39.mjs     BIP-39 词库、助记词生成与校验、PBKDF2 种子
//   encoding.mjs  Base58 / Base58Check / Bech32(m) / EIP-55 / 各链地址格式
//   secp256k1.mjs secp256k1 点运算、BIP-340 Schnorr、BIP-341/86 Taproot 地址
//   bip32.mjs     BIP-32 主密钥与路径派生
//   ed25519.mjs   Ed25519 签名/验签、SLIP-0010（ed25519 全硬化）
//   near-mpc.mjs  NEAR v1.signer MPC 加法密钥派生（纯密钥材料，无 RPC；链策略见 src/chains/near/mpc.mjs）
//   derive.mjs    助记词 → 各链私钥/地址的确定性派生

import { concatUint8Arrays, bytesToHex, hexToBytes, bytesToBase64, base64ToBytes } from './bytes.mjs';
import { encodeBorshString, encodeU32LE, encodeU64LE, encodeU128LE } from './bytes.mjs';
import { sha256Bytes, sha256BytesAsync, sha512Bytes, sha512BytesAsync, keccak256Bytes, sha3_256Bytes } from './hash.mjs';
import { cryptoHmacSha512Sync, cryptoHmacSha512Async, taggedHash } from './hash.mjs';
import { getBip39Wordlist, getBip39WordSet, generateMnemonic, validateMnemonic } from './bip39.mjs';
import { cryptoPbkdf2Sync, cryptoPbkdf2Async, clearPbkdf2Cache } from './bip39.mjs';
import { base58Encode, base58Decode, base58CheckDecode, encodeBech32m, decodeBech32, decodeBech32m } from './encoding.mjs';
import { validatePearlAddress, eip55ChecksumAddress, validateChainAddress, detectAddressNetwork } from './encoding.mjs';
import { secpPointAdd, secpPointMultiply, signSchnorrBip340, verifySchnorrBip340 } from './secp256k1.mjs';
import { ed25519PublicKeyFromSeedAsync, ed25519SignAsync, ed25519VerifyAsync } from './ed25519.mjs';
import { deriveNearFromSeed, deriveNearFromSeedAsync, deriveSolanaFromSeedAsync, deriveEvmFromSeedAsync } from './derive.mjs';
import { derivePearlFromSeed, derivePearlFromSeedAsync, deriveBitcoinFromSeed, deriveBitcoinFromSeedAsync } from './derive.mjs';
import { deriveCandidatePearlAddressesAsync, deriveAllChainKeysAsync } from './derive.mjs';
import { NEAR_MPC_MAINNET_ROOT_KEY, NEAR_MPC_TESTNET_ROOT_KEY, NEAR_MPC_MAINNET_ED25519_ROOT_KEY } from './near-mpc.mjs';
import { deriveNearMpcEvmAddress, deriveNearMpcSolanaAddress, deriveNearMpcPearlAddress } from './near-mpc.mjs';
import { deriveNearMpcBitcoinAddress, deriveNearMpcAllAddresses } from './near-mpc.mjs';
import { signNep413IntentMessageAsync } from './nep413.mjs';

export * from './bytes.mjs';
export * from './hash.mjs';
export * from './bip39.mjs';
export * from './encoding.mjs';
export * from './secp256k1.mjs';
export * from './bip32.mjs';
export * from './ed25519.mjs';
export * from './near-mpc.mjs';
export * from './derive.mjs';
export * from './nep413.mjs';
export { clearPbkdf2Cache };

/**
 * 旧全局 `NearCACrypto` 的等价表面：60 个键，名字与签名与迁移前完全一致。
 * 不要冻结：旧分片历史上会尝试挂 `clearPbkdf2Cache` 等属性（保持可写以免抛错）。
 */
export const crypto = {
  // 1. BIP-39 助记词与种子
  getBip39Wordlist,
  getBip39WordSet,
  generateMnemonic,
  validateMnemonic,
  cryptoPbkdf2Async,
  cryptoPbkdf2Sync,
  cryptoHmacSha512Async,
  cryptoHmacSha512Sync,

  // 2. 编码与哈希原语
  sha256Bytes,
  sha256BytesAsync,
  sha512Bytes,
  sha512BytesAsync,
  keccak256Bytes,
  sha3_256Bytes,
  base58Encode,
  base58Decode,
  base58CheckDecode,
  encodeBech32m,
  decodeBech32,
  decodeBech32m,
  validatePearlAddress,
  eip55ChecksumAddress,
  validateChainAddress,
  detectAddressNetwork,
  bytesToHex,
  hexToBytes,
  bytesToBase64,
  base64ToBytes,

  // 3. 多链密钥派生
  deriveNearFromSeedAsync,
  deriveNearFromSeed,
  deriveSolanaFromSeedAsync,
  deriveEvmFromSeedAsync,
  derivePearlFromSeedAsync,
  derivePearlFromSeed,
  deriveBitcoinFromSeedAsync,
  deriveBitcoinFromSeed,
  deriveCandidatePearlAddressesAsync,
  deriveAllChainKeysAsync,
  taggedHash,
  signSchnorrBip340,
  verifySchnorrBip340,

  // 4. Ed25519 / Borsh / NEP-413
  ed25519PublicKeyFromSeedAsync,
  ed25519SignAsync,
  ed25519VerifyAsync,
  encodeBorshString,
  encodeU32LE,
  encodeU64LE,
  encodeU128LE,
  concatUint8Arrays,
  signNep413IntentMessageAsync,

  // 5. NEAR Chain Signatures（v1.signer MPC）
  NEAR_MPC_MAINNET_ROOT_KEY,
  NEAR_MPC_TESTNET_ROOT_KEY,
  NEAR_MPC_MAINNET_ED25519_ROOT_KEY,
  secpPointAdd,
  secpPointMultiply,
  deriveNearMpcEvmAddress,
  deriveNearMpcSolanaAddress,
  deriveNearMpcPearlAddress,
  deriveNearMpcBitcoinAddress,
  deriveNearMpcAllAddresses
};
