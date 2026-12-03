// Domain 层 · Send Sheet 执行依赖装配与提交编排辅助。
// 依赖规则：不 import UI / Chains / Infra；状态读写、DOM、授权、签名广播全部由 host 注入。
//
// 类型口径：host / D / st 是组合根注入的外部边界，这里一次性收窄成执行器真正使用的形状
// （`as unknown as` 只做编译期收窄，不改任何调用顺序与返回值）。
import type {
  SendSheetHost,
  SendSheetHostState,
  SendSheetContracts,
  SendSheetCrypto,
  SendSheetDomain,
  SendSheetElement,
  SendSourceEntry
} from './sheet-flow.ts';
import type { SendWalletLike, SendGasPlan, SendFromBaseUnits, SendLiveGasCacheRecord } from './availability.ts';
import type { SendMaxSweepRecord } from './send-asset.ts';
import type { SendAssetLike } from './preflight.ts';
import type { Translate } from './errors.ts';

/** 报价缓存（host.crossQuote）：plan / isCached / cachedQuote。 */
export interface SendExecutionCrossQuoteCache {
  plan?: (
    asset: SendSourceEntry,
    destAsset: SendAssetLike,
    amountText: string,
    recipient: string,
    wallet: SendWalletLike | null,
    dry: boolean
  ) => { key: string; request: unknown } | null;
  isCached?: (key: string) => boolean;
  cachedQuote?: () => unknown;
  [field: string]: unknown;
}

/** 1Click 报价结果里执行器读取的字段。 */
export interface SendExecutionQuoteLike {
  amountOutFormatted?: string | null;
  amountOut?: string | number | null;
  [field: string]: unknown;
}

/** intents 端口（下行报价与外部存款哈希上报）。 */
export interface SendExecutionIntents {
  quoteIntentSwapOrWithdraw: (request: unknown) => Promise<unknown>;
  fromBaseUnits: (raw: string, decimals: number | string) => string;
  submitExternalDepositTxHash: (payload: unknown) => Promise<unknown>;
  [field: string]: unknown;
}

/** contracts 端口（加密钥匙补齐 + 其余能力透传）。 */
export interface SendExecutionContracts extends SendSheetContracts {
  ensureWalletSigningKeysAsync?: (wallet: SendWalletLike | null) => Promise<unknown> | unknown;
}

/** 单飞/重复提交守卫（Domain execute.ts 的实现）。 */
export interface SendExecutionGuard {
  begin?: (intent: Record<string, unknown>) => unknown;
  finish?: (result: { ok: boolean }) => void;
  [field: string]: unknown;
}

/** state 上执行器读写的字段（swap 在运行期必然存在）。 */
export interface SendExecutionState extends SendSheetHostState {
  swap: { activeOrder?: unknown; [field: string]: unknown };
}

/** Domain 面（缺失成员即降级，与迁移前一致）。 */
export interface SendExecutionDomain {
  checkSendRecipientAddress?: (args: {
    address: string;
    detectNetwork: () => string;
    validateAddress: ((network: string, address: string) => boolean | { valid?: boolean; error?: string }) | null;
    t: Translate;
  }) => { valid: boolean; error: string };
  getSendExecutionGuard?: () => SendExecutionGuard | null;
  isSendMaxSweepActive?: (state: SendSheetHostState['send'], asset: SendSourceEntry | null, amountText: string) => boolean;
  runUnifiedSendFlow?: (args: unknown) => Promise<unknown>;
  buildSendFlowPorts?: (args: { wallet?: SendWalletLike | null; asset?: SendAssetLike | null; deps: unknown }) => unknown;
}

/** host 注入面（执行器实际调用的成员）。 */
export interface SendExecutionHost {
  toUserFriendlyError: (err: unknown) => string;
  shortenAddr: (address: string, head?: number, tail?: number) => string;
  formatBal: (value: number | string, digits?: number) => string;
  hasPendingSwapFollowUp: unknown;
  crossQuote?: SendExecutionCrossQuoteCache | null;
  verifySecurityAuthAsync: (wallet: SendWalletLike | null, reason: string) => Promise<boolean> | boolean;
  applyOptimisticChainSpend: (wallet: SendWalletLike | null, chain: string, netAmount: unknown, fee: unknown, txHash: string) => unknown;
  recordWalletActivity: (wallet: SendWalletLike | null, item: unknown) => unknown;
  refreshAllBalancesAsync: (force?: boolean) => unknown;
  getWalletTokenRawBaseUnits?: (wallet: SendWalletLike | null, blockchain: string, contractAddress?: string | null) => unknown;
  resolveDestinationAssetForNetwork?: (symbol: string, network: string, assetId?: string | null, targetChain?: string) => unknown;
  setFieldValue?: (domId: string, field: string, value: string, skipFocused?: boolean) => void;
  buildSendTxFlowPlan?: (args: unknown) => unknown;
  openTxPreviewModalAsync?: (config: unknown) => Promise<boolean> | boolean;
  closeTxFlowModal?: () => unknown;
  createTxStepperController?: (title: string, steps: unknown[]) => unknown;
  ensureEthersLoaded?: () => unknown;
  dispatchOnChainSend?: (args: Record<string, unknown>) => unknown;
  renderSwapOrderCard?: () => unknown;
  startOrderStatusPolling?: () => unknown;
  renderSendTxReceipt?: (payload: unknown) => unknown;
  getTargetEvmChain?: () => string;
  isOneClickAsset?: (asset: SendAssetLike, blockchain: string) => boolean;
  [field: string]: unknown;
}

