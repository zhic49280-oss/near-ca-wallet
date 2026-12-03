// Domain 层 · WalletConnect 请求流程编排（原 src/app/legacy/modules/wc-flow.mjs 的最终落点）。
// 请求处理流程：Domain.authorizeRequest（本地权限裁决，不通过即本地拒绝）→ Domain.planRequest（计划对象）
//   → Chains wc-ports（真实签名/提交）→ 只把签名 / txHash 回给 DApp。
// SDK 生命周期在 src/infra/walletconnect/（经 core.getWcInfra 注入），端口在 src/chains/*/wc-ports.mjs
// （由 ports.getWcChainPorts 注入）；本模块不读私钥、不 import Chains/Infra。
//
// 分层：本模块零 DOM、零全局 —— 输入框/按钮/抽屉的读写全部经 ports.ui 交给旧表面（卡片 UI 由 Preact 渲染）。
import type {
  WcCoreContracts,
  WcCoreFeature,
  WcPendingProposalLike,
  WcSdkClientLike,
  WcSessionOpsLike
} from './wc-core.ts';
import type { EvmChainEntry } from './wc-request.ts';

/** 钱包状态（wc 段必存在：与旧实现一致）。 */
export interface WcFlowStateLike {
  wc: {
    projectId?: string;
    client?: WcSdkClientLike | null;
    pendingRequest?: unknown;
    pendingProposal?: WcPendingProposalLike | null;
    _returnToDAppOnProposalDone?: boolean;
    [key: string]: unknown;
  };
  lang?: string;
  getActiveWallet?: () => Record<string, unknown> | null;
  [key: string]: unknown;
}

/** 流程配置（projectId / 超时 / SDK 脚本地址）。 */
export interface WcFlowConfig {
  timeoutMs?: number;
  defaultProjectId?: string;
  sfk?: unknown;
  jsQrScriptUrl?: unknown;
  [key: string]: unknown;
}

/** Chains 侧端口工厂（由组合根注入；本模块不 import Chains）。 */
export interface WcChainPortsBundle {
  evm?: { createEvmWcPorts(deps: Record<string, unknown>): Record<string, unknown> } | null;
  solana?: { createSolanaWcPorts(deps: Record<string, unknown>): Record<string, unknown> } | null;
  near?: { createNearWcPorts(deps: Record<string, unknown>): Record<string, unknown> } | null;
  [key: string]: unknown;
}

/** DApp 浏览器会话（只读子集：nativeOpen）。 */
export interface WcDappSessionLike {
  nativeOpen?: boolean;
  [key: string]: unknown;
}

/** UI 钩子（输入框/按钮/抽屉；未实现的钩子静默跳过）。 */
export interface WcFlowUiPorts {
  getUriInputValue?: () => string;
  setUriInputValue?: (value: string) => void;
  getProjectIdInputValue?: () => string;
  setProjectIdInputValue?: (value: string) => void;
  beginPairButton?: (label: string) => string;
  endPairButton?: (prevText: string) => void;
  toggleAdvancedDrawer?: () => void;
  setAdvancedDrawerHidden?: (hidden: boolean) => void;
  setSaveButtonBusy?: (busy: boolean, label?: string) => void;
  [key: string]: unknown;
}

