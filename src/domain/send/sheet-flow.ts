// Domain 层 · Send Sheet 视图/交互编排（唯一实现）。
// 依赖规则：不 import UI / Chains / Infra。DOM 写入、状态读写、面板推送、i18n、剪贴板、
// 实时 Gas 估算与签名广播全部由 host 注入；本模块只做「什么时候做什么」的判定与顺序。
// 旧分片 080-send 只保留 Domain 桥、表单原始读写原语与薄 delegate（见文件末尾 host 契约）。
//
// host 契约（全部可选，缺失即降级为纯计算）：文案/格式化、表单读写、DOM/弹窗、State/链能力、
// 副作用（回执/活动/授权/流程/余额刷新/剪贴板）与跨链报价缓存都由 host 注入；
// 完整成员清单与类型见下方 `SendSheetHost` / `SendSheetDomain` 接口。
//
// 类型口径：状态与 host 是外部注入边界（`st()` 处一次性收窄）；Domain 侧接口按真实
// `src/domain/send/*.ts|mjs` 契约声明，金额形状与判定顺序完全不变。

import { SEND_GAS_RECOMPUTE_REASONS } from './gas-reconcile.mjs';
import { createSendExecutionHandlers } from './sheet-flow-exec.mjs';
import type { NativeFeeDeductPlan } from '../amounts/fee-plan.ts';
import type { SendAssetLike } from './preflight.ts';
import type {
  SendWalletLike, SendGasPlan, SendLiveGasEstimate, SendLiveGasCacheRecord, SendFromBaseUnits,
  SendAvailabilityView, SendAmountHintView, SendMaxAmountPlan, SendMaxAmountDeps, SendLiveGasPrefetchDeps
} from './availability.ts';

/** 链元数据（tokens.getChainMeta 的展示子集）。 */
export interface SendChainMeta { name?: string; shortName?: string; }
/** 发送来源条目（domain/send/sheet.mjs#buildSendSourceEntries 的输出）。 */
export interface SendSourceEntry { key: string; symbolKey: string; symbol: string; blockchain: string; chainLabel: string; networkName?: string; assetId?: string; contractAddress?: string | null; decimals?: number; kind?: string; balance?: number | null; }
/** 表单视图模型（host 内存态；Domain 只读字段并推 patch）。 */
export interface SendFormVm { symbol?: string; sourceKey?: string; symbolOptions?: string[]; amount?: string; recipient?: string; busy?: boolean; available?: number | null; availableEffective?: number | null; availableText?: string; }
/** Max 扫单快照（写回 state.send）。 */
export interface SendMaxSweepRecord { _isMaxSweep: boolean; _maxSweepKey: string; _maxSweepAmount: string; }
/** sheet 打开参数（来自 UI 入口）。 */
export interface SendSheetOpenOptions { recipient?: string; chain?: string; chainKey?: string; assetId?: string; symbol?: string; }
/** DOM 元素（输入框/下拉/按钮共用；value/disabled 可能不存在）。 */
export type SendSheetElement = HTMLElement & { value?: string; disabled?: boolean };
/** state.send 上由发送流程读写的字段（其余键原样保留）。 */
export interface SendSheetSendState { _liveGas?: SendLiveGasCacheRecord | null; _isMaxSweep?: boolean; _maxSweepKey?: string; _maxSweepAmount?: string; [field: string]: unknown; }
/** host 注入的全局状态（只列本模块真正读写的成员）。 */
export interface SendSheetHostState {
  send?: SendSheetSendState;
  swap?: { activeOrder?: unknown };
  getActiveWallet: () => SendWalletLike | null;
  getWalletErc20Balance: (wallet: SendWalletLike, chain: string, addr: string) => number | null;
  onLanguageChange?: (cb: () => void) => void;
  saveActiveSwapOrder?: (order: unknown) => void;
  [field: string]: unknown;
}
/** contracts 端口（精度换算 + 实时 Gas 估算；其余成员透传）。 */
export interface SendSheetContracts { fromBaseUnits?: (raw: string, decimals: number) => string; DEFAULT_GAS_BUFFERS?: Record<string, number> | null; estimateLiveNativeGasAsync?: (args: { wallet: SendWalletLike; chain: string; kind: 'transfer' }) => Promise<SendLiveGasEstimate | null>; [field: string]: unknown; }
/** crypto 端口（地址识别与逐链校验）。 */
export interface SendSheetCrypto { detectAddressNetwork?: (address: string) => string; validateChainAddress?: (network: string, address: string) => boolean | { valid?: boolean; error?: string }; [field: string]: unknown; }
/** tokens 端口（链展示名）。 */
export interface SendSheetTokens { getChainMeta: (chain: string) => SendChainMeta; [field: string]: unknown; }
/** sheet 初始化计划（domain/send/sheet.mjs#buildSendSheetPlan 的输出）。 */
export interface SendSheetPlan { symbolOptions: string[]; initialSymbol: string; initialChain: string; targetEvmChain: string; chosenKey: string; }
/** 切币清理计划（domain/send/sheet.mjs#planSendAssetChange 的输出）。 */
export interface SendAssetChangePlan { targetEvmChain?: string; clearMaxSweep?: boolean; clearAmount?: boolean; clearReceipt?: boolean; }
/** 地址识别视图（domain/send/sheet.mjs#resolveSendRecipientUi 的输出）。 */
export interface SendRecipientUi { empty?: boolean; network?: string; valid?: boolean; error?: string; showEvmRow?: boolean; text?: string; tone?: string; }
/** 实时 Gas 重算计划（domain/send/gas-reconcile.mjs#planSendGasRecompute 的输出）。 */
export interface SendGasRecomputePlan { shouldFetch: boolean; reason: string; }
/** 「设为最大可花」落值计划（domain/send/gas-reconcile.mjs#planSendMaxFixAmount 的输出）。 */
export interface SendMaxFixPlan { apply: boolean; amountStr: string; }

