// Domain 层 · Hub 工具与交易流程控制器（Solana 租金回收、Deep Mining Pro、Tx Preview/Stepper）。
// 零 DOM、零私钥、零 Infra 直接依赖；所有 DOM/硬件/合约端口通过 runtime 注入。

import { buildMiningTelemetryView } from './mining.ts';
import type { MiningTranslate, MiningTelemetryView } from './mining.ts';
import { buildRentSummaryText, buildRentExecuteLabel, buildRentReclaimView } from './solana-rent.ts';
import type { RentReclaimView, RentSelection } from './solana-rent.ts';

/** 活动钱包（只读地址字段）。 */
export interface ToolsUiWallet {
  id?: unknown;
  address?: unknown;
  solAddress?: unknown;
  [field: string]: unknown;
}

/** 回收可选项（链侧 scanSolanaReclaimableAccounts 返回的账户行）。 */
export interface SolRentAccount {
  mint?: unknown;
  symbol?: unknown;
  ataAddress?: unknown;
  [field: string]: unknown;
}

/** 链侧回收计划（selectReclaimAccounts 返回）。 */
export interface SolRentPlan extends RentSelection {
  selected?: unknown;
  emptyCount?: unknown;
  dustCount?: unknown;
}

/** 交易步骤条端口。 */
export interface SolTxStepper {
  setStep: (index: number, state: string, extra?: Record<string, unknown>) => void;
  finish: (ok: boolean, message: string) => void;
}

/** Chains 注入的 Solana 回收能力。 */
export interface SolRentChainsPort {
  selectReclaimAccounts?: (payload: { accounts: SolRentAccount[]; selectedAtas: Set<string> | string[] }) => SolRentPlan | null;
  defaultRentSelection?: (accounts: SolRentAccount[]) => unknown;
  scanSolanaReclaimableAccounts?: (
    address: string,
    options: { priceResolver: (mint: string) => number | null }
  ) => Promise<{ accounts?: SolRentAccount[] }>;
  executeSolanaRentReclaim?: (payload: { wallet: ToolsUiWallet; accounts: unknown }) => Promise<{
    txHashes?: unknown[];
    reclaimedSol: number;
    closedCount: number;
  }>;
}

/** 交换代币目录条目。 */
export interface SwapTokenCatalogItem {
  blockchain?: unknown;
  contractAddress?: unknown;
  symbol?: unknown;
  [field: string]: unknown;
}

/** Solana 租金回收控制器 runtime 注入。 */
export interface SolRentRuntime {
  getState: () => { getActiveWallet?: () => ToolsUiWallet | null };
  getContracts: () => SolRentChainsPort | null;
  getChains: () => SolRentChainsPort | null;
  t?: MiningTranslate;
  formatBal?: (value: unknown) => string;
  shortenAddr?: (addr: unknown) => string;
  toUserFriendlyError?: (err: unknown, zh: string, en: string) => string;
  getSwapTokenCatalog?: () => SwapTokenCatalogItem[];
  getSymbolPrice?: (symbol: unknown) => unknown;
  openSheet?: (sheetId: string) => void;
  renderPanel?: (view: Record<string, unknown>) => void;
  setSummaryText?: (text: string) => void;
  setRefreshBusy?: (busy: boolean, label?: string) => void;
  setExecBusy?: (busy: boolean, label?: string | null, options?: Record<string, unknown>) => void;
  openTxPreview?: (preview: RentReclaimView['preview']) => Promise<boolean>;
  showConfirm?: (message: string, options?: Record<string, unknown>) => Promise<boolean>;
  verifySecurityAuth?: (wallet: ToolsUiWallet, prompt: string) => Promise<boolean>;
  closeTxFlow?: () => void;
  createTxStepper?: (title: string, steps: RentReclaimView['preview']['steps']) => SolTxStepper | null;
  refreshBalances?: (showLoading?: boolean) => Promise<unknown>;
  showToast?: (message: string) => void;
  scanTimeoutMs?: number;
}

