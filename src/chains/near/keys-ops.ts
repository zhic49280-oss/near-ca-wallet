// Chains 层 · NEAR 访问密钥衍生操作（助记词校验、公钥冲突比对、PRL/BTC/NEAR 密钥写入与授权绑定）。
// 安全红线：所有私钥、助记词、种子派生及向 wallet 写入密钥字段仅在本模块完成；
// 严禁把私钥或助记词返回给 Domain 或 UI 层，也不得写入日志。

import { NearKeysError, nearKeyBelongsToWallet, viewNearAccessKey } from './keys.ts';
import type { NearRpcPost } from './transfer.ts';

const ED25519_PREFIX = 'ed25519:';
const PRL_DERIVATION_PATH = "m/86'/808276'/0'/0/0";
const BTC_DERIVATION_PATH = "m/86'/0'/0'/0/0";

/** 钱包记录（本模块会写入派生密钥字段，只声明性形状）。 */
type NearWalletMut = Record<string, unknown>;

/** 助记词校验端口结果（只读取 valid / error / words）。 */
interface NearMnemonicCheck {
  valid?: unknown;
  error?: unknown;
  words?: unknown;
}

/** 助记词 → NEAR 密钥派生端口。 */
type NearDeriveNearFromSeed = (phrase: string, index: number) => Promise<Record<string, unknown>>;

/** 助记词 → PRL / BTC 密钥派生端口。 */
type NearDeriveCoinFromSeed = (phrase: string, path: string, includeKey: boolean) => Promise<Record<string, unknown>>;

/** 文案翻译端口。 */
type NearTranslateFn = (zh: string, en: string) => string;

function normalizePhrase(raw: unknown): string {
  return String(raw || '').trim().split(/\s+/).filter(Boolean).join(' ');
}

/**
 * 本地检测新密钥是否与当前钱包正在使用的 NEAR 密钥相同（防止无意义换钥或同钥自删）。
 * 在 Chains 层完成助记词派生后仅返回 `{ sameKey, candidatePublicKey }`，不返回任何私钥。
 */