/** 宿主端口（组合根在求值时注入）。 */
export interface WcFlowPorts {
  getState: () => WcFlowStateLike;
  t: (zh: string, en: string) => string;
  showToast: (...args: unknown[]) => void;
  getContracts?: (() => WcCoreContracts | null) | null;
  config?: WcFlowConfig;
  core: WcCoreFeature;
  openSheet: (id: string) => void;
  renderHeaderAndHero: (...args: unknown[]) => void;
  verifySecurityAuthAsync?: (wallet: unknown, reason: string) => Promise<boolean> | boolean;
  showConfirmDialogAsync?: (message: string, opts?: unknown) => Promise<boolean> | boolean;
  recordWalletActivity?: (wallet: unknown, entry: unknown) => unknown;
  ensureEthersLoaded?: () => Promise<unknown> | unknown;
  callSolanaRpc?: (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;
  closeAllSheets?: () => void;
  setNativeBrowserOverlayVisible?: (visible: boolean) => Promise<unknown>;
  getDappSession?: (() => WcDappSessionLike | null) | null;
  getWcChains?: (() => unknown) | null;
  getWcChainPorts?: (() => WcChainPortsBundle) | null;
  loadScriptOnce?: unknown;
  ui?: WcFlowUiPorts;
}

/**
 * 创建 WalletConnect 流程能力。
 *
 * @param ports
 *   getState / t / showToast / getContracts / config / core（createWcCoreFeature 实例）/
 *   openSheet / renderHeaderAndHero / verifySecurityAuthAsync / showConfirmDialogAsync /
 *   recordWalletActivity / ensureEthersLoaded / callSolanaRpc / closeAllSheets /
 *   setNativeBrowserOverlayVisible / getDappSession / getWcChains / getWcChainPorts /
 *   ui: { getUriInputValue, setUriInputValue, getProjectIdInputValue, setProjectIdInputValue,
 *         beginPairButton, endPairButton, toggleAdvancedDrawer, setAdvancedDrawerHidden, setSaveButtonBusy }
 * @returns 与迁移前 WC_FLOW_API 同名同形的业务入口（不含宿主注入入口）。
 */
/** 请求生命周期实例（wc-request-flow.createWcRequestFlow 的返回面）。 */
type WcRequestFlowInstance = {
  approveRequest(opts?: { setBusy?: ((busy: boolean) => void) | null }): Promise<void>;
  rejectRequest(): Promise<void>;
};

export function createWcFlowFeature(ports: WcFlowPorts = {} as WcFlowPorts) {
  const p = (ports && typeof ports === 'object' ? ports : {}) as WcFlowPorts;
  const ui = p.ui && typeof p.ui === 'object' ? p.ui : {};
  let requestFlowInstance: WcRequestFlowInstance | null = null;

  const getState = (): WcFlowStateLike => p.getState();
  const t = (zh: string, en: string): string => p.t(zh, en);
  const showToast = (...args: unknown[]): void => p.showToast(...args);
  const getContracts = (): WcCoreContracts | null => (typeof p.getContracts === 'function' ? p.getContracts() : null);
  const config = (): WcFlowConfig => p.config || {};
  const core = (): WcCoreFeature => p.core;
  const flags = (): { proposal: boolean; request: boolean } => core().wcApproval;
  const withWcTimeout = (promise: Promise<unknown>, ms: number, message: string): Promise<unknown> => core().withWcTimeout(promise, ms, message);
  const requireWcDomain = (feature: string) => core().requireWcDomain(feature);
  const wcLifecycle = () => core().wcLifecycle();
  const wcErrorText = (err: unknown, fbZh: string, fbEn: string): string => core().wcErrorText(err, fbZh, fbEn);
  const wcCodeErrorText = (error: unknown): string => core().wcCodeErrorText(error);
  const setWcPairHint = (zh?: unknown, en?: unknown, tone?: unknown): void => core().setWcPairHint(zh, en, tone);
  const setWcPairHintError = (err: unknown, fbZh: string, fbEn: string): void => core().setWcPairHintError(err, fbZh, fbEn);
  const updateWcStatusPill = (zh?: unknown, en?: unknown, ok?: boolean): void => core().updateWcStatusPill(zh, en, ok);
  const renderWcCards = (): void => core().renderWcCards();
  const renderWcSessions = (): void => core().renderWcSessions();
  const renderHeaderAndHero = (...args: unknown[]): void => p.renderHeaderAndHero(...args);
  const getWcWalletRef = (wallet: unknown) => core().getWcWalletRef(wallet);
  const wcSessionStore = () => core().wcSessionStore();
  const wcSessionOps = (): WcSessionOpsLike => core().wcSessionOps();
  const extractWcPairingUri = (raw: unknown): string => core().extractWcPairingUri(raw);
  const isLegacyWcV1Uri = (uri: unknown): boolean => core().isLegacyWcV1Uri(uri);
  const verifySecurityAuthAsync = (wallet: unknown, reason: string) => (p.verifySecurityAuthAsync as (w: unknown, r: string) => Promise<boolean> | boolean)(wallet, reason);
  const showConfirmDialogAsync = (message: string, opts: unknown) => (p.showConfirmDialogAsync as (m: string, o?: unknown) => Promise<boolean> | boolean)(message, opts);
  const recordWalletActivity = (wallet: unknown, entry: unknown) => (p.recordWalletActivity as (w: unknown, e: unknown) => unknown)(wallet, entry);
  const ensureEthersLoaded = () => (p.ensureEthersLoaded as () => Promise<unknown> | unknown)();
  const callSolanaRpc = (method: string, params: unknown, timeoutMs?: number) => (p.callSolanaRpc as (m: string, pr: unknown, tm?: number) => Promise<unknown>)(method, params, timeoutMs);
  const getDappSession = (): WcDappSessionLike | null => (typeof p.getDappSession === 'function' ? p.getDappSession() : null);
  const getWcChains = (): unknown => (typeof p.getWcChains === 'function' ? p.getWcChains() : null);
  const getWcChainPorts = (): WcChainPortsBundle => (typeof p.getWcChainPorts === 'function' ? p.getWcChainPorts() : {});

  /** SDK 生命周期（Infra 唯一实现）：本模块只负责取 projectId 再交给生命周期。 */
  async function ensureWcReady(): Promise<WcSdkClientLike | null> {
    const st = getState();
    const projectId = (st.wc.projectId || config().defaultProjectId as string).trim();
    st.wc.projectId = projectId;
    return wcLifecycle().ensure(projectId);
  }

  function toggleWcAdvancedSettings(): void {
    if (typeof ui.toggleAdvancedDrawer === 'function') ui.toggleAdvancedDrawer();
  }

  async function openWalletConnectSheet(): Promise<void> {
    const st = getState();
    const activePid = (st.wc.projectId || config().defaultProjectId as string).trim();
    st.wc.projectId = activePid;
    if (typeof ui.setProjectIdInputValue === 'function') {
      ui.setProjectIdInputValue(activePid === config().defaultProjectId ? '' : activePid);
    }
    if (typeof ui.setUriInputValue === 'function') ui.setUriInputValue('');
    setWcPairHint('');
    if (typeof ui.setAdvancedDrawerHidden === 'function') ui.setAdvancedDrawerHidden(true);
    renderWcCards();
    renderWcSessions();
    p.openSheet('sheet-walletconnect');
    try {
      await ensureWcReady();
    } catch (e) {
      updateWcStatusPill('初始化失败', 'Init error', false);
      setWcPairHintError(e, '连接初始化失败，请重试', 'Init failed. Please retry.');
    }
  }

  async function saveWalletConnectProjectId(): Promise<void> {
    const st = getState();
    const val = (typeof ui.getProjectIdInputValue === 'function' ? ui.getProjectIdInputValue() : '').trim();
    if (val && val.length < 16) {
      showToast(t('请输入有效的 Project ID', 'Enter a valid Project ID'));
      return;
    }
    if (typeof ui.setSaveButtonBusy === 'function') ui.setSaveButtonBusy(true, t('连接中...', 'Saving...'));
    try {
      // 恢复默认 = 清掉自定义 projectId；保存 = 落 localStorage。两条路径只差 id 与 toast 文案。
      st.wc.projectId = val || config().defaultProjectId;
      if (typeof localStorage !== 'undefined') {
        if (val) localStorage.setItem('near_ca_wc_project_id', val);
        else localStorage.removeItem('near_ca_wc_project_id');
      }
      await withWcTimeout(ensureWcReady(), 15000, t('连接超时，请重试', 'Connection timed out. Please retry.'));
      if (typeof ui.setAdvancedDrawerHidden === 'function') ui.setAdvancedDrawerHidden(true);
      showToast(val
        ? t('✅ WalletConnect 已就绪', '✅ WalletConnect ready')
        : t('✅ 已恢复内置默认 Project ID', '✅ Restored built-in Project ID'));
    } catch (e) {
      showToast(wcErrorText(e, '连接失败', 'Connection failed'));
    } finally {
      if (typeof ui.setSaveButtonBusy === 'function') ui.setSaveButtonBusy(false);
    }
  }

  async function pasteToWcUri(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      if (text && typeof ui.setUriInputValue === 'function') ui.setUriInputValue(text.trim());
    } catch (_) {
      showToast(t('请手动粘贴', 'Please paste manually'));
    }
  }