/** Domain 面（getDomain() 返回；缺失成员即降级，与迁移前一致）。 */
export interface SendSheetDomain {
  describeSendFailure?: (res: unknown, ports: { t: (zh: string, en?: string) => string; formatBalance: (v: number) => string; formatGas: (v: number) => string }) => string;
  buildSendSourceEntries?: (args: { groups: unknown[]; resolveChainMeta: (blockchain: string) => SendChainMeta; shortenAddress: (address: string, head: number, tail: number) => string }) => SendSourceEntry[];
  resolveWalletNativeBalanceForToken?: ((wallet: SendWalletLike, blockchain: string, symbol: string, contractAddress: string | null, getErc20Balance: (w: SendWalletLike, bc: string, addr: string) => number | null) => number | null) | null;
  selectSendSourceEntry?: (entries: SendSourceEntry[], opts: { symbolKey?: string; preferredAssetId?: string; preferredChainKey?: string }) => { matching: SendSourceEntry[]; chosen: SendSourceEntry | null };
  resolveWalletSendGasPlan?: (args: { asset: SendAssetLike | null; wallet: SendWalletLike | null; liveGasCache: SendLiveGasCacheRecord | null; buffers: Record<string, number>; now: number }) => SendGasPlan | null;
  planSendGasRecompute?: (args: { asset: SendAssetLike | null; walletKey: string; amountStr: string; prevAmountStr: string; liveGasCache: SendLiveGasCacheRecord | null; force: boolean; isMaxSweep: boolean; now: number }) => SendGasRecomputePlan;
  runSendLiveGasPrefetch?: (args: { asset: SendAssetLike | null; wallet: SendWalletLike | null; force: boolean; deps: SendLiveGasPrefetchDeps }) => Promise<SendLiveGasEstimate | null>;
  buildSendMaxSweepRecord?: (args: { asset?: SendAssetLike | null; amountStr?: string; active?: boolean }) => SendMaxSweepRecord;
  buildSendFormResetPlan?: () => { stateFields: string[] } | null;
  buildSendSheetPlan?: (args: { entries: SendSourceEntry[]; opts: SendSheetOpenOptions; defaultVisibleSymbols: string[]; evmChainKeys: string[] }) => SendSheetPlan;
  planSendAssetChange?: (args: { asset: SendAssetLike | null; evmChainKeys: string[] }) => SendAssetChangePlan;
  buildSendAvailabilityView?: (args: { asset: SendAssetLike | null; avail: number | null; gasPlan: SendGasPlan | null; fromBaseUnits: SendFromBaseUnits | null; formatBalance: (v: number) => string }) => SendAvailabilityView;
  isNativeSendAsset?: (asset: SendAssetLike | null) => boolean;
  evaluateSendAmountHintView?: (args: { asset: SendAssetLike | null; amountStr: string; avail: number | null; gasPlan: SendGasPlan | null; fromBaseUnits: SendFromBaseUnits | null; contracts: SendSheetContracts | null; t: (zh: string, en?: string) => string; formatBalance: (v: number) => string }) => SendAmountHintView | null;
  planSendMaxFixAmount?: (args: { feePlan: NativeFeeDeductPlan | null; avail: number | null }) => SendMaxFixPlan;
  resolveSendMaxAmount?: (args: { asset: SendAssetLike | null; bal: number | null; deps: SendMaxAmountDeps; isStale: () => boolean }) => Promise<SendMaxAmountPlan>;
  resolveSendRecipientUi?: (args: { address: string; targetEvmChain: string; detectNetwork: (address: string) => string; validateAddress: ((network: string, address: string) => boolean | { valid?: boolean; error?: string }) | null; chainMeta: (chainKey: string) => SendChainMeta; t: (zh: string, en?: string) => string }) => SendRecipientUi;
  checkSendRecipientAddress?: (args: { address: string; detectNetwork: () => string; validateAddress: ((network: string, address: string) => boolean | { valid?: boolean; error?: string }) | null; t: (zh: string, en?: string) => string }) => { valid: boolean; error: string };
}