export async function checkNearRotationSameKey({
  newMnemonic = '',
  newPublicKeyStr = '',
  currentPublicKeys = [],
  currentMnemonic = '',
  deriveNearFromSeed = null
}: {
  newMnemonic?: unknown;
  newPublicKeyStr?: unknown;
  currentPublicKeys?: unknown;
  currentMnemonic?: unknown;
  deriveNearFromSeed?: NearDeriveNearFromSeed | null;
} = {}): Promise<{ sameKey: boolean; candidatePublicKey: string }> {
  const currentPubs = (Array.isArray(currentPublicKeys) ? currentPublicKeys : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  const cleanPhrase = normalizePhrase(newMnemonic);
  let candidatePub = String(newPublicKeyStr || '').trim();

  if (!candidatePub && cleanPhrase && typeof deriveNearFromSeed === 'function') {
    const derived = await deriveNearFromSeed(cleanPhrase, 0);
    candidatePub = String((derived && derived.nearPublicKey) || '').trim();
  }

  const sameByPub = Boolean(candidatePub && currentPubs.length > 0 && nearKeyBelongsToWallet(candidatePub, currentPubs));
  const sameByPhrase = Boolean(!candidatePub && cleanPhrase && currentMnemonic && cleanPhrase === normalizePhrase(currentMnemonic));
  return {
    sameKey: sameByPub || sameByPhrase,
    candidatePublicKey: candidatePub
  };
}

/**
 * 在 Chains 层派生并校验独立 PRL 账户；只把公开地址和闭包应用器返回给上层，
 * 私钥与助记词绝不泄漏到 Domain / UI 状态。
 */
export async function preparePrlMnemonicBinding({
  rawPhrase = '',
  currentAddress = '',
  validateMnemonic = null,
  derivePearlFromSeed = null,
  translate = null
}: {
  rawPhrase?: unknown;
  currentAddress?: unknown;
  validateMnemonic?: ((phrase: string) => NearMnemonicCheck) | null;
  derivePearlFromSeed?: NearDeriveCoinFromSeed | null;
  translate?: NearTranslateFn | null;
} = {}): Promise<{ sameAccount: boolean; address: unknown; applyToWallet: (wallet: NearWalletMut | null | undefined) => { address: unknown } }> {
  const say = (zh: string, en: string): string => (typeof translate === 'function' ? translate(zh, en) : en);
  const check = typeof validateMnemonic === 'function' ? validateMnemonic(String(rawPhrase || '').trim()) : { valid: false };
  if (!check || !check.valid) {
    throw new NearKeysError(
      'PRL_MNEMONIC_INVALID',
      ((check && check.error) as string) || say('请输入有效的 12 或 24 词助记词', 'Enter a valid 12 or 24-word mnemonic')
    );
  }
  const cleanPhrase = (check.words as string[]).join(' ');
  if (typeof derivePearlFromSeed !== 'function') {
    throw new NearKeysError('PRL_DERIVE_UNAVAILABLE', say('PRL 地址派生失败', 'Failed to derive PRL address'));
  }
  const derivedPrl = await derivePearlFromSeed(cleanPhrase, PRL_DERIVATION_PATH, true);
  if (!derivedPrl || !derivedPrl.address) {
    throw new NearKeysError('PRL_DERIVE_FAILED', say('PRL 地址派生失败', 'Failed to derive PRL address'));
  }
  const sameAccount = derivedPrl.address === currentAddress;
  return {
    sameAccount,
    address: derivedPrl.address,
    applyToWallet(wallet: NearWalletMut | null | undefined) {
      if (!wallet || typeof wallet !== 'object') return { address: derivedPrl.address };
      const mainMnemonic = String(wallet.mnemonic || '').trim();
      wallet.prlMnemonic = cleanPhrase === mainMnemonic ? '' : cleanPhrase;
      wallet.address = derivedPrl.address;
      wallet.privateKeyHex = derivedPrl.privateKeyHex;
      wallet.tweakedPrivateKeyHex = derivedPrl.tweakedPrivateKeyHex;
      if (wallet.nativeBalances && typeof wallet.nativeBalances === 'object') {
        (wallet.nativeBalances as Record<string, unknown>).prl = null;
      }
      wallet.balance = null;
      return { address: derivedPrl.address };
    }
  };
}

/** 在 Chains 层用主助记词恢复默认 PRL 派生，返回公开地址。 */
export async function restoreDefaultPrlOnWallet({
  wallet,
  derivePearlFromSeed = null,
  translate = null
}: {
  wallet?: NearWalletMut | null;
  derivePearlFromSeed?: NearDeriveCoinFromSeed | null;
  translate?: NearTranslateFn | null;
} = {}): Promise<{ address: unknown }> {
  const say = (zh: string, en: string): string => (typeof translate === 'function' ? translate(zh, en) : en);
  const mainMnemonic = String((wallet && wallet.mnemonic) || '').trim();
  if (!mainMnemonic) {
    throw new NearKeysError(
      'WALLET_MASTER_MNEMONIC_MISSING',
      say('当前钱包缺少主助记词，无法恢复默认派生', 'Master phrase unavailable to restore default PRL account')
    );
  }
  if (typeof derivePearlFromSeed !== 'function') {
    throw new NearKeysError('PRL_DERIVE_UNAVAILABLE', say('PRL 地址派生失败', 'Failed to derive PRL address'));
  }
  const derivedPrl = await derivePearlFromSeed(mainMnemonic, PRL_DERIVATION_PATH, true);
  if (!derivedPrl || !derivedPrl.address) {
    throw new NearKeysError('PRL_DERIVE_FAILED', say('PRL 地址派生失败', 'Failed to derive PRL address'));
  }
  wallet!.prlMnemonic = '';
  wallet!.address = derivedPrl.address;
  wallet!.privateKeyHex = derivedPrl.privateKeyHex;
  wallet!.tweakedPrivateKeyHex = derivedPrl.tweakedPrivateKeyHex;
  if (wallet!.nativeBalances && typeof wallet!.nativeBalances === 'object') {
    (wallet!.nativeBalances as Record<string, unknown>).prl = null;
  }
  wallet!.balance = null;
  return { address: derivedPrl.address };
}

/**
 * 换钥成功后在 Chains 层统一落盘新派生密钥并按需保留旧链助记词（PRL/BTC/legacyEvm/legacySol）。
 * 不向调用方返回任何私钥或助记词。
 */
export async function applyRotatedNearKeysToWallet({
  wallet,
  newPhrase = '',
  newDerived = {},
  hasCustomPrl = false,
  hasCustomBtc = false,
  prlBal = null,
  btcBal = null,
  hasLocalEvmKey = false,
  hasLocalSolKey = false,
  derivePearlFromSeed = null,
  deriveBitcoinFromSeed = null
}: {
  wallet?: NearWalletMut | null;
  newPhrase?: unknown;
  newDerived?: Record<string, unknown>;
  hasCustomPrl?: boolean;
  hasCustomBtc?: boolean;
  prlBal?: number | null;
  btcBal?: number | null;
  hasLocalEvmKey?: boolean;
  hasLocalSolKey?: boolean;
  derivePearlFromSeed?: NearDeriveCoinFromSeed | null;
  deriveBitcoinFromSeed?: NearDeriveCoinFromSeed | null;
} = {}): Promise<{ minerAddress: string }> {
  if (!wallet || typeof wallet !== 'object') return { minerAddress: '' };
  const oldMnemonic = String(wallet.mnemonic || '').trim();
  const nextPhrase = String((newDerived && newDerived.mnemonic) || newPhrase || '').trim();

  if (oldMnemonic && oldMnemonic !== nextPhrase) {
    if (!wallet.legacyEvmMnemonic && hasLocalEvmKey) wallet.legacyEvmMnemonic = oldMnemonic;
    if (!wallet.legacySolMnemonic && hasLocalSolKey) wallet.legacySolMnemonic = oldMnemonic;
  }

  wallet.mnemonic = nextPhrase;
  wallet.accountType = 'standard';
  wallet.nearPublicKey = newDerived.nearPublicKey;
  wallet.nearPrivateKey = newDerived.nearPrivateKey;
  wallet.nearPrivateSeedHex = newDerived.nearPrivateSeedHex;

  let minerAddress = '';
  if (!hasCustomPrl) {
    if ((prlBal === null || prlBal > 0) && oldMnemonic && oldMnemonic !== wallet.mnemonic) {
      wallet.prlMnemonic = oldMnemonic;
    } else if (typeof derivePearlFromSeed === 'function') {
      const newPrl = await derivePearlFromSeed(wallet.mnemonic as string, PRL_DERIVATION_PATH, true);
      wallet.address = newPrl.address;
      wallet.privateKeyHex = newPrl.privateKeyHex;
      wallet.tweakedPrivateKeyHex = newPrl.tweakedPrivateKeyHex;
      if (wallet.nativeBalances && typeof wallet.nativeBalances === 'object') (wallet.nativeBalances as Record<string, unknown>).prl = null;
      wallet.balance = null;
      minerAddress = newPrl.address as string;
    }
  }

  if (!hasCustomBtc) {
    if ((btcBal === null || btcBal > 0) && oldMnemonic && oldMnemonic !== wallet.mnemonic) {
      wallet.btcMnemonic = oldMnemonic;
    } else if (typeof deriveBitcoinFromSeed === 'function') {
      const newBtc = await deriveBitcoinFromSeed(wallet.mnemonic as string, BTC_DERIVATION_PATH, true);
      wallet.btcAddress = newBtc.address;
      wallet.btcPrivateKeyHex = newBtc.privateKeyHex;
      wallet.btcTweakedPrivateKeyHex = newBtc.tweakedPrivateKeyHex;
      if (wallet.nativeBalances && typeof wallet.nativeBalances === 'object') (wallet.nativeBalances as Record<string, unknown>).btc = null;
    }
  }

  return { minerAddress };
}

/** 仅提取公开布尔标志，供 Domain 评估换钥备份风险（绝不返回任何助记词或私钥）。 */
export function getWalletRotationRiskFlags(wallet: NearWalletMut | null | undefined): { hasMnemonic: boolean; hasCustomPrl: boolean; hasCustomBtc: boolean; hasLocalEvmKey: boolean; hasLocalSolKey: boolean } {
  if (!wallet || typeof wallet !== 'object') {
    return { hasMnemonic: false, hasCustomPrl: false, hasCustomBtc: false, hasLocalEvmKey: false, hasLocalSolKey: false };
  }
  const oldMnemonic = String(wallet.mnemonic || '').trim();
  return {
    hasMnemonic: Boolean(oldMnemonic),
    hasCustomPrl: Boolean(wallet.prlMnemonic && wallet.prlMnemonic !== oldMnemonic),
    hasCustomBtc: Boolean(wallet.btcMnemonic && wallet.btcMnemonic !== oldMnemonic),
    hasLocalEvmKey: Boolean(wallet.evmPrivateKey || wallet.legacyEvmMnemonic),
    hasLocalSolKey: Boolean(wallet.solPrivateSeedHex || wallet.legacySolMnemonic)
  };
}

/** 依次检查一组候选公钥是否已在目标 NEAR 账户上获得访问密钥授权。 */
export async function queryAuthorizedNearKey({ rpcPost, accountId, candidateKeys = [], timeoutMs = 8000 }: { rpcPost?: NearRpcPost; accountId?: unknown; candidateKeys?: unknown[]; timeoutMs?: number } = {}): Promise<{ authorized: boolean; matchedKey: string; permission: unknown }> {
  for (const rawKey of candidateKeys) {
    const pk = String(rawKey || '').trim();
    if (!pk) continue;
    const seen = await viewNearAccessKey({ rpcPost, accountId, publicKeyStr: pk, timeoutMs });
    if (seen && seen.visible) {
      return { authorized: true, matchedKey: pk, permission: seen.permission };
    }
  }
  return { authorized: false, matchedKey: '', permission: null };
}

function parseAuthSecretInChain(raw: unknown, { validateMnemonic, base58Decode, base58Encode }: {
  validateMnemonic?: ((phrase: string) => NearMnemonicCheck) | null;
  base58Decode?: ((text: string) => Uint8Array) | null;
  base58Encode?: ((bytes: Uint8Array) => string) | null;
} = {}): { kind: string; authPub?: string; authPriv?: string; phrase?: string } {
  const text = String(raw || '').trim();
  if (!text) {
    throw new NearKeysError('NEAR_AUTH_SECRET_REQUIRED', 'Missing mnemonic or private key');
  }
  const looksLikeKey = text.startsWith(ED25519_PREFIX) || /^[1-9A-HJ-NP-Za-km-z]{60,95}$/.test(text);
  if (looksLikeKey) {
    const cleanB58 = text.replace(ED25519_PREFIX, '');
    const rawBytes = typeof base58Decode === 'function' ? base58Decode(cleanB58) : null;
    if (!rawBytes || typeof rawBytes.length !== 'number' || rawBytes.length < 64) {
      throw new NearKeysError('NEAR_AUTH_SECRET_INVALID_PRIVATE_KEY', 'Invalid Ed25519 private key');
    }
    const pubB58 = typeof base58Encode === 'function' ? base58Encode(rawBytes.slice(32, 64)) : '';
    return {
      kind: 'privateKey',
      authPub: pubB58 ? `${ED25519_PREFIX}${pubB58}` : '',
      authPriv: `${ED25519_PREFIX}${cleanB58}`
    };
  }
  const check = typeof validateMnemonic === 'function' ? validateMnemonic(text) : { valid: false };
  if (!check || !check.valid) {
    throw new NearKeysError(
      'NEAR_AUTH_SECRET_INVALID_MNEMONIC',
      ((check && check.error) as string) || 'Invalid original mnemonic or private key'
    );
  }
  return { kind: 'mnemonic', phrase: (check.words as string[]).join(' ') };
}

/**
 * 使用外部 .near 原助记词或私钥在链上为当前钱包公钥追加访问密钥。
 * 临时私钥只驻留在本函数内，绝不暴露给 Domain 或 UI。
 */
export async function authorizeNearDomainWithSecret({
  authSecret = '',
  domain = '',
  targetPublicKeyStr = '',
  domainNearBal = null,
  validateMnemonic = null,
  base58Decode = null,
  base58Encode = null,
  deriveNearFromSeed = null,
  addNearAccessKey = null,
  translate = null
}: {
  authSecret?: unknown;
  domain?: string;
  targetPublicKeyStr?: string;
  domainNearBal?: number | null;
  validateMnemonic?: ((phrase: string) => NearMnemonicCheck) | null;
  base58Decode?: ((text: string) => Uint8Array) | null;
  base58Encode?: ((bytes: Uint8Array) => string) | null;
  deriveNearFromSeed?: NearDeriveNearFromSeed | null;
  addNearAccessKey?: ((params: { wallet: Record<string, unknown>; newPublicKeyStr: string }) => Promise<unknown>) | null;
  translate?: NearTranslateFn | null;
} = {}): Promise<{ ok: boolean; authorizedBy: unknown }> {
  const say = (zh: string, en: string): string => (typeof translate === 'function' ? translate(zh, en) : en);
  let parsed;
  try {
    parsed = parseAuthSecretInChain(authSecret, { validateMnemonic, base58Decode, base58Encode });
  } catch (err) {
    if (err && (err as { code?: unknown }).code === 'NEAR_AUTH_SECRET_INVALID_PRIVATE_KEY') {
      throw new NearKeysError((err as { code?: unknown }).code as string, say('Ed25519 私钥格式无效', 'Invalid Ed25519 private key'));
    }
    throw new NearKeysError(((err && (err as { code?: string }).code) || 'NEAR_AUTH_SECRET_INVALID_MNEMONIC') as string, ((err && (err as { message?: string }).message) || say('原助记词或私钥格式无效', 'Invalid original mnemonic or private key')) as string);
  }
  let authPub = parsed.authPub || '';
  let authPriv = parsed.authPriv || '';
  if (parsed.kind === 'mnemonic') {
    if (typeof deriveNearFromSeed !== 'function') {
      throw new NearKeysError('NEAR_DERIVE_UNAVAILABLE', 'NEAR key derivation unavailable');
    }
    const derived = await deriveNearFromSeed(parsed.phrase as string, 0);
    authPub = derived.nearPublicKey as string;
    authPriv = derived.nearPrivateKey as string;
  }
  if (typeof addNearAccessKey !== 'function') {
    throw new NearKeysError('NEAR_ADD_KEY_UNAVAILABLE', 'addNearAccessKey capability missing');
  }
  await addNearAccessKey({
    wallet: {
      accountType: 'standard',
      nearNamedAccount: domain,
      nearAddress: domain,
      nearPublicKey: authPub,
      nearPrivateKey: authPriv,
      nearBalance: domainNearBal !== null ? domainNearBal : 0
    },
    newPublicKeyStr: targetPublicKeyStr
  });
  return { ok: true, authorizedBy: authPub };
}