/** Solana 租金回收控制器。 */
export interface SolRentController {
  openSheet: () => boolean;
  scan: () => Promise<boolean>;
  renderList: () => SolRentPlan | null;
  toggleItem: (ataAddress: string, isChecked: boolean) => void;
  executeReclaim: () => Promise<boolean>;
  isReclaimBusy: () => boolean;
  getAccounts: () => SolRentAccount[];
  getSelectedAtas: () => string[];
}

/** 创建 Solana 租金回收 & 粉尘销毁编排控制器。 */
export function createSolRentController(runtime: SolRentRuntime = {} as SolRentRuntime): SolRentController {
  const {
    getState, getContracts, getChains, t = (zh: string) => zh,
    formatBal = (v: unknown) => String(v ?? '--'),
    shortenAddr = (a: unknown) => String(a || ''),
    toUserFriendlyError = (_e: unknown, zh: string, en: string) => t(zh, en),
    getSwapTokenCatalog = () => [], getSymbolPrice = () => null, openSheet = () => {},
    renderPanel = () => {}, setSummaryText = () => {}, setRefreshBusy = () => {}, setExecBusy = () => {},
    openTxPreview = async () => true, showConfirm = async () => true, verifySecurityAuth = async () => true,
    closeTxFlow = () => {}, createTxStepper = () => null, refreshBalances = async () => {},
    showToast = () => {}, scanTimeoutMs = 10000
  } = runtime;

  let _accounts: SolRentAccount[] = [];
  let _selectedAtas = new Set<string>();
  let _scanSeq = 0;
  let _reclaimInFlight = false;

  const getPlan = (override?: Set<string> | null): SolRentPlan | null => {
    const chains = getChains();
    return chains && typeof chains.selectReclaimAccounts === 'function'
      ? chains.selectReclaimAccounts({ accounts: _accounts, selectedAtas: override || _selectedAtas })
      : null;
  };

  function openSheetFlow(): boolean {
    const wallet = getState()?.getActiveWallet?.();
    if (!wallet || !wallet.solAddress) {
      showToast(t('当前账户暂不支持 Solana 租金回收', 'Solana rent reclaim is not available for this account'));
      return false;
    }
    _accounts = [];
    _selectedAtas = new Set();
    openSheet('sheet-sol-rent');
    scan();
    return true;
  }

  function renderList(): SolRentPlan | null {
    const plan = getPlan();
    if (!plan) return null;
    setSummaryText(buildRentSummaryText({ emptyCount: plan.emptyCount, dustCount: plan.dustCount, t }));
    setExecBusy(plan.selectedCount === 0, buildRentExecuteLabel({ selection: plan, t }));
    renderPanel({ accounts: _accounts, selectedAtas: Array.from(_selectedAtas), loading: false });
    return plan;
  }

  async function scan(): Promise<boolean> {
    const st = getState();
    const wallet = st?.getActiveWallet?.();
    const contracts = getContracts();
    if (!wallet || !wallet.solAddress || !contracts || typeof contracts.scanSolanaReclaimableAccounts !== 'function') return false;
    const scanAccounts = contracts.scanSolanaReclaimableAccounts;

    const scanningLabel = t('扫描中...', 'Scanning...');
    setRefreshBusy(true, scanningLabel);
    setExecBusy(true, scanningLabel);
    setSummaryText(scanningLabel);
    renderPanel({ accounts: [], selectedAtas: [], loading: true });

    const tokenByMint = new Map(getSwapTokenCatalog()
      .filter((item) => String(item.blockchain || '').toLowerCase() === 'sol' && item.contractAddress)
      .map((item) => [String(item.contractAddress), item]));

    const scanSeq = ++_scanSeq;
    const activeWalletId = wallet.id;
    const activeSolAddr = wallet.solAddress;
    const isStale = (): boolean => {
      const cur = st.getActiveWallet?.();
      return scanSeq !== _scanSeq || !cur || cur.id !== activeWalletId || cur.solAddress !== activeSolAddr;
    };

    try {
      const scanPromise = scanAccounts(String(activeSolAddr), {
        priceResolver: (mint: string) => {
          const tk = tokenByMint.get(mint);
          const p = tk ? getSymbolPrice(tk.symbol) : null;
          return p !== null && Number.isFinite(Number(p)) ? Number(p) : null;
        }
      });
      const timeoutPromise = new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error(t('Solana 网络响应超时，请点击刷新重试', 'Solana network timed out, please tap Refresh'))), scanTimeoutMs) as unknown as { unref?: () => void };
        if (timer && typeof timer.unref === 'function') timer.unref();
      });
      const res = await Promise.race([scanPromise, timeoutPromise]) as { accounts?: SolRentAccount[] };
      if (isStale()) return false;
      _accounts = (res.accounts || []).map((acc) => ({ ...acc, symbol: tokenByMint.get(String(acc.mint))?.symbol || shortenAddr(acc.mint) }));
      const chains = getChains();
      const selection = chains && typeof chains.defaultRentSelection === 'function' ? chains.defaultRentSelection(_accounts) : [];
      _selectedAtas = new Set<string>(Array.isArray(selection) ? selection.map((item) => String(item)) : []);
      renderList();
      return true;
    } catch (err) {
      if (isStale()) return false;
      setSummaryText('--');
      setExecBusy(true, t('暂不可回收', 'Unavailable'));
      renderPanel({ accounts: [], selectedAtas: [], loading: false, errorMsg: toUserFriendlyError(err, '扫描失败', 'Scan failed') });
      return false;
    } finally {
      if (scanSeq === _scanSeq) setRefreshBusy(false, t('刷新', 'Refresh'));
    }
  }

  function toggleItem(ataAddress: string, isChecked: boolean): void {
    if (isChecked) _selectedAtas.add(ataAddress);
    else _selectedAtas.delete(ataAddress);
    renderList();
  }

  async function executeReclaim(): Promise<boolean> {
    if (_reclaimInFlight) return false;
    const wallet = getState()?.getActiveWallet?.();
    const contracts = getContracts();
    const plan = getPlan();
    if (!wallet || !plan || plan.selectedCount === 0 || !contracts || typeof contracts.executeSolanaRentReclaim !== 'function') return false;
    const executeReclaimOnChain = contracts.executeSolanaRentReclaim;

    const view = buildRentReclaimView({ selection: plan, t, formatAmount: formatBal });
    _reclaimInFlight = true;
    const reclaimingLabel = t('回收中...', 'Reclaiming...');
    setExecBusy(true, reclaimingLabel, { capturePrev: true });
    let stepper: SolTxStepper | null = null;
    try {
      if (!(await openTxPreview(view.preview))) return false;
      if (view.hasBurn && !(await showConfirm(view.burnConfirmMessage, { danger: true, title: view.preview.title }))) {
        closeTxFlow();
        return false;
      }
      if (!(await verifySecurityAuth(wallet, view.promptText))) { closeTxFlow(); return false; }
      stepper = createTxStepper(t('正在回收 Solana 租金', 'Reclaiming Solana Rent'), view.preview.steps);
      if (stepper) stepper.setStep(0, 'active');
      const res = await executeReclaimOnChain({ wallet, accounts: plan.selected });
      const firstHash = res.txHashes?.[0] || '';
      const successMsg = `${t('已回收', 'Reclaimed')} +${res.reclaimedSol.toFixed(4)} SOL (${res.closedCount} ${t('个账户', 'accounts')})`;
      if (stepper) { stepper.setStep(0, 'done', { txHash: firstHash, chain: 'sol' }); stepper.finish(true, successMsg); }
      showToast(`✅ ${successMsg}${firstHash ? `: ${shortenAddr(firstHash)}` : ''}`);
      await scan();
      refreshBalances(false);
      return true;
    } catch (err) {
      const errMsg = toUserFriendlyError(err, '租金回收失败', 'Rent reclaim failed');
      if (stepper) { stepper.setStep(0, 'error', { error: errMsg }); stepper.finish(false, errMsg); }
      showToast(errMsg);
      await scan().catch(() => {});
      return false;
    } finally {
      _reclaimInFlight = false;
      setExecBusy(_selectedAtas.size === 0, null, { restorePrevIfMatches: reclaimingLabel });
    }
  }

  return {
    openSheet: openSheetFlow, scan, renderList, toggleItem, executeReclaim,
    isReclaimBusy: () => _reclaimInFlight,
    getAccounts: () => _accounts,
    getSelectedAtas: () => Array.from(_selectedAtas)
  };
}

