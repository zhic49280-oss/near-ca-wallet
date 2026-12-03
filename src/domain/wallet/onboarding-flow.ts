// Domain 层 · 钱包创建、导入、切换、删除与备份面板流程编排。
// 依赖规则：只依赖同层 ./onboarding.ts（或注入的 onboarding 端口），严禁 import UI / Chains / Infra。
// 安全红线：
// 1. 助记词生成与多链密钥派生严格经由注入的 crypto / chain 端口完成；
// 2. Domain 状态与 NearCAState 绝不保存原始助记词或私钥；
// 3. 创建与导入落盘前必须先执行 await ensureVault() 再 saveWallets()。
//
// 类型口径：本模块只做流程编排与字段映射，不参与金额计算；钱包记录与派生字段按迁移前的字符串/数字形状原样透传。
import * as defaultOnboarding from './onboarding.ts';

export const BACKUP_REVEAL_AUTO_HIDE_MS = 30_000;
export const IMPORT_NEAR_DISCOVERY_TIMEOUT_MS = 1500;

/** 带稳定 code 的流程错误（UI 按 code 出提示，不依赖错误文案）。 */
function onboardingError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code?: string };
  err.code = code;
  return err;
}

/** 多链派生结果（crypto/chain 端口产出；Domain 只做字段映射）。 */
export interface DerivedChainKeys {
  nearAddress?: string;
  nearPublicKey?: string;
  nearPrivateKey?: string;
  nearPrivateSeedHex?: string;
  mpcEvmAddress?: string;
  evmAddress?: string;
  solAddress?: string;
  pearlAddress?: string;
  pearlPrivateKeyHex?: string;
  pearlTweakedPrivateKeyHex?: string;
  btcAddress?: string;
  btcPrivateKeyHex?: string;
  btcTweakedPrivateKeyHex?: string;
}

/** 归一化前的钱包记录载荷（含助记词字段，落盘前必须经 normalizeWalletRecord）。 */
export interface WalletRecordPayload {
  id: string;
  name: string;
  mnemonic: string;
  nearNamedAccount: string;
  nearAddress?: string;
  nearPublicKey?: string;
  nearPrivateKey?: string;
  nearPrivateSeedHex?: string;
  mpcEvmAddress?: string;
  evmAddress?: string;
  solAddress?: string;
  solPublicKey?: string;
  address?: string;
  privateKeyHex?: string;
  tweakedPrivateKeyHex?: string;
  btcAddress?: string;
  btcPrivateKeyHex?: string;
  btcTweakedPrivateKeyHex?: string;
  discoveredNearAccounts?: unknown;
}

/** 钱包记录（Domain 只读写这些字段；其余字段由调用方归一化后原样透传）。 */
export type WalletRecordLike = WalletRecordPayload;

/** 创建/导入/切换流程持有的应用状态形状（只读子集 + 瞬时表单对象）。 */
export interface OnboardingStateLike {
  wallets?: WalletRecordLike[];
  activeWalletId?: string | null;
  activeTab?: string;
  pendingMnemonic?: string;
  saveWallets?: () => void;
  getActiveWallet?: () => WalletRecordLike | null;
  normalizeWalletRecord?: (record: WalletRecordPayload) => WalletRecordLike | null;
  swap?: Record<string, unknown>;
  mining?: Record<string, unknown>;
  limit?: Record<string, unknown>;
  perp?: Record<string, unknown>;
  wc?: Record<string, unknown>;
  txModal?: { currentItem?: unknown };
  [key: string]: unknown;
}

/** 引导流程状态机（onboarding.createOnboardingFlow 的返回形状）。 */
export interface OnboardingFlowHandle {
  readonly step: string;
  readonly isAddingAdditionalWallet: boolean;
  openCreate: () => unknown;
  openImport: () => unknown;
  back: () => unknown;
  cancel: () => unknown;
  startAdditional: (mode: string) => unknown;
  reset: () => unknown;
}

/** 面板显隐计划（三块面板永远互斥）。 */
export interface OnboardingPanelPlan {
  choiceHidden: boolean;
  createHidden: boolean;
  importHidden: boolean;
}

/** 首屏可见性计划。 */
export interface OnboardingVisibilityPlan {
  showOnboarding: boolean;
  showNav: boolean;
  hideAppViews: boolean;
  resetSubPanel: boolean;
  syncActiveTab: boolean;
}