  async function pairWalletConnectUri(overrideUri?: unknown): Promise<boolean> {
    const st = getState();
    const rawInput = overrideUri !== undefined
      ? String(overrideUri || '')
      : (typeof ui.getUriInputValue === 'function' ? ui.getUriInputValue() : '');
    const uri = extractWcPairingUri(rawInput);
    if (!uri) {
      setWcPairHint('请输入有效的 wc: 链接', 'Paste a valid wc: URI', 'error');
      showToast(t('请输入有效的 wc: 链接', 'Paste a valid wc: URI'));
      return false;
    }
    if (isLegacyWcV1Uri(uri)) {
      const zh = '不支持旧版配对链接，请刷新 DApp 页面重新生成二维码';
      const en = 'Unsupported legacy pairing link. Refresh the DApp and generate a new QR code.';
      setWcPairHint(zh, en, 'error');
      showToast(t(zh, en));
      return false;
    }
    if (typeof ui.setUriInputValue === 'function') ui.setUriInputValue(uri);
    if (!st.wc.projectId) st.wc.projectId = config().defaultProjectId;
    wcLifecycle().clearProposalTimer();
    const prevTxt = typeof ui.beginPairButton === 'function' ? ui.beginPairButton(t('连接中...', 'Pairing...')) : '';
    setWcPairHint('正在连接配对通道...', 'Connecting pairing channel...', 'pending');
    try {
      const client = await withWcTimeout(ensureWcReady(), 15000, t('连接服务初始化超时，请重试', 'Connection service timed out. Please retry.')) as WcSdkClientLike | null;
      if (!client) throw new Error(t('WalletConnect 服务未就绪', 'WalletConnect service unavailable'));
      await withWcTimeout(
        client.core.pairing.pair({ uri }),
        config().timeoutMs as number,
        t('配对请求超时，请检查网络或刷新二维码重试', 'Pairing request timed out. Check network or refresh QR code.'),
      );
      if (!st.wc.pendingProposal) {
        wcLifecycle().startProposalTimer();
        setWcPairHint('已发起配对，正在等待 DApp 授权请求...', 'Pairing sent, waiting for DApp approval request...', 'pending');
      }
      showToast(t('已发起配对，等待 DApp 请求...', 'Pairing sent...'));
      return true;
    } catch (e) {
      wcLifecycle().clearProposalTimer();
      setWcPairHintError(e, '配对失败，请刷新二维码重试', 'Pairing failed. Refresh QR code and retry.');
      showToast(wcErrorText(e, '配对失败，请刷新二维码重试', 'Pairing failed. Refresh QR code and retry.'));
      return false;
    } finally {
      if (typeof ui.endPairButton === 'function') ui.endPairButton(prevTxt);
    }
  }

