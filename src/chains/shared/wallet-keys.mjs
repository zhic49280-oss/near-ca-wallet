// Chains 层 · 钱包派生密钥自愈与 MPC EVM 地址派生（私钥/助记词派生只允许留在 Chains）。
// 依赖规则：不 import UI / Domain / 旧全局；cryptoEngine 与语言函数由调用方注入。

export const MPC_EVM_DERIVE_METHODS = Object.freeze([
  'deriveNearMpcEvmAddress',
  'deriveMpcEvmAddressAsync',
  'deriveMpcAddressAsync',
  'deriveChainSignatureEvmAddressAsync'
]);

export function requireMpcEvmDeriveFn(cryptoEngine, translate) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  for (const name of MPC_EVM_DERIVE_METHODS) {
    const fn = cryptoEngine && cryptoEngine[name];
    if (typeof fn === 'function') return fn;
  }
  const err = new Error(t('MPC 地址派生模块不可用，请更新应用后重试', 'MPC address derivation module unavailable; please update the app'));
  err.code = 'MPC_DERIVE_UNAVAILABLE';
  throw err;
}

export async function deriveMpcEvmAddress({ nearAccountId, path = 'ethereum-1', cryptoEngine, translate } = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  const acct = String(nearAccountId || '').trim();
  if (!acct) return '';
  const derive = requireMpcEvmDeriveFn(cryptoEngine, t);
  const res = await derive(acct, path || 'ethereum-1');
  const addr = typeof res === 'string' ? res : (res && (res.mpcEvmAddress || res.address || res.evmAddress));
  if (!addr) {
    const err = new Error(t('MPC 地址派生模块不可用，请更新应用后重试', 'MPC address derivation module unavailable; please update the app'));
    err.code = 'MPC_DERIVE_UNAVAILABLE';
    throw err;
  }
  return addr;
}

export async function ensureWalletSigningKeys({ wallet, cryptoEngine, translate } = {}) {
  if (!wallet) return wallet;
  const t = typeof translate === 'function' ? translate : (zh) => zh;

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
