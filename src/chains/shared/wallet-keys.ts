// Chains 层 · 钱包派生密钥自愈与 MPC EVM 地址派生（私钥/助记词派生只允许留在 Chains）。
// 依赖规则：不 import UI / Domain / 旧全局；cryptoEngine 与语言函数由调用方注入。

export const MPC_EVM_DERIVE_METHODS: ReadonlyArray<string> = Object.freeze([
  'deriveNearMpcEvmAddress',
  'deriveMpcEvmAddressAsync',
  'deriveMpcAddressAsync',
  'deriveChainSignatureEvmAddressAsync'
]);

/** 注入的双语翻译函数。 */
export type WalletKeysTranslate = (zh: string, en?: string) => string;

/** MPC 派生结果（不同引擎返回不同字段，统一在这里读）。 */
export interface MpcDerivedAddressLike {
  mpcEvmAddress?: string;
  address?: string;
  evmAddress?: string;
}

/** MPC 全地址派生结果。 */
export interface MpcAllAddressesLike {
  evmAddress?: string;
  solAddress?: string;
  [field: string]: unknown;
}

/** 注入的加密引擎（只声明本模块调用的方法；其余成员保持未知）。 */
export interface WalletCryptoEngineLike {
  deriveNearFromSeedAsync?: (mnemonic: string, index: number) => Promise<{
    nearAddress?: string;
    nearPrivateSeedHex?: string;
    nearPublicKey?: string;
    nearPrivateKey?: string;
  } | null | undefined>;
  derivePearlFromSeedAsync?: (seed: string, path: string, tweak: boolean) => Promise<{
    address?: string;
    privateKeyHex?: string;
    tweakedPrivateKeyHex?: string;
  } | null | undefined>;
  deriveBitcoinFromSeedAsync?: (seed: string, path: string, tweak: boolean) => Promise<{
    address?: string;
    privateKeyHex?: string;
    tweakedPrivateKeyHex?: string;
  } | null | undefined>;
  deriveEvmFromSeedAsync?: (mnemonic: string) => Promise<{ privateKeyHex?: string; address?: string } | null | undefined>;
  deriveSolanaFromSeedAsync?: (mnemonic: string, index: number) => Promise<{
    solPrivateSeedHex?: string;
    solAddress?: string;
    solPublicKey?: string;
  } | null | undefined>;
  deriveNearMpcAllAddresses?: (nearAccountId: string) => MpcAllAddressesLike;
  [method: string]: unknown;
}

/** 钱包对象（自愈会补齐这些字段；其余字段保持未知）。 */
export interface WalletKeysWallet {
  mnemonic?: string;
  nearAddress?: string;
  nearPrivateKey?: string;
  nearPublicKey?: string;
  nearPrivateSeedHex?: string;
  nearNamedAccount?: string;
  prlMnemonic?: string;
  address?: string;
  privateKeyHex?: string;
  tweakedPrivateKeyHex?: string;
  btcMnemonic?: string;
  btcAddress?: string;
  btcPrivateKeyHex?: string;
  btcTweakedPrivateKeyHex?: string;
  legacyEvmMnemonic?: string;
  evmPrivateKey?: string;
  evmAddress?: string;
  legacySolMnemonic?: string;
  solPrivateSeedHex?: string;
  solAddress?: string;
  solPublicKey?: string;
  mpcEvmAddress?: string;
  _mpcDerivedForNearId?: string;
  [field: string]: unknown;
}

/** MPC EVM 地址派生函数签名。 */
export type MpcEvmDeriveFn = (nearAccountId: string, path: string) => Promise<unknown>;

/** 带 code 的确定性错误。 */
function codedError(message: string, code: string): Error & { code?: string } {
  const err: Error & { code?: string } = new Error(message);
  err.code = code;
  return err;
}