/** 助记词结论码。 */
export interface MnemonicCheck {
  code: string;
  wordCount: number;
  invalidCount: number;
  tone: string;
}

/** crypto 引擎的助记词校验结果（只读 valid / words / invalidWords）。 */
export interface MnemonicValidationResult {
  valid: boolean;
  words: string[];
  invalidWords?: string[];
}

/** 提交按钮态计划。 */
export interface OnboardingSubmitButtonPlan {
  disabled: boolean;
  labelKey: string;
}

/** 导入提交落点计划。 */
export interface ImportSubmitPlan {
  action: string;
  dedupe: string;
  clearInputIds: string[];
  toastKey: string;
}

/** 钱包移除计划（只含 id 与判定，不含钱包对象）。 */
export interface WalletRemovalPlan {
  allowed: boolean;
  reason: string;
  deletedActive?: boolean;
  nextActiveWalletId?: string | null;
}

/** 进入/切换钱包后的「表单双清」计划（只含空值与默认值）。 */
export interface WalletSwitchResetPlan {
  expandedSymbol: unknown;
  swap: Record<string, unknown>;
  mining: Record<string, unknown>;
  limit: Record<string, unknown>;
  perp: Record<string, unknown>;
  wc: Record<string, unknown>;
  domValues?: Record<string, string>;
  resumeSwapOrder?: boolean;
  resumePerpSnapshot?: boolean;
  perpOrderFormReset?: Record<string, boolean>;
  limitFormIds?: readonly string[];
  limitFormDefaults?: Record<string, unknown>;
}

/** onboarding.mjs 的模块表面（注入端口可整体替换，故按 keyof 约束名字）。 */
export type OnboardingDomainModule = typeof defaultOnboarding;

/** 流程编排宿主端口（DOM / crypto / chains / UI 全部注入）。 */
export interface OnboardingFlowPorts {
  getState?: () => OnboardingStateLike | null;
  t?: (zh: string, en: string) => string;
  applyPanelPlan?: (plan: OnboardingPanelPlan) => void;
  applyVisibilityPlan?: (plan: OnboardingVisibilityPlan, activeTab: string | null) => void;
  clearPendingMnemonic?: () => void;
  unmountSeedGrid?: () => void;
  isReturningInAdditionalFlow?: () => boolean;
  isChoicePanelHidden?: () => boolean;
  exitAdditionalToApp?: () => void;
  onTransitionIgnored?: (code: unknown) => void;
  deriveAllChainKeysAsync?: (mnemonic: string) => Promise<DerivedChainKeys>;
  discoverNearAccountsByPublicKeyAsync?: (publicKey: string) => Promise<unknown>;
  ensureWalletSigningKeysAsync?: (wallet: WalletRecordLike) => Promise<unknown>;
  generateMnemonic?: (wordCount: number) => unknown;
  showCryptoUnavailableToast?: () => void;
  onGenerateMnemonicError?: (error: unknown) => void;
  setPendingMnemonic?: (phrase: string) => void;
  renderCreateSeed?: (words: string[]) => void;
  enableCreateButton?: () => void;
  getPendingMnemonic?: () => string | null | undefined;
  getCreateNameInput?: () => string | null | undefined;
  setSubmitButtonBusy?: (phase: string, disabled: boolean, label: string) => (() => void) | undefined;
  clearCreateNameInput?: () => void;
  ensureVault?: (st: OnboardingStateLike | null) => Promise<unknown> | unknown;
  saveWallets?: () => void;
  onWalletCreated?: () => void;
  onCreateWalletError?: (error: unknown) => void;
  resetImportPanelUi?: () => void;
  setImportStatus?: (text: string, tone: string) => void;
  validateMnemonic?: (phrase: string) => MnemonicValidationResult | null | undefined;
  getImportPhraseInput?: () => string | null | undefined;
  getImportNameInput?: () => string | null | undefined;
  onInvalidImportMnemonic?: (text: string, check: unknown) => void;
  clearInputIds?: (ids: readonly string[]) => void;
  onImportCompleted?: (toastKey: string) => void;
  onImportWalletError?: (error: unknown) => void;
  closeAllSheets?: () => void;
  showOnboardingOverlay?: () => void;
  beforeTransientStateReset?: (plan: WalletSwitchResetPlan, wallet: WalletRecordLike | null) => void;
  afterTransientStateReset?: (plan: WalletSwitchResetPlan, wallet: WalletRecordLike | null) => void;
  clearPbkdf2Cache?: () => void;
  onWalletSwitched?: (wallet: WalletRecordLike) => void;
  onLastWalletDeleteBlocked?: () => void;
  confirmDeleteWallet?: (wallet: WalletRecordLike | null, walletId: string) => Promise<unknown> | unknown;
  verifyDeleteAuth?: (wallet: WalletRecordLike) => Promise<unknown> | unknown;
  cleanupDeletedWallet?: (wallet: WalletRecordLike | null, walletId: string, deletedActive: boolean) => Promise<unknown> | unknown;
  onWalletDeleted?: (deletedActive: boolean) => void;
  onBackupRevealChanged?: (revealed: boolean) => void;
  verifyBackupAuth?: (wallet: WalletRecordLike) => Promise<unknown> | unknown;
  onOpenBackupSheet?: (wallet: WalletRecordLike) => void;
  getBackupRevealActive?: () => boolean;
  onCopySecretBlocked?: () => void;
  copyText?: (value: string, label: string) => void;
  hasActiveWallet?: () => boolean;
  getActiveTab?: () => string;
  onBackgroundNearDiscovered?: (wallet: WalletRecordLike) => void;
}

