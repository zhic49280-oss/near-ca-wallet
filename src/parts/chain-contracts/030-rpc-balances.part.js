  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    return getChainsShared().fetchJsonWithTimeout({
      url,
      options,
      timeoutMs,
      infra: getInfra(),
      translate: t
    });
  }

  let _fastNearFtFetcher = null;
  async function fetchFastNearAccountFt(acct, timeoutMs = 4000) {
    if (!_fastNearFtFetcher) {
      _fastNearFtFetcher = getChainsShared().createFastNearFtFetcher({
        getInfra,
        fetchJson: fetchJsonWithTimeout
      });
    }
    return _fastNearFtFetcher(acct, timeoutMs);
  }

  async function runWithConcurrency(items, limit, worker) {
    return getChainsShared().runWithConcurrency(items, limit, worker, getInfra());
  }

  async function discoverNearAccountsByPublicKeyAsync(publicKeyStr) {
    return getChainsShared().discoverNearAccountsByPublicKey({
      publicKeyStr,
      fetchJson: fetchJsonWithTimeout
    });
  }

  async function fetchNearAccountStakingPositionsAsync(nearAccountId) {
    return getChainsShared().fetchNearAccountStakingPositions({
      nearAccountId,
      fetchJson: fetchJsonWithTimeout,
      viewNear: viewNearContractCall,
      runWithConcurrency,
      fromBaseUnits,
      findStakingPool,
      stakingPools: STAKING_POOLS,
      translate: t
    });
  }

  async function fetchSolanaAccountStakingPositionsAsync(solAddress) {
    const chains = getSolanaChains();
    if (!chains) return [];
    return chains.fetchSolanaAccountStakingPositions({
      solAddress,
      chains,
      base58Decode,
      base64ToBytes,
      runRpc: callSolanaRpc
    });
  }

  async function ensureWalletSigningKeysAsync(wallet) {
    return getChainsShared().ensureWalletSigningKeys({
      wallet,
      cryptoEngine: getCryptoEngine(),
      translate: t
    });
  }

  let _amountsBridge = null;
  let _amountsWarned = false;
  function getAmountsBridge() {
    if (_amountsBridge) return _amountsBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.amounts) || null;
    const mod = bridge || safeRequire('./domain/amounts/balance-guard.mjs');
    if (!mod) {
      if (!_amountsWarned) {
        _amountsWarned = true;
        console.warn('[legacy] amounts balance-guard bridge unavailable; balance pre-checks are fail-closed');
      }
      return null;
    }
    _amountsBridge = mod;
    return mod;
  }

  function resolveWalletChainBalance(wallet, chain) {
    const mod = getAmountsBridge();
    if (!mod) return null;
    return mod.resolveWalletChainBalance(wallet, chain, { aliases: GAS_CHAIN_ALIASES });
  }

  function validateSufficientChainBalance(opts = {}) {
    const mod = getAmountsBridge();
    if (!mod) {
      const err = new Error(t('余额校验模块不可用，请更新应用后重试', 'Balance guard unavailable; please update the app'));
      err.code = 'BALANCE_GUARD_UNAVAILABLE';
      throw err;
    }
    return mod.validateSufficientChainBalance(opts, {
      aliases: GAS_CHAIN_ALIASES,
      gasReserve: getNativeGasReserve,
      translate: t,
      lang: getConfiguredLang()
    });
  }
