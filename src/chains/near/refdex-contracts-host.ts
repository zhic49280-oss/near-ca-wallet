// Chains 层 · 旧分片 src/parts/chain-contracts/120 + src/parts/chain-contracts/130 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as refDexModule from './ref-dex.ts';
import * as refDexExecModule from './ref-dex-exec.ts';
import * as swapFundingModule from './swap-funding.ts';

/** 通用对象形状（宿主注入与模块返回值）。 */
type HostRecord = Record<string, unknown>;

/** 宿主运行时注入面（rt）。 */
interface NearRefDexHostRt {
  root?: unknown;
  withQuoteCacheAndDedup?: (...args: unknown[]) => unknown;
  NEAR_EXPLORER_TX?: string;
  t: (zh: string, en: string) => string;
  toUserFriendlyError?: (...args: unknown[]) => string;
  fetchJsonWithTimeout?: (...args: unknown[]) => Promise<unknown>;
  ensureWalletSigningKeysAsync?: (wallet: unknown) => Promise<HostRecord>;
  resolveWalletChainBalance?: (wallet: unknown, chain: string) => number;
  validateSufficientChainBalance?: (params: HostRecord) => Promise<unknown>;
  getDomainPort?: (name: string) => HostRecord | null;
  api: { signAndSendNearFunctionCall: (call: HostRecord) => Promise<unknown> };
}

/** 宿主常量注入面（consts）。 */
interface NearRefDexHostConsts {
  REF_FINANCE_CONTRACT?: string;
  REF_SMART_ROUTER_URL?: string;
  DCL_CONTRACT_ID?: string;
  WRAP_NEAR_CONTRACT?: string;
  NEAR_USDC_CONTRACT_REF?: string;
  KNOWN_REF_V2_POOLS?: Record<string, number>;
  NEAR_DCL_POOLS?: Record<string, unknown>;
}

/** 同层 peers 注入面。 */
interface NearRefDexHostPeers {
  requireNearAccountChains: (feature: string) => { viewNearContractCall: (params: HostRecord) => Promise<unknown> };
  nearRpcPostAsync: (...args: unknown[]) => Promise<unknown>;
  raceWithGraceWindow: (...args: unknown[]) => Promise<unknown>;
}

/** Ref/DCL 报价模块面（ref-dex.ts 的运行时命名空间）。 */
interface NearRefDexChainsModule {
  resolveNearDclPoolIds: (inId: unknown, outId: unknown, dclPools?: unknown) => string[];
  computeSlippageMinAmount: (amountOutStr: unknown, slippageBps?: unknown) => string;
  normalizeNearRefTokenContract: (tokenId: unknown) => string;
  quoteNearRefFinanceSwap: (params: HostRecord) => Promise<HostRecord>;
  [field: string]: unknown;
}