/** 编排控制器对外表面。 */
export interface OnboardingController {
  getFlowState: () => { step: string; isAddingAdditionalWallet: boolean };
  isBackupRevealActive: () => boolean;
  renderVisibility: () => OnboardingVisibilityPlan;
  cancelSubPanel: () => void;
  buildWalletFromMnemonic: (mnemonic: string, name?: string, opts?: { awaitDiscoveryMs?: number }) => Promise<WalletRecordLike>;
  openCreateFlow: () => boolean;
  confirmCreateWallet: () => Promise<boolean>;
  openImportFlow: () => void;
  validateImportLive: (raw: string) => MnemonicValidationResult | null;
  confirmImportWallet: () => Promise<boolean>;
  startAdditionalFlow: (mode: string) => void;
  resetPerWalletTransientState: (nextWallet: WalletRecordLike | null) => WalletSwitchResetPlan;
  switchActiveWallet: (walletId: string) => boolean;
  deleteWalletById: (walletId: string) => Promise<boolean>;
  clearBackupAutoHideTimer: () => void;
  setBackupRevealState: (revealed: boolean) => void;
  toggleBackupKeysReveal: () => void;
  openBackupKeysSheet: () => Promise<boolean>;
  copyTextValue: (val: string, label: string, buttonSecretAttr: string, isBackupSheetOpen: boolean, matchesDisplayedSecret: boolean) => boolean;
}

/** 定时器 unref 能力（浏览器端没有，Node 端有）。 */
interface UnrefTimer {
  unref?: () => void;
}

/** 数组化守卫（与旧 `Array.isArray(x) ? x : []` 等价）。 */
function toArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** 端口调用守卫：非函数一律返回 undefined（与旧 `typeof ports[name] === 'function'` 等价）。 */
function invoke<A extends unknown[], R>(fn: ((...args: A) => R) | null | undefined, ...args: A): R | undefined {
  return typeof fn === 'function' ? fn(...args) : undefined;
}

/** 把生成的助记词（数组或空格分隔字符串）整理为展示用词数组。 */
export function resolveGeneratedWordList(rawGenerated: unknown): string[] {
  if (Array.isArray(rawGenerated)) return rawGenerated.map((w) => String(w || '').trim()).filter(Boolean);
  return String(rawGenerated || '').trim().split(/\s+/).filter(Boolean);
}

/** `buildWalletRecordPayload` 入参。 */
export interface BuildWalletRecordInput {
  derived?: DerivedChainKeys;
  name?: string;
  walletCount?: number;
  id?: string;
  mnemonic?: string;
}