export function requireMpcEvmDeriveFn(cryptoEngine: WalletCryptoEngineLike | null | undefined, translate?: unknown): MpcEvmDeriveFn {
  const t: WalletKeysTranslate = typeof translate === 'function' ? (translate as WalletKeysTranslate) : (zh: string) => zh;
  for (const name of MPC_EVM_DERIVE_METHODS) {
    const fn = cryptoEngine && cryptoEngine[name];
    if (typeof fn === 'function') return fn as MpcEvmDeriveFn;
  }
  throw codedError(t('MPC 地址派生模块不可用，请更新应用后重试', 'MPC address derivation module unavailable; please update the app'), 'MPC_DERIVE_UNAVAILABLE');
}

export async function deriveMpcEvmAddress({
  nearAccountId,
  path = 'ethereum-1',
  cryptoEngine,
  translate
}: {
  nearAccountId?: string | null;
  path?: string;
  cryptoEngine?: WalletCryptoEngineLike | null;
  translate?: unknown;
} = {}): Promise<string> {
  const t: WalletKeysTranslate = typeof translate === 'function' ? (translate as WalletKeysTranslate) : (zh: string) => zh;
  const acct = String(nearAccountId || '').trim();
  if (!acct) return '';
  const derive = requireMpcEvmDeriveFn(cryptoEngine, t);
  const res = await derive(acct, path || 'ethereum-1');
  const addr = typeof res === 'string'
    ? res
    : ((res as MpcDerivedAddressLike | null) && ((res as MpcDerivedAddressLike).mpcEvmAddress || (res as MpcDerivedAddressLike).address || (res as MpcDerivedAddressLike).evmAddress));
  if (!addr) {
    throw codedError(t('MPC 地址派生模块不可用，请更新应用后重试', 'MPC address derivation module unavailable; please update the app'), 'MPC_DERIVE_UNAVAILABLE');
  }
  return addr;
}