/** Ref/DCL 执行模块面（ref-dex-exec.ts 的运行时命名空间）。 */
interface NearRefDexExecModule {
  quoteNearDclWithFallback: (params: HostRecord) => Promise<HostRecord>;
  createNearSwapFundingPorts: (params: HostRecord) => HostRecord;
  unwrapNearToNative: (params: HostRecord) => Promise<unknown>;
  createNearSwapExecutionPorts: (params: HostRecord) => HostRecord;
  runNearSwapWithDomain: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** 兑换资金模块面（swap-funding.ts 的运行时命名空间）。 */
interface NearSwapFundingModule {
  ensureNep141StorageRegistered: (params: HostRecord) => Promise<unknown>;
  prepareNearSwapFunding: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

export function createNearRefDexContractsHost(opts: { rt?: NearRefDexHostRt; consts?: NearRefDexHostConsts }, peers: NearRefDexHostPeers) {
  const { rt } = opts || {};
  const { root, withQuoteCacheAndDedup, NEAR_EXPLORER_TX, t, toUserFriendlyError, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt as NearRefDexHostRt;
  const { consts } = opts || {};
  const { REF_FINANCE_CONTRACT, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF, KNOWN_REF_V2_POOLS, NEAR_DCL_POOLS } = consts || {};
  const requireNearAccountChains = (...args: [string]) => peers.requireNearAccountChains(...args);
  const nearRpcPostAsync = (...args: unknown[]) => peers.nearRpcPostAsync(...args);
  const raceWithGraceWindow = (...args: unknown[]) => peers.raceWithGraceWindow(...args);
    // ======================== Ref Finance / Rhea DCL 报价与交换参数 ========================
    // 唯一实现：src/chains/near/{ref-dex,swap-funding,ref-dex-exec}.mjs。
    const getIntentsPort = () => (typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('intents') : null);
    const _sharedNearIntents = getIntentsPort();
    let _nearRefDexWarned = false;
    function _resolveRefBridge<T extends object>(_bridgeKey: string, mod: T | null, warnMsg: string, errCode: string, feature: string): T {
      const resolved = mod;
      if (resolved) return resolved;
      if (!_nearRefDexWarned) {
        _nearRefDexWarned = true;
        console.warn(warnMsg);
      }
      const err = new Error(t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app')) as Error & { code?: string; feature?: string };
      err.code = errCode;
      err.feature = feature;
      throw err;
    }

    function requireNearRefDexChains(feature: string): NearRefDexChainsModule {
      return _resolveRefBridge('nearRefDex', refDexModule as unknown as NearRefDexChainsModule, '[chains] NEAR Ref Dex Chains module unavailable; NEAR swap quotes will fail explicitly', 'NEAR_REF_DEX_CHAINS_UNAVAILABLE', feature);
    }
    function requireNearRefDexExec(feature: string): NearRefDexExecModule {
      return _resolveRefBridge('nearRefDexExec', refDexExecModule as unknown as NearRefDexExecModule, '[chains] NEAR Ref Dex Exec Chains module unavailable; NEAR swap ops will fail explicitly', 'NEAR_REF_DEX_EXEC_UNAVAILABLE', feature);
    }
    function requireNearSwapFunding(feature: string): NearSwapFundingModule {
      return _resolveRefBridge('nearSwapFunding', swapFundingModule as unknown as NearSwapFundingModule, '[chains] NEAR swap funding Chains module unavailable; funding prep will fail explicitly', 'NEAR_SWAP_FUNDING_UNAVAILABLE', feature);
    }

    function nearRefDexDeps() {
      const intents = getIntentsPort();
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

    function resolveNearDclPoolIds(inId: unknown, outId: unknown) {
      const intents = getIntentsPort();
      return requireNearRefDexChains('resolveNearDclPoolIds').resolveNearDclPoolIds(inId, outId, intents && intents.NEAR_DCL_POOLS ? intents.NEAR_DCL_POOLS : undefined);
    }
    function computeSlippageMinAmount(amountOutStr: unknown, slippageBps: unknown = 100) {
      return requireNearRefDexChains('computeSlippageMinAmount').computeSlippageMinAmount(amountOutStr, slippageBps);
    }
    function normalizeNearRefTokenContract(tokenId: unknown) {
      return requireNearRefDexChains('normalizeNearRefToken').normalizeNearRefTokenContract(tokenId);
    }
    function viewNearContractCall(contractId: unknown, methodName: string, argsObj: HostRecord, signal: unknown = null) {
      return requireNearAccountChains('viewNearContractCall').viewNearContractCall({ rpcPost: nearRpcPostAsync, contractId, methodName, args: argsObj, timeoutMs: 5000, signal });
    }

    async function quoteNearDclPoolSwap(params: HostRecord = {}) {
      return requireNearRefDexExec('quoteNearDclPoolSwap').quoteNearDclWithFallback({
        refDexChains: requireNearRefDexChains('quoteNearDclPoolSwap'),
        dclContractId: DCL_CONTRACT_ID,
        dclPools: NEAR_DCL_POOLS,
        intentsRef: getIntentsPort(),
        deps: nearRefDexDeps(),
        translate: t,
        ...params
      });
    }

    async function quoteNearRefFinanceSwap(params: HostRecord = {}) {
      return requireNearRefDexChains('quoteNearRefFinanceSwap').quoteNearRefFinanceSwap({ ...params, deps: nearRefDexDeps() });
    }

    function nearSwapFundingPorts(resolvedWallet: HostRecord) {
      return requireNearRefDexExec('nearSwapFundingPorts').createNearSwapFundingPorts({
        accountChains: requireNearAccountChains('nearSwapFunding'),
        resolvedWallet,
        rpcPost: nearRpcPostAsync,
        signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call)
      });
    }

    async function ensureNearNep141StorageRegistered({ resolvedWallet, accountId, tokenContract }: { resolvedWallet?: HostRecord; accountId?: unknown; tokenContract?: unknown } = {}) {
      return requireNearSwapFunding('ensureNearNep141StorageRegistered').ensureNep141StorageRegistered({
        accountId, tokenContract, ports: nearSwapFundingPorts(resolvedWallet as HostRecord)
      });
    }

    async function unwrapNearToNativeAsync({ resolvedWallet, accountId, amountYocto }: { resolvedWallet?: HostRecord; accountId?: unknown; amountYocto?: unknown } = {}) {
      return requireNearRefDexExec('unwrapNearToNative').unwrapNearToNative({
        resolvedWallet, accountId, amountYocto, wrapContract: WRAP_NEAR_CONTRACT,
        signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call)
      });
    }

    async function prepareNearSwapFundingAndStorage({ resolvedWallet, sender, inId, outId, amtStr }: { resolvedWallet?: HostRecord; sender?: unknown; inId?: unknown; outId?: unknown; amtStr?: unknown }) {
      return requireNearSwapFunding('prepareNearSwapFundingAndStorage').prepareNearSwapFunding({
        accountId: sender, inId, outId, amountRaw: amtStr, ports: nearSwapFundingPorts(resolvedWallet as HostRecord)
      });
    }
    // NEAR Ref DCL / Ref 交换执行：Domain src/domain/limit/execute.ts + Chains src/chains/near/ref-dex-exec.ts。
    const _limitExecutionWarned = false;
    function requireLimitExecutionDomain() {
      const mod = typeof rt!.getDomainPort === 'function' ? rt!.getDomainPort('limit') : null;
      if (mod && typeof mod.executeNearDclSwap === 'function') return mod;
      const err = new Error('LIMIT_EXECUTION_PORT_REQUIRED') as Error & { code?: string };
      err.code = 'LIMIT_EXECUTION_PORT_REQUIRED';
      throw err;
    }

    async function runNearSwapDomain(executor: unknown, request: HostRecord) {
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
        signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call),
        unwrap: unwrapNearToNativeAsync
      });
      return exec.runNearSwapWithDomain({ domain, executor, request, ports, translate: t });
    }