  async function handleIncomingWcDeepLink(rawUri: unknown, opts: { fromNativeDAppBrowser?: boolean } = {}): Promise<boolean> {
    const uri = extractWcPairingUri(rawUri);
    if (!uri) return false;
    const st = getState();
    if (opts && opts.fromNativeDAppBrowser) {
      if (st && st.wc) st.wc._returnToDAppOnProposalDone = true;
      if (typeof p.setNativeBrowserOverlayVisible === 'function') {
        await p.setNativeBrowserOverlayVisible(false).catch(() => {});
      }
    }
    renderWcCards();
    renderWcSessions();
    p.openSheet('sheet-walletconnect');
    if (typeof ui.setUriInputValue === 'function') ui.setUriInputValue(uri);
    return pairWalletConnectUri(uri);
  }

  function returnToDAppOverlayIfPending(): void {
    const st = getState();
    if (!st || !st.wc || !st.wc._returnToDAppOnProposalDone) return;
    st.wc._returnToDAppOnProposalDone = false;
    const dappSession = getDappSession();
    const nativeDappOpen = dappSession && dappSession.nativeOpen;
    if (!nativeDappOpen || st.wc.pendingRequest) return;
    if (typeof p.closeAllSheets === 'function') p.closeAllSheets();
    if (typeof p.setNativeBrowserOverlayVisible === 'function') p.setNativeBrowserOverlayVisible(true).catch(() => {});
  }