/** 挖矿状态切片（UI store 上的 mining 子树）。 */
export interface MiningStateSlice {
  networkStats?: unknown;
  minerAddress?: unknown;
  loading?: boolean;
  telemetry?: unknown;
  poolKey?: unknown;
  _boundWalletId?: unknown;
  [field: string]: unknown;
}

/** 挖矿控制器状态。 */
export interface MiningUiState {
  mining: MiningStateSlice;
  getActiveWallet?: () => ToolsUiWallet | null;
  [field: string]: unknown;
}

/** 挖矿遥测（只声明控制器读取的键）。 */
export interface MiningTelemetryLike {
  hashrateCurrent?: unknown;
  unpaidBalancePrl?: unknown;
  workersOnlineCount?: unknown;
  [field: string]: unknown;
}

/** Mining Pro API（由 domain/mining 组合根装配）。 */
export interface MiningApiLike {
  fetchNetworkAndPoolTelemetry: () => Promise<unknown>;
  queryMinerDeepStats: (address: string, poolKey: unknown) => Promise<MiningTelemetryLike | null>;
  addSavedMinerAddress: (address: string, label: string, poolHint: unknown) => unknown;
  removeSavedMinerAddress: (address: string) => unknown;
}

/** 挖矿控制器 runtime 注入。 */
export interface MiningControllerRuntime {
  getState: () => MiningUiState;
  getMining?: () => MiningApiLike | null;
  ensureMiningLoaded?: () => Promise<MiningApiLike | null>;
  t?: MiningTranslate;
  formatBal?: (value: unknown) => string;
  toUserFriendlyError?: (err: unknown, zh: string, en: string) => string;
  isStaticWeb?: () => boolean;
  openSheet?: (sheetId: string) => void;
  readAddressInput?: () => string;
  writeAddressInput?: (address: string) => void;
  setQueryBusy?: (busy: boolean, label: string, target?: unknown) => void;
  renderWatchlist?: () => void;
  renderPoolSelector?: () => void;
  renderNetworkBar?: () => void;
  renderTelemetry?: () => void;
  showToast?: (message: string) => void;
}

