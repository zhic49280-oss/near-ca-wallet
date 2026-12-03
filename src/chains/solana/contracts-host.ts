// Chains 层 · 旧分片 src/parts/chain-contracts/040 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as solanaChainsModule from './index.ts';
import type { RpcSend } from '../../infra/rpc-pool.ts';
import type { SolanaRpcCaller } from './rpc.ts';
import type { SolanaReclaimTarget } from './rent.ts';
import type { SolanaInstruction, SolanaMessageSigner } from './transfer.ts';
import type { SolanaDexQuoteResult, SolanaDexTokenRegistry, SolanaDexValidateBalanceArgs } from './dex-exec.ts';
import type { SolanaOpsValidateBalanceArgs, SolanaOpsWallet } from './ops.ts';

/** 竞速聚合器端口（Infra raceWithGraceWindow 的形状）。 */
export type SolanaHostRace = (
  promises: ReadonlyArray<Promise<unknown> | unknown>,
  isValidFn?: (value: unknown | null) => boolean,
  graceMs?: number,
  maxWaitMs?: number,
  abortCtrl?: AbortController | null
) => Promise<unknown[]>;

/** 报价缓存去重端口。 */
export type SolanaHostQuoteRunner = <T>(key: string, ttlMs: number, loader: () => Promise<T>) => Promise<T>;

/** 注入的 crypto 引擎端口。 */
export interface SolanaHostCryptoEngine {
  ed25519SignAsync?(message: Uint8Array, seedHex: string): Promise<Uint8Array>;
  ed25519PublicKeyFromSeedAsync?(seedHex: string): Promise<Uint8Array>;
  base58Encode?(bytes: Uint8Array): string;
  [field: string]: unknown;
}

/** 注入的旧层 API 出口（MPC / 报价转发）。 */
export interface SolanaHostLegacyApi {
  requestNearMpcChainSignature(request: Record<string, unknown>): Promise<unknown>;
  quoteSolanaJupiterSwap?(params: Record<string, unknown>): Promise<unknown>;
  [field: string]: unknown;
}