  async function approveWcProposal(): Promise<void> {
    if (flags().proposal) return;
    const st = getState();
    const contracts = getContracts() as WcCoreContracts;
    const proposal = st.wc.pendingProposal;
    const client = st.wc.client;
    const wallet = (st.getActiveWallet as () => Record<string, unknown> | null)();
    if (!proposal || !client || !wallet) return;
    wcLifecycle().clearProposalTimer();
    setWcPairHint('');
    flags().proposal = true;
    // 按钮禁用/loading 由 Preact 读视图模型的 approving 字段，旧层不再碰 DOM。
    renderWcCards();
    try {
      if (!(await verifySecurityAuthAsync(wallet, t('授权 WalletConnect 连接', 'Authorize WalletConnect')))) return;
      await (contracts.ensureWalletSigningKeysAsync as (w: unknown) => Promise<unknown>)(wallet);
      // 命名空间计划唯一实现在 Domain（链无关，只吃地址，不吃密钥）。
      const supportedEvmChainIds = Object.values(contracts.EVM_CHAINS || {}).map((c) => `eip155:${c.chainId}`);
      const namespaces = requireWcDomain('approveWcProposal').planProposalNamespaces({
        proposal,
        walletRef: getWcWalletRef(wallet),
        supportedEvmChainIds
      });

      const approvedSess = await withWcTimeout(
        client.approveSession({ id: proposal.id, namespaces }),
        config().timeoutMs as number,
        t('批准连接超时，请重试', 'Session approval timed out. Please retry.'),
      ) as { topic?: string } | null;
      if (approvedSess && approvedSess.topic) wcSessionOps().bindSessionWallet(approvedSess.topic, wallet.id);
      st.wc.pendingProposal = null;
      renderWcCards();
      renderWcSessions();
      renderHeaderAndHero();
      showToast(t('✅ 已批准 DApp 连接', '✅ DApp approved'));
      returnToDAppOverlayIfPending();
    } catch (e) {
      showToast(wcErrorText(e, '批准失败', 'Approve failed'));
    } finally {
      flags().proposal = false;
      renderWcCards();
    }
  }

  async function rejectWcProposal(): Promise<void> {
    if (flags().proposal) return;
    wcLifecycle().clearProposalTimer();
    setWcPairHint('');
    const st = getState();
    const proposal = st.wc.pendingProposal;
    if (proposal && st.wc.client) {
      try { await st.wc.client.rejectSession({ id: proposal.id, reason: { code: 5000, message: 'User rejected' } }); } catch (_) {}
    }
    st.wc.pendingProposal = null;
    renderWcCards();
    returnToDAppOverlayIfPending();
  }

  /**
   * 组合根：把 Domain 计划对象接到 Chains 端口上。
   * 端口里只把 wallet 直接交给 Chains，返回给 Domain 的只有签名 / 交易哈希；旧层只注入设备验证、确认弹窗与活动记录。
   * 端口工厂唯一实现在各链 wc-ports.mjs（浏览器经 ports.getWcChainPorts 注入，Node 由同一组合根静态 import）。
   */
  function buildWcPorts(wallet: unknown): { evmChains: EvmChainEntry[]; ports: Record<string, unknown> } {
    const contracts = getContracts() as WcCoreContracts;
    const chains = getWcChains();
    const factories = getWcChainPorts();
    const { evm, solana, near } = factories;
    if (!evm || !solana || !near) {
      const err = new Error(t('WalletConnect 签名端口不可用，请更新应用后重试', 'WalletConnect signer ports unavailable; please update the app')) as Error & { code: string };
      err.code = 'WC_CHAINS_UNAVAILABLE';
      throw err;
    }
    const evmChains = Object.entries(contracts.EVM_CHAINS || {}).map(([key, cfg]) => ({ key, chainId: cfg && cfg.chainId, symbol: cfg && cfg.symbol }));
    const deps: Record<string, unknown> = {
      wallet,
      chains,
      contracts,
      translate: t,
      loadEthers: async () => {
        const lib = await ensureEthersLoaded();
        if (!lib) throw new Error(t('EVM 签名库不可用', 'EVM signer unavailable'));
        return lib;
      },
      ensureSigningKeys: (w: unknown) => (contracts.ensureWalletSigningKeysAsync as (wallet: unknown) => Promise<unknown>)(w),
      confirmSecurity: (w: unknown, reason: string) => verifySecurityAuthAsync(w, reason),
      confirmBlind: (message: string, opts: unknown) => showConfirmDialogAsync(message, opts),
      recordActivity: (w: unknown, entry: unknown) => recordWalletActivity(w, entry),
      requestMpc: (args: Record<string, unknown>) => (contracts.requestNearMpcChainSignature as (a: Record<string, unknown>) => Promise<unknown>)({ wallet, ...args }),
      runSolanaRpc: (method: string, params: unknown, timeoutMs?: number) => callSolanaRpc(method, params, timeoutMs),
      rpcPost: (payload: unknown, timeoutMs?: number) => (contracts.nearRpcPostAsync as (p: unknown, t?: number) => Promise<unknown>)(payload, timeoutMs)
    };
    return {
      evmChains,
      ports: {
        ...evm.createEvmWcPorts(deps),
        ...solana.createSolanaWcPorts(deps),
        ...near.createNearWcPorts(deps)
      }
    };
  }