/** 挖矿控制器。 */
export interface MiningController {
  openSheet: () => Promise<void>;
  refreshNetworkBar: () => Promise<boolean>;
  setPoolKey: (poolKey: unknown) => void;
  selectSavedMiner: (address: string) => void;
  saveCurrentAddress: () => Promise<boolean>;
  removeSavedMiner: (address: string) => Promise<boolean>;
  runDeepQuery: (triggerTarget?: unknown) => Promise<boolean>;
  buildTelemetryView: () => MiningTelemetryView;
}

/** 创建 Deep Mining Pro 控制器（矿工收藏、矿池切换、算力/收益查询代际守卫、静态 Web 提示）。 */
export function createMiningController(runtime: MiningControllerRuntime = {} as MiningControllerRuntime): MiningController {
  const {
    getState, getMining = () => null, ensureMiningLoaded = async () => null,
    t = (zh: string) => zh, formatBal = (v: unknown) => String(v ?? '--'),
    toUserFriendlyError = (_e: unknown, zh: string, en: string) => t(zh, en), isStaticWeb = () => false,
    openSheet = () => {}, readAddressInput = () => '', writeAddressInput = () => {},
    setQueryBusy = () => {}, renderWatchlist = () => {}, renderPoolSelector = () => {},
    renderNetworkBar = () => {}, renderTelemetry = () => {}, showToast = () => {}
  } = runtime;

  let _queryGen = 0;

  async function refreshNetworkBar(): Promise<boolean> {
    const st = getState();
    const mining = getMining() || await ensureMiningLoaded();
    if (!mining) return false;
    try {
      st.mining.networkStats = await mining.fetchNetworkAndPoolTelemetry();
      renderNetworkBar();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function runDeepQuery(triggerTarget: unknown = null): Promise<boolean> {
    const st = getState();
    const mining = getMining() || await ensureMiningLoaded();
    const addr = String(readAddressInput() || '').trim();
    if (!addr) {
      showToast(t('请输入 prl1p... 矿工地址', 'Enter prl1p... miner address'));
      return false;
    }
    if (!mining) return false;
    const myGen = ++_queryGen;
    st.mining.minerAddress = addr;
    st.mining.loading = true;
    st.mining.telemetry = null;
    renderTelemetry();
    setQueryBusy(true, t('查询中...', 'Querying...'), triggerTarget);
    try {
      const tel = await mining.queryMinerDeepStats(addr, st.mining.poolKey);
      if (myGen !== _queryGen) return false;
      st.mining.loading = false;
      st.mining.telemetry = tel;
      renderTelemetry();
      if (tel && tel.hashrateCurrent === null && tel.unpaidBalancePrl === null && (tel.workersOnlineCount === null || tel.workersOnlineCount === 0)) {
        if (isStaticWeb()) showToast(t('网页版暂无法直接连接矿池，请使用原生 App 查看矿机状态', 'Pool status is unavailable in web view; please use the native App'));
      }
      return true;
    } catch (err) {
      if (myGen !== _queryGen) return false;
      st.mining.loading = false;
      renderTelemetry();
      const errMsg = toUserFriendlyError(err, '矿工数据查询失败', 'Miner query failed');
      showToast(isStaticWeb() ? t('网页版暂无法直接连接矿池，请使用原生 App 查看矿机状态', 'Pool status is unavailable in web view; please use the native App') : errMsg);
      return false;
    } finally {
      if (myGen === _queryGen && st.mining.loading) { st.mining.loading = false; renderTelemetry(); }
      if (myGen === _queryGen) setQueryBusy(false, t('查询', 'Query'), triggerTarget);
    }
  }

  async function openSheetFlow(): Promise<void> {
    const st = getState();
    const wallet = st?.getActiveWallet?.();
    const activeId = wallet ? wallet.id : null;
    const walletChanged = Boolean(wallet && st.mining._boundWalletId !== activeId);
    if (walletChanged) { st.mining.telemetry = null; st.mining._boundWalletId = activeId; }
    if (wallet && wallet.address && (!readAddressInput() || walletChanged)) {
      writeAddressInput(String(wallet.address));
      st.mining.minerAddress = wallet.address;
    }
    openSheet('sheet-mining-pro');
    await ensureMiningLoaded();
    renderWatchlist();
    renderPoolSelector();
    renderTelemetry();
    refreshNetworkBar();
    if (readAddressInput() && !st.mining.telemetry) runDeepQuery();
  }

  function setPoolKey(poolKey: unknown): void {
    getState().mining.poolKey = poolKey;
    renderPoolSelector();
    runDeepQuery();
  }

  function selectSavedMiner(addr: string): void {
    writeAddressInput(addr);
    runDeepQuery();
  }

  async function saveCurrentAddress(): Promise<boolean> {
    const mining = getMining() || await ensureMiningLoaded();
    const addr = String(readAddressInput() || '').trim();
    if (!addr || !mining) return false;
    try {
      mining.addSavedMinerAddress(addr, '', getState().mining.poolKey);
      renderWatchlist();
      showToast(t('已加入矿工收藏列表', 'Saved to watchlist'));
      return true;
    } catch (err) {
      showToast(toUserFriendlyError(err, '无效 Pearl 地址', 'Invalid Pearl address'));
      return false;
    }
  }

  async function removeSavedMiner(addr: string): Promise<boolean> {
    const mining = getMining() || await ensureMiningLoaded();
    if (!mining) return false;
    mining.removeSavedMinerAddress(addr);
    renderWatchlist();
    return true;
  }

  function buildTelemetryView(): MiningTelemetryView {
    const st = getState();
    return buildMiningTelemetryView({ telemetry: st.mining.telemetry, poolKey: st.mining.poolKey, t, formatAmount: formatBal });
  }

  return {
    openSheet: openSheetFlow, refreshNetworkBar, setPoolKey, selectSavedMiner,
    saveCurrentAddress, removeSavedMiner, runDeepQuery, buildTelemetryView
  };
}

// 交易预览/步骤条控制器已迁至 src/domain/wallet/tx-flow/ui-controller.mjs；这里保留同名出口，
// 让既有消费者（domain/tools/index.ts → NearCAExecution.toolsUi）继续取到同一实现。
export { createTxFlowUiController } from '../wallet/tx-flow/ui-controller.mjs';