/** host 注入面（全部可选；缺失时对应分支降级）。 */
export interface SendSheetHost {
  t?: (zh: string, en?: string) => string;
  toast?: (msg: string) => void;
  getState?: () => SendSheetHostState;
  getFormVm?: () => SendFormVm | null;
  $?: (id: string) => SendSheetElement | null;
  pushFormVm?: (patch: Record<string, unknown>, replace?: boolean) => unknown;
  pushPanelProps?: (slot: string, props: Record<string, unknown>) => void;
  now?: () => number;
  readFieldText?: (field: string, domId: string) => string;
  getContracts?: () => SendSheetContracts | null;
  getIntents?: () => unknown;
  getCrypto?: () => SendSheetCrypto | null;
  getTokens?: () => SendSheetTokens | null;
  getFramework?: () => { resolveWalletNativeBalanceForToken?: SendSheetDomain['resolveWalletNativeBalanceForToken'] } | null;
  formatBal?: (value: number | string | null | undefined, digits?: number) => string;
  shortenAddr?: (address: string, head?: number, tail?: number) => string;
  buildAllOnChainAssetGroups?: (wallet: SendWalletLike | null) => unknown[];
  getTargetEvmChain?: () => string;
  setTargetEvmChain?: (chainKey: string) => void;
  clearField?: (domId: string, field: string) => void;
  setFieldValue?: (domId: string, field: string, value: string, skipFocused?: boolean) => void;
  setFieldState?: (field: string, value: string) => void;
  resetSendTxReceipt?: () => void;
  resetCrossQuoteState?: () => void;
  openSheet?: (id: string) => void;
  updateSendRoutePreview?: () => void;
  readClipboard?: () => Promise<string> | string;
  [field: string]: unknown;
}