/** createSendExecutionHandlers 入参（sheet-flow 组合根注入）。 */
export interface CreateSendExecutionHandlersArgs {
  D: () => SendSheetDomain;
  host: SendSheetHost;
  st: () => SendSheetHostState;
  el: (id: string) => SendSheetElement | null;
  t: Translate;
  toast: (msg: string) => void;
  describeError: (res: unknown) => string;
  contractsOf: () => SendSheetContracts | null;
  intentsOf: () => unknown;
  cryptoOf: () => SendSheetCrypto | null;
  fromBaseUnits: () => SendFromBaseUnits | null;
  getSelectedAsset: () => SendSourceEntry | null;
  getSourceAvailable: () => number | null;
  resolveGasPlan: (wallet: SendWalletLike | null, asset: SendAssetLike | null) => SendGasPlan | null;
  prefetchLiveGas: (force?: boolean) => unknown;
  onAmountInput: (opts?: { value?: string | number; preserveMaxSweep?: boolean }) => unknown;
  markMaxSweep: (asset: SendSourceEntry, amtStr: string, active?: boolean) => SendMaxSweepRecord;
  resetAfterSuccess: (state?: SendSheetHostState | null) => unknown;
  pushVm: (patch: Record<string, unknown>, replace?: boolean) => unknown;
  fieldText: (field: string, domId: string) => string;
  evmChainKeys: string[];
}

/** 地址校验结果（valid + 本地化错误文案）。 */
export interface SendExecutionAddressCheck {
  valid: boolean;
  error: string;
}

/** buildDeps 产出的编排端口（flow.ts 消费）。 */
export interface SendExecutionDeps {
  t: Translate;
  toast: (msg: string) => void;
  describeError: (res: unknown) => string;
  friendlyError: (err: unknown) => string;
  shortenAddress: (address: string, head?: number, tail?: number) => string;
  formatAmount: (value: number | string, digits?: number) => string;
  crypto: SendSheetCrypto | null;
  contracts: SendExecutionContracts | null;
  intents: SendExecutionIntents | null;
  fromBaseUnits: SendFromBaseUnits | null;
  readRawUnits: () => unknown;
  validateAddress: ((network: string, address: string) => boolean | { valid?: boolean; error?: string }) | null;
  resolveDestAsset: (args: { symbol?: string; network?: string; assetId?: string; targetChain?: string }) => unknown;
  hasPendingFollowUp: unknown;
  resolveGasPlan: () => SendGasPlan | null;
  readLiveGasCache: () => SendLiveGasCacheRecord | null;
  prefetchLiveGas: (force?: boolean) => unknown;
  applyAmount: (amountStr: string) => void;
  refreshAmountHint: () => unknown;
  quoteCrossChain: (args: { amountText: string; dry: boolean; destAsset: unknown; recipient: string }) => Promise<{ plan: unknown; quote: unknown }>;
  resolveQuoteOutHuman: (quote: SendExecutionQuoteLike | null, destAsset: SendAssetLike | null) => string | number | undefined | null;
  buildPreviewPlan: (args: unknown) => unknown;
  confirmPreview: (previewConfig: unknown) => Promise<unknown> | unknown;
  authorize: (reason: string) => Promise<boolean> | boolean;
  closeTxFlow: (onlyIfOpen?: boolean) => unknown;
  startStepper: (title: string, steps: unknown[]) => unknown;
  ensureEthers: () => unknown;
  ensureSigningKeys: () => unknown;
  dispatch: (args: Record<string, unknown>) => unknown;
  applyOptimisticSpend: (chain: string, netAmount: unknown, fee: unknown, txHash: string) => unknown;
  recordActivity: (item: unknown) => unknown;
  submitDepositHash: (payload: unknown) => unknown;
  applyOrder: (order: unknown) => void;
  showReceipt: (payload: unknown) => unknown;
  resetForm: () => unknown;
  refreshBalances: () => unknown;
  setBusy: (busy: boolean) => void;
  guard: SendExecutionGuard | null;
}