/** 构造用于归一化的钱包记录载荷（仅做字段映射，不持久化到 Domain 状态）。 */
export function buildWalletRecordPayload({ derived = {}, name = '', walletCount = 0, id = '', mnemonic = '' }: BuildWalletRecordInput = {}): WalletRecordPayload {
  const idx = Number(walletCount) + 1;
  return {
    id: id || `near_ca_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: String(name || '').trim() || `Account ${idx}`,
    mnemonic: String(mnemonic || '').trim(),
    nearNamedAccount: '',
    nearAddress: derived.nearAddress,
    nearPublicKey: derived.nearPublicKey,
    nearPrivateKey: derived.nearPrivateKey,
    nearPrivateSeedHex: derived.nearPrivateSeedHex,
    mpcEvmAddress: derived.mpcEvmAddress || derived.evmAddress,
    evmAddress: derived.evmAddress,
    solAddress: derived.solAddress,
    solPublicKey: derived.solAddress,
    address: derived.pearlAddress,
    privateKeyHex: derived.pearlPrivateKeyHex,
    tweakedPrivateKeyHex: derived.pearlTweakedPrivateKeyHex,
    btcAddress: derived.btcAddress,
    btcPrivateKeyHex: derived.btcPrivateKeyHex,
    btcTweakedPrivateKeyHex: derived.btcTweakedPrivateKeyHex
  };
}

/** 未显式揭秘备份页时，拦截对屏幕敏感值的复制操作。 */
export function isBackupSecretBlocked({ buttonSecretAttr = '', isRevealActive = false, hasValue = false, isBackupSheetOpen = false, matchesDisplayedSecret = false }: {
  buttonSecretAttr?: string;
  isRevealActive?: boolean;
  hasValue?: boolean;
  isBackupSheetOpen?: boolean;
  matchesDisplayedSecret?: boolean;
} = {}): boolean {
  if (isRevealActive) return false;
  if (buttonSecretAttr === '1') return true;
  return Boolean(hasValue && isBackupSheetOpen && matchesDisplayedSecret);
}

function assignPatch(target: Record<string, unknown> | null | undefined, patch: Record<string, unknown> | null | undefined): void {
  if (!target || !patch) return;
  for (const k of Object.keys(patch)) target[k] = patch[k];
}

/** 把 Domain 双清计划写回钱包瞬时状态对象（不包含任何偏好或密钥）。 */
export function applyWalletSwitchResetToState(st: OnboardingStateLike | null | undefined, plan: WalletSwitchResetPlan | null | undefined): void {
  if (!st || !plan) return;
  st.expandedSymbol = plan.expandedSymbol;
  if (st.swap) assignPatch(st.swap, plan.swap);
  if (st.mining) assignPatch(st.mining, plan.mining);
  if (st.limit) assignPatch(st.limit, plan.limit);
  if (st.perp) assignPatch(st.perp, plan.perp);
  if (st.wc) assignPatch(st.wc, plan.wc);
  if (st.txModal) st.txModal.currentItem = null;
}

/** 创建钱包创建/导入/多钱包管理编排控制器。 */
export function createOnboardingController({ getOnboarding = () => defaultOnboarding, ports = {} }: {
  getOnboarding?: () => Partial<OnboardingDomainModule> | null;
  ports?: OnboardingFlowPorts;
} = {}): OnboardingController {
  const stateOf = (): OnboardingStateLike | null => invoke(ports.getState) || null;
  const obCall = (name: keyof OnboardingDomainModule, ...args: unknown[]): unknown => {
    const injected = typeof getOnboarding === 'function' ? getOnboarding() : null;
    const injectedBag = injected as Record<string, unknown> | null;
    const defaultBag = defaultOnboarding as unknown as Record<string, unknown>;
    const fn = (injectedBag && typeof injectedBag[name] === 'function' ? injectedBag[name] : null)
      || (typeof defaultBag[name] === 'function' ? defaultBag[name] : null);
    if (typeof fn !== 'function') throw Object.assign(new Error(`Onboarding domain unavailable: ${String(name)}`), { code: 'ONBOARDING_DOMAIN_UNAVAILABLE' });
    return (fn as (...a: unknown[]) => unknown)(...args);
  };

  let _flow: OnboardingFlowHandle | null = null;
  let _busy = false;
  let _deletingBusy = false;
  let _backupOpening = false;
  let _backupRevealActive = false;
  let _backupAutoHideTimer: ReturnType<typeof setTimeout> | null = null;

  const flow = (): OnboardingFlowHandle => (_flow = _flow || obCall('createOnboardingFlow') as OnboardingFlowHandle);
  const safeTransition = (action: () => unknown): unknown => {
    try { return action(); } catch (e) { invoke(ports.onTransitionIgnored, (e && (e as { code?: string }).code) || ''); return null; }
  };
  const translate = (zh: string, en: string): string => { const res = invoke(ports.t, zh, en); return res === undefined ? zh : res; };

  function applyPanels(step: string): OnboardingPanelPlan {
    const plan = obCall('buildOnboardingPanelPlan', step) as OnboardingPanelPlan;
    invoke(ports.applyPanelPlan, plan);
    return plan;
  }

  function describeMnemonicCode(raw: unknown, result: unknown): { check: MnemonicCheck; text: string } {
    const wordCount = obCall('countMnemonicWords', raw) as number;
    const check = obCall('classifyMnemonicValidation', result, { wordCount }) as MnemonicCheck;
    return { check, text: obCall('describeMnemonicCheck', check, translate) as string };
  }

  function renderVisibility(): OnboardingVisibilityPlan {
    const st = stateOf();
    const hasWallet = Boolean(st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : invoke(ports.hasActiveWallet));
    const plan = obCall('buildOnboardingVisibilityPlan', { hasWallet, isAddingAdditionalWallet: Boolean(flow().isAddingAdditionalWallet) }) as OnboardingVisibilityPlan;
    const activeTab = plan.syncActiveTab ? obCall('resolveAppTab', st ? st.activeTab : invoke(ports.getActiveTab)) as string : null;
    if (plan.syncActiveTab && st) st.activeTab = activeTab as string;
    invoke(ports.applyVisibilityPlan, plan, activeTab);
    if (plan.resetSubPanel) cancelSubPanel();
    return plan;
  }

  function cancelSubPanel(): void {
    invoke(ports.clearPendingMnemonic);
    invoke(ports.unmountSeedGrid);
    if (invoke(ports.isReturningInAdditionalFlow)) {
      if (invoke(ports.isChoicePanelHidden)) {
        safeTransition(() => flow().back());
        applyPanels(flow().step);
        return;
      }
      safeTransition(() => flow().cancel());
      invoke(ports.exitAdditionalToApp);
      return;
    }
    safeTransition(() => flow().cancel());
    applyPanels('choice');
  }

  async function buildWalletFromMnemonic(mnemonic: string, name = '', { awaitDiscoveryMs = 0 }: { awaitDiscoveryMs?: number } = {}): Promise<WalletRecordLike> {
    if (typeof ports.deriveAllChainKeysAsync !== 'function') {
      throw Object.assign(new Error('Crypto engine unavailable'), { code: 'CRYPTO_ENGINE_UNAVAILABLE' });
    }
    const st = stateOf();
    const derived = await ports.deriveAllChainKeysAsync(mnemonic);
    const rawRecord = buildWalletRecordPayload({ derived, name, walletCount: st && Array.isArray(st.wallets) ? st.wallets.length : 0, mnemonic });
    const normalized = (st && typeof st.normalizeWalletRecord === 'function' ? st.normalizeWalletRecord(rawRecord) : null) || rawRecord;
    if (typeof ports.discoverNearAccountsByPublicKeyAsync !== 'function' || !derived.nearPublicKey) return normalized;

    const discovery = Promise.resolve(ports.discoverNearAccountsByPublicKeyAsync(derived.nearPublicKey)).catch(() => []);
    const applyDiscovered = async (discovered: unknown): Promise<boolean> => {
      const found = toArray<string>(discovered);
      if (found.length === 0 || normalized.nearNamedAccount) return false;
      normalized.nearNamedAccount = found[0];
      normalized.discoveredNearAccounts = discovered;
      if (!String(name || '').trim()) normalized.name = found[0];
      if (typeof ports.ensureWalletSigningKeysAsync === 'function') await Promise.resolve(ports.ensureWalletSigningKeysAsync(normalized)).catch(() => {});
      return true;
    };

    if (awaitDiscoveryMs > 0) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), awaitDiscoveryMs);
        const tr = timer as unknown as UnrefTimer;
        if (tr && typeof tr.unref === 'function') tr.unref();
      });
      const discovered = await Promise.race([discovery, timeout]);
      if (timer) clearTimeout(timer);
      await applyDiscovered(discovered);
      return normalized;
    }
    discovery.then(async (discovered) => { if (await applyDiscovered(discovered)) invoke(ports.onBackgroundNearDiscovered, normalized); }).catch(() => {});
    return normalized;
  }

  function openCreateFlow(): boolean {
    if (typeof ports.generateMnemonic !== 'function') { invoke(ports.showCryptoUnavailableToast); return false; }
    let rawGenerated: unknown;
    try { rawGenerated = ports.generateMnemonic(12); } catch (e) { invoke(ports.onGenerateMnemonicError, e); return false; }
    const words = resolveGeneratedWordList(rawGenerated);
    // 助记词只保存在调用方局部闭包，不存入 Domain 状态或 NearCAState。
    invoke(ports.setPendingMnemonic, words.join(' '));
    invoke(ports.renderCreateSeed, words);
    safeTransition(() => flow().openCreate());
    applyPanels(flow().step);
    invoke(ports.enableCreateButton);
    return true;
  }

  async function confirmCreateWallet(): Promise<boolean> {
    if (_busy) return false;
    const phrase = invoke(ports.getPendingMnemonic);
    if (!phrase) return false;
    const st = stateOf();
    const beforeActiveWalletId = st ? st.activeWalletId : null;
    const name = invoke(ports.getCreateNameInput) || '';
    _busy = true;
    const busyPlan = obCall('buildOnboardingSubmitButtonPlan', 'create') as OnboardingSubmitButtonPlan;
    const restoreBtn = invoke(ports.setSubmitButtonBusy, 'create', busyPlan.disabled, obCall('describeOnboardingSubmitLabel', busyPlan, translate) as string);
    try {
      const wallet = await buildWalletFromMnemonic(phrase, name);
      if (st) { st.wallets!.push(wallet); st.activeWalletId = wallet.id; st.pendingMnemonic = ''; }
      invoke(ports.clearPendingMnemonic);
      invoke(ports.unmountSeedGrid);
      invoke(ports.clearCreateNameInput);
      resetPerWalletTransientState(wallet);
      flow().reset();
      if (st) st.activeTab = 'wallet';
      const vaultReady = await invoke(ports.ensureVault, st);
      if (vaultReady === false) {
        // 没有可用保险柜就不落盘：回滚刚加入的钱包，避免把它丢进无保护的旧存储。
        if (st && Array.isArray(st.wallets)) st.wallets.length = Math.max(0, st.wallets.length - 1);
        if (st) { st.activeWalletId = beforeActiveWalletId; st.activeTab = 'wallet'; }
        throw onboardingError('WALLET_SAVE_BLOCKED_VAULT_NOT_READY', 'secure vault unavailable; wallet creation aborted');
      }
      if (st && typeof st.saveWallets === 'function') st.saveWallets(); else invoke(ports.saveWallets);
      invoke(ports.onWalletCreated);
      return true;
    } catch (e) {
      invoke(ports.onCreateWalletError, e);
      return false;
    } finally {
      _busy = false;
      if (typeof restoreBtn === 'function') restoreBtn();
    }
  }

  function openImportFlow(): void {
    safeTransition(() => flow().openImport());
    applyPanels(flow().step);
    invoke(ports.resetImportPanelUi);
  }

  function validateImportLive(raw: string): MnemonicValidationResult | null {
    const phrase = String(raw || '').trim();
    if (!phrase) { invoke(ports.setImportStatus, '', ''); return null; }
    const res = invoke(ports.validateMnemonic, phrase);
    const { check, text } = describeMnemonicCode(phrase, res);
    invoke(ports.setImportStatus, text, check.tone);
    return res || null;
  }

  async function confirmImportWallet(): Promise<boolean> {
    if (_busy) return false;
    const st = stateOf();
    const beforeActiveWalletId = st ? st.activeWalletId : null;
    const raw = String(invoke(ports.getImportPhraseInput) || '').trim();
    const name = invoke(ports.getImportNameInput) || '';
    const submitPlan = (args: { existingByMnemonic?: boolean; existingByAddress?: boolean }): ImportSubmitPlan => obCall('buildImportSubmitPlan', args) as ImportSubmitPlan;
    const check = invoke(ports.validateMnemonic, raw);
    if (!check || !check.valid) {
      invoke(ports.onInvalidImportMnemonic, check ? describeMnemonicCode(raw, check).text : '', check);
      return false;
    }
    const normalizedPhrase = check.words.join(' ');
    const preExisting = st && Array.isArray(st.wallets) ? st.wallets.find((w) => w && w.mnemonic && String(w.mnemonic).trim() === normalizedPhrase) : null;
    if (preExisting) {
      const plan = submitPlan({ existingByMnemonic: true });
      if (String(name || '').trim()) preExisting.name = String(name).trim();
      st!.activeWalletId = preExisting.id;
      invoke(ports.clearInputIds, plan.clearInputIds);
      resetPerWalletTransientState(preExisting);
      st!.saveWallets!();
      flow().reset();
      st!.activeTab = 'wallet';
      invoke(ports.onImportCompleted, plan.toastKey);
      return true;
    }
    _busy = true;
    const busyPlan = obCall('buildOnboardingSubmitButtonPlan', 'import') as OnboardingSubmitButtonPlan;
    const restoreBtn = invoke(ports.setSubmitButtonBusy, 'import', busyPlan.disabled, obCall('describeOnboardingSubmitLabel', busyPlan, translate) as string);
    try {
      const wallet = await buildWalletFromMnemonic(normalizedPhrase, name, { awaitDiscoveryMs: IMPORT_NEAR_DISCOVERY_TIMEOUT_MS });
      const existing = st && Array.isArray(st.wallets) ? st.wallets.find((w) => w.nearAddress && w.nearAddress === wallet.nearAddress) : null;
      const plan = submitPlan({ existingByAddress: Boolean(existing) });
      const activeTarget = plan.action === 'switch_existing' && existing ? existing : wallet;
      if (plan.action === 'switch_existing' && existing) {
        if (String(name || '').trim()) existing.name = String(name).trim();
        st!.activeWalletId = existing.id;
      } else if (st) {
        st.wallets!.push(wallet);
        st.activeWalletId = wallet.id;
      }
      invoke(ports.clearInputIds, plan.clearInputIds);
      resetPerWalletTransientState(activeTarget);
      const vaultReady = await invoke(ports.ensureVault, st);
      if (vaultReady === false) {
        // 与创建分支同一红线：无保险柜不落盘；恢复导入前的钱包列表与当前钱包。
        if (st && Array.isArray(st.wallets) && !existing) st.wallets.length = Math.max(0, st.wallets.length - 1);
        if (st && existing) st.activeWalletId = beforeActiveWalletId;
        throw onboardingError('WALLET_SAVE_BLOCKED_VAULT_NOT_READY', 'secure vault unavailable; wallet import aborted');
      }
      if (st && typeof st.saveWallets === 'function') st.saveWallets(); else invoke(ports.saveWallets);
      flow().reset();
      if (st) st.activeTab = 'wallet';
      invoke(ports.onImportCompleted, plan.toastKey);
      return true;
    } catch (e) {
      invoke(ports.onImportWalletError, e);
      return false;
    } finally {
      _busy = false;
      if (typeof restoreBtn === 'function') restoreBtn();
    }
  }

  function startAdditionalFlow(mode: string): void {
    invoke(ports.closeAllSheets);
    safeTransition(() => flow().startAdditional(mode));
    invoke(ports.showOnboardingOverlay);
    if (mode === 'create') openCreateFlow();
    else openImportFlow();
  }

  function resetPerWalletTransientState(nextWallet: WalletRecordLike | null): WalletSwitchResetPlan {
    const st = stateOf();
    const plan = obCall('buildWalletSwitchResetPlan', {
      hasWallet: Boolean(nextWallet),
      walletId: (nextWallet && nextWallet.id) || '',
      walletAddress: (nextWallet && nextWallet.address) || ''
    }) as WalletSwitchResetPlan;
    invoke(ports.beforeTransientStateReset, plan, nextWallet);
    applyWalletSwitchResetToState(st, plan);
    invoke(ports.afterTransientStateReset, plan, nextWallet);
    return plan;
  }

  function switchActiveWallet(walletId: string): boolean {
    const st = stateOf();
    const found = st && Array.isArray(st.wallets) ? st.wallets.find((w) => w.id === walletId) : null;
    if (!found) return false;
    invoke(ports.clearPbkdf2Cache);
    st!.activeWalletId = found.id;
    resetPerWalletTransientState(found);
    st!.saveWallets!();
    invoke(ports.closeAllSheets);
    invoke(ports.onWalletSwitched, found);
    return true;
  }

  async function deleteWalletById(walletId: string): Promise<boolean> {
    if (_deletingBusy) return false;
    const st = stateOf();
    const plan = obCall('planWalletRemoval', { wallets: st ? st.wallets : [], activeWalletId: st ? st.activeWalletId : null, walletId }) as WalletRemovalPlan;
    if (!plan.allowed) {
      if (plan.reason === 'last_wallet') invoke(ports.onLastWalletDeleteBlocked);
      return false;
    }
    const target = ((st && st.wallets) || []).find((w) => w && w.id === walletId) || null;
    _deletingBusy = true;
    try {
      if (!(await invoke(ports.confirmDeleteWallet, target, walletId))) return false;
      if (target && !(await invoke(ports.verifyDeleteAuth, target))) return false;
      const recheck = obCall('planWalletRemoval', { wallets: st!.wallets, activeWalletId: st!.activeWalletId, walletId }) as WalletRemovalPlan;
      if (!recheck.allowed) return false;
      invoke(ports.clearPbkdf2Cache);
      st!.wallets = st!.wallets!.filter((w) => w.id !== walletId);
      await invoke(ports.cleanupDeletedWallet, target, walletId, Boolean(recheck.deletedActive));
      if (recheck.deletedActive) {
        st!.activeWalletId = recheck.nextActiveWalletId;
        resetPerWalletTransientState(st!.wallets[0] || null);
      }
      st!.saveWallets!();
      invoke(ports.onWalletDeleted, Boolean(recheck.deletedActive));
      return true;
    } finally {
      _deletingBusy = false;
    }
  }

  function clearBackupAutoHideTimer(): void {
    if (_backupAutoHideTimer) { clearTimeout(_backupAutoHideTimer); _backupAutoHideTimer = null; }
  }

  function setBackupRevealState(revealed: boolean): void {
    _backupRevealActive = Boolean(revealed);
    clearBackupAutoHideTimer();
    if (_backupRevealActive && typeof setTimeout === 'function') {
      _backupAutoHideTimer = setTimeout(() => setBackupRevealState(false), BACKUP_REVEAL_AUTO_HIDE_MS);
      const tr = _backupAutoHideTimer as unknown as UnrefTimer;
      if (tr && typeof tr.unref === 'function') tr.unref();
    }
    invoke(ports.onBackupRevealChanged, _backupRevealActive);
  }

  function toggleBackupKeysReveal(): void { setBackupRevealState(!_backupRevealActive); }

  async function openBackupKeysSheet(): Promise<boolean> {
    if (_backupOpening) return false;
    const st = stateOf();
    const wallet = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
    if (!wallet) return false;
    _backupOpening = true;
    try {
      if (!(await invoke(ports.verifyBackupAuth, wallet))) return false;
      if (typeof ports.ensureWalletSigningKeysAsync === 'function') await Promise.resolve(ports.ensureWalletSigningKeysAsync(wallet)).catch(() => {});
      st!.saveWallets!();
      clearBackupAutoHideTimer();
      _backupRevealActive = false;
      invoke(ports.onOpenBackupSheet, wallet);
      return true;
    } finally {
      _backupOpening = false;
    }
  }

  function copyTextValue(val: string, label: string, buttonSecretAttr: string, isBackupSheetOpen: boolean, matchesDisplayedSecret: boolean): boolean {
    const revealed = typeof ports.getBackupRevealActive === 'function' ? Boolean(ports.getBackupRevealActive()) : _backupRevealActive;
    if (isBackupSecretBlocked({ buttonSecretAttr, isRevealActive: revealed, hasValue: Boolean(val), isBackupSheetOpen: Boolean(isBackupSheetOpen), matchesDisplayedSecret: Boolean(matchesDisplayedSecret) })) {
      invoke(ports.onCopySecretBlocked);
      return false;
    }
    if (val) { invoke(ports.copyText, val, label); return true; }
    return false;
  }

  return {
    getFlowState: () => ({ step: flow().step, isAddingAdditionalWallet: flow().isAddingAdditionalWallet }),
    isBackupRevealActive: () => _backupRevealActive,
    renderVisibility, cancelSubPanel, buildWalletFromMnemonic, openCreateFlow, confirmCreateWallet,
    openImportFlow, validateImportLive, confirmImportWallet, startAdditionalFlow,
    resetPerWalletTransientState, switchActiveWallet, deleteWalletById,
    clearBackupAutoHideTimer, setBackupRevealState, toggleBackupKeysReveal, openBackupKeysSheet, copyTextValue
  };
}
