// Infra 层 · 多链密钥派生（助记词 → 各链私钥/地址），单一实现。
// 依赖规则：只依赖本目录的纯密码学模块；不触网、不读链上状态、不写日志、不落盘。
// 说明：这里只做「由种子确定性地算出密钥材料」，链策略（RPC、gas、签名广播）在 src/chains/。

import { keccak256Bytes } from './hash.mjs';
import { bytesToHex, hexToBytes } from './bytes.mjs';
import { base58Encode, eip55ChecksumAddress } from './encoding.mjs';
import { cryptoPbkdf2Sync, cryptoPbkdf2Async, normalizeMnemonicInput } from './bip39.mjs';
import { bip32DeriveMasterKey, bip32DeriveMasterKeyAsync, bip32DerivePath, bip32DerivePathAsync } from './bip32.mjs';
import { secpPointMultiply, privateKeyToTaprootAddress } from './secp256k1.mjs';
import { slip0010Ed25519DeriveFromSeedBytesSync, slip0010Ed25519DeriveFromSeedBytesAsync } from './ed25519.mjs';
import { deriveNearMpcEvmAddress, deriveNearMpcSolanaAddress } from './near-mpc.mjs';

function assertNonEmptyMnemonic(words) {
  const str = normalizeMnemonicInput(words);
  if (!str) throw new Error('Mnemonic phrase cannot be empty');
  return str;
}

// ======================== NEAR（SLIP-0010 ed25519, m/44'/397'/{i}'） ========================

export function deriveNearFromSeed(words, accountIndex = 0) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
  const { key, pubBytes, secret64 } = slip0010Ed25519DeriveFromSeedBytesSync(seedBytes, [44, 397, accountIndex]);
  return {
    nearAddress: bytesToHex(pubBytes),
    nearPublicKey: `ed25519:${base58Encode(pubBytes)}`,
    nearPrivateKey: `ed25519:${base58Encode(secret64)}`,
    nearPrivateSeedHex: bytesToHex(key),
    path: `m/44'/397'/${accountIndex}'`
  };
}

export async function deriveNearFromSeedBytesAsync(seedBytes, accountIndex = 0) {
  const { key, pubBytes, secret64 } = await slip0010Ed25519DeriveFromSeedBytesAsync(seedBytes, [
    44,
    397,
    accountIndex
  ]);
  return {
    nearAddress: bytesToHex(pubBytes),
    nearPublicKey: `ed25519:${base58Encode(pubBytes)}`,
    nearPrivateKey: `ed25519:${base58Encode(secret64)}`,
    nearPrivateSeedHex: bytesToHex(key),
    path: `m/44'/397'/${accountIndex}'`
  };
}

export async function deriveNearFromSeedAsync(words, accountIndex = 0) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  return deriveNearFromSeedBytesAsync(seedBytes, accountIndex);
}

// ======================== Solana（SLIP-0010 ed25519, m/44'/501'/{i}'/0'） ========================

export async function deriveSolanaFromSeedBytesAsync(seedBytes, accountIndex = 0) {
  const { key, pubBytes, secret64 } = await slip0010Ed25519DeriveFromSeedBytesAsync(seedBytes, [
    44,
    501,
    accountIndex,
    0
  ]);
  const solAddress = base58Encode(pubBytes);
  return {
    solAddress,
    solPublicKey: solAddress,
    solPrivateKey: base58Encode(secret64),
    solPrivateSeedHex: bytesToHex(key),
    path: `m/44'/501'/${accountIndex}'/0'`
  };
}

export async function deriveSolanaFromSeedAsync(words, accountIndex = 0) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  return deriveSolanaFromSeedBytesAsync(seedBytes, accountIndex);
}

// ======================== EVM（BIP-32 m/44'/60'/0'/0/0 + keccak + EIP-55） ========================

export async function deriveEvmFromSeedBytesAsync(seedBytes, path = "m/44'/60'/0'/0/0") {
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const child = await bip32DerivePathAsync(master, path);
  const d = BigInt('0x' + bytesToHex(child.privateKey));
  const P = secpPointMultiply(d);
  const xHex = P.x.toString(16).padStart(64, '0');
  const yHex = P.y.toString(16).padStart(64, '0');
  const pubHex = xHex + yHex;
  const hash = keccak256Bytes(hexToBytes(pubHex));
  const addrHex = bytesToHex(hash.slice(12));
  return {
    address: eip55ChecksumAddress(addrHex),
    privateKeyHex: `0x${bytesToHex(child.privateKey)}`,
    pubkeyHex: `0x04${pubHex}`,
    path
  };
}