export function createSendSheetFlow({
  host = {},
  getDomain = null,
  evmChainKeys = [],
  defaultVisibleSymbols = []
}: {
  host?: SendSheetHost;
  getDomain?: (() => SendSheetDomain | null) | null;
  evmChainKeys?: string[];
  defaultVisibleSymbols?: string[];
} = {}) {
  const D = (): SendSheetDomain => (getDomain && typeof getDomain === 'function' ? getDomain() : null) || {};
  const t = (zh: string, en?: string) => (typeof host.t === 'function' ? host.t(zh, en) : zh);
  const st = (): SendSheetHostState => (typeof host.getState === 'function' ? host.getState() : {}) as SendSheetHostState;
  const vm = (): SendFormVm => (typeof host.getFormVm === 'function' ? host.getFormVm() || {} : {});
  const el = (id: string): SendSheetElement | null => (typeof host.$ === 'function' ? host.$(id) : null);
  const toast = (msg: string) => { if (typeof host.toast === 'function') host.toast(msg); };
  const pushVm = (patch: Record<string, unknown>, replace = false) => {
    if (typeof host.pushFormVm === 'function') host.pushFormVm(patch, replace);
    return vm();
  };
  const panel = (slot: string, props: Record<string, unknown>) => {
    if (typeof host.pushPanelProps === 'function') host.pushPanelProps(slot, props);
  };
  const now = () => (typeof host.now === 'function' ? Number(host.now()) : Date.now());
  const fieldText = (field: string, domId: string) => (typeof host.readFieldText === 'function' ? host.readFieldText(field, domId) : '');
  const walletKeyOf = (wallet: SendWalletLike | null | undefined) => (wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none');

  let maxSeq = 0;
  let langBound = false;
  // 上一次做实时 Gas 估算时的金额（仅内存；用于「金额变」触发判定，不持久化）。
  let lastGasAmountStr = '';

  function contractsOf(): SendSheetContracts | null { return typeof host.getContracts === 'function' ? host.getContracts() : null; }
  function intentsOf(): unknown { return typeof host.getIntents === 'function' ? host.getIntents() : null; }
  function cryptoOf(): SendSheetCrypto | null { return typeof host.getCrypto === 'function' ? host.getCrypto() : null; }
  function tokensOf(): SendSheetTokens | null { return typeof host.getTokens === 'function' ? host.getTokens() : null; }
  function fromBaseUnits(): SendFromBaseUnits | null {
    const contracts = contractsOf();
    return contracts && typeof contracts.fromBaseUnits === 'function' ? contracts.fromBaseUnits.bind(contracts) : null;
  }

  // 稳定错误码 → 用户文案（唯一实现在 Domain；i18n 与金额格式化由 host 注入）。
  function describeError(res: unknown) {
    const domain = D();
    if (typeof domain.describeSendFailure !== 'function') return '';
    return domain.describeSendFailure(res, {
      t,
      formatBalance: (v) => (host.formatBal ? host.formatBal(v, 4) : String(v)),
      formatGas: (v) => (host.formatBal ? host.formatBal(v, 6) : String(v))
    });
  }

  function getSourceEntries(wallet: SendWalletLike | null): SendSourceEntry[] {
    const domain = D();
    if (typeof domain.buildSendSourceEntries !== 'function') return [];
    const tokens = tokensOf();
    return domain.buildSendSourceEntries({
      groups: typeof host.buildAllOnChainAssetGroups === 'function'
        ? host.buildAllOnChainAssetGroups(wallet || st().getActiveWallet())
        : [],
      resolveChainMeta: (blockchain) => (tokens ? tokens.getChainMeta(blockchain) : { shortName: blockchain }),
      shortenAddress: (address, head, tail) => (host.shortenAddr ? host.shortenAddr(address, head, tail) : address)
    });
  }

  function getWalletNativeBalanceForToken(
    wallet: SendWalletLike | null,
    blockchain: string,
    symbol: string,
    contractAddress: string | null = null
  ): number | null {
    const fn = D().resolveWalletNativeBalanceForToken
      || (typeof host.getFramework === 'function' && host.getFramework() ? host.getFramework()!.resolveWalletNativeBalanceForToken : null);
    if (!wallet || typeof fn !== 'function') return null;
    const state = st();
    return fn(wallet, blockchain, symbol, contractAddress, (w, bc, addr) => state.getWalletErc20Balance(w, bc, addr));
  }

  function getSelectedAsset(): SendSourceEntry | null {
    // 浏览器里选中项来自面板视图模型（零 DOM 回读）；Node 旧单测/未开 sheet 才回退读 select。
    const current = vm();
    const sym = String(current.symbol || (el('send-asset-select')?.value || '')).toUpperCase();
    const srcKey = current.sourceKey || (el('send-source-select')?.value || '');
    const all = getSourceEntries(st().getActiveWallet());
    return all.find((e) => e.key === srcKey) || all.find((e) => e.symbolKey === sym) || all[0] || null;
  }

  function getSourceAvailable(): number | null {
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    if (!wallet || !asset) return null;
    return getWalletNativeBalanceForToken(wallet, asset.blockchain, asset.symbol, asset.contractAddress);
  }

  function selectSource(symbolKey: string, preferredChainKey = '', preferredAssetId = '') {
    const state = st();
    const wallet = state.getActiveWallet();
    const domain = D();
    if (!wallet || typeof domain.selectSendSourceEntry !== 'function') return;
    const { matching, chosen } = domain.selectSendSourceEntry(getSourceEntries(wallet), { symbolKey, preferredAssetId, preferredChainKey });
    pushVm({
      symbol: String(symbolKey || ''),
      sourceKey: chosen ? chosen.key : '',
      sourceOptions: matching.map((e) => ({
        key: e.key,
        label: `${e.chainLabel}${e.balance !== null && e.balance !== undefined ? ` (${host.formatBal ? host.formatBal(e.balance, 4) : e.balance} ${e.symbol})` : ''}`
      }))
    });
  }

  // 钱包级 Gas 计划（实时缓存 TTL + 链默认 buffer）在 Domain 里派生 walletKey。
  function resolveGasPlan(wallet: SendWalletLike | null, asset: SendAssetLike | null): SendGasPlan | null {
    const domain = D();
    if (typeof domain.resolveWalletSendGasPlan !== 'function') return null;
    const state = st();
    const contracts = contractsOf();
    return domain.resolveWalletSendGasPlan({
      asset,
      wallet,
      liveGasCache: (state.send && state.send._liveGas) || null,
      buffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {},
      now: now()
    });
  }

  // 实时 Gas 预取：TTL/链变/金额变判定在 Domain（planSendGasRecompute），网络走 contracts。
  async function prefetchLiveGas(force = false): Promise<SendLiveGasEstimate | null> {
    const domain = D();
    const state = st();
    const asset = getSelectedAsset();
    if (!asset || typeof domain.planSendGasRecompute !== 'function' || typeof domain.runSendLiveGasPrefetch !== 'function') return null;
    const wallet = typeof state.getActiveWallet === 'function' ? state.getActiveWallet() : null;
    const plan = domain.planSendGasRecompute({
      asset,
      walletKey: walletKeyOf(wallet),
      amountStr: fieldText('amount', 'send-amount-input'),
      prevAmountStr: lastGasAmountStr,
      liveGasCache: (state.send && state.send._liveGas) || null,
      force,
      isMaxSweep: Boolean(state.send && state.send._isMaxSweep),
      now: now()
    });
    if (!plan.shouldFetch || plan.reason === SEND_GAS_RECOMPUTE_REASONS.NOT_NATIVE) return null;
    const res = await domain.runSendLiveGasPrefetch({
      asset,
      wallet,
      force: true,
      deps: {
        contracts: contractsOf(),
        readCache: () => { const cacheState = st(); return (cacheState.send && cacheState.send._liveGas) || null; },
        writeCache: (record) => {
          const current = st();
          if (!current.send) current.send = {};
          current.send._liveGas = record;
        },
        onUpdated: () => { const freshState = st(); return onAmountInput({ preserveMaxSweep: Boolean(freshState.send && freshState.send._isMaxSweep) }); }
      }
    });
    if (res) lastGasAmountStr = fieldText('amount', 'send-amount-input');
    return res;
  }

  function renderEvmChainPills() {
    const tokens = tokensOf();
    panel('send-evm-chain-pills', {
      choices: evmChainKeys.map((ck) => ({ key: ck, label: tokens ? tokens.getChainMeta(ck).shortName : ck })),
      activeKey: host.getTargetEvmChain ? host.getTargetEvmChain() : ''
    });
  }

  function setTargetEvmChain(chainKey: string) {
    const ck = String(chainKey || '').toLowerCase();
    if (!evmChainKeys.includes(ck)) return;
    if (typeof host.setTargetEvmChain === 'function') host.setTargetEvmChain(ck);
    renderEvmChainPills();
    onRecipientInput();
  }

  // 语言切换后按钮态/文案必须跟随：重推同一份 props 即按当前语言重算文案。
  function bindLanguageRefresh() {
    const state = st();
    if (langBound || !state || typeof state.onLanguageChange !== 'function') return;
    langBound = true;
    state.onLanguageChange(() => { if (vm().symbol) pushVm({}); });
  }

  function clearMaxSweepState(state?: SendSheetHostState | null) {
    const target = state || st();
    if (!target || !target.send || typeof target.send !== 'object') return;
    const domain = D();
    Object.assign(target.send, typeof domain.buildSendMaxSweepRecord === 'function'
      ? domain.buildSendMaxSweepRecord({ active: false })
      : { _isMaxSweep: false, _maxSweepKey: '', _maxSweepAmount: '' });
  }

  function markMaxSweep(asset: SendSourceEntry, amtStr: string, active = true): SendMaxSweepRecord {
    const state = st();
    if (!state.send) state.send = {};
    const domain = D();
    const record = typeof domain.buildSendMaxSweepRecord === 'function'
      ? domain.buildSendMaxSweepRecord({ asset, amountStr: amtStr, active })
      : { _isMaxSweep: Boolean(active && amtStr && amtStr !== '0'), _maxSweepKey: active ? asset.key : '', _maxSweepAmount: active ? amtStr : '' };
    Object.assign(state.send, record);
    return record;
  }

  function resetAfterSuccess(state?: SendSheetHostState | null) {
    const target = state || st();
    if (typeof host.clearField === 'function') {
      host.clearField('send-amount-input', 'amount');
      host.clearField('send-recipient-input', 'recipient');
    }
    pushVm({ amount: '', busy: false });
    clearMaxSweepState(target);
    if (typeof host.resetCrossQuoteState === 'function') host.resetCrossQuoteState();
    const domain = D();
    const resetPlan = typeof domain.buildSendFormResetPlan === 'function' ? domain.buildSendFormResetPlan() : null;
    const fields = resetPlan ? resetPlan.stateFields : ['recipient', 'amount', 'quote'];
    const sendState = target.send;
    if (sendState && typeof sendState === 'object') fields.forEach((f) => { sendState[f] = f === 'quote' ? null : ''; });
  }

  function hideGasFix() {
    const banner = el('send-gas-fix-banner');
    if (banner) banner.classList.add('hidden');
    panel('send-gas-fix-text', { text: '' });
  }

  function openSheet(opts: SendSheetOpenOptions = {}) {
    const state = st();
    const wallet = state.getActiveWallet();
    const domain = D();
    if (!wallet || typeof domain.buildSendSheetPlan !== 'function') return;
    bindLanguageRefresh();
    const sheetPlan = domain.buildSendSheetPlan({
      entries: getSourceEntries(wallet),
      opts,
      defaultVisibleSymbols: Array.isArray(defaultVisibleSymbols) ? defaultVisibleSymbols : [],
      evmChainKeys
    });
    // 重新打开 = 全新表单：选项、选中项、余额、金额、收款人、发送中标记一次性替换，杜绝上次残留。
    pushVm({ symbolOptions: sheetPlan.symbolOptions, busy: false, amount: '', recipient: '', available: null, availableEffective: null, availableText: '' }, true);
    selectSource(sheetPlan.initialSymbol, opts.chainKey || '', opts.assetId || '');
    if (typeof host.setTargetEvmChain === 'function') host.setTargetEvmChain(sheetPlan.targetEvmChain);
    const chainRow = el('send-evm-chain-row');
    if (chainRow) chainRow.classList.add('hidden');
    const routePreview = el('send-route-preview');
    if (routePreview) routePreview.classList.add('hidden');
    panel('send-detected-net', { text: '', tone: '' });
    if (typeof host.setFieldValue === 'function') host.setFieldValue('send-recipient-input', 'recipient', opts.recipient || '', true);
    clearMaxSweepState(state);
    lastGasAmountStr = '';
    if (typeof host.resetSendTxReceipt === 'function') host.resetSendTxReceipt();
    hideGasFix();
    if (typeof host.resetCrossQuoteState === 'function') host.resetCrossQuoteState();
    refreshAvailability();
    if (opts.recipient) onRecipientInput();
    if (typeof host.openSheet === 'function') host.openSheet('sheet-send');
  }

  // 切币种：选项先落到面板，再按 Domain 计划做「金额/Max/回执/旧报价」四清。
  function onAssetChange(symbol?: string | null) {
    const sym = String(symbol !== undefined && symbol !== null ? symbol : (el('send-asset-select')?.value || '')).toUpperCase();
    if (!sym) return;
    pushVm({ symbol: sym });
    selectSource(sym);
    const domain = D();
    const change = typeof domain.planSendAssetChange === 'function'
      ? domain.planSendAssetChange({ asset: getSelectedAsset(), evmChainKeys })
      : { targetEvmChain: '' };
    if (typeof host.resetCrossQuoteState === 'function') host.resetCrossQuoteState();
    lastGasAmountStr = '';
    if (change.clearMaxSweep) clearMaxSweepState(st());
    // 切换币种/来源链必须清空金额：不做 activeElement 保护，避免输入框聚焦时残留旧金额。
    if (change.clearAmount && typeof host.clearField === 'function') host.clearField('send-amount-input', 'amount');
    if (change.clearReceipt && typeof host.resetSendTxReceipt === 'function') host.resetSendTxReceipt();
    if (change.targetEvmChain && typeof host.setTargetEvmChain === 'function') host.setTargetEvmChain(change.targetEvmChain);
    refreshAvailability();
    onRecipientInput();
    onAmountInput();
  }

  // 来源链/币种切换后必须清空金额（含 Max 快照），不允许聚焦中残留；同时刷新可用余额与面板按钮态。
  function refreshAvailability(sourceKey?: string) {
    if (sourceKey !== undefined && sourceKey !== null) pushVm({ sourceKey: String(sourceKey) });
    clearMaxSweepState(st());
    if (typeof host.clearField === 'function') host.clearField('send-amount-input', 'amount');
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const avail = getSourceAvailable();
    panel('send-available-bal', { text: asset ? `${host.formatBal ? host.formatBal(avail, 6) : avail} ${asset.symbol}` : '' });
    // 确认按钮的余额拦截用「扣 Gas 预留后的可用余额」，与执行前 planSendSubmission 同一口径。
    const domain = D();
    const view = typeof domain.buildSendAvailabilityView === 'function' && asset && wallet
      ? domain.buildSendAvailabilityView({
        asset,
        avail,
        gasPlan: resolveGasPlan(wallet, asset),
        fromBaseUnits: fromBaseUnits(),
        formatBalance: (v) => (host.formatBal ? host.formatBal(v, 4) : String(v))
      })
      : { available: avail, availableEffective: null, availableText: '--' };
    pushVm({ available: view.available, availableEffective: view.availableEffective, availableText: view.availableText });
    if (asset && typeof domain.isNativeSendAsset === 'function' && domain.isNativeSendAsset(asset)) {
      prefetchLiveGas(false).catch(() => {});
    }
    onAmountInput();
  }

  function onAmountInput({ value, preserveMaxSweep }: { value?: string | number; preserveMaxSweep?: boolean } = {}): NativeFeeDeductPlan | null {
    if (typeof host.updateSendRoutePreview === 'function') host.updateSendRoutePreview();
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const amtStr = value !== undefined ? String(value) : fieldText('amount', 'send-amount-input');
    if (typeof host.setFieldState === 'function') host.setFieldState('amount', amtStr);
    if (!preserveMaxSweep) clearMaxSweepState(state);
    const domain = D();
    const hint = typeof domain.evaluateSendAmountHintView === 'function' && wallet && asset
      ? domain.evaluateSendAmountHintView({
        asset,
        amountStr: amtStr,
        avail: getSourceAvailable(),
        gasPlan: resolveGasPlan(wallet, asset),
        fromBaseUnits: fromBaseUnits(),
        contracts: contractsOf(),
        t,
        formatBalance: (v) => (host.formatBal ? host.formatBal(v, 6) : String(v))
      })
      : null;
    const banner = el('send-gas-fix-banner');
    if (banner) banner.classList.toggle('hidden', !(hint && hint.showFix));
    panel('send-gas-fix-text', { text: hint ? hint.text : '' });
    return hint ? hint.feePlan : null;
  }

  // 「设为最大可花」：落值判定在 Domain（planSendMaxFixAmount），这里只写字段。
  function applyMaxFix() {
    const feePlan = onAmountInput();
    const domain = D();
    const plan = typeof domain.planSendMaxFixAmount === 'function'
      ? domain.planSendMaxFixAmount({ feePlan, avail: getSourceAvailable() })
      : { apply: Boolean(feePlan && feePlan.maxSpendableStr && feePlan.maxSpendableStr !== '0'), amountStr: (feePlan && feePlan.maxSpendableStr) || '' };
    if (!plan.apply || !plan.amountStr) return;
    const asset = getSelectedAsset();
    if (typeof host.setFieldValue === 'function') host.setFieldValue('send-amount-input', 'amount', plan.amountStr, true);
    if (asset) markMaxSweep(asset, plan.amountStr);
    onAmountInput({ preserveMaxSweep: true });
  }

  // 「全部」按钮：编排（实时 Gas 预取 → 最大可花 → Max 快照）在 Domain，这里注入陈旧判定。
  async function setMaxAmount() {
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const domain = D();
    if (!asset || typeof domain.resolveSendMaxAmount !== 'function') return;
    const maxBtn = el('btn-send-max');
    const seq = ++maxSeq;
    if (maxBtn) maxBtn.disabled = true;
    try {
      const plan = await domain.resolveSendMaxAmount({
        asset,
        bal: getSourceAvailable(),
        deps: execHandlers.buildDeps(wallet, asset) as unknown as SendMaxAmountDeps,
        isStale: () => seq !== maxSeq || (getSelectedAsset() || {}).key !== asset.key
      });
      if (plan.code === 'SEND_BALANCE_SYNCING') {
        toast(t('余额同步中，请稍候', 'Balance syncing, please wait'));
        return;
      }
      if (!plan.ok) return;
      if (typeof host.setFieldValue === 'function') host.setFieldValue('send-amount-input', 'amount', plan.amountStr, true);
      const sweep = markMaxSweep(asset, plan.amountStr, Boolean(plan.amountStr && plan.amountStr !== '0'));
      onAmountInput({ preserveMaxSweep: sweep._isMaxSweep });
    } finally {
      if (maxBtn) maxBtn.disabled = false;
    }
  }

  async function pasteRecipient() {
    const text = typeof host.readClipboard === 'function' ? await host.readClipboard() : '';
    if (!text) return toast(t('请手动粘贴地址', 'Please paste address manually'));
    if (typeof host.setFieldValue === 'function') host.setFieldValue('send-recipient-input', 'recipient', String(text).trim());
    onRecipientInput();
  }

  function onRecipientInput(value?: string | null) {
    const crypto = cryptoOf();
    const raw = value !== undefined && value !== null ? String(value) : fieldText('recipient', 'send-recipient-input');
    if (typeof host.setFieldState === 'function') host.setFieldState('recipient', raw);
    const domain = D();
    const tokens = tokensOf();
    const detect = crypto && typeof crypto.detectAddressNetwork === 'function' ? crypto.detectAddressNetwork.bind(crypto) : null;
    const validate = crypto && typeof crypto.validateChainAddress === 'function' ? crypto.validateChainAddress.bind(crypto) : null;
    const view = typeof domain.resolveSendRecipientUi === 'function'
      ? domain.resolveSendRecipientUi({
        address: raw,
        targetEvmChain: host.getTargetEvmChain ? host.getTargetEvmChain() : '',
        detectNetwork: (address) => (detect ? detect(address) : ''),
        validateAddress: validate,
        chainMeta: (chainKey) => (tokens ? tokens.getChainMeta(chainKey) : { shortName: chainKey }),
        t
      })
      : { text: '', tone: '', showEvmRow: false };
    panel('send-detected-net', { text: view.text || '', tone: view.tone || '' });
    const chainRow = el('send-evm-chain-row');
    if (chainRow) chainRow.classList[view.showEvmRow ? 'remove' : 'add']('hidden');
    if (view.showEvmRow) renderEvmChainPills();
    if (typeof host.updateSendRoutePreview === 'function') host.updateSendRoutePreview();
  }

  const execHandlers = createSendExecutionHandlers({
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
  });

  return {
    describeError,
    getSourceEntries,
    getWalletNativeBalanceForToken,
    getSelectedAsset,
    getSourceAvailable,
    selectSource,
    resolveGasPlan,
    prefetchLiveGas,
    renderEvmChainPills,
    setTargetEvmChain,
    bindLanguageRefresh,
    clearMaxSweepState,
    markMaxSweep,
    resetAfterSuccess,
    hideGasFix,
    openSheet,
    onAssetChange,
    refreshAvailability,
    onAmountInput,
    applyMaxFix,
    setMaxAmount,
    pasteRecipient,
    checkAddressValid: execHandlers.checkAddressValid,
    onRecipientInput,
    buildDeps: execHandlers.buildDeps,
    execute: execHandlers.execute,
    getLastGasAmountStr: () => lastGasAmountStr
  };
}
