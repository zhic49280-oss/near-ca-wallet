import { getCryptoEngine } from './state-core-topics.mjs';
import {
  NATIVE_BALANCE_KEYS,
  createEmptyNativeBalances,
  normalizeErc20Map,
  syncWalletCompatBalances
} from './state-core-balances.mjs';

export function normalizeWalletRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const acctType = String(raw.accountType || 'standard').trim();
  if (acctType !== 'standard') {
    if (!String(raw.mnemonic || '').trim() && (!String(raw.nearPrivateKey || '').trim() || !String(raw.nearPublicKey || '').trim())) {
      return null;
    }
  }

  const nativeBalances = createEmptyNativeBalances();
  const rawNb = raw.nativeBalances && typeof raw.nativeBalances === 'object' ? raw.nativeBalances : {};
  const rawMb = raw.multiBalances && typeof raw.multiBalances === 'object' ? raw.multiBalances : {};

  for (const k of NATIVE_BALANCE_KEYS) {
    let val = rawNb[k];
    if (val === undefined) {
      if (k === 'near') val = raw.nearBalance;
      else if (k === 'prl') val = raw.balance;
      else if (k === 'bsc') val = rawMb.bnb !== undefined ? rawMb.bnb : rawMb.bsc;
      else val = rawMb[k];
    }
    nativeBalances[k] = (val !== null && val !== undefined && Number.isFinite(Number(val)))
      ? Number(val)
      : null;
  }

  const cryptoEngine = getCryptoEngine();
  const mnemonicClean = String(raw.mnemonic || '').trim();
  const nearNamedAccount = String(raw.nearNamedAccount || '').trim().toLowerCase();
  let healedNearAddr = String(raw.nearAddress || '').trim().toLowerCase();
  let healedNearPub = String(raw.nearPublicKey || '').trim();
  let healedNearPriv = String(raw.nearPrivateKey || '').trim();
  let healedNearSeedHex = String(raw.nearPrivateSeedHex || '').trim();
  let didSelfHeal = false;

  const needsNear = Boolean(mnemonicClean) && (!healedNearAddr || !healedNearPub || !healedNearPriv || !healedNearSeedHex);
  if (needsNear && cryptoEngine && typeof cryptoEngine.deriveNearFromSeed === 'function') {
    try {
      const nearDerived = cryptoEngine.deriveNearFromSeed(mnemonicClean, 0);
      if (nearDerived && nearDerived.nearAddress) {
        healedNearAddr = healedNearAddr || String(nearDerived.nearAddress).trim().toLowerCase();
        healedNearPub = healedNearPub || String(nearDerived.nearPublicKey || '').trim();
        healedNearPriv = healedNearPriv || String(nearDerived.nearPrivateKey || '').trim();
        healedNearSeedHex = healedNearSeedHex || String(nearDerived.nearPrivateSeedHex || '').trim();
        didSelfHeal = true;
      }
    } catch (_) {}
  }

  const activeNearId = nearNamedAccount || healedNearAddr;

  let mpcEvmAddress = String(raw.mpcEvmAddress || '').trim();
  let evmAddress = String(raw.evmAddress || '').trim();
  const evmPrivateKey = String(raw.evmPrivateKey || '').trim();
  let solAddress = String(raw.solAddress || '').trim();
  let solPublicKey = String(raw.solPublicKey || '').trim();
  const solPrivateSeedHex = String(raw.solPrivateSeedHex || '').trim();
  let pearlAddress = String(raw.address || raw.pearlAddress || '').trim();
  let privateKeyHex = String(raw.privateKeyHex || '').trim();
  let tweakedPrivateKeyHex = String(raw.tweakedPrivateKeyHex || '').trim();
  let btcAddress = String(raw.btcAddress || '').trim();
  let btcPrivateKeyHex = String(raw.btcPrivateKeyHex || '').trim();
  let btcTweakedPrivateKeyHex = String(raw.btcTweakedPrivateKeyHex || '').trim();

  let mpcDerivedForNearId = String(raw._mpcDerivedForNearId || '').trim().toLowerCase();

  const prlMnemonic = String(raw.prlMnemonic || '').trim();
  const btcMnemonic = String(raw.btcMnemonic || '').trim();
  const effectivePrlMnemonic = prlMnemonic || mnemonicClean;
  const effectiveBtcMnemonic = btcMnemonic || mnemonicClean;
  const needsPearl = Boolean(effectivePrlMnemonic) && (!pearlAddress || !privateKeyHex || !tweakedPrivateKeyHex);
  if (needsPearl && cryptoEngine && typeof cryptoEngine.derivePearlFromSeed === 'function') {
    try {
      const pearlDerived = cryptoEngine.derivePearlFromSeed(effectivePrlMnemonic, "m/86'/808276'/0'/0/0", true);
      if (pearlDerived && pearlDerived.address) {
        pearlAddress = pearlDerived.address;
        privateKeyHex = pearlDerived.privateKeyHex || privateKeyHex;
        tweakedPrivateKeyHex = pearlDerived.tweakedPrivateKeyHex || tweakedPrivateKeyHex;
        didSelfHeal = true;
      }
    } catch (_) {}
  }

  const needsBtc = Boolean(effectiveBtcMnemonic) && (!btcAddress || !btcPrivateKeyHex || !btcTweakedPrivateKeyHex);
  if (needsBtc && cryptoEngine && typeof cryptoEngine.deriveBitcoinFromSeed === 'function') {
    try {
      const btcDerived = cryptoEngine.deriveBitcoinFromSeed(effectiveBtcMnemonic, "m/86'/0'/0'/0/0", true);
      if (btcDerived && btcDerived.address) {
        btcAddress = btcDerived.address;
        btcPrivateKeyHex = btcDerived.privateKeyHex || btcPrivateKeyHex;
        btcTweakedPrivateKeyHex = btcDerived.tweakedPrivateKeyHex || btcTweakedPrivateKeyHex;
        didSelfHeal = true;
      }
    } catch (_) {}
  }

  const hasCachedMpc = Boolean(
    mpcDerivedForNearId &&
    mpcDerivedForNearId === activeNearId &&
    mpcEvmAddress &&
    evmAddress &&
    solAddress &&
    solPublicKey
  );
  if (activeNearId && !hasCachedMpc && cryptoEngine) {
    if (typeof cryptoEngine.deriveNearMpcEvmAddress === 'function' && typeof cryptoEngine.deriveNearMpcSolanaAddress === 'function') {
      try {
        const evmMpc = cryptoEngine.deriveNearMpcEvmAddress(activeNearId, 'ethereum-1');
        const solMpc = cryptoEngine.deriveNearMpcSolanaAddress(activeNearId, 'solana-1');
        mpcEvmAddress = evmMpc.mpcEvmAddress;
        if (!evmPrivateKey) evmAddress = evmMpc.mpcEvmAddress;
        else evmAddress = evmAddress || evmMpc.mpcEvmAddress;
        if (!solPrivateSeedHex) {
          solAddress = solMpc.mpcSolAddress;
          solPublicKey = solMpc.mpcSolAddress;
        } else {
          solAddress = solAddress || solMpc.mpcSolAddress;
          solPublicKey = solPublicKey || solAddress;
        }
        mpcDerivedForNearId = activeNearId;
        didSelfHeal = true;
      } catch (_) {}
    } else if (typeof cryptoEngine.deriveNearMpcAllAddresses === 'function') {
      try {
        const mpcAll = cryptoEngine.deriveNearMpcAllAddresses(activeNearId);
        mpcEvmAddress = mpcAll.evmAddress;
        if (!evmPrivateKey) evmAddress = mpcAll.evmAddress;
        else evmAddress = evmAddress || mpcAll.evmAddress;
        if (!solPrivateSeedHex) {
          solAddress = mpcAll.solAddress;
          solPublicKey = mpcAll.solAddress;
        } else {
          solAddress = solAddress || mpcAll.solAddress;
          solPublicKey = solPublicKey || solAddress;
        }
        mpcDerivedForNearId = activeNearId;
        didSelfHeal = true;
      } catch (_) {}
    }
  }
  if (!solPublicKey && solAddress) solPublicKey = solAddress;

  const wallet = {
    id: String(raw.id || `w_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
    accountType: acctType,
    name: String(raw.name || 'NEAR Account'),
    mnemonic: mnemonicClean,
    prlMnemonic,
    btcMnemonic,
    biometricEnabled: raw.biometricEnabled !== undefined ? Boolean(raw.biometricEnabled) : true,
    biometricLocked: Boolean(raw.biometricLocked),
    webauthnCredentialId: String(raw.webauthnCredentialId || '').trim(),
    nearNamedAccount,
    nearAddress: healedNearAddr,
    nearPublicKey: healedNearPub,
    nearPrivateKey: healedNearPriv,
    nearPrivateSeedHex: healedNearSeedHex,
    _nearAccountChecked: Boolean(raw._nearAccountChecked || nearNamedAccount),
    mpcEvmAddress,
    evmAddress,
    evmPrivateKey,
    solAddress,
    solPublicKey,
    solPrivateSeedHex,
    address: pearlAddress,
    privateKeyHex,
    tweakedPrivateKeyHex,
    btcAddress,
    btcPrivateKeyHex,
    btcTweakedPrivateKeyHex,
    _mpcDerivedForNearId: mpcDerivedForNearId,
    qtcDepositAddress: String(raw.qtcDepositAddress || '').trim(),
    qtcDepositAddressAt: Number(raw.qtcDepositAddressAt || 0) || 0,
    nearNep141Balances: (raw.nearNep141Balances && typeof raw.nearNep141Balances === 'object') ? { ...raw.nearNep141Balances } : {},
    intentsBalances: (raw.intentsBalances && typeof raw.intentsBalances === 'object') ? { ...raw.intentsBalances } : {},
    nativeBalances,
    splBalances: (raw.splBalances && typeof raw.splBalances === 'object') ? { ...raw.splBalances } : {},
    solAtaMints: (raw.solAtaMints && typeof raw.solAtaMints === 'object') ? { ...raw.solAtaMints } : null,
    erc20Balances: normalizeErc20Map(raw.erc20Balances),
    nearStakingPositions: Array.isArray(raw.nearStakingPositions) ? raw.nearStakingPositions.slice() : [],
    solStakingPositions: Array.isArray(raw.solStakingPositions) ? raw.solStakingPositions.slice() : [],
    evmStakingPositions: Array.isArray(raw.evmStakingPositions) ? raw.evmStakingPositions.slice() : [],
    activityHistory: Array.isArray(raw.activityHistory) ? raw.activityHistory.slice(0, 100) : [],
    legacyEvmMnemonic: String(raw.legacyEvmMnemonic || '').trim(),
    legacySolMnemonic: String(raw.legacySolMnemonic || '').trim()
  };
  if (didSelfHeal) wallet._needsSelfHealSave = true;

  return syncWalletCompatBalances(wallet);
}

export function recomputeWalletMpcAddresses(wallet) {
  if (!wallet || typeof wallet !== 'object') return wallet;
  const cryptoEngine = getCryptoEngine();
  const mnemonicClean = String(wallet.mnemonic || '').trim();
  const needsNear = Boolean(mnemonicClean) && (!wallet.nearAddress || !wallet.nearPublicKey || !wallet.nearPrivateKey || !wallet.nearPrivateSeedHex);
  if (needsNear && cryptoEngine && typeof cryptoEngine.deriveNearFromSeed === 'function') {
    try {
      const nearDerived = cryptoEngine.deriveNearFromSeed(mnemonicClean, 0);
      if (nearDerived && nearDerived.nearAddress) {
        wallet.nearAddress = wallet.nearAddress || String(nearDerived.nearAddress).trim().toLowerCase();
        wallet.nearPublicKey = wallet.nearPublicKey || nearDerived.nearPublicKey;
        wallet.nearPrivateKey = wallet.nearPrivateKey || nearDerived.nearPrivateKey;
        wallet.nearPrivateSeedHex = wallet.nearPrivateSeedHex || nearDerived.nearPrivateSeedHex;
      }
    } catch (_) {}
  }
  const effectivePrlMnemonic = String(wallet.prlMnemonic || wallet.mnemonic || '').trim();
  const needsPearl = Boolean(effectivePrlMnemonic) && (!wallet.address || !wallet.privateKeyHex || !wallet.tweakedPrivateKeyHex);
  if (needsPearl && cryptoEngine && typeof cryptoEngine.derivePearlFromSeed === 'function') {
    try {
      const pearlDerived = cryptoEngine.derivePearlFromSeed(effectivePrlMnemonic, "m/86'/808276'/0'/0/0", true);
      if (pearlDerived && pearlDerived.address) {
        wallet.address = pearlDerived.address;
        wallet.privateKeyHex = pearlDerived.privateKeyHex || wallet.privateKeyHex;
        wallet.tweakedPrivateKeyHex = pearlDerived.tweakedPrivateKeyHex || wallet.tweakedPrivateKeyHex;
      }
    } catch (_) {}
  }
  const effectiveBtcMnemonic = String(wallet.btcMnemonic || wallet.mnemonic || '').trim();
  const needsBtc = Boolean(effectiveBtcMnemonic) && (!wallet.btcAddress || !wallet.btcPrivateKeyHex || !wallet.btcTweakedPrivateKeyHex);
  if (needsBtc && cryptoEngine && typeof cryptoEngine.deriveBitcoinFromSeed === 'function') {
    try {
      const btcDerived = cryptoEngine.deriveBitcoinFromSeed(effectiveBtcMnemonic, "m/86'/0'/0'/0/0", true);
      if (btcDerived && btcDerived.address) {
        wallet.btcAddress = btcDerived.address;
        wallet.btcPrivateKeyHex = btcDerived.privateKeyHex || wallet.btcPrivateKeyHex;
        wallet.btcTweakedPrivateKeyHex = btcDerived.tweakedPrivateKeyHex || wallet.btcTweakedPrivateKeyHex;
      }
    } catch (_) {}
  }
  const activeNearId = String(wallet.nearNamedAccount || wallet.nearAddress || '').trim().toLowerCase();
  if (!activeNearId) return wallet;
  const hasCachedMpc = Boolean(
    wallet._mpcDerivedForNearId === activeNearId &&
    wallet.mpcEvmAddress &&
    wallet.evmAddress &&
    wallet.solAddress &&
    wallet.solPublicKey
  );
  if (!hasCachedMpc && cryptoEngine) {
    if (typeof cryptoEngine.deriveNearMpcEvmAddress === 'function' && typeof cryptoEngine.deriveNearMpcSolanaAddress === 'function') {
      try {
        const evmMpc = cryptoEngine.deriveNearMpcEvmAddress(activeNearId, 'ethereum-1');
        const solMpc = cryptoEngine.deriveNearMpcSolanaAddress(activeNearId, 'solana-1');
        wallet.mpcEvmAddress = evmMpc.mpcEvmAddress;
        if (!wallet.evmPrivateKey) wallet.evmAddress = evmMpc.mpcEvmAddress;
        else wallet.evmAddress = wallet.evmAddress || evmMpc.mpcEvmAddress;
        if (!wallet.solPrivateSeedHex) {
          wallet.solAddress = solMpc.mpcSolAddress;
          wallet.solPublicKey = solMpc.mpcSolAddress;
        } else {
          wallet.solAddress = wallet.solAddress || solMpc.mpcSolAddress;
          wallet.solPublicKey = wallet.solPublicKey || wallet.solAddress;
        }
        wallet._mpcDerivedForNearId = activeNearId;
      } catch (_) {}
    } else if (typeof cryptoEngine.deriveNearMpcAllAddresses === 'function') {
      try {
        const mpcAll = cryptoEngine.deriveNearMpcAllAddresses(activeNearId);
        wallet.mpcEvmAddress = mpcAll.evmAddress;
        if (!wallet.evmPrivateKey) wallet.evmAddress = mpcAll.evmAddress;
        else wallet.evmAddress = wallet.evmAddress || mpcAll.evmAddress;
        if (!wallet.solPrivateSeedHex) {
          wallet.solAddress = mpcAll.solAddress;
          wallet.solPublicKey = mpcAll.solAddress;
        } else {
          wallet.solAddress = wallet.solAddress || mpcAll.solAddress;
          wallet.solPublicKey = wallet.solPublicKey || wallet.solAddress;
        }
        wallet._mpcDerivedForNearId = activeNearId;
      } catch (_) {}
    }
  }
  return wallet;
}