export async function ensureWalletSigningKeys({
  wallet,
  cryptoEngine,
  translate
}: {
  wallet?: WalletKeysWallet | null;
  cryptoEngine?: WalletCryptoEngineLike | null;
  translate?: unknown;
} = {}): Promise<WalletKeysWallet | null | undefined> {
  if (!wallet) return wallet;
  const t: WalletKeysTranslate = typeof translate === 'function' ? (translate as WalletKeysTranslate) : (zh: string) => zh;

  if (wallet.mnemonic) {
    const needsNear = !wallet.nearAddress || !wallet.nearPrivateKey || !wallet.nearPublicKey || !wallet.nearPrivateSeedHex;
    if (needsNear) {
      if (!cryptoEngine || typeof cryptoEngine.deriveNearFromSeedAsync !== 'function') {
        throw new Error(t('钱包加密引擎不可用', 'Wallet signing engine unavailable'));
      }
      const near = await cryptoEngine.deriveNearFromSeedAsync(wallet.mnemonic, 0);
      if (near && near.nearAddress) {
        wallet.nearAddress = wallet.nearAddress || near.nearAddress;
        wallet.nearPrivateSeedHex = wallet.nearPrivateSeedHex || near.nearPrivateSeedHex;
        wallet.nearPublicKey = wallet.nearPublicKey || near.nearPublicKey;
        wallet.nearPrivateKey = wallet.nearPrivateKey || near.nearPrivateKey;
      }
    }
  }

  const prlSeed = String(wallet.prlMnemonic || wallet.mnemonic || '').trim();
  if (prlSeed) {
    const needsPearl = !wallet.address || !wallet.privateKeyHex || !wallet.tweakedPrivateKeyHex;
    if (needsPearl && cryptoEngine && typeof cryptoEngine.derivePearlFromSeedAsync === 'function') {
      const pearl = await cryptoEngine.derivePearlFromSeedAsync(prlSeed, "m/86'/808276'/0'/0/0", true);
      if (pearl && pearl.address) {
        wallet.address = pearl.address;
        wallet.privateKeyHex = pearl.privateKeyHex || wallet.privateKeyHex;
        wallet.tweakedPrivateKeyHex = pearl.tweakedPrivateKeyHex || wallet.tweakedPrivateKeyHex;
      }
    }
  }

  const btcSeed = String(wallet.btcMnemonic || wallet.mnemonic || '').trim();
  if (btcSeed) {
    const needsBtc = !wallet.btcAddress || !wallet.btcPrivateKeyHex || !wallet.btcTweakedPrivateKeyHex;
    if (needsBtc && cryptoEngine && typeof cryptoEngine.deriveBitcoinFromSeedAsync === 'function') {
      const btc = await cryptoEngine.deriveBitcoinFromSeedAsync(btcSeed, "m/86'/0'/0'/0/0", true);
      if (btc && btc.address) {
        wallet.btcAddress = btc.address;
        wallet.btcPrivateKeyHex = btc.privateKeyHex || wallet.btcPrivateKeyHex;
        wallet.btcTweakedPrivateKeyHex = btc.tweakedPrivateKeyHex || wallet.btcTweakedPrivateKeyHex;
      }
    }
  }

  if (wallet.legacyEvmMnemonic && !wallet.evmPrivateKey && cryptoEngine && typeof cryptoEngine.deriveEvmFromSeedAsync === 'function') {
    try {
      const evm = await cryptoEngine.deriveEvmFromSeedAsync(wallet.legacyEvmMnemonic);
      if (evm && evm.privateKeyHex) {
        wallet.evmPrivateKey = evm.privateKeyHex;
        if (evm.address) wallet.evmAddress = evm.address;
      }
    } catch (_) {}
  }

  if (wallet.legacySolMnemonic && !wallet.solPrivateSeedHex && cryptoEngine && typeof cryptoEngine.deriveSolanaFromSeedAsync === 'function') {
    try {
      const sol = await cryptoEngine.deriveSolanaFromSeedAsync(wallet.legacySolMnemonic, 0);
      if (sol && sol.solPrivateSeedHex) {
        wallet.solPrivateSeedHex = sol.solPrivateSeedHex;
        if (sol.solAddress) {
          wallet.solAddress = sol.solAddress;
          wallet.solPublicKey = sol.solPublicKey || sol.solAddress;
        }
      }
    } catch (_) {}
  }

  const nearId = wallet.nearNamedAccount || wallet.nearAddress;
  if (nearId) {
    const hasCachedMpc = Boolean(
      wallet._mpcDerivedForNearId === nearId &&
      wallet.mpcEvmAddress &&
      wallet.evmAddress &&
      wallet.solAddress &&
      wallet.solPublicKey
    );
    if (!hasCachedMpc) {
      if (cryptoEngine && typeof cryptoEngine.deriveNearMpcAllAddresses === 'function') {
        const mpc = cryptoEngine.deriveNearMpcAllAddresses(nearId);
        wallet.mpcEvmAddress = mpc.evmAddress;
        if (!wallet.evmPrivateKey) wallet.evmAddress = mpc.evmAddress;
        else wallet.evmAddress = wallet.evmAddress || mpc.evmAddress;
        if (!wallet.solPrivateSeedHex) {
          wallet.solAddress = mpc.solAddress;
          wallet.solPublicKey = mpc.solAddress;
        } else {
          wallet.solAddress = wallet.solAddress || mpc.solAddress;
          wallet.solPublicKey = wallet.solPublicKey || wallet.solAddress;
        }
        wallet._mpcDerivedForNearId = nearId;
      } else if (!wallet.mpcEvmAddress) {
        const mpcEvm = await deriveMpcEvmAddress({ nearAccountId: nearId, path: 'ethereum-1', cryptoEngine, translate: t });
        wallet.mpcEvmAddress = mpcEvm;
        if (!wallet.evmPrivateKey) wallet.evmAddress = wallet.evmAddress || mpcEvm;
        wallet._mpcDerivedForNearId = nearId;
      }
    }
  }

  return wallet;
}
