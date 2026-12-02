// Chains 层 · 旧分片 src/parts/chain-contracts/120 + src/parts/chain-contracts/130 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as refDexModule from './ref-dex.mjs';
import * as refDexExecModule from './ref-dex-exec.mjs';
import * as swapFundingModule from './swap-funding.mjs';
import { loadSrcModule } from '../../infra/src-loader.mjs';

export function createNearRefDexContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { root, withQuoteCacheAndDedup, NEAR_EXPLORER_TX, t, toUserFriendlyError, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt;
  const { consts } = opts || {};
  const { REF_FINANCE_CONTRACT, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF, KNOWN_REF_V2_POOLS, NEAR_DCL_POOLS } = consts || {};
  const requireNearAccountChains = (...args) => peers.requireNearAccountChains(...args);
  const nearRpcPostAsync = (...args) => peers.nearRpcPostAsync(...args);
  const raceWithGraceWindow = (...args) => peers.raceWithGraceWindow(...args);
    // ======================== Ref Finance / Rhea DCL 报价与交换参数 ========================
    // 唯一实现：src/chains/near/{ref-dex,swap-funding,ref-dex-exec}.mjs。
    const _sharedNearIntents = (root && root.NearCAIntents) || null;
    let _nearRefDexWarned = false;
    function _resolveRefBridge(bridgeKey, mod, warnMsg, errCode, feature) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[bridgeKey]) || null;
      const resolved = bridge || mod;
      if (resolved) return resolved;
      if (!_nearRefDexWarned) {
        _nearRefDexWarned = true;
        console.warn(warnMsg);
      }
      const err = new Error(t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app'));
      err.code = errCode;
      err.feature = feature;
      throw err;
    }

    function requireNearRefDexChains(feature) {
      return _resolveRefBridge('nearRefDex', refDexModule, '[legacy] NEAR Ref Dex Chains bridge unavailable; NEAR swap quotes will fail explicitly', 'NEAR_REF_DEX_CHAINS_UNAVAILABLE', feature);
    }
    function requireNearRefDexExec(feature) {
      return _resolveRefBridge('nearRefDexExec', refDexExecModule, '[legacy] NEAR Ref Dex Exec Chains bridge unavailable; NEAR swap ops will fail explicitly', 'NEAR_REF_DEX_EXEC_UNAVAILABLE', feature);
    }
    function requireNearSwapFunding(feature) {
      return _resolveRefBridge('nearSwapFunding', swapFundingModule, '[legacy] NEAR swap funding Chains bridge unavailable; funding prep will fail explicitly', 'NEAR_SWAP_FUNDING_UNAVAILABLE', feature);
    }

    function nearRefDexDeps() {
      const intents = (root && root.NearCAIntents) || null;
      return {
        rpcPost: nearRpcPostAsync,
        fetchJson: fetchJsonWithTimeout,
        translate: t,
        toUserFriendlyError,
        raceWithGraceWindow,
        withQuoteCacheAndDedup,
        smartRouterUrl: REF_SMART_ROUTER_URL,
        dclContractId: DCL_CONTRACT_ID,
        hubs: ['token.rhealab.near', WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF],
        ...(intents && intents.NEAR_DCL_POOLS ? { dclPools: intents.NEAR_DCL_POOLS } : {}),
        ...(intents && intents.KNOWN_REF_V2_POOLS ? { knownPools: intents.KNOWN_REF_V2_POOLS } : {})
      };
    }

    function resolveNearDclPoolIds(inId, outId) {
      const intents = (root && root.NearCAIntents) || null;
      return requireNearRefDexChains('resolveNearDclPoolIds').resolveNearDclPoolIds(inId, outId, intents && intents.NEAR_DCL_POOLS ? intents.NEAR_DCL_POOLS : undefined);
    }
    function computeSlippageMinAmount(amountOutStr, slippageBps = 100) {
      return requireNearRefDexChains('computeSlippageMinAmount').computeSlippageMinAmount(amountOutStr, slippageBps);
    }
    function normalizeNearRefTokenContract(tokenId) {
      return requireNearRefDexChains('normalizeNearRefToken').normalizeNearRefTokenContract(tokenId);
    }
    function viewNearContractCall(contractId, methodName, argsObj, signal = null) {
      return requireNearAccountChains('viewNearContractCall').viewNearContractCall({ rpcPost: nearRpcPostAsync, contractId, methodName, args: argsObj, timeoutMs: 5000, signal });
    }

    async function quoteNearDclPoolSwap(params = {}) {
      return requireNearRefDexExec('quoteNearDclPoolSwap').quoteNearDclWithFallback({
        refDexChains: requireNearRefDexChains('quoteNearDclPoolSwap'),
        dclContractId: DCL_CONTRACT_ID,
        dclPools: NEAR_DCL_POOLS,
        intentsRef: (root && root.NearCAIntents) || null,
        deps: nearRefDexDeps(),
        translate: t,
        ...params
      });
    }

    async function quoteNearRefFinanceSwap(params = {}) {
      return requireNearRefDexChains('quoteNearRefFinanceSwap').quoteNearRefFinanceSwap({ ...params, deps: nearRefDexDeps() });
    }

    function nearSwapFundingPorts(resolvedWallet) {
      return requireNearRefDexExec('nearSwapFundingPorts').createNearSwapFundingPorts({
        accountChains: requireNearAccountChains('nearSwapFunding'),
        resolvedWallet,
        rpcPost: nearRpcPostAsync,
        signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call)
      });
    }

    async function ensureNearNep141StorageRegistered({ resolvedWallet, accountId, tokenContract } = {}) {
      return requireNearSwapFunding('ensureNearNep141StorageRegistered').ensureNep141StorageRegistered({
        accountId, tokenContract, ports: nearSwapFundingPorts(resolvedWallet)
      });
    }

    async function unwrapNearToNativeAsync({ resolvedWallet, accountId, amountYocto } = {}) {
      return requireNearRefDexExec('unwrapNearToNative').unwrapNearToNative({
        resolvedWallet, accountId, amountYocto, wrapContract: WRAP_NEAR_CONTRACT,
        signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call)
      });
    }

    async function prepareNearSwapFundingAndStorage({ resolvedWallet, sender, inId, outId, amtStr }) {
      return requireNearSwapFunding('prepareNearSwapFundingAndStorage').prepareNearSwapFunding({
        accountId: sender, inId, outId, amountRaw: amtStr, ports: nearSwapFundingPorts(resolvedWallet)
      });
    }
    // NEAR Ref DCL / Ref 交换执行：Domain src/domain/limit/execute.mjs + Chains src/chains/near/ref-dex-exec.mjs。
    let _limitExecutionWarned = false;
    function requireLimitExecutionDomain() {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) ? globalThis.NearCAExecution.limit : null;
      const mod = bridge && typeof bridge.executeNearDclSwap === 'function' ? bridge : loadSrcModule('./domain/limit/execute.mjs');
      if (mod && typeof mod.executeNearDclSwap === 'function') return mod;
      if (!_limitExecutionWarned) {
        _limitExecutionWarned = true;
        console.warn('[limit] Domain execute module unavailable (NearCAExecution.limit / src/domain/limit/execute.mjs); NEAR swaps fail explicitly');
      }
      const err = new Error(t('NEAR 兑换执行模块不可用，请更新应用后重试', 'NEAR swap execution module unavailable; please update the app'));
      err.code = 'LIMIT_EXECUTION_DOMAIN_UNAVAILABLE';
      throw err;
    }

    async function runNearSwapDomain(executor, request) {
      if (!request || !request.wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
      const domain = requireLimitExecutionDomain();
      const exec = requireNearRefDexExec('runNearSwapDomain');
      const ports = exec.createNearSwapExecutionPorts({
        wallet: request.wallet,
        t,
        explorerBase: NEAR_EXPLORER_TX,
        validateBalance: validateSufficientChainBalance,
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        resolveChainBalance: resolveWalletChainBalance,
        quoteDcl: quoteNearDclPoolSwap,
        quoteRef: quoteNearRefFinanceSwap,
        viewContractCall: viewNearContractCall,
        wrapContract: WRAP_NEAR_CONTRACT,
        prepareFunding: prepareNearSwapFundingAndStorage,
        signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call),
        unwrap: unwrapNearToNativeAsync
      });
      return exec.runNearSwapWithDomain({ domain, executor, request, ports, translate: t });
    }

    async function executeNearDclPoolSwap(request = {}) {
      return runNearSwapDomain((domain, args) => domain.executeNearDclSwap(args), request);
    }

    async function executeNearRefFinanceSwap(request = {}) {
      return runNearSwapDomain((domain, args) => domain.executeNearRefSwap(args), request);
    }
  return { REF_FINANCE_CONTRACT, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF, KNOWN_REF_V2_POOLS, NEAR_DCL_POOLS, _sharedNearIntents, _nearRefDexWarned, _resolveRefBridge, requireNearRefDexChains, requireNearRefDexExec, requireNearSwapFunding, nearRefDexDeps, resolveNearDclPoolIds, computeSlippageMinAmount, normalizeNearRefTokenContract, viewNearContractCall, quoteNearDclPoolSwap, quoteNearRefFinanceSwap, nearSwapFundingPorts, ensureNearNep141StorageRegistered, unwrapNearToNativeAsync, prepareNearSwapFundingAndStorage, _limitExecutionWarned, requireLimitExecutionDomain, runNearSwapDomain, executeNearDclPoolSwap, executeNearRefFinanceSwap };
}