/** 宿主注入的运行时端口（i18n / crypto / RPC / 旧层常量与缓存）。 */
export interface SolanaContractsHostRuntime {
  getInfra(): { raceWithGraceWindow: SolanaHostRace };
  getChainsShared(): unknown;
  SOLANA_RPC_ENDPOINTS: string[];
  _solRpcCooldownUntil: Record<string, number>;
  withQuoteCacheAndDedup: SolanaHostQuoteRunner;
  SOLSCAN_TX: string;
  JUPITER_API_URL: string;
  JUPITER_API_FALLBACK_URLS: string[];
  RAYDIUM_API_URL: string;
  SPL_TOKEN_PROGRAM_ID: string;
  SPL_TOKEN_2022_PROGRAM_ID: string;
  WSOL_MINT: string;
  DEFAULT_SOL_FEE_RECIPIENT: string;
  DEFAULT_TIMEOUT_MS: number;
  _solFeeAtaCache: Record<string, unknown>;
  getCryptoEngine(): SolanaHostCryptoEngine | null | undefined;
  getTokenRegistry(): unknown;
  t(zh: string, en: string): string;
  toUserFriendlyError(err: unknown, zh: string, en: string): string;
  fromBaseUnits(raw: string, decimals: number): string;
  sha256BytesAsync(bytes: Uint8Array): Promise<Uint8Array>;
  fetchJsonWithTimeout(url: string, init: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  ensureWalletSigningKeysAsync(wallet: unknown): Promise<unknown>;
  resolveWalletChainBalance(wallet: unknown, chain: string): unknown;
  validateSufficientChainBalance(args: Record<string, unknown>): void;
  getDomainPort?(name: string): unknown;
  api: SolanaHostLegacyApi;
}

/** 宿主装配入参。 */
export interface SolanaContractsHostOptions {
  rt?: SolanaContractsHostRuntime;
}

/** 单个 Domain 端口（旧层 send/ui 出口）。 */
type SolanaDomainPort = Record<string, unknown>;

export function createSolanaContractsHost(
  opts?: SolanaContractsHostOptions | null,
  peers?: unknown
) {
  const { rt } = opts || {};
  const runtime = rt as SolanaContractsHostRuntime;
  const { getInfra, getChainsShared, SOLANA_RPC_ENDPOINTS, _solRpcCooldownUntil, withQuoteCacheAndDedup, SOLSCAN_TX, JUPITER_API_URL, JUPITER_API_FALLBACK_URLS, RAYDIUM_API_URL, SPL_TOKEN_PROGRAM_ID, SPL_TOKEN_2022_PROGRAM_ID, WSOL_MINT, DEFAULT_SOL_FEE_RECIPIENT, DEFAULT_TIMEOUT_MS, _solFeeAtaCache, getCryptoEngine, getTokenRegistry, t, toUserFriendlyError, fromBaseUnits, sha256BytesAsync, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = runtime;
    // ==================== Solana RPC & Contract Execution（薄 delegate） ====================
    let _solanaChainsBridge: typeof solanaChainsModule | null = solanaChainsModule;
    let _solanaChainsWarned = false;
    function getSolanaChains(): typeof solanaChainsModule | null {
      const port = typeof runtime.getDomainPort === 'function' ? runtime.getDomainPort('solanaChains') : null;
      if (port) return port as typeof solanaChainsModule;
      if (_solanaChainsBridge) return _solanaChainsBridge;
      const mod = solanaChainsModule;
      if (!mod) {
        if (!_solanaChainsWarned) {
          _solanaChainsWarned = true;
          console.warn('[chains] Solana Chains module unavailable (src/chains/solana/index.ts); Solana calls will fail explicitly');
        }
        return null;
      }
      _solanaChainsBridge = mod;
      return mod;
    }
    function requireSolanaChains(feature: string): typeof solanaChainsModule {
      const chains = getSolanaChains();
      if (chains) return chains;
      const err = new Error(t('Solana 链模块不可用，请更新应用后重试', 'Solana chain module unavailable; please update the app')) as Error & {
        code?: string;
        feature?: string;
      };
      err.code = 'SOLANA_CHAINS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    let _solanaRpcCaller: SolanaRpcCaller | null = null;
    function getSolanaRpcCaller(): SolanaRpcCaller {
      if (_solanaRpcCaller) return _solanaRpcCaller;
      const shared = getChainsShared() as { appendLocalSolanaProxyEndpoint?: (endpoints: string[]) => void } | null;
      if (shared && typeof shared.appendLocalSolanaProxyEndpoint === 'function') {
        shared.appendLocalSolanaProxyEndpoint(SOLANA_RPC_ENDPOINTS);
      }
      const chains = requireSolanaChains('callSolanaRpc');
      _solanaRpcCaller = chains.createSolanaRpcCaller({
        endpoints: SOLANA_RPC_ENDPOINTS,
        send: fetchJsonWithTimeout as unknown as RpcSend,
        cooldownStore: _solRpcCooldownUntil
      });
      return _solanaRpcCaller;
    }

    async function callSolanaRpc(method: string, params: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
      return getSolanaRpcCaller().call(method, params, timeoutMs);
    }

    async function waitForSolanaTxConfirmation(txSig: unknown, timeoutMs = 45000) {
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

    function raceWithGraceWindow(
      promises: ReadonlyArray<Promise<unknown> | unknown>,
      isValidFn?: (value: unknown | null) => boolean,
      graceMs?: number,
      maxWaitMs?: number,
      abortCtrl?: AbortController | null
    ): Promise<unknown[]> {
      return getInfra().raceWithGraceWindow(promises, isValidFn, graceMs, maxWaitMs, abortCtrl);
    }

    async function fetchSolanaNativeAndSplBalances(solAddress: unknown, mintAddresses: unknown = []) {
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
          balanceRes: balanceRes as { value?: unknown } | null,
          splRes,
          token2022Res,
          mintAddresses,
          toUiAmount: (raw: string, decimals: number) => Number(fromBaseUnits(raw, decimals))
        });
      } catch (_) {
        return null;
      }
    }

    async function resolveSolanaFeeAta(outputMint: unknown, owner: unknown = DEFAULT_SOL_FEE_RECIPIENT) {
      return requireSolanaChains('resolveSolanaFeeAta').resolveSolanaFeeAta({
        runRpc: callSolanaRpc,
        owner,
        mint: outputMint,
        cache: _solFeeAtaCache
      });
    }

    async function quoteSolanaJupiterSwap(params: Record<string, unknown> = {}) {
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

    async function resolveSolanaSignerCapability(solSeedHex: unknown, mpcWallet: unknown = null, mpcPath = 'solana-1') {
      const chains = requireSolanaChains('resolveSolanaSignerCapability');
      const mpcAddressStr: string = String(((mpcWallet as { solAddress?: string } | null)?.solAddress) || '');
      try {
        return await chains.resolveSolanaSignerCapability({
          seedHex: solSeedHex ? String(solSeedHex) : null,
          mpcAddress: mpcAddressStr,
          mpcWallet,
          cryptoEngine: getCryptoEngine(),
          requestMpcSignature: (req: Record<string, unknown>) => runtime.api.requestNearMpcChainSignature(req),
          path: mpcPath || 'solana-1',
          resolveAddress: (wallet: unknown) => ensureWalletSigningKeysAsync(wallet)
        });
      } catch (err) {
        if (err && (err as { code?: unknown }).code === 'SOLANA_SIGNER_ADDRESS_INVALID') {
          throw new Error(t('缺少 Solana 钱包地址', 'Missing Solana wallet address'));
        }
        throw err;
      }
    }

    function mapSolanaSignError(err: unknown) {
      const chains = getSolanaChains();
      return chains && typeof chains.mapSolanaSignError === 'function' ? chains.mapSolanaSignError(err, t) : err;
    }

    async function signSolanaBase64Tx(base64Tx: string, solSeedHex: unknown, mpcWallet: unknown = null, mpcPath = 'solana-1') {
      const chains = requireSolanaChains('signSolanaBase64Tx');
      const signer = await resolveSolanaSignerCapability(solSeedHex, mpcWallet, mpcPath);
      try {
        return await chains.signSolanaTransactionBase64({ base64Tx, signer: signer as SolanaMessageSigner });
      } catch (err) {
        throw mapSolanaSignError(err);
      }
    }

    async function broadcastAndConfirmSolanaTx(signedBase64: string) {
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

    async function signAndBroadcastSolanaBase64Tx(base64Tx: string, solSeedHex: unknown, mpcWallet: unknown = null, mpcPath = 'solana-1') {
      const { signedBase64 } = await signSolanaBase64Tx(base64Tx, solSeedHex, mpcWallet, mpcPath);
      return broadcastAndConfirmSolanaTx(signedBase64);
    }

    async function findSolanaPdaAsync(seeds: unknown[], programIdBytes: unknown) {
      const chains = requireSolanaChains('findSolanaPdaAsync');
      try {
        return await chains.findProgramDerivedAddress({ seeds, programId: programIdBytes, sha256: (bytes) => sha256BytesAsync(bytes) });
      } catch (err) {
        if (err && (err as { code?: unknown }).code === 'SOLANA_PDA_NOT_FOUND') throw new Error(t('无法派生 Solana PDA', 'Unable to find Solana PDA'));
        throw err;
      }
    }

    async function buildAndBroadcastSolanaInstructionsAsync({
      wallet,
      instructions
    }: { wallet: Record<string, unknown>; instructions: unknown[] }) {
      const chains = requireSolanaChains('buildAndBroadcastSolanaInstructionsAsync');
      const signer = await resolveSolanaSignerCapability(wallet.solPrivateSeedHex || null, wallet, 'solana-1');
      try {
        return await chains.sendSolanaTransaction({
          instructions: instructions as SolanaInstruction[],
          feePayer: wallet.solAddress,
          signer: signer as SolanaMessageSigner,
          runRpc: callSolanaRpc,
          explorerBase: SOLSCAN_TX
        });
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    function resolveSolanaTokenDecimals(mint: unknown, fallback = 6) {
      return requireSolanaChains('resolveSolanaTokenDecimals').resolveSolanaTokenDecimals({
        mint,
        registry: getTokenRegistry() as SolanaDexTokenRegistry | null,
        wsolMint: WSOL_MINT,
        fallback
      });
    }

    function solCommonDeps() {
      return {
        chains: getSolanaChains(),
        ensureWalletSigningKeys: ensureWalletSigningKeysAsync as unknown as (wallet: SolanaOpsWallet) => Promise<unknown>,
        validateBalance: validateSufficientChainBalance as unknown as (
          args: SolanaOpsValidateBalanceArgs | SolanaDexValidateBalanceArgs
        ) => void,
        resolveSolBalance: ((w: unknown) => resolveWalletChainBalance(w, 'sol')) as unknown as (wallet: SolanaOpsWallet) => number,
        translate: t
      };
    }

    async function executeSolanaJupiterSwap(params: Record<string, unknown> = {}) {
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
        requoteWithoutFee: (q: Record<string, unknown>) =>
          (runtime.api.quoteSolanaJupiterSwap as (params: Record<string, unknown>) => Promise<SolanaDexQuoteResult>)(q),
        fetchJson: fetchJsonWithTimeout,
        runRpc: callSolanaRpc,
        signAndBroadcastBase64Tx: signAndBroadcastSolanaBase64Tx,
        toFriendlyError: toUserFriendlyError
      });
    }

    function mapSolanaChainsError(err: unknown) {
      const chains = getSolanaChains();
      return chains && typeof chains.mapSolanaChainsError === 'function' ? chains.mapSolanaChainsError(err, t) : err;
    }

    function getSolanaSendDomain(methodName: string): SolanaDomainPort | null {
      const sendPort = typeof runtime.getDomainPort === 'function' ? runtime.getDomainPort('send') as SolanaDomainPort | null : null;
      if (sendPort && typeof sendPort[methodName] === 'function') return sendPort;
      const uiPort = typeof runtime.getDomainPort === 'function' ? runtime.getDomainPort('ui') as SolanaDomainPort | null : null;
      return uiPort && typeof uiPort[methodName] === 'function' ? uiPort : null;
    }

    async function executeSolanaNativeTransfer({
      wallet,
      toAddress,
      amountSol,
      gasBuffer = null
    }: { wallet?: unknown; toAddress?: unknown; amountSol?: unknown; gasBuffer?: number | null } = {}) {
      const framework = getSolanaSendDomain('executeSolanaNativeTransferOnChain');
      if (!framework || typeof framework.executeSolanaNativeTransferOnChain !== 'function') {
        throw new Error(t('Solana 转账执行模块不可用', 'Solana transfer module unavailable'));
      }
      try {
        return await (framework.executeSolanaNativeTransferOnChain as (args: Record<string, unknown>) => Promise<unknown>)({
          wallet, toAddress, amountSol, gasBuffer,
          runRpc: callSolanaRpc,
          cryptoEngine: getCryptoEngine(),
          requestMpcSignature: (req: Record<string, unknown>) => runtime.api.requestNearMpcChainSignature(req),
          validateBalance: validateSufficientChainBalance,
          ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
          explorerBase: SOLSCAN_TX
        });
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    async function executeSolanaSplTransfer({
      wallet,
      mintAddress,
      toAddress,
      amount,
      decimals = null,
      programId = null,
      tokenBalance = null
    }: {
      wallet?: unknown;
      mintAddress?: unknown;
      toAddress?: unknown;
      amount?: unknown;
      decimals?: number | null;
      programId?: string | null;
      tokenBalance?: unknown;
    } = {}) {
      const framework = getSolanaSendDomain('executeSolanaSplTransferOnChain');
      if (!framework || typeof framework.executeSolanaSplTransferOnChain !== 'function') {
        throw new Error(t('Solana 转账执行模块不可用', 'Solana transfer module unavailable'));
      }
      try {
        return await (framework.executeSolanaSplTransferOnChain as (args: Record<string, unknown>) => Promise<unknown>)({
          wallet, mintAddress, toAddress, amount, decimals, programId, tokenBalance,
          runRpc: callSolanaRpc,
          cryptoEngine: getCryptoEngine(),
          requestMpcSignature: (req: Record<string, unknown>) => runtime.api.requestNearMpcChainSignature(req),
          validateBalance: validateSufficientChainBalance,
          ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
          resolveSolBalance: (w: unknown) => resolveWalletChainBalance(w, 'sol'),
          fallbackDecimals: (mint: unknown) => resolveSolanaTokenDecimals(mint, 6),
          explorerBase: SOLSCAN_TX
        });
      } catch (err) {
        throw mapSolanaChainsError(err);
      }
    }

    function buildSolanaCloseOrBurnInstructions(args: Record<string, unknown> = {}) {
      try {
        return requireSolanaChains('buildSolanaCloseOrBurnInstructions').buildCloseOrBurnInstructions(args);
      } catch (err) {
        if (err && (err as { code?: unknown }).code === 'SOLANA_CHAINS_UNAVAILABLE') throw err;
        if (err && (err as { code?: unknown }).code === 'SOLANA_OWNER_REQUIRED') throw new Error(t('缺少 Solana 地址', 'Missing Solana address'));
        throw err;
      }
    }

    async function scanSolanaReclaimableAccounts(solAddress: unknown, options: Record<string, unknown> = {}) {
      const chains = requireSolanaChains('scanSolanaReclaimableAccounts');
      return chains.scanSolanaReclaimableAccountsFlow({
        solAddress, options, chains, runRpc: callSolanaRpc, fromBaseUnits, translate: t
      });
    }

    async function executeSolanaRentReclaim({ wallet, accounts = [] }: { wallet?: unknown; accounts?: unknown } = {}) {
      const chains = requireSolanaChains('executeSolanaRentReclaim');
      return chains.executeSolanaRentReclaimFlow({
        wallet: wallet as SolanaOpsWallet, accounts: accounts as SolanaReclaimTarget[], ...solCommonDeps(),
        buildAndBroadcastInstructions: buildAndBroadcastSolanaInstructionsAsync
      });
    }

    function buildSolanaStakeDeactivateInstruction(args: Record<string, unknown> = {}) {
      return requireSolanaChains('buildSolanaStakeDeactivateInstruction').buildStakeDeactivateInstruction(args);
    }

    function buildSolanaStakeWithdrawInstruction(args: Record<string, unknown> = {}) {
      return requireSolanaChains('buildSolanaStakeWithdrawInstruction').buildStakeWithdrawInstruction(args);
    }

    async function deactivateSolanaStakeAccount({ wallet, stakeAccount }: { wallet?: unknown; stakeAccount?: unknown } = {}) {
      const chains = requireSolanaChains('deactivateSolanaStakeAccount');
      return chains.deactivateSolanaStakeAccountFlow({
        wallet: wallet as SolanaOpsWallet, stakeAccount, ...solCommonDeps(),
        buildAndBroadcastInstructions: buildAndBroadcastSolanaInstructionsAsync,
        explorerBase: SOLSCAN_TX
      });
    }

    async function withdrawSolanaStakeAccount({
      wallet,
      stakeAccount,
      lamports
    }: { wallet?: unknown; stakeAccount?: unknown; lamports?: string | number | bigint | null } = {}) {
      const chains = requireSolanaChains('withdrawSolanaStakeAccount');
      return chains.withdrawSolanaStakeAccountFlow({
        wallet: wallet as SolanaOpsWallet, stakeAccount, lamports, ...solCommonDeps(),
        runRpc: callSolanaRpc,
        buildAndBroadcastInstructions: buildAndBroadcastSolanaInstructionsAsync,
        explorerBase: SOLSCAN_TX
      });
    }
  return { _solanaChainsBridge, _solanaChainsWarned, getSolanaChains, requireSolanaChains, _solanaRpcCaller, getSolanaRpcCaller, callSolanaRpc, waitForSolanaTxConfirmation, raceWithGraceWindow, fetchSolanaNativeAndSplBalances, resolveSolanaFeeAta, quoteSolanaJupiterSwap, resolveSolanaSignerCapability, mapSolanaSignError, signSolanaBase64Tx, broadcastAndConfirmSolanaTx, signAndBroadcastSolanaBase64Tx, findSolanaPdaAsync, buildAndBroadcastSolanaInstructionsAsync, resolveSolanaTokenDecimals, solCommonDeps, executeSolanaJupiterSwap, mapSolanaChainsError, executeSolanaNativeTransfer, executeSolanaSplTransfer, buildSolanaCloseOrBurnInstructions, scanSolanaReclaimableAccounts, executeSolanaRentReclaim, buildSolanaStakeDeactivateInstruction, buildSolanaStakeWithdrawInstruction, deactivateSolanaStakeAccount, withdrawSolanaStakeAccount };
}