/** 执行器面（sheet-flow 暴露给 UI 的薄 delegate）。 */
export interface SendExecutionHandlers {
  checkAddressValid: (crypto: SendSheetCrypto | null, net: string, addr: string) => SendExecutionAddressCheck;
  buildDeps: (wallet: SendWalletLike | null, asset: SendSourceEntry) => SendExecutionDeps;
  getExecutionGuard: () => SendExecutionGuard | null;
  execute: () => Promise<unknown>;
}

export function createSendExecutionHandlers({
  D,
  host,
  st,
  el,
  t,
  toast,
  describeError,
  contractsOf,
  intentsOf,
  cryptoOf,
  fromBaseUnits,
  getSelectedAsset,
  getSourceAvailable,
  resolveGasPlan,
  prefetchLiveGas,
  onAmountInput,
  markMaxSweep,
  resetAfterSuccess,
  pushVm,
  fieldText,
  evmChainKeys
}: CreateSendExecutionHandlersArgs): SendExecutionHandlers {
  const h = host as unknown as SendExecutionHost;

  function checkAddressValid(crypto: SendSheetCrypto | null, net: string, addr: string): SendExecutionAddressCheck {
    const domain = D();
    const validateFn = crypto && typeof crypto.validateChainAddress === 'function'
      ? (network: string, address: string) => crypto.validateChainAddress!(network, address)
      : null;
    if (typeof domain.checkSendRecipientAddress === 'function') {
      const res = domain.checkSendRecipientAddress({ address: addr, detectNetwork: () => net, validateAddress: validateFn, t });
      return { valid: Boolean(res.valid), error: res.error || '' };
    }
    if (!net) return { valid: false, error: t('无法识别地址格式，请核对', 'Unrecognized address format') };
    if (!validateFn) return { valid: true, error: '' };
    const legacy = validateFn(net, addr);
    return legacy && typeof legacy === 'object' ? { valid: Boolean(legacy.valid), error: legacy.error || '' } : { valid: Boolean(legacy), error: '' };
  }

  function getExecutionGuard(): SendExecutionGuard | null {
    const domain = D() as unknown as SendExecutionDomain;
    return typeof domain.getSendExecutionGuard === 'function' ? domain.getSendExecutionGuard() : null;
  }

  function buildDeps(wallet: SendWalletLike | null, asset: SendSourceEntry): SendExecutionDeps {
    const state = st() as unknown as SendExecutionState;
    const contracts = contractsOf() as unknown as SendExecutionContracts | null;
    const intents = intentsOf() as unknown as SendExecutionIntents;
    const crypto = cryptoOf();
    return {
      t,
      toast,
      describeError,
      friendlyError: h.toUserFriendlyError,
      shortenAddress: h.shortenAddr,
      formatAmount: h.formatBal,
      crypto,
      contracts,
      intents,
      fromBaseUnits: fromBaseUnits(),
      readRawUnits: () => (asset && typeof h.getWalletTokenRawBaseUnits === 'function'
        ? h.getWalletTokenRawBaseUnits(wallet, asset.blockchain as string, asset.contractAddress)
        : null),
      validateAddress: crypto && typeof crypto.validateChainAddress === 'function' ? (network: string, addr: string) => crypto.validateChainAddress!(network, addr) : null,
      resolveDestAsset: ({ symbol, network, assetId, targetChain }) => (typeof h.resolveDestinationAssetForNetwork === 'function'
        ? h.resolveDestinationAssetForNetwork(symbol as string, network as string, assetId, targetChain)
        : null),
      hasPendingFollowUp: h.hasPendingSwapFollowUp || null,
      resolveGasPlan: () => resolveGasPlan(wallet, asset),
      readLiveGasCache: () => (state.send && state.send._liveGas) || null,
      prefetchLiveGas: (force?: boolean) => prefetchLiveGas(force),
      applyAmount: (amountStr: string) => {
        if (typeof h.setFieldValue === 'function') h.setFieldValue('send-amount-input', 'amount', amountStr, true);
        markMaxSweep(asset, amountStr);
        onAmountInput({ preserveMaxSweep: true });
      },
      refreshAmountHint: () => onAmountInput(),
      quoteCrossChain: async ({ amountText, dry, destAsset, recipient }) => {
        const cache = h.crossQuote || {};
        const plan = typeof cache.plan === 'function' ? cache.plan(asset, destAsset as SendAssetLike, amountText, recipient, wallet, dry) : null;
        if (!plan) return { plan: null, quote: null };
        const quote = dry && typeof cache.isCached === 'function' && cache.isCached(plan.key)
          ? cache.cachedQuote!()
          : await intents.quoteIntentSwapOrWithdraw(plan.request);
        return { plan, quote };
      },
      resolveQuoteOutHuman: (quote, destAsset) => quote && (quote.amountOutFormatted
        || intents.fromBaseUnits(String(quote.amountOut || '0'), (destAsset && destAsset.decimals) ?? 8)),
      buildPreviewPlan: (args) => (typeof h.buildSendTxFlowPlan === 'function' ? h.buildSendTxFlowPlan(args) : null),
      confirmPreview: (previewConfig) => (typeof h.openTxPreviewModalAsync === 'function' ? h.openTxPreviewModalAsync(previewConfig) : true),
      authorize: (reason) => h.verifySecurityAuthAsync(wallet, reason),
      closeTxFlow: (onlyIfOpen?: boolean) => {
        if (typeof h.closeTxFlowModal !== 'function') return null;
        return !onlyIfOpen || (el('sheet-tx-flow') && el('sheet-tx-flow')!.classList.contains('open')) ? h.closeTxFlowModal() : null;
      },
      startStepper: (title: string, steps: unknown[]) => (typeof h.createTxStepperController === 'function' ? h.createTxStepperController(title, steps) : null),
      ensureEthers: () => (typeof h.ensureEthersLoaded === 'function' ? h.ensureEthersLoaded() : null),
      ensureSigningKeys: () => (contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function' ? contracts.ensureWalletSigningKeysAsync(wallet) : null),
      dispatch: (args) => (typeof h.dispatchOnChainSend === 'function' ? h.dispatchOnChainSend({ contracts, ...args }) : null),
      applyOptimisticSpend: (chain: string, netAmount: unknown, fee: unknown, txHash: string) => h.applyOptimisticChainSpend(wallet, chain, netAmount, fee, txHash),
      recordActivity: (item: unknown) => h.recordWalletActivity(wallet, item),
      submitDepositHash: (payload: unknown) => intents.submitExternalDepositTxHash(payload).catch(() => {}),
      applyOrder: (order: unknown) => {
        state.swap.activeOrder = order;
        if (typeof state.saveActiveSwapOrder === 'function') state.saveActiveSwapOrder(order);
        if (typeof h.renderSwapOrderCard === 'function') h.renderSwapOrderCard();
        if (typeof h.startOrderStatusPolling === 'function') h.startOrderStatusPolling();
      },
      showReceipt: (payload: unknown) => (typeof h.renderSendTxReceipt === 'function' ? h.renderSendTxReceipt(payload) : null),
      resetForm: () => resetAfterSuccess(state),
      refreshBalances: () => h.refreshAllBalancesAsync(false),
      setBusy: (busy: boolean) => pushVm({ busy: Boolean(busy) }),
      guard: getExecutionGuard()
    };
  }

  async function execute(): Promise<unknown> {
    const state = st() as unknown as SendExecutionState;
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const domain = D() as unknown as SendExecutionDomain;
    if (typeof domain.runUnifiedSendFlow !== 'function') {
      return toast(t('余额或参数校验未通过', 'Balance or validation check failed'));
    }
    if (!wallet || !asset) return;
    const amountText = fieldText('amount', 'send-amount-input');
    const isMaxSweep = typeof domain.isSendMaxSweepActive === 'function'
      ? Boolean(domain.isSendMaxSweepActive(state && state.send, asset, amountText))
      : false;
    await domain.runUnifiedSendFlow({
      input: {
        wallet,
        asset,
        recipientText: fieldText('recipient', 'send-recipient-input'),
        amountText,
        avail: getSourceAvailable(),
        isMaxSweep,
        liveGasCache: (state.send && state.send._liveGas) || null,
        pendingOrder: state.swap && state.swap.activeOrder,
        walletId: wallet.id || wallet.nearNamedAccount || '',
        evmChainKeys,
        targetEvmChain: h.getTargetEvmChain ? h.getTargetEvmChain() : '',
        oneClickSupported: typeof h.isOneClickAsset === 'function' ? h.isOneClickAsset(asset, asset.blockchain as string) : false
      },
      ports: domain.buildSendFlowPorts!({ wallet, asset, deps: buildDeps(wallet, asset) })
    });
  }

  return { checkAddressValid, buildDeps, getExecutionGuard, execute };
}
