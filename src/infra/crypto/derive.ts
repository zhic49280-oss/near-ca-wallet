// Infra 层 · 多链密钥派生（助记词 → 各链私钥/地址），单一实现。
// 依赖规则：只依赖本目录的纯密码学模块；不触网、不读链上状态、不写日志、不落盘。
// 说明：这里只做「由种子确定性地算出密钥材料」，链策略（RPC、gas、签名广播）在 src/chains/。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 助记词入参是 MnemonicInput；种子 / 派生出的密钥材料一律 Uint8Array + hex 字符串别名。
// - 返回结构保持扁平字段与分组字段并存（历史兼容），字段名与键顺序不变。
// - 跨 .mjs 的密码学实现（bip32 / secp256k1 / ed25519 / near-mpc）返回形状在此显式声明，
//   只在边界用 `as unknown as` 收窄，函数体不做任何数值 / 字节处理改动。

import { keccak256Bytes } from './hash.ts';
import { bytesToHex, hexToBytes } from './bytes.mjs';
import { base58Encode, eip55ChecksumAddress } from './encoding.ts';
import { cryptoPbkdf2Sync, cryptoPbkdf2Async, normalizeMnemonicInput } from './bip39.ts';
import type { MnemonicInput } from './bip39.ts';
import { bip32DeriveMasterKey, bip32DeriveMasterKeyAsync, bip32DerivePath, bip32DerivePathAsync } from './bip32.mjs';
import { secpPointMultiply, privateKeyToTaprootAddress } from './secp256k1.mjs';
import { slip0010Ed25519DeriveFromSeedBytesSync, slip0010Ed25519DeriveFromSeedBytesAsync } from './ed25519.mjs';
import { deriveNearMpcEvmAddress, deriveNearMpcSolanaAddress } from './near-mpc.mjs';

/** NEAR 派生结果（ed25519，SLIP-0010）。 */
export interface NearDerivedKeys {
  nearAddress: string;
  nearPublicKey: string;
  nearPrivateKey: string;
  nearPrivateSeedHex: string;
  path: string;
}

/** Solana 派生结果（ed25519，SLIP-0010）。 */
export interface SolanaDerivedKeys {
  solAddress: string;
  solPublicKey: string;
  solPrivateKey: string;
  solPrivateSeedHex: string;
  path: string;
}

/** EVM 派生结果（BIP-32 + secp256k1 + EIP-55）。 */
export interface EvmDerivedKeys {
  address: string;
  privateKeyHex: string;
  pubkeyHex: string;
  path: string;
}

/** BIP-86/341 Taproot 密钥材料；tweakedPrivateKeyHex 只在 useTapTweak=true 时存在。 */
export interface TaprootKeys {
  address: string;
  privateKeyHex: string;
  pubkeyHex: string;
  path: string;
}
export interface TaprootKeysTweaked extends TaprootKeys {
  tweakedPrivateKeyHex: string;
}
export type TaprootAddress = TaprootKeys & { tweakedPrivateKeyHex?: string };

/** secp256k1 仿射点（secpPointMultiply 的返回值；运行期非空由既有调用前提保证）。 */
interface SecpPoint {
  x: bigint;
  y: bigint;
}

/** NEAR MPC（v1.signer）secp256k1 域派生结果。 */
export interface MpcEvmAddress {
  mpcEvmAddress: string;
  predecessorId: string;
  path: string;
  domainId: number;
  signerContract: string;
  derivedPublicKey: string;
  epsilonHex: string;
}

/** NEAR MPC（v1.signer）ed25519 域派生结果。 */
export interface MpcSolanaAddress {
  mpcSolAddress: string;
  predecessorId: string;
  path: string;
  domainId: number;
  signerContract: string;
  derivedPublicKey: string;
  epsilonHex: string;
}

/** MPC 分组字段（兼容历史返回结构）。 */
export interface MpcDerivedSummary {
  nearAccountId: string;
  evmAddress: string;
  solAddress: string;
  details: { evm: MpcEvmAddress; sol: MpcSolanaAddress };
}

/** deriveAllChainKeysAsync 的返回结构：分组字段 + 历史扁平字段同时存在。 */
export interface AllChainKeys {
  near: NearDerivedKeys;
  pearl: TaprootAddress;
  btc: TaprootAddress;
  mpc: MpcDerivedSummary;
  nearAddress: string;
  nearPublicKey: string;
  nearPrivateKey: string;
  nearPrivateSeedHex: string;
  evmAddress: string;
  mpcEvmAddress: string;
  solAddress: string;
  mpcSolAddress: string;
  solPublicKey: string;
  pearlAddress: string;
  pearlPrivateKeyHex: string;
  pearlTweakedPrivateKeyHex: string;
  btcAddress: string;
  btcPrivateKeyHex: string;
  btcTweakedPrivateKeyHex: string;
}

function assertNonEmptyMnemonic(words: MnemonicInput): string {
  const str = normalizeMnemonicInput(words);
  if (!str) throw new Error('Mnemonic phrase cannot be empty');
  return str;
}

// ======================== NEAR（SLIP-0010 ed25519, m/44'/397'/{i}'） ========================