export async function deriveEvmFromSeedAsync(words, path = "m/44'/60'/0'/0/0") {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  return deriveEvmFromSeedBytesAsync(seedBytes, path);
}

// ======================== Pearl / Bitcoin（BIP-32 + BIP-341/86 Taproot） ========================

export function derivePearlFromSeed(words, path = "m/86'/808276'/0'/0/0", useTapTweak = true) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
  const master = bip32DeriveMasterKey(seedBytes);
  const child = bip32DerivePath(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'prl');
}

export async function derivePearlFromSeedAsync(words, path = "m/86'/808276'/0'/0/0", useTapTweak = true) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const child = await bip32DerivePathAsync(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'prl');
}

export function deriveBitcoinFromSeed(words, path = "m/86'/0'/0'/0/0", useTapTweak = true) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
  const master = bip32DeriveMasterKey(seedBytes);
  const child = bip32DerivePath(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'bc');
}

export async function deriveBitcoinFromSeedAsync(words, path = "m/86'/0'/0'/0/0", useTapTweak = true) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const child = await bip32DerivePathAsync(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'bc');
}

/** 兼容历史钱包：按多个候选路径生成 Pearl 地址，供恢复流程比对（不用于新钱包展示）。 */
export async function deriveCandidatePearlAddressesAsync(words) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const tweakedPaths = [
    "m/86'/808276'/0'/0/0",
    "m/86'/808276'/0'/0/1",
    "m/86'/808276'/0'/0/2",
    "m/86'/808276'/0'/0/3",
    "m/86'/0'/0'/0/0",
    "m/44'/808276'/0'/0/0",
    "m/44'/0'/0'/0/0"
  ];
  const results = [];
  for (const p of tweakedPaths) {
    const child = await bip32DerivePathAsync(master, p);
    results.push(privateKeyToTaprootAddress(child.privateKey, true, p, 'prl'));
  }
  for (const p of ["m/86'/808276'/0'/0/0", "m/86'/0'/0'/0/0"]) {
    const child = await bip32DerivePathAsync(master, p);
    results.push(privateKeyToTaprootAddress(child.privateKey, false, `${p} (untweaked)`, 'prl'));
  }
  return results;
}

/**
 * 一次性派生全部链的密钥材料（NEAR / Pearl / BTC 自托管 + EVM / Solana 由 MPC 控制）。
 * 兼容历史返回结构：扁平字段与分组字段同时存在。
 */
export async function deriveAllChainKeysAsync(words) {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const [near, pearlChild, btcChild] = await Promise.all([
    deriveNearFromSeedBytesAsync(seedBytes, 0),
    bip32DerivePathAsync(master, "m/86'/808276'/0'/0/0"),
    bip32DerivePathAsync(master, "m/86'/0'/0'/0/0")
  ]);
  const pearl = privateKeyToTaprootAddress(pearlChild.privateKey, true, "m/86'/808276'/0'/0/0", 'prl');
  const btc = privateKeyToTaprootAddress(btcChild.privateKey, true, "m/86'/0'/0'/0/0", 'bc');
  const evmMpc = deriveNearMpcEvmAddress(near.nearAddress, 'ethereum-1');
  const solMpc = deriveNearMpcSolanaAddress(near.nearAddress, 'solana-1');
  const mpc = {
    nearAccountId: evmMpc.predecessorId,
    evmAddress: evmMpc.mpcEvmAddress,
    solAddress: solMpc.mpcSolAddress,
    details: { evm: evmMpc, sol: solMpc }
  };

  return {
    near,
    pearl,
    btc,
    mpc,
    nearAddress: near.nearAddress,
    nearPublicKey: near.nearPublicKey,
    nearPrivateKey: near.nearPrivateKey,
    nearPrivateSeedHex: near.nearPrivateSeedHex,
    evmAddress: evmMpc.mpcEvmAddress,
    mpcEvmAddress: evmMpc.mpcEvmAddress,
    solAddress: solMpc.mpcSolAddress,
    mpcSolAddress: solMpc.mpcSolAddress,
    solPublicKey: solMpc.mpcSolAddress,
    pearlAddress: pearl.address,
    pearlPrivateKeyHex: pearl.privateKeyHex,
    pearlTweakedPrivateKeyHex: pearl.tweakedPrivateKeyHex,
    btcAddress: btc.address,
    btcPrivateKeyHex: btc.privateKeyHex,
    btcTweakedPrivateKeyHex: btc.tweakedPrivateKeyHex
  };
}
