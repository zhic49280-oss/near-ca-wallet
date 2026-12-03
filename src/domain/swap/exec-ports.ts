// Domain 层 · Swap 执行端口装配（唯一实现）。
// 依赖规则：不 import UI / Chains / Infra。链客户端（contracts/intents）、状态对象、UI 副作用全部由调用方注入，
// 这里只把它们绑定成执行编排器（exec-runner-*）需要的端口形状；钱包/私钥/签名仍在 Chains。
// 旧分片 120 只保留「入口判定 → 输入快照 → 调 runSwapExecutionCore」。

import type { SwapQuote, SwapRefQuote, SwapSourcedQuote, SwapToken, SwapTxResult, SwapIntentQuote, SwapNep141Map, SwapSolBalances, SwapEvmBalances, SwapConfidentialDeposit, SwapDclQuote, SwapGasReserveInfo } from './exec-runner-types.ts';

type AnyFn = (...args: unknown[]) => unknown;

/** 钱包面（只读地址/余额缓存；私钥不参与这里的数据流）。 */
interface PortWallet {
  id?: string;
  nearNamedAccount?: string;
  nearAddress?: string;
  solAddress?: string;
  evmAddress?: string;
  nearBalance?: number;
  nativeBalances?: Record<string, number>;
  nearNep141Balances?: Record<string, { formatted?: string | number | null } | null>;
  nearPrivateSeedHex?: unknown;
  nearPublicKey?: unknown;
  address?: string;
  [field: string]: unknown;
}

/** 钱包状态（st）。 */
interface PortState {
  swap: Record<string, unknown> & {
    quoteData?: SwapQuote | null;
    _lastError?: string;
    _executing?: boolean;
    _usdInVal?: number;
    _usdOutVal?: number;
    slippageBps?: number;
    activeOrder?: unknown;
  };
  getActiveWallet: () => PortWallet | null;
  saveActiveSwapOrder?: (order: unknown, ownerId?: string) => void;
  syncWalletCompatBalances?: (wallet: PortWallet) => void;
  [field: string]: unknown;
}

/** 链客户端命名空间（真实调用点在 Chains 适配层）。 */
interface PortContractsApi {
  EVM_CHAINS?: Record<string, { chainId?: number }>;
  fromBaseUnits?: (raw: string | number, decimals?: number) => string;
  getNativeGasReserve?: (chain: string) => number;
  validateSufficientChainBalance: (args: Record<string, unknown>) => void;
  ensureWalletSigningKeysAsync: (wallet: PortWallet) => Promise<unknown>;
  fetchSolanaNativeAndSplBalances: (address: string, mints: string[]) => Promise<SwapSolBalances | null>;
  fetchEvmNativeAndErc20Balance: (chain: string, address: string, token?: string, decimals?: number) => Promise<SwapEvmBalances | null>;
  quoteNearRefFinanceSwap: (args: Record<string, unknown>) => Promise<SwapRefQuote>;
  executeNearRefFinanceSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteSolanaJupiterSwap: (args: Record<string, unknown>) => Promise<SwapSourcedQuote>;
  executeSolanaJupiterSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteEvmDexSwap: (args: Record<string, unknown>) => Promise<SwapSourcedQuote>;
  executeEvmDexSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  executeNearNep141Transfer: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  waitForSolanaTxConfirmation?: (hash: string, timeoutMs: number) => Promise<boolean>;
  waitForEvmTxConfirmation?: (chain: string, hash: string, timeoutMs: number) => Promise<boolean>;
  ensureNearNep141StorageRegistered?: (args: Record<string, unknown>) => Promise<unknown>;
  [field: string]: unknown;
}