export function deriveNearFromSeed(words: MnemonicInput, accountIndex = 0): NearDerivedKeys {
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

export async function deriveNearFromSeedBytesAsync(
  seedBytes: Uint8Array,
  accountIndex = 0
): Promise<NearDerivedKeys> {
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

export async function deriveNearFromSeedAsync(words: MnemonicInput, accountIndex = 0): Promise<NearDerivedKeys> {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  return deriveNearFromSeedBytesAsync(seedBytes, accountIndex);
}

// ======================== Solana（SLIP-0010 ed25519, m/44'/501'/{i}'/0'） ========================

export async function deriveSolanaFromSeedBytesAsync(
  seedBytes: Uint8Array,
  accountIndex = 0
): Promise<SolanaDerivedKeys> {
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

export async function deriveSolanaFromSeedAsync(words: MnemonicInput, accountIndex = 0): Promise<SolanaDerivedKeys> {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  return deriveSolanaFromSeedBytesAsync(seedBytes, accountIndex);
}

// ======================== EVM（BIP-32 m/44'/60'/0'/0/0 + keccak + EIP-55） ========================

export async function deriveEvmFromSeedBytesAsync(
  seedBytes: Uint8Array,
  path = "m/44'/60'/0'/0/0"
): Promise<EvmDerivedKeys> {
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const child = await bip32DerivePathAsync(master, path);
  const d = BigInt('0x' + bytesToHex(child.privateKey));
  const P = secpPointMultiply(d) as unknown as SecpPoint;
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

export async function deriveEvmFromSeedAsync(
  words: MnemonicInput,
  path = "m/44'/60'/0'/0/0"
): Promise<EvmDerivedKeys> {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  return deriveEvmFromSeedBytesAsync(seedBytes, path);
}

// ======================== Pearl / Bitcoin（BIP-32 + BIP-341/86 Taproot） ========================

export function derivePearlFromSeed(
  words: MnemonicInput,
  path = "m/86'/808276'/0'/0/0",
  useTapTweak = true
): TaprootAddress {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
  const master = bip32DeriveMasterKey(seedBytes);
  const child = bip32DerivePath(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'prl') as unknown as TaprootAddress;
}

export async function derivePearlFromSeedAsync(
  words: MnemonicInput,
  path = "m/86'/808276'/0'/0/0",
  useTapTweak = true
): Promise<TaprootAddress> {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const child = await bip32DerivePathAsync(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'prl') as unknown as TaprootAddress;
}

export function deriveBitcoinFromSeed(
  words: MnemonicInput,
  path = "m/86'/0'/0'/0/0",
  useTapTweak = true
): TaprootAddress {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
  const master = bip32DeriveMasterKey(seedBytes);
  const child = bip32DerivePath(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'bc') as unknown as TaprootAddress;
}

export async function deriveBitcoinFromSeedAsync(
  words: MnemonicInput,
  path = "m/86'/0'/0'/0/0",
  useTapTweak = true
): Promise<TaprootAddress> {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const child = await bip32DerivePathAsync(master, path);
  return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, 'bc') as unknown as TaprootAddress;
}

/** 兼容历史钱包：按多个候选路径生成 Pearl 地址，供恢复流程比对（不用于新钱包展示）。 */
export async function deriveCandidatePearlAddressesAsync(words: MnemonicInput): Promise<TaprootAddress[]> {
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
  const results: TaprootAddress[] = [];
  for (const p of tweakedPaths) {
    const child = await bip32DerivePathAsync(master, p);
    results.push(privateKeyToTaprootAddress(child.privateKey, true, p, 'prl') as unknown as TaprootAddress);
  }
  for (const p of ["m/86'/808276'/0'/0/0", "m/86'/0'/0'/0/0"]) {
    const child = await bip32DerivePathAsync(master, p);
    results.push(
      privateKeyToTaprootAddress(child.privateKey, false, `${p} (untweaked)`, 'prl') as unknown as TaprootAddress
    );
  }
  return results;
}

/**
 * 一次性派生全部链的密钥材料（NEAR / Pearl / BTC 自托管 + EVM / Solana 由 MPC 控制）。
 * 兼容历史返回结构：扁平字段与分组字段同时存在。
 */
export async function deriveAllChainKeysAsync(words: MnemonicInput): Promise<AllChainKeys> {
  const mnemonicStr = assertNonEmptyMnemonic(words);
  const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
  const master = await bip32DeriveMasterKeyAsync(seedBytes);
  const [near, pearlChild, btcChild] = await Promise.all([
    deriveNearFromSeedBytesAsync(seedBytes, 0),
    bip32DerivePathAsync(master, "m/86'/808276'/0'/0/0"),
    bip32DerivePathAsync(master, "m/86'/0'/0'/0/0")
  ]);
  const pearl = privateKeyToTaprootAddress(
    pearlChild.privateKey,
    true,
    "m/86'/808276'/0'/0/0",
    'prl'
  ) as unknown as TaprootKeysTweaked;
  const btc = privateKeyToTaprootAddress(
    btcChild.privateKey,
    true,
    "m/86'/0'/0'/0/0",
    'bc'
  ) as unknown as TaprootKeysTweaked;
  const evmMpc = deriveNearMpcEvmAddress(near.nearAddress, 'ethereum-1') as unknown as MpcEvmAddress;
  const solMpc = deriveNearMpcSolanaAddress(near.nearAddress, 'solana-1') as unknown as MpcSolanaAddress;
  const mpc: MpcDerivedSummary = {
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