  /** 请求生命周期唯一实现在 Domain（wc-request-flow.ts）：本模块只注入 Chains 端口工厂、文案与忙碌态。 */
  function wcRequestFlow() {
    if (!requestFlowInstance) {
      requestFlowInstance = requireWcDomain('wcRequestFlow').createWcRequestFlow({
        getState,
        getClient: () => {
          const st = getState();
          return st && st.wc ? st.wc.client : null;
        },
        getWallet: () => (getState().getActiveWallet as () => Record<string, unknown> | null)(),
        getWalletRef: getWcWalletRef,
        getSessionWallets: wcSessionStore,
        buildPorts: (wallet: unknown) => buildWcPorts(wallet),
        timeout: withWcTimeout,
        timeoutMs: config().timeoutMs,
        lang: () => core().wcLang(),
        messages: {
          cancelled: ['安全验证未通过，可重试批准或点击拒绝', 'Security verification cancelled. Retry approval or reject.'],
          signed: ['✅ 签名已完成', '✅ Signed'],
          respondTimeout: ['响应签名结果超时，请重试', 'Response timed out. Please retry.']
        },
        ui: {
          renderCards: renderWcCards,
          toastText: (pair: { zh: string; en: string }) => showToast(t(pair.zh, pair.en)),
          toastCode: (error: unknown) => showToast(wcCodeErrorText(error)),
          toastError: (err: unknown) => showToast(wcErrorText(err, '签名失败', 'Sign failed'))
        }
      });
    }
    return requestFlowInstance;
  }

  /** 两个按钮的禁用与「处理中...」由 Preact 读视图模型 approving 字段，旧层不再碰 DOM。 */
  function setWcRequestBusy(busy: unknown): void {
    flags().request = Boolean(busy);
    renderWcCards();
  }

  async function approveWcRequest(): Promise<void> {
    if (flags().request) return;
    return wcRequestFlow().approveRequest({ setBusy: setWcRequestBusy });
  }

  async function rejectWcRequest(): Promise<void> {
    if (flags().request) return;
    return wcRequestFlow().rejectRequest();
  }

  /** 会话断开（Domain 唯一实现）：断开会话 + 清映射 + 排空排队请求 + toast。 */
  async function disconnectWcSession(topic: string): Promise<void> {
    return wcSessionOps().disconnectSession(topic);
  }

  /** 二维码解码库懒加载（Infra 唯一实现）。 */
  async function ensureJsQrLoaded(): Promise<unknown> {
    return core().getWcInfra().loadWcQrModule({ scriptUrl: config().jsQrScriptUrl, loadScript: p.loadScriptOnce, globalObj: config().wcHost });
  }

  return {
    ensureWcReady,
    toggleWcAdvancedSettings,
    openWalletConnectSheet,
    saveWalletConnectProjectId,
    pasteToWcUri,
    pairWalletConnectUri,
    handleIncomingWcDeepLink,
    returnToDAppOverlayIfPending,
    approveWcProposal,
    rejectWcProposal,
    buildWcPorts,
    wcRequestFlow,
    setWcRequestBusy,
    approveWcRequest,
    rejectWcRequest,
    disconnectWcSession,
    ensureJsQrLoaded
  };
}