/** 报价/Intent 客户端命名空间。 */
interface PortIntentsApi {
  toBaseUnits: (amount: string | number, decimals?: number) => string;
  fromBaseUnits: (raw: string | number, decimals?: number) => string;
  fetchNearNep141Balances: (accountId: string | undefined, contracts: Record<string, string | number>) => Promise<SwapNep141Map | null>;
  quoteNearRefFinanceSwap: (args: Record<string, unknown>) => Promise<SwapRefQuote>;
  executeNearRefFinanceSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteSolanaJupiterSwap: (args: Record<string, unknown>) => Promise<SwapSourcedQuote>;
  executeSolanaJupiterSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteEvmDexSwap: (args: Record<string, unknown>) => Promise<SwapSourcedQuote>;
  executeEvmDexSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  executeNearNep141Transfer: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteIntentSwapOrWithdraw: (args: Record<string, unknown>) => Promise<SwapIntentQuote>;
  submitExternalDepositTxHash: (args: Record<string, unknown>) => Promise<unknown>;
  requestNearcomConfidentialDeposit?: (args: Record<string, unknown>) => Promise<SwapConfidentialDeposit>;
  quoteNearDclPoolSwap?: (args: Record<string, unknown>) => Promise<SwapDclQuote | null>;
  quoteCrossChainWithDexRelay?: (args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  [field: string]: unknown;
}

/** UI 副作用面（toast/错误文案/预览/授权/步骤条/刷新/订单卡/轮询/源链广播）。 */
interface PortFxApi {
  t?: AnyFn;
  shortenAddr?: AnyFn;
  toUserFriendlyError?: AnyFn;
  setSwapError?: AnyFn;
  showToast?: AnyFn;
  setControlsDisabled?: AnyFn;
  updatePrimaryButtonState?: AnyFn;
  clearSwapAmountAndQuote?: AnyFn;
  fetchLiveSwapQuoteAsync?: AnyFn;
  reconcileSwapLiveGasBeforeSignAsync?: AnyFn;
  openTxPreviewModalAsync?: AnyFn;
  showConfirmDialogAsync?: AnyFn;
  closeTxFlowModal?: AnyFn;
  createTxStepperController?: AnyFn;
  ensureEthersLoaded?: AnyFn;
  renderSwapOrderCard?: AnyFn;
  startSwapPolling?: AnyFn;
  computeSwapPriceImpact: AnyFn;
  doesSwapRouteRequireSelfRecipient: AnyFn;
  buildSwapTxFlowPlan: AnyFn;
  verifySecurityAuthAsync: AnyFn;
  validateSwapNearGasRequirement: AnyFn;
  getTargetChainGasReserveInfo: AnyFn;
  recordWalletActivity: AnyFn;
  refreshAllBalancesAsync: AnyFn;
  resolveWalletEvmAddress: AnyFn;
  broadcastOriginDepositTx: AnyFn;
}

/**
 * 组装 executeActiveSwap 的 basePorts。
 * - wallet / st：当前钱包与钱包状态（st.swap 读写沿用旧口径，不新增持久化字段）
 * - contracts / intents：链与报价客户端
 * - fx：UI 副作用（toast/错误文案/预览/授权/步骤条/刷新/订单卡/轮询/源链广播）
 */
export function buildSwapExecBasePorts({ wallet, st, contracts, intents, fromToken, toToken, isThirdParty, fx = {} }: {
  wallet: PortWallet;
  st: PortState;
  contracts: Record<string, unknown>;
  intents: Record<string, unknown>;
  fromToken: SwapToken;
  toToken: SwapToken;
  isThirdParty?: boolean;
  fx?: Record<string, unknown>;
}) {
  const c = contracts as unknown as PortContractsApi;
  const f = fx as unknown as PortFxApi;
  const i = intents as unknown as PortIntentsApi;
  const nearId = wallet.nearNamedAccount || wallet.nearAddress;
  return {
    t: f.t,
    shortenAddr: f.shortenAddr,
    now: () => Date.now(),
    toUserFriendlyError: f.toUserFriendlyError,
    toBaseUnits: (amtStr: string | number, dec?: number) => i.toBaseUnits(amtStr, dec),
    fromBaseUnits: (raw: string | number, dec?: number) => i.fromBaseUnits(raw, dec),
    getNativeGasReserve: (chain: string, fallback = 0.002) => (typeof c.getNativeGasReserve === 'function' ? c.getNativeGasReserve(chain) : fallback),
    getEvmChainId: (chain: string, fallback = 8453) => (c.EVM_CHAINS && c.EVM_CHAINS[chain] ? c.EVM_CHAINS[chain].chainId : fallback),
    getQuoteData: () => st.swap.quoteData || null,
    clearQuoteData: () => { st.swap.quoteData = null; },
    getLastError: () => st.swap._lastError || '',
    setSwapError: f.setSwapError,
    showToast: f.showToast,
    setExecuting: (flag: boolean) => { st.swap._executing = Boolean(flag); },
    setControlsDisabled: f.setControlsDisabled,
    updatePrimaryButtonState: f.updatePrimaryButtonState,
    clearSwapAmountAndQuote: () => { if (typeof f.clearSwapAmountAndQuote === 'function') f.clearSwapAmountAndQuote(); },
    fetchLiveQuote: async () => { if (typeof f.fetchLiveSwapQuoteAsync === 'function') await f.fetchLiveSwapQuoteAsync(); },
    computePriceImpact: () => f.computeSwapPriceImpact!(st.swap._usdInVal, st.swap._usdOutVal),
    doesRouteRequireSelfRecipient: (q: SwapQuote | null) => f.doesSwapRouteRequireSelfRecipient!(fromToken, toToken, q),
    reconcileLiveGas: typeof f.reconcileSwapLiveGasBeforeSignAsync === 'function'
      ? (args: Record<string, unknown>) => f.reconcileSwapLiveGasBeforeSignAsync!({ wallet, fromToken, toToken, ...args })
      : null,
    buildTxFlowPlan: (args: Record<string, unknown>) => f.buildSwapTxFlowPlan!({
      wallet, fromToken, toToken, usdInVal: st.swap._usdInVal, usdOutVal: st.swap._usdOutVal,
      slippageBps: st.swap.slippageBps, ...args
    }),
    openTxPreviewModalAsync: f.openTxPreviewModalAsync,
    showConfirmDialogAsync: f.showConfirmDialogAsync,
    closeTxFlowModal: f.closeTxFlowModal,
    verifySecurityAuthAsync: (prompt: string) => f.verifySecurityAuthAsync!(wallet, prompt),
    createTxStepperController: f.createTxStepperController,
    validateSufficientChainBalance: (args: Record<string, unknown>) => c.validateSufficientChainBalance({ wallet, ...args }),
    validateNearGasRequirement: (args: Record<string, unknown>) => f.validateSwapNearGasRequirement!({ wallet, fromToken, toToken, ...args }),
    ensureWalletSigningKeysAsync: () => c.ensureWalletSigningKeysAsync(wallet),
    ensureEthersLoaded: f.ensureEthersLoaded,
    getTargetChainGasReserveInfo: (gasMode: string, quote: SwapQuote | null) => f.getTargetChainGasReserveInfo!(wallet, fromToken, toToken, gasMode, quote) as SwapGasReserveInfo,
    recordActivity: (rec: unknown) => f.recordWalletActivity!(wallet, rec),
    setActiveOrder: (order: unknown) => { st.swap.activeOrder = order; },
    saveActiveOrder: (order: unknown, ownerId?: string) => {
      if (typeof st.saveActiveSwapOrder === 'function') {
        if (ownerId !== undefined) st.saveActiveSwapOrder(order, ownerId);
        else st.saveActiveSwapOrder(order);
      }
    },
    isActiveOrderResumable: () => Boolean(st.swap.activeOrder && (st.swap.activeOrder as { followUpFailed?: boolean }).followUpFailed),
    isCurrentActiveWallet: (walletId: string) => (st.getActiveWallet() ? st.getActiveWallet()!.id === walletId : false),
    renderOrderCard: f.renderSwapOrderCard,
    startPolling: f.startSwapPolling,
    refreshBalances: (force: boolean) => f.refreshAllBalancesAsync!(force),
    syncWalletNativeBalance: (chain: string, val: number) => {
      wallet.nativeBalances = wallet.nativeBalances || {};
      wallet.nativeBalances[chain] = val;
      if (typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(wallet);
    },
    readNearNep141Balance: async (tokenContract: string, decimals: number) => {
      const map = await i.fetchNearNep141Balances(nearId, { [tokenContract]: decimals }).catch(() => null);
      const live = map && map[tokenContract];
      if (live && live.formatted !== undefined) return Number(live.formatted);
      const cached = wallet.nearNep141Balances && wallet.nearNep141Balances[tokenContract];
      return cached && cached.formatted !== undefined ? Number(cached.formatted) : null;
    },
    fetchNearNep141Balances: (accountId: string, map: Record<string, string | number>) => i.fetchNearNep141Balances(accountId, map),
    fetchSolanaBalances: (addr: string, mints: string[]) => c.fetchSolanaNativeAndSplBalances(addr, mints),
    fetchEvmBalances: (chain: string, addr: string, token?: string, dec?: number) => c.fetchEvmNativeAndErc20Balance(chain, addr, token, dec),
    quoteNearRefFinanceSwap: (args: Record<string, unknown>) => c.quoteNearRefFinanceSwap(args),
    executeNearRefFinanceSwap: (args: Record<string, unknown>) => c.executeNearRefFinanceSwap({ wallet, ...args }),
    quoteSolanaJupiterSwap: (args: Record<string, unknown>) => c.quoteSolanaJupiterSwap(args),
    executeSolanaJupiterSwap: (args: Record<string, unknown>) => c.executeSolanaJupiterSwap({ wallet, ...args }),
    quoteEvmDexSwap: (args: Record<string, unknown>) => c.quoteEvmDexSwap(args),
    executeEvmDexSwap: (args: Record<string, unknown>) => c.executeEvmDexSwap({ wallet, ...args }),
    executeNearNep141Transfer: (args: Record<string, unknown>) => c.executeNearNep141Transfer({ wallet, ...args }),
    broadcastOriginDepositTx: (args: Record<string, unknown>) => f.broadcastOriginDepositTx!({ wallet, ...args }),
    quoteIntentSwapOrWithdraw: (args: Record<string, unknown>) => i.quoteIntentSwapOrWithdraw(args),
    submitExternalDepositTxHash: (args: Record<string, unknown>) => i.submitExternalDepositTxHash(args),
    quoteCrossChainWithDexRelay: typeof i.quoteCrossChainWithDexRelay === 'function'
      ? (args: Record<string, unknown>) => i.quoteCrossChainWithDexRelay!({
        ...args,
        nearAccountId: nearId,
        nearImplicitAddress: wallet.nearAddress,
        nearPrivateSeedHex: wallet.nearPrivateSeedHex,
        nearPublicKey: wallet.nearPublicKey,
        availNearBalance: Number((wallet.nativeBalances && wallet.nativeBalances.near) || wallet.nearBalance || 0),
        solAddress: wallet.solAddress,
        evmAddress: f.resolveWalletEvmAddress!(wallet),
        requireThirdPartyRecipient: isThirdParty
      })
      : null,
    hasConfidentialDeposit: typeof i.requestNearcomConfidentialDeposit === 'function',
    requestNearcomConfidentialDeposit: (args: Record<string, unknown>) => i.requestNearcomConfidentialDeposit!({ wallet, ...args }),
    hasWaitForSolanaTxConfirmation: typeof c.waitForSolanaTxConfirmation === 'function',
    waitForSolanaTxConfirmation: (hash: string, ms: number) => c.waitForSolanaTxConfirmation!(hash, ms),
    hasWaitForEvmTxConfirmation: typeof c.waitForEvmTxConfirmation === 'function',
    waitForEvmTxConfirmation: (chain: string, hash: string, ms: number) => c.waitForEvmTxConfirmation!(chain, hash, ms),
    hasEnsureNearNep141StorageRegistered: typeof c.ensureNearNep141StorageRegistered === 'function',
    ensureNearNep141StorageRegistered: (args: Record<string, unknown>) => c.ensureNearNep141StorageRegistered!({ resolvedWallet: wallet, ...args })
  };
}
