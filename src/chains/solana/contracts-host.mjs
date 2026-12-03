// Chains 层 · 旧分片 src/parts/chain-contracts/040 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as solanaChainsModule from './index.mjs';

export function createSolanaContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { getInfra, getChainsShared, SOLANA_RPC_ENDPOINTS, _solRpcCooldownUntil, withQuoteCacheAndDedup, SOLSCAN_TX, JUPITER_API_URL, JUPITER_API_FALLBACK_URLS, RAYDIUM_API_URL, SPL_TOKEN_PROGRAM_ID, SPL_TOKEN_2022_PROGRAM_ID, WSOL_MINT, DEFAULT_SOL_FEE_RECIPIENT, DEFAULT_TIMEOUT_MS, _solFeeAtaCache, getCryptoEngine, getTokenRegistry, t, toUserFriendlyError, fromBaseUnits, sha256BytesAsync, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt;
    // ==================== Solana RPC & Contract Execution（薄 delegate） ====================
    let _solanaChainsBridge = solanaChainsModule;
    let _solanaChainsWarned = false;
    function getSolanaChains() {
      const port = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('solanaChains') : null;
      if (port) return port;
      if (_solanaChainsBridge) return _solanaChainsBridge;
      const mod = solanaChainsModule;
      if (!mod) {
        if (!_solanaChainsWarned) {
          _solanaChainsWarned = true;
          console.warn('[chains] Solana Chains module unavailable (src/chains/solana/index.mjs); Solana calls will fail explicitly');
        }
        return null;
      }
      _solanaChainsBridge = mod;
      return mod;
    }
    function requireSolanaChains(feature) {
      const chains = getSolanaChains();
      if (chains) return chains;
      const err = new Error(t('Solana 链模块不可用，请更新应用后重试', 'Solana chain module unavailable; please update the app'));
      err.code = 'SOLANA_CHAINS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    let _solanaRpcCaller = null;
    function getSolanaRpcCaller() {
      if (_solanaRpcCaller) return _solanaRpcCaller;
      const shared = getChainsShared();
      if (shared && typeof shared.appendLocalSolanaProxyEndpoint === 'function') {
        shared.appendLocalSolanaProxyEndpoint(SOLANA_RPC_ENDPOINTS);
      }
      const chains = requireSolanaChains('callSolanaRpc');
      _solanaRpcCaller = chains.createSolanaRpcCaller({
        endpoints: SOLANA_RPC_ENDPOINTS,
        send: fetchJsonWithTimeout,
        cooldownStore: _solRpcCooldownUntil
      });
      return _solanaRpcCaller;
    }

    async function callSolanaRpc(method, params, timeoutMs = DEFAULT_TIMEOUT_MS) {
      return getSolanaRpcCaller().call(method, params, timeoutMs);
    }

    async function waitForSolanaTxConfirmation(txSig, timeoutMs = 45000) {
      if (!txSig) return null;
      const chains = requireSolanaChains('waitForSolanaTxConfirmation');
      try {
        const verdict = await chains.awaitSolanaSignatureStatus({
          runRpc: callSolanaRpc,
          signature: txSig,
          timeoutMs,
          interpret: chains.interpretSignatureStatuses
        });
        return verdict ? verdict.status : null;
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    function raceWithGraceWindow(promises, isValidFn, graceMs, maxWaitMs, abortCtrl) {
      return getInfra().raceWithGraceWindow(promises, isValidFn, graceMs, maxWaitMs, abortCtrl);
    }

    async function fetchSolanaNativeAndSplBalances(solAddress, mintAddresses = []) {
      const addr = String(solAddress || '').trim();
      if (!addr) return null;
      const chains = getSolanaChains();
      if (!chains) return null;
      try {
        const [balanceRes, splRes, token2022Res] = await Promise.all([
          callSolanaRpc('getBalance', [addr], 5000),
          callSolanaRpc('getTokenAccountsByOwner', [addr, { programId: SPL_TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed' }], 5000).catch(() => null),
          callSolanaRpc('getTokenAccountsByOwner', [addr, { programId: SPL_TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed' }], 5000).catch(() => null)
        ]);
        return chains.shapeSolanaNativeAndSplBalances({
          solAddress: addr,
          balanceRes,
          splRes,
          token2022Res,
          mintAddresses,
          toUiAmount: (raw, decimals) => Number(fromBaseUnits(raw, decimals))
        });
      } catch (_) {
        return null;
      }
    }

    async function resolveSolanaFeeAta(outputMint, owner = DEFAULT_SOL_FEE_RECIPIENT) {
      return requireSolanaChains('resolveSolanaFeeAta').resolveSolanaFeeAta({
        runRpc: callSolanaRpc,
        owner,
        mint: outputMint,
        cache: _solFeeAtaCache
      });
    }

    async function quoteSolanaJupiterSwap(params = {}) {
      const chains = requireSolanaChains('quoteSolanaJupiterSwap');
      return chains.quoteSolanaJupiterSwapFlow({
        ...params,
        chains,
        withQuoteCacheAndDedup,
        jupiterBases: JUPITER_API_FALLBACK_URLS,
        raydiumApi: RAYDIUM_API_URL,
        fetchJson: fetchJsonWithTimeout,
        translate: t
      });
    }

    async function resolveSolanaSignerCapability(solSeedHex, mpcWallet = null, mpcPath = 'solana-1') {
      const chains = requireSolanaChains('resolveSolanaSignerCapability');
      try {
        return await chains.resolveSolanaSignerCapability({
          seedHex: solSeedHex || null,
          mpcAddress: (mpcWallet && mpcWallet.solAddress) || '',
          mpcWallet,
          cryptoEngine: getCryptoEngine(),
          requestMpcSignature: (req) => rt.api.requestNearMpcChainSignature(req),
          path: mpcPath || 'solana-1',
          resolveAddress: (wallet) => ensureWalletSigningKeysAsync(wallet)
        });
      } catch (err) {
        if (err && err.code === 'SOLANA_SIGNER_ADDRESS_INVALID') {
          throw new Error(t('缺少 Solana 钱包地址', 'Missing Solana wallet address'));
        }
        throw err;
      }
    }

    function mapSolanaSignError(err) {
      const chains = getSolanaChains();
      return chains && typeof chains.mapSolanaSignError === 'function' ? chains.mapSolanaSignError(err, t) : err;
    }

    async function signSolanaBase64Tx(base64Tx, solSeedHex, mpcWallet = null, mpcPath = 'solana-1') {
      const chains = requireSolanaChains('signSolanaBase64Tx');
      const signer = await resolveSolanaSignerCapability(solSeedHex, mpcWallet, mpcPath);
      try {
        return await chains.signSolanaTransactionBase64({ base64Tx, signer });
      } catch (err) {
        throw mapSolanaSignError(err);
      }
    }

    async function broadcastAndConfirmSolanaTx(signedBase64) {
      const chains = requireSolanaChains('broadcastAndConfirmSolanaTx');
      try {
        return await chains.broadcastAndConfirmSolanaTransaction({
          runRpc: callSolanaRpc,
          signedBase64,
          explorerBase: SOLSCAN_TX
        });
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    async function signAndBroadcastSolanaBase64Tx(base64Tx, solSeedHex, mpcWallet = null, mpcPath = 'solana-1') {
      const { signedBase64 } = await signSolanaBase64Tx(base64Tx, solSeedHex, mpcWallet, mpcPath);
      return broadcastAndConfirmSolanaTx(signedBase64);
    }

    async function findSolanaPdaAsync(seeds, programIdBytes) {
      const chains = requireSolanaChains('findSolanaPdaAsync');
      try {
        return await chains.findProgramDerivedAddress({ seeds, programId: programIdBytes, sha256: (bytes) => sha256BytesAsync(bytes) });
      } catch (err) {
        if (err && err.code === 'SOLANA_PDA_NOT_FOUND') throw new Error(t('无法派生 Solana PDA', 'Unable to find Solana PDA'));
        throw err;
      }
    }

    async function buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions }) {
      const chains = requireSolanaChains('buildAndBroadcastSolanaInstructionsAsync');
      const signer = await resolveSolanaSignerCapability(wallet.solPrivateSeedHex || null, wallet, 'solana-1');
      try {
        return await chains.sendSolanaTransaction({
          instructions,
          feePayer: wallet.solAddress,
          signer,
          runRpc: callSolanaRpc,
          explorerBase: SOLSCAN_TX
        });
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    function resolveSolanaTokenDecimals(mint, fallback = 6) {
      return requireSolanaChains('resolveSolanaTokenDecimals').resolveSolanaTokenDecimals({
        mint,
        registry: getTokenRegistry(),
        wsolMint: WSOL_MINT,
        fallback
      });
    }

    function solCommonDeps() {
      return {
        chains: getSolanaChains(),
        ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
        validateBalance: validateSufficientChainBalance,
        resolveSolBalance: (w) => resolveWalletChainBalance(w, 'sol'),
        translate: t
      };
    }

    async function executeSolanaJupiterSwap(params = {}) {
      const chains = requireSolanaChains('executeSolanaJupiterSwap');
      return chains.executeSolanaJupiterSwapFlow({
        ...params,
        ...solCommonDeps(),
        wsolMint: WSOL_MINT,
        jupiterApi: JUPITER_API_URL,
        raydiumApi: RAYDIUM_API_URL,
        fromBaseUnits,
        resolveTokenDecimals: resolveSolanaTokenDecimals,
        resolveFeeAta: resolveSolanaFeeAta,
        requoteWithoutFee: (q) => rt.api.quoteSolanaJupiterSwap(q),
        fetchJson: fetchJsonWithTimeout,
        runRpc: callSolanaRpc,
        signAndBroadcastBase64Tx: signAndBroadcastSolanaBase64Tx,
        toFriendlyError: toUserFriendlyError
      });
    }

    function mapSolanaChainsError(err) {
      const chains = getSolanaChains();
      return chains && typeof chains.mapSolanaChainsError === 'function' ? chains.mapSolanaChainsError(err, t) : err;
    }

    function getSolanaSendDomain(methodName) {
      const sendPort = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('send') : null;
      if (sendPort && typeof sendPort[methodName] === 'function') return sendPort;
      const uiPort = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('ui') : null;
      return uiPort && typeof uiPort[methodName] === 'function' ? uiPort : null;
    }

    async function executeSolanaNativeTransfer({ wallet, toAddress, amountSol, gasBuffer = null } = {}) {
      const framework = getSolanaSendDomain('executeSolanaNativeTransferOnChain');
      if (!framework || typeof framework.executeSolanaNativeTransferOnChain !== 'function') {
        throw new Error(t('Solana 转账执行模块不可用', 'Solana transfer module unavailable'));
      }
      try {
        return await framework.executeSolanaNativeTransferOnChain({
          wallet, toAddress, amountSol, gasBuffer,
          runRpc: callSolanaRpc,
          cryptoEngine: getCryptoEngine(),
          requestMpcSignature: (req) => rt.api.requestNearMpcChainSignature(req),
          validateBalance: validateSufficientChainBalance,
          ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
          explorerBase: SOLSCAN_TX
        });
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    async function executeSolanaSplTransfer({ wallet, mintAddress, toAddress, amount, decimals = null, programId = null, tokenBalance = null } = {}) {
      const framework = getSolanaSendDomain('executeSolanaSplTransferOnChain');
      if (!framework || typeof framework.executeSolanaSplTransferOnChain !== 'function') {
        throw new Error(t('Solana 转账执行模块不可用', 'Solana transfer module unavailable'));
      }
      try {
        return await framework.executeSolanaSplTransferOnChain({
          wallet, mintAddress, toAddress, amount, decimals, programId, tokenBalance,
          runRpc: callSolanaRpc,
          cryptoEngine: getCryptoEngine(),
          requestMpcSignature: (req) => rt.api.requestNearMpcChainSignature(req),
          validateBalance: validateSufficientChainBalance,
          ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
          resolveSolBalance: (w) => resolveWalletChainBalance(w, 'sol'),
          fallbackDecimals: (mint) => resolveSolanaTokenDecimals(mint, 6),
          explorerBase: SOLSCAN_TX
        });
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    function buildSolanaCloseOrBurnInstructions(args = {}) {
      try {
        return requireSolanaChains('buildSolanaCloseOrBurnInstructions').buildCloseOrBurnInstructions(args);
      } catch (err) {
        if (err && err.code === 'SOLANA_CHAINS_UNAVAILABLE') throw err;
        if (err && err.code === 'SOLANA_OWNER_REQUIRED') throw new Error(t('缺少 Solana 地址', 'Missing Solana address'));
        throw err;
      }
    }

    async function scanSolanaReclaimableAccounts(solAddress, options = {}) {
      const chains = requireSolanaChains('scanSolanaReclaimableAccounts');
      return chains.scanSolanaReclaimableAccountsFlow({
        solAddress, options, chains, runRpc: callSolanaRpc, fromBaseUnits, translate: t
      });
    }

    async function executeSolanaRentReclaim({ wallet, accounts = [] } = {}) {
      const chains = requireSolanaChains('executeSolanaRentReclaim');
      return chains.executeSolanaRentReclaimFlow({
        wallet, accounts, ...solCommonDeps(),
        buildAndBroadcastInstructions: buildAndBroadcastSolanaInstructionsAsync
      });
    }

    function buildSolanaStakeDeactivateInstruction(args = {}) {
      return requireSolanaChains('buildSolanaStakeDeactivateInstruction').buildStakeDeactivateInstruction(args);
    }

    function buildSolanaStakeWithdrawInstruction(args = {}) {
      return requireSolanaChains('buildSolanaStakeWithdrawInstruction').buildStakeWithdrawInstruction(args);
    }

    async function deactivateSolanaStakeAccount({ wallet, stakeAccount } = {}) {
      const chains = requireSolanaChains('deactivateSolanaStakeAccount');
      return chains.deactivateSolanaStakeAccountFlow({
        wallet, stakeAccount, ...solCommonDeps(),
        buildAndBroadcastInstructions: buildAndBroadcastSolanaInstructionsAsync,
        explorerBase: SOLSCAN_TX
      });
    }

    async function withdrawSolanaStakeAccount({ wallet, stakeAccount, lamports } = {}) {
      const chains = requireSolanaChains('withdrawSolanaStakeAccount');
      return chains.withdrawSolanaStakeAccountFlow({
        wallet, stakeAccount, lamports, ...solCommonDeps(),
        runRpc: callSolanaRpc,
        buildAndBroadcastInstructions: buildAndBroadcastSolanaInstructionsAsync,
        explorerBase: SOLSCAN_TX
      });
    }
  return { _solanaChainsBridge, _solanaChainsWarned, getSolanaChains, requireSolanaChains, _solanaRpcCaller, getSolanaRpcCaller, callSolanaRpc, waitForSolanaTxConfirmation, raceWithGraceWindow, fetchSolanaNativeAndSplBalances, resolveSolanaFeeAta, quoteSolanaJupiterSwap, resolveSolanaSignerCapability, mapSolanaSignError, signSolanaBase64Tx, broadcastAndConfirmSolanaTx, signAndBroadcastSolanaBase64Tx, findSolanaPdaAsync, buildAndBroadcastSolanaInstructionsAsync, resolveSolanaTokenDecimals, solCommonDeps, executeSolanaJupiterSwap, mapSolanaChainsError, executeSolanaNativeTransfer, executeSolanaSplTransfer, buildSolanaCloseOrBurnInstructions, scanSolanaReclaimableAccounts, executeSolanaRentReclaim, buildSolanaStakeDeactivateInstruction, buildSolanaStakeWithdrawInstruction, deactivateSolanaStakeAccount, withdrawSolanaStakeAccount };
}