    async function executeNearDclPoolSwap(request: HostRecord = {}) {
      return runNearSwapDomain((domain: HostRecord, args: HostRecord) => (domain.executeNearDclSwap as (args: HostRecord) => Promise<unknown>)(args), request);
    }

    async function executeNearRefFinanceSwap(request: HostRecord = {}) {
      return runNearSwapDomain((domain: HostRecord, args: HostRecord) => (domain.executeNearRefSwap as (args: HostRecord) => Promise<unknown>)(args), request);
    }
  return { REF_FINANCE_CONTRACT, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF, KNOWN_REF_V2_POOLS, NEAR_DCL_POOLS, _sharedNearIntents, _nearRefDexWarned, _resolveRefBridge, requireNearRefDexChains, requireNearRefDexExec, requireNearSwapFunding, nearRefDexDeps, resolveNearDclPoolIds, computeSlippageMinAmount, normalizeNearRefTokenContract, viewNearContractCall, quoteNearDclPoolSwap, quoteNearRefFinanceSwap, nearSwapFundingPorts, ensureNearNep141StorageRegistered, unwrapNearToNativeAsync, prepareNearSwapFundingAndStorage, _limitExecutionWarned, requireLimitExecutionDomain, runNearSwapDomain, executeNearDclPoolSwap, executeNearRefFinanceSwap };
}
