// Domain 层 · NEAR 访问密钥、换钥、.near 账户注册/绑定、PRL 账户切换与 Hub 视图编排。
// 依赖边界：只依赖同层 ./near-keys.mjs；所有私钥、助记词与种子派生均通过注入的 Chains 端口在
// src/chains/ 内部完成，Domain 状态与视图模型绝不持有或返回任何敏感凭据。
//
// 类型口径：本模块只做流程编排与字段映射，签名/密钥相关字段（nearPublicKey 等）形状保持迁移前不变，
// 只补类型注解；所有宿主副作用（DOM / State / Chains）经调用方注入的函数完成。
import { nearKeyDeleteConfirmText, normalizeNearKeysForDisplay } from './near-keys.mjs';

export const NEAR_KEYS_FLOW_CODES = Object.freeze({
  OK: 'NEAR_KEYS_FLOW_OK',
  BLOCKED: 'NEAR_KEYS_FLOW_BLOCKED',
  CANCELLED: 'NEAR_KEYS_FLOW_CANCELLED',
  SAME_KEY: 'NEAR_KEYS_ROTATE_SAME_KEY',
  SAME_ACCOUNT: 'PRL_SAME_ACCOUNT',
  ALREADY_NAMED: 'NEAR_ALREADY_NAMED',
  INVALID_DOMAIN: 'NEAR_INVALID_DOMAIN',
  STORAGE_WRITE_FAILED: 'NEAR_ROTATE_STORAGE_WRITE_FAILED'
} as const);

const NEAR_BIND_DOMAIN_RE = /^[a-z0-9_-]{2,59}\.(near|tg)$/;
const EVM_BALANCE_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
const LEGACY_EVM_BALANCE_KEYS = ['eth', 'base', 'arb', 'bsc'];

/** 双语翻译函数（由 UI 注入；缺省回落到中文）。 */
export type TranslateFn = (zh: string, en?: string) => string;
/** 地址缩写（head/tail 位数由调用方决定）。 */
export type ShortenFn = (value: unknown, head?: number, tail?: number) => string;
/** 金额展示格式化（digits 为小数位）。 */
export type FormatBalFn = (value: number, digits?: number) => string;
/** 异步流程 toast 输出。 */
export type ToastFn = (message: string) => void;
/** 统一错误文案整形。 */
export type FriendlyErrorFn = (err: unknown, zh?: string, en?: string) => string;

const defaultT: TranslateFn = (zh, en) => String(zh || en || '');
const defaultShorten: ShortenFn = (addr) => String(addr || '');

/** 密钥列表行（near-keys.normalizeNearKeysForDisplay 的展示形状）。 */
export interface NearKeyRow {
  publicKey?: string;
  keyHandle?: string;
  scheme?: string;
  permissionTag?: string;
  permissionLabel?: string;
  isFull?: boolean;
  isCurrent?: boolean;
  canDelete?: boolean;
}

/** 链上访问密钥原始条目（只读子集）。 */
export interface NearKeyAccessEntry {
  public_key?: string;
  publicKey?: string;
  access_key?: { permission?: unknown };
  [key: string]: unknown;
}

/** near-keys.normalizeNearKeysForDisplay 的返回形状。 */
export interface NearKeysDisplayResult {
  items: NearKeyRow[];
  fullAccessCount: number;
  total: number;
  hasKeys: boolean;
}

/** 换钥前的备份风险评估入参（只看公开余额与布尔标志，不接触助记词/私钥）。 */
export interface RotationRiskInput {
  hasMnemonic?: boolean;
  hasCustomPrl?: boolean;
  hasCustomBtc?: boolean;
  hasLocalEvmKey?: boolean;
  hasLocalSolKey?: boolean;
  prlBal?: number | null;
  btcBal?: number | null;
  nativeBalances?: Record<string, unknown> | null;
  erc20Balances?: Record<string, unknown> | null;
  splBalances?: Record<string, unknown> | null;
}

/** 换钥前的备份风险评估结论。 */
export interface RotationRisk {
  needsConfirm: boolean;
  prlUnknown: boolean;
  prlBal: number | null;
  btcUnknown: boolean;
  btcBal: number | null;
  hasLegacyEvmOrSol: boolean;
}

/** 钱包新旧账户快照（只含公开链上标识，不含密钥）。 */
export interface WalletChainRefs {
  nearId?: string;
  mpcEvm?: string;
  evm?: string;
  sol?: string;
}

/** MPC / 命名账户切换后的快照清理计划。 */
export interface MpcClearPlan {
  changed: boolean;
  clearNear: boolean;
  clearEvm: boolean;
  clearSol: boolean;
  evmChainKeys: readonly string[];
}

/** 永续面板账户快照（清理计划可重置）。 */
export interface PerpStateLike {
  account: unknown;
  lastAccountSyncTs: number;
}

/** 钱包对象（本模块只读写这些余额/展示字段；签名与密钥字段原样透传）。 */
export interface WalletLike {
  name?: string;
  nearNamedAccount?: string;
  nearAddress?: string;
  nearPublicKey?: string;
  solAddress?: string;
  btcAddress?: string;
  address?: string;
  evmAddress?: string;
  mpcEvmAddress?: string;
  nearId?: string;
  mpcEvm?: string;
  evm?: string;
  sol?: string;
  qtcDepositAddress?: string;
  qtcDepositAddressAt?: number;
  nativeBalances?: Record<string, unknown>;
  nearNep141Balances?: Record<string, unknown>;
  intentsBalances?: Record<string, unknown>;
  nearStakingPositions?: unknown[];
  erc20Balances?: Record<string, unknown>;
  evmStakingPositions?: unknown[];
  splBalances?: Record<string, unknown>;
  solAtaMints?: unknown;
  solStakingPositions?: unknown[];
  [key: string]: unknown;
}

/** Hub 地址面板视图模型。 */
export interface HubSummaryViewModel {
  identityName: string;
  nearDisplay: string;
  nearBadgeText: string;
  nearBadgeClass: string;
  nearMenuSub: string;
  wcCountText: string;
  wcHidden: boolean;
  addressItems: Array<{ k: string; v: string }>;
  prlBadgeText: string;
  prlBadgeClass: string;
  showRestorePrl: boolean;
}

/** 生物识别状态徽标。 */
export interface BioStatusBadge {
  text: string;
  className: string;
}

/** NEAR 密钥面板增量更新（pushPanel 入参）。 */
export interface NearKeysPanelPatch {
  loading?: boolean;
  unactivated?: boolean | null;
  errorMsg?: string;
  keys?: NearKeyRow[];
  busyKey?: string;
  namedAccount?: string;
}

/** 流程结果（各流程按需填充字段，未用字段缺省）。 */
export interface FlowResult {
  ok: boolean;
  code?: string;
  message?: string;
  txHash?: string | null;
  addTxHash?: string | null;
  deleteTxHash?: string | null;
  accountId?: string;
  address?: string;
  items?: NearKeyRow[];
  unactivated?: boolean;
  fullAccessCount?: number;
  error?: unknown;
  errorMsg?: string;
}

export function isValidNearBindDomain(domain: unknown): boolean {
  return NEAR_BIND_DOMAIN_RE.test(String(domain || '').trim().toLowerCase());
}

/** 删除前置本地校验（红线）：删自己 / 删最后一把完全权限密钥在任何 RPC 与确认弹窗前拒绝。 */
export function resolveNearKeyDeleteBlockage({ targetPublicKeyStr = '', keys = [], t = defaultT }: {
  targetPublicKeyStr?: string;
  keys?: readonly NearKeyRow[];
  t?: TranslateFn;
} = {}): string {
  const tr = typeof t === 'function' ? t : defaultT;
  const target = String(targetPublicKeyStr || '').trim();
  const rows = Array.isArray(keys) ? keys : [];
  if (!target) return tr('请选择要删除的访问密钥', 'Select an access key to delete');
  if (rows.length === 0) return tr('密钥列表尚未加载，请先刷新后再删除', 'Key list not loaded yet; refresh before deleting');
  const row = rows.find((k) => String(k.publicKey || '') === target || String(k.keyHandle || '') === target);
  if (!row) return tr('未找到该访问密钥，请刷新后重试', 'Access key not found; refresh and retry');
  if (row.isCurrent) return tr('不能删除当前钱包正在使用的密钥', 'Cannot delete the key currently in use by this wallet');
  if (row.isFull && rows.filter((k) => k.isFull).length <= 1) {
    return tr('必须至少保留一把完全权限密钥，已阻止删除', 'At least one full-access key must remain; deletion blocked');
  }
  return '';
}

/** 换钥前本地备份风险评估：只看公开余额与布尔标志，不接触助记词或私钥明文。 */
export function assessRotationBackupRisk({
  hasMnemonic = false,
  hasCustomPrl = false,
  hasCustomBtc = false,
  hasLocalEvmKey = false,
  hasLocalSolKey = false,
  prlBal = null,
  btcBal = null,
  nativeBalances = {},
  erc20Balances = {},
  splBalances = {}
}: RotationRiskInput = {}): RotationRisk {
  const nb = nativeBalances && typeof nativeBalances === 'object' ? nativeBalances : {};
  const hasEvmAssets = Boolean(
    hasLocalEvmKey && (LEGACY_EVM_BALANCE_KEYS.some((k) => Number(nb[k]) > 0) || (erc20Balances && Object.keys(erc20Balances).length > 0))
  );
  const hasSolAssets = Boolean(
    hasLocalSolKey && (Number(nb.sol) > 0 || (splBalances && Object.keys(splBalances).length > 0))
  );
  const hasLegacyEvmOrSol = Boolean(hasMnemonic && (hasEvmAssets || hasSolAssets));
  const needsPrl = !hasCustomPrl && (prlBal === null || prlBal > 0);
  const needsBtc = !hasCustomBtc && (btcBal === null || btcBal > 0);
  const needsConfirm = Boolean(hasMnemonic && (needsPrl || needsBtc || hasLegacyEvmOrSol));
  return {
    needsConfirm,
    prlUnknown: needsPrl && prlBal === null,
    prlBal: needsPrl ? prlBal : 0,
    btcUnknown: needsBtc && btcBal === null,
    btcBal: needsBtc ? btcBal : 0,
    hasLegacyEvmOrSol
  };
}

export function buildRotationBackupWarning({ risk = {}, formatBal = (n) => String(n), t = defaultT }: {
  risk?: Partial<RotationRisk> | null;
  formatBal?: FormatBalFn;
  t?: TranslateFn;
} = {}): string {
  if (!risk || !risk.needsConfirm) return '';
  const tr = typeof t === 'function' ? t : defaultT;
  const fmt: FormatBalFn = typeof formatBal === 'function' ? formatBal : (n) => String(n);
  const notes: string[] = [];
  if (risk.prlUnknown) notes.push(tr('PRL (未知/弱网)', 'PRL (unknown/offline)'));
  else if (typeof risk.prlBal === 'number' && risk.prlBal > 0) notes.push(`PRL (${fmt(risk.prlBal, 4)})`);
  if (risk.btcUnknown) notes.push(tr('BTC (未知/弱网)', 'BTC (unknown/offline)'));
  else if (typeof risk.btcBal === 'number' && risk.btcBal > 0) notes.push(`BTC (${fmt(risk.btcBal, 6)})`);
  if (risk.hasLegacyEvmOrSol) notes.push('EVM / Solana');
  if (notes.length === 0) return '';
  return tr(
    `检测到原助记词下的 ${notes.join('、')} 账户仍有资产或记录。更换 NEAR 助记词后，系统将自动保留原助记词/私钥用于继续管理这些资产，请务必备份原助记词。是否继续更换？`,
    `Detected assets/history in ${notes.join(', ')} under your current phrase. Your old phrase/keys will be preserved for those assets; please ensure it is backed up. Continue?`
  );
}

export function buildPrlOverwriteWarning({
  isRestore = false,
  address = '',
  balance = null,
  formatBal = (n) => String(n),
  shortenAddr = defaultShorten,
  t = defaultT
}: {
  isRestore?: boolean;
  address?: string;
  balance?: number | null;
  formatBal?: FormatBalFn;
  shortenAddr?: ShortenFn;
  t?: TranslateFn;
} = {}): string {
  if (balance !== null && !(balance > 0)) return '';
  const tr = typeof t === 'function' ? t : defaultT;
  const fmt: FormatBalFn = typeof formatBal === 'function' ? formatBal : (n) => String(n);
  const short = typeof shortenAddr === 'function' ? shortenAddr(address) : String(address || '');
  const scope = isRestore
    ? tr(`当前独立绑定的 PRL 账户 (${short})`, `Current custom PRL account (${short})`)
    : tr(`当前 PRL 账户 (${short})`, `Current PRL account (${short})`);
  const tail = isRestore
    ? tr('恢复默认前请确认已备份该 PRL 助记词。是否继续？', 'Ensure you have backed up its phrase before restoring default. Continue?')
    : tr('更换前请确认已备份原助记词。是否继续更换？', 'Ensure you have backed up its recovery phrase before switching. Continue?');
  if (balance === null) {
    return isRestore
      ? tr(`无法确认${scope}余额，${tail}`, `Unable to verify balance of ${scope.toLowerCase()}. ${tail}`)
      : tr(`无法确认${scope}余额，${tail}`, `Unable to verify balance of ${scope.toLowerCase()}. ${tail}`);
  }
  return tr(`${scope}仍有 ${fmt(balance, 4)} PRL 余额，${tail}`, `${scope} holds ${fmt(balance, 4)} PRL. ${tail}`);
}

/** 计算 MPC / 命名账户切换后的快照清理计划（纯判定，不改写外部状态）。 */
export function computeMpcClearPlan({ prev = {}, next = {}, hasLocalEvmKey = false, hasLocalSolKey = false }: {
  prev?: WalletChainRefs;
  next?: WalletChainRefs;
  hasLocalEvmKey?: boolean;
  hasLocalSolKey?: boolean;
} = {}): MpcClearPlan {
  const normLower = (v: unknown): string => String(v || '').trim().toLowerCase();
  const prevNearId = normLower(prev.nearId);
  const prevMpcEvm = normLower(prev.mpcEvm);
  const prevEvm = normLower(prev.evm);
  const prevSol = String(prev.sol || '').trim();
  const nextNearId = normLower(next.nearId);
  const nextMpcEvm = normLower(next.mpcEvm);
  const nextEvm = normLower(next.evm);
  const nextSol = String(next.sol || '').trim();

  const mpcEvmChanged = Boolean(nextMpcEvm && prevMpcEvm !== nextMpcEvm);
  const evmActiveChanged = Boolean(!hasLocalEvmKey && nextEvm && prevEvm !== nextEvm);
  const solChanged = Boolean(!hasLocalSolKey && ((nextSol && prevSol !== nextSol) || (nextNearId && prevNearId !== nextNearId)));
  const nearChanged = Boolean(nextNearId && prevNearId !== nextNearId);

  return {
    changed: mpcEvmChanged || evmActiveChanged || solChanged || nearChanged,
    clearNear: nearChanged,
    clearEvm: Boolean(!hasLocalEvmKey && (mpcEvmChanged || evmActiveChanged || nearChanged)),
    clearSol: solChanged,
    evmChainKeys: EVM_BALANCE_KEYS
  };
}

/** 按清理计划清空过期余额/MPC 快照（不接触密钥字段）。 */
export function applyMpcClearPlan(wallet: WalletLike | null | undefined, plan: MpcClearPlan | null | undefined, { perpState = null, emptyNativeBalances = null, syncCompat = null }: {
  perpState?: PerpStateLike | null;
  emptyNativeBalances?: (() => Record<string, unknown>) | null;
  syncCompat?: ((wallet: WalletLike) => void) | null;
} = {}): boolean {
  if (!wallet || !plan || !plan.changed) return false;
  if (perpState) { perpState.account = null; perpState.lastAccountSyncTs = 0; }
  wallet.qtcDepositAddress = '';
  wallet.qtcDepositAddressAt = 0;
  wallet.nativeBalances = wallet.nativeBalances || (typeof emptyNativeBalances === 'function' ? emptyNativeBalances() : {});
  if (plan.clearNear) { wallet.nativeBalances.near = null; wallet.nearNep141Balances = {}; wallet.intentsBalances = {}; wallet.nearStakingPositions = []; }
  if (plan.clearEvm) { plan.evmChainKeys.forEach((ck) => { wallet.nativeBalances![ck] = null; }); wallet.erc20Balances = {}; wallet.evmStakingPositions = []; }
  if (plan.clearSol) { wallet.nativeBalances.sol = null; wallet.splBalances = {}; wallet.solAtaMints = null; wallet.solStakingPositions = []; }
  if (typeof syncCompat === 'function') syncCompat(wallet);
  return true;
}

export function reconcileMpcSnapshots(wallet: WalletLike | null | undefined, { prev = {}, next = {}, hasLocalEvmKey = false, hasLocalSolKey = false, perpState = null, emptyNativeBalances = null, syncCompat = null }: {
  prev?: WalletChainRefs;
  next?: WalletChainRefs;
  hasLocalEvmKey?: boolean;
  hasLocalSolKey?: boolean;
  perpState?: PerpStateLike | null;
  emptyNativeBalances?: (() => Record<string, unknown>) | null;
  syncCompat?: ((wallet: WalletLike) => void) | null;
} = {}): boolean {
  return applyMpcClearPlan(wallet, computeMpcClearPlan({ prev, next, hasLocalEvmKey, hasLocalSolKey }), { perpState, emptyNativeBalances, syncCompat });
}

export function buildNearRegisterToast({ accountId = '', sweptMode = '', t = defaultT }: {
  accountId?: string;
  sweptMode?: string;
  t?: TranslateFn;
} = {}): string {
  const tr = typeof t === 'function' ? t : defaultT;
  if (sweptMode === 'delete_account_full_sweep') {
    return `✅ ${accountId} ${tr('无损注册成功，原账户 100% 余额与押金已归集', 'registered with 100% balance & deposit swept')}`;
  }
  if (sweptMode === 'transfer_kept_ft') {
    return `✅ ${accountId} ${tr('注册成功，NEAR 余额已归集（保留原账户代币）', 'registered & NEAR swept (tokens preserved)')}`;
  }
  return `✅ ${accountId} ${tr('注册成功，全链收款地址已更新', 'registered & multi-chain addresses updated')}`;
}

/** Hub 视图与地址面板所需的纯视图模型（不含私钥/助记词）。 */
export function buildHubSummaryViewModel({
  wallet = {},
  evmAddress = '',
  wcCount = 0,
  isCustomPrl = false,
  shortenAddr = defaultShorten,
  t = defaultT
}: {
  wallet?: WalletLike;
  evmAddress?: string;
  wcCount?: number;
  isCustomPrl?: boolean;
  shortenAddr?: ShortenFn;
  t?: TranslateFn;
} = {}): HubSummaryViewModel {
  const tr = typeof t === 'function' ? t : defaultT;
  const short = typeof shortenAddr === 'function' ? shortenAddr : defaultShorten;
  const named = String(wallet.nearNamedAccount || '').trim();
  const count = Number(wcCount) || 0;
  return {
    identityName: wallet.name || 'Nexus Wallet',
    nearDisplay: named || short(wallet.nearAddress, 10, 8) || '--',
    nearBadgeText: named ? tr('已命名 .near', 'Named .near') : tr('基础账户', 'Standard'),
    nearBadgeClass: named ? 'badge badge-emerald' : 'badge badge-cyan',
    nearMenuSub: named || tr('注册 .near / 链上密钥管理', 'Register .near / Manage Keys'),
    wcCountText: String(count),
    wcHidden: count === 0,
    addressItems: [
      { k: tr('NEAR 主账户', 'NEAR Master Account'), v: named || wallet.nearAddress || '' },
      { k: 'EVM (ETH / Base / ARB / OP / POL / BSC / Arc)', v: evmAddress || '' },
      { k: 'Solana (SOL)', v: wallet.solAddress || '' },
      { k: tr('Bitcoin (BTC 主网)', 'Bitcoin (BTC Mainnet)'), v: wallet.btcAddress || '' },
      { k: tr('Pearl (PRL 主网)', 'Pearl (PRL Mainnet)'), v: wallet.address || '' }
    ],
    prlBadgeText: isCustomPrl ? tr('独立绑定', 'Custom Seed') : tr('默认派生', 'Default'),
    prlBadgeClass: isCustomPrl ? 'badge badge-emerald' : 'badge badge-cyan',
    showRestorePrl: Boolean(isCustomPrl)
  };
}

export function buildBioStatusBadge({ profile = null, hasNativeSecurity = false, t = defaultT }: {
  profile?: { supported?: boolean; platform?: string } | null;
  hasNativeSecurity?: boolean;
  t?: TranslateFn;
} = {}): BioStatusBadge {
  const tr = typeof t === 'function' ? t : defaultT;
  const parts: string[] = [];
  if (profile && profile.supported) parts.push(profile.platform === 'ios' ? 'Face ID / Touch ID' : tr('生物识别', 'Biometrics'));
  if (hasNativeSecurity) parts.push(tr('锁屏密码', 'Passcode'));
  return {
    text: parts.length ? parts.join(' + ') : tr('未设置', 'Not set'),
    className: parts.length ? 'badge badge-emerald' : 'badge badge-cyan'
  };
}

interface GuardedFlowOptions {
  setBusy?: ((busy: boolean) => void) | null;
  toast?: ToastFn | null;
  friendlyError?: FriendlyErrorFn | null;
  fallbackZh: string;
  fallbackEn: string;
  onFinally?: (() => void) | null;
}

/** 统一异步忙态/错误兜底包装器：确保每次返回或异常都在 finally 释放锁。 */
async function runGuardedFlow<T>({ setBusy, toast, friendlyError, fallbackZh, fallbackEn, onFinally }: GuardedFlowOptions, fn: () => Promise<T>): Promise<T | { ok: false; error: unknown }> {
  if (typeof setBusy === 'function') setBusy(true);
  try {
    return await fn();
  } catch (err) {
    if (typeof toast === 'function') {
      toast(typeof friendlyError === 'function' ? friendlyError(err, fallbackZh, fallbackEn) : String((err && (err as Error).message) || err));
    }
    return { ok: false, error: err };
  } finally {
    if (typeof onFinally === 'function') onFinally();
    if (typeof setBusy === 'function') setBusy(false);
  }
}

/** 刷新 NEAR 访问密钥面板编排。 */
export async function runRefreshNearKeysFlow({
  accountId = '', currentPublicKeys = [], namedAccount = '', busyKey = '',
  fetchAccessKeys, pushPanel, setRefreshing, friendlyError, t = defaultT
}: {
  accountId?: string;
  currentPublicKeys?: readonly string[];
  namedAccount?: string;
  busyKey?: string;
  fetchAccessKeys?: ((accountId: string) => Promise<{ exists?: boolean; keys?: NearKeyAccessEntry[] } | null | undefined>) | null;
  pushPanel?: ((patch: NearKeysPanelPatch) => void) | null;
  setRefreshing?: ((busy: boolean) => void) | null;
  friendlyError?: FriendlyErrorFn | null;
  t?: TranslateFn;
} = {}): Promise<FlowResult> {
  const tr = typeof t === 'function' ? t : defaultT;
  if (typeof pushPanel === 'function') pushPanel({ loading: true, unactivated: null, errorMsg: '', keys: [], busyKey: '', namedAccount });
  if (typeof setRefreshing === 'function') setRefreshing(true);
  try {
    if (typeof fetchAccessKeys !== 'function') throw new Error('fetchAccessKeys unavailable');
    const res = await fetchAccessKeys(accountId);
    if (!res || !res.exists || !Array.isArray(res.keys) || res.keys.length === 0) {
      if (typeof pushPanel === 'function') pushPanel({ loading: false, unactivated: true, keys: [] });
      return { ok: true, unactivated: true, items: [] };
    }
    const normalize = normalizeNearKeysForDisplay as (input: {
      keys?: readonly NearKeyAccessEntry[];
      currentPublicKeys?: readonly string[];
      t?: TranslateFn;
    }) => NearKeysDisplayResult;
    const normalized = normalize({ keys: res.keys, currentPublicKeys, t: tr });
    if (typeof pushPanel === 'function') pushPanel({ loading: false, unactivated: false, keys: normalized.items, busyKey, namedAccount });
    return { ok: true, unactivated: false, items: normalized.items, fullAccessCount: normalized.fullAccessCount };
  } catch (err) {
    const msg = typeof friendlyError === 'function' ? friendlyError(err, '查询失败', 'Query failed') : String((err && (err as Error).message) || 'Query failed');
    if (typeof pushPanel === 'function') pushPanel({ loading: false, unactivated: null, keys: [], errorMsg: msg });
    return { ok: false, errorMsg: msg };
  } finally {
    if (typeof setRefreshing === 'function') setRefreshing(false);
  }
}

/** 删除访问密钥流程：本地拦截 → 忙态 → 二次确认 → 生物识别 → 链上删除 → 刷新。 */
export async function runDeleteNearKeyFlow(opts: {
  targetPublicKeyStr?: string;
  keys?: readonly NearKeyRow[];
  confirmDelete?: ((prompt: string) => Promise<boolean> | boolean) | null;
  verifyAuth?: (() => Promise<boolean> | boolean) | null;
  executeDelete?: (publicKey: string) => Promise<{ txHash?: string } | null | undefined>;
  refreshKeys?: (() => Promise<unknown> | unknown) | null;
  setBusyKey?: ((key: string) => void) | null;
  setBusy?: ((busy: boolean) => void) | null;
  toast?: ToastFn | null;
  shortenAddr?: ShortenFn;
  friendlyError?: FriendlyErrorFn | null;
  t?: TranslateFn;
} = {}): Promise<FlowResult> {
  const { targetPublicKeyStr = '', keys = [], confirmDelete, verifyAuth, executeDelete, refreshKeys, setBusyKey, setBusy, toast, shortenAddr = defaultShorten, friendlyError, t = defaultT } = opts;
  const tr = typeof t === 'function' ? t : defaultT;
  const short = typeof shortenAddr === 'function' ? shortenAddr : defaultShorten;
  const blocked = resolveNearKeyDeleteBlockage({ targetPublicKeyStr, keys, t: tr });
  if (blocked) {
    if (typeof toast === 'function') toast(blocked);
    if (typeof setBusy === 'function') setBusy(false);
    return { ok: false, code: NEAR_KEYS_FLOW_CODES.BLOCKED, message: blocked };
  }
  if (typeof setBusyKey === 'function') setBusyKey(String(targetPublicKeyStr || ''));
  return runGuardedFlow({
    setBusy, toast, friendlyError, fallbackZh: '删除密钥失败', fallbackEn: 'Failed to delete key',
    onFinally: () => { if (typeof setBusyKey === 'function') setBusyKey(''); }
  }, async () => {
    const prompt = nearKeyDeleteConfirmText({ publicKey: targetPublicKeyStr, shortenAddr: (pk: unknown) => short(pk, 10, 8), t: tr });
    if (typeof confirmDelete === 'function' && !(await confirmDelete(prompt))) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof verifyAuth === 'function' && !(await verifyAuth())) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof toast === 'function') toast(tr('正在提交删除密钥请求...', 'Removing key...'));
    if (typeof executeDelete !== 'function') throw new Error('executeDelete unavailable');
    const res = await executeDelete(targetPublicKeyStr);
    if (typeof toast === 'function') toast(`✅ ${tr('密钥已删除', 'Key deleted')}: ${short(res && res.txHash, 8, 6)}`);
    if (typeof refreshKeys === 'function') await refreshKeys();
    return { ok: true, txHash: res && res.txHash };
  });
}

/** 仅添加新访问密钥流程：同钥本地拒绝 → 生物识别 → 添加密钥 → 清空输入并刷新。 */
export async function runAddNearKeyOnlyFlow(opts: {
  checkSameKey?: (() => Promise<{ sameKey?: boolean } | null | undefined> | { sameKey?: boolean } | null | undefined) | null;
  verifyAuth?: (() => Promise<boolean> | boolean) | null;
  executeAddKey?: () => Promise<{ addTxHash?: string } | null | undefined>;
  clearInput?: (() => void) | null;
  refreshKeys?: (() => Promise<unknown> | unknown) | null;
  setBusy?: ((busy: boolean) => void) | null;
  toast?: ToastFn | null;
  shortenAddr?: ShortenFn;
  friendlyError?: FriendlyErrorFn | null;
  t?: TranslateFn;
} = {}): Promise<FlowResult> {
  const { checkSameKey = null, verifyAuth, executeAddKey, clearInput, refreshKeys, setBusy, toast, shortenAddr = defaultShorten, friendlyError, t = defaultT } = opts;
  const tr = typeof t === 'function' ? t : defaultT;
  const short = typeof shortenAddr === 'function' ? shortenAddr : defaultShorten;
  return runGuardedFlow({ setBusy, toast, friendlyError, fallbackZh: '添加密钥失败', fallbackEn: 'Failed to add key' }, async () => {
    const conflict = typeof checkSameKey === 'function' ? await checkSameKey() : null;
    if (conflict && conflict.sameKey) {
      const msg = tr('新密钥与当前密钥相同，无需重复添加', 'New key equals the current key; add skipped');
      if (typeof toast === 'function') toast(msg);
      return { ok: false, code: NEAR_KEYS_FLOW_CODES.SAME_KEY, message: msg };
    }
    if (typeof verifyAuth === 'function' && !(await verifyAuth())) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof toast === 'function') toast(tr('正在添加新密钥...', 'Adding new key...'));
    if (typeof executeAddKey !== 'function') throw new Error('executeAddKey unavailable');
    const res = await executeAddKey();
    if (typeof toast === 'function') toast(`✅ ${tr('已添加新密钥（旧密钥保留有效）', 'New key added (old key kept)')}: ${short(res && res.addTxHash, 8, 6)}`);
    if (typeof clearInput === 'function') clearInput();
    if (typeof refreshKeys === 'function') await refreshKeys();
    return { ok: true, addTxHash: res && res.addTxHash };
  });
}

/** 更换 NEAR 主密钥流程：同钥本地拒绝 → 资产备份风险确认 → 生物识别 → 写盘预检 → 换钥 → 落盘。 */
export async function runRotateNearKeyFlow(opts: {
  checkSameKey?: (() => Promise<{ sameKey?: boolean } | null | undefined> | { sameKey?: boolean } | null | undefined) | null;
  loadBackupRisk?: (() => Promise<RotationRiskInput | null | undefined> | RotationRiskInput | null | undefined) | null;
  confirmBackup?: ((message: string) => Promise<boolean> | boolean) | null;
  verifyAuth?: (() => Promise<boolean> | boolean) | null;
  precheckStorage?: (() => boolean) | null;
  ensureSigningKeys?: (() => Promise<unknown>) | null;
  executeRotation?: () => Promise<{ addTxHash?: string; deleteTxHash?: string } | null | undefined>;
  applyRotatedWallet?: ((res: unknown, riskCtx: RotationRiskInput) => Promise<unknown> | unknown) | null;
  saveWallets?: (() => unknown) | null;
  onSaveFailed?: ((savedOk: unknown) => void) | null;
  openBackup?: (() => void) | null;
  clearInput?: (() => void) | null;
  renderAll?: (() => void) | null;
  refreshKeys?: (() => Promise<unknown> | unknown) | null;
  setBusy?: ((busy: boolean) => void) | null;
  setStageText?: ((text: string) => void) | null;
  formatBal?: FormatBalFn;
  shortenAddr?: ShortenFn;
  toast?: ToastFn | null;
  friendlyError?: FriendlyErrorFn | null;
  t?: TranslateFn;
} = {}): Promise<FlowResult> {
  const {
    checkSameKey = null, loadBackupRisk = null, confirmBackup = null, verifyAuth, precheckStorage,
    ensureSigningKeys = null, executeRotation, applyRotatedWallet, saveWallets, onSaveFailed = null, openBackup = null,
    clearInput = null, renderAll = null, refreshKeys = null, setBusy, setStageText = null, formatBal, shortenAddr = defaultShorten, toast, friendlyError, t = defaultT
  } = opts;
  const tr = typeof t === 'function' ? t : defaultT;
  const short = typeof shortenAddr === 'function' ? shortenAddr : defaultShorten;
  return runGuardedFlow({ setBusy, toast, friendlyError, fallbackZh: '更换密钥失败', fallbackEn: 'Key rotation failed' }, async () => {
    const conflict = typeof checkSameKey === 'function' ? await checkSameKey() : null;
    if (conflict && conflict.sameKey) {
      const msg = tr('新密钥与当前密钥相同，无需更换', 'New key equals the current key; rotation skipped');
      if (typeof toast === 'function') toast(msg);
      return { ok: false, code: NEAR_KEYS_FLOW_CODES.SAME_KEY, message: msg };
    }
    const riskCtx = typeof loadBackupRisk === 'function' ? await loadBackupRisk() : null;
    const warnMsg = riskCtx ? buildRotationBackupWarning({ risk: assessRotationBackupRisk(riskCtx), formatBal, t: tr }) : '';
    if (warnMsg && typeof confirmBackup === 'function' && !(await confirmBackup(warnMsg))) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof verifyAuth === 'function' && !(await verifyAuth())) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof setStageText === 'function') setStageText(tr('更换中...', 'Rotating...'));
    if (typeof precheckStorage === 'function' && !precheckStorage()) {
      throw new Error(tr('本地存储空间不足，无法安全保存新助记词，已取消更换', 'Local storage write failed; aborted key rotation for safety'));
    }
    if (typeof ensureSigningKeys === 'function') await ensureSigningKeys().catch(() => {});
    if (typeof toast === 'function') toast(tr('正在更换账户密钥...', 'Rotating account key...'));
    if (typeof executeRotation !== 'function') throw new Error('executeRotation unavailable');
    const res = await executeRotation();
    if (typeof applyRotatedWallet === 'function') await applyRotatedWallet(res, riskCtx || {});
    const savedOk = typeof saveWallets === 'function' ? saveWallets() : true;
    if (savedOk === false) {
      if (typeof onSaveFailed === 'function') onSaveFailed(savedOk);
      else {
        if (typeof toast === 'function') toast(tr('密钥已更换，但本地写入失败！请立即在备份弹窗复制保存新助记词', 'Key rotated, but local save failed! Copy your new phrase immediately'));
        if (typeof openBackup === 'function') openBackup();
      }
    }
    if (typeof toast === 'function') toast(`✅ ${tr('助记词与账户密钥已更换', 'Mnemonic & account key rotated')}: ${short((res && (res.deleteTxHash || res.addTxHash)) || '', 8, 6)}`);
    if (typeof clearInput === 'function') clearInput();
    if (typeof renderAll === 'function') renderAll();
    if (typeof refreshKeys === 'function') await refreshKeys();
    return { ok: true, addTxHash: res && res.addTxHash, deleteTxHash: res && res.deleteTxHash };
  });
}

/** 绑定/替换或恢复默认 PRL 账户流程（确认弹窗先于生物识别）。 */
export async function runPrlAccountSwitchFlow(opts: {
  isRestore?: boolean;
  currentAddress?: string;
  prepareSwitch?: (() => Promise<{ sameAccount?: boolean; address?: string } | null | undefined> | { sameAccount?: boolean; address?: string } | null | undefined) | null;
  checkBalance?: (() => Promise<number | null> | number | null) | null;
  confirmSwitch?: ((message: string) => Promise<boolean> | boolean) | null;
  verifyAuth?: (() => Promise<boolean> | boolean) | null;
  applySwitch?: (prepared: unknown) => Promise<{ address?: string } | null | undefined>;
  saveWallets?: (() => unknown) | null;
  renderAll?: (() => void) | null;
  refreshBalances?: (() => void) | null;
  setBusy?: ((busy: boolean) => void) | null;
  formatBal?: FormatBalFn;
  shortenAddr?: ShortenFn;
  toast?: ToastFn | null;
  friendlyError?: FriendlyErrorFn | null;
  t?: TranslateFn;
} = {}): Promise<FlowResult> {
  const { isRestore = false, currentAddress = '', prepareSwitch, checkBalance, confirmSwitch, verifyAuth, applySwitch, saveWallets, renderAll, refreshBalances, setBusy, formatBal, shortenAddr = defaultShorten, toast, friendlyError, t = defaultT } = opts;
  const tr = typeof t === 'function' ? t : defaultT;
  const short = typeof shortenAddr === 'function' ? shortenAddr : defaultShorten;
  return runGuardedFlow({
    setBusy, toast, friendlyError,
    fallbackZh: isRestore ? '恢复默认 PRL 账户失败' : 'PRL 账户绑定失败',
    fallbackEn: isRestore ? 'Failed to restore default PRL account' : 'Failed to bind PRL account'
  }, async () => {
    const prepared = typeof prepareSwitch === 'function' ? await prepareSwitch() : {};
    if (prepared && prepared.sameAccount) {
      if (typeof toast === 'function') toast(tr('当前已是该 PRL 账户', 'Already using this PRL account'));
      return { ok: false, code: NEAR_KEYS_FLOW_CODES.SAME_ACCOUNT };
    }
    const oldBal = typeof checkBalance === 'function' ? await checkBalance() : 0;
    const warnMsg = buildPrlOverwriteWarning({ isRestore, address: currentAddress, balance: oldBal, formatBal, shortenAddr: short, t: tr });
    if (warnMsg && typeof confirmSwitch === 'function' && !(await confirmSwitch(warnMsg))) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof verifyAuth === 'function' && !(await verifyAuth())) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof applySwitch !== 'function') throw new Error('applySwitch unavailable');
    const applied = await applySwitch(prepared);
    if (typeof saveWallets === 'function') saveWallets();
    if (typeof renderAll === 'function') renderAll();
    const nextAddr = (applied && applied.address) || (prepared && prepared.address) || '';
    if (typeof toast === 'function') {
      toast(`✅ ${isRestore ? tr('已恢复默认派生 PRL 账户', 'Restored default PRL account') : tr('已绑定 PRL 账户', 'PRL account bound')}: ${short(nextAddr, 8, 6)}`);
    }
    if (typeof refreshBalances === 'function') refreshBalances();
    return { ok: true, address: nextAddr };
  });
}

/** 注册 .near 域名流程。 */
export async function runRegisterNearDomainFlow(opts: {
  hasNamedAccount?: boolean;
  namedAccount?: string;
  domain?: string;
  verifyAuth?: ((domain?: string) => Promise<boolean> | boolean) | null;
  registerOnChain?: (domain: string) => Promise<{ accountId: string; sweptMode?: string }>;
  applyNamedAccount?: ((accountId: string) => Promise<unknown> | unknown) | null;
  saveWallets?: (() => unknown) | null;
  renderAll?: (() => void) | null;
  refreshIfOpen?: (() => Promise<unknown> | unknown) | null;
  refreshBalances?: (() => void) | null;
  setBusy?: ((busy: boolean) => void) | null;
  toast?: ToastFn | null;
  friendlyError?: FriendlyErrorFn | null;
  t?: TranslateFn;
} = {}): Promise<FlowResult> {
  const { hasNamedAccount = false, namedAccount = '', domain = '', verifyAuth, registerOnChain, applyNamedAccount, saveWallets, renderAll, refreshIfOpen, refreshBalances, setBusy, toast, friendlyError, t = defaultT } = opts;
  const tr = typeof t === 'function' ? t : defaultT;
  if (hasNamedAccount) {
    if (typeof toast === 'function') toast(tr(`当前钱包已绑定主账户 ${namedAccount}，无需重复注册`, `Account already linked to ${namedAccount}`));
    if (typeof setBusy === 'function') setBusy(false);
    return { ok: false, code: NEAR_KEYS_FLOW_CODES.ALREADY_NAMED };
  }
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!cleanDomain) {
    if (typeof toast === 'function') toast(tr('请输入要注册的 .near 域名', 'Enter .near domain'));
    if (typeof setBusy === 'function') setBusy(false);
    return { ok: false, code: NEAR_KEYS_FLOW_CODES.INVALID_DOMAIN };
  }
  return runGuardedFlow({ setBusy, toast, friendlyError, fallbackZh: '注册失败', fallbackEn: 'Registration failed' }, async () => {
    if (typeof verifyAuth === 'function' && !(await verifyAuth(cleanDomain))) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof registerOnChain !== 'function') throw new Error('registerOnChain unavailable');
    const res = await registerOnChain(cleanDomain);
    if (typeof applyNamedAccount === 'function') await applyNamedAccount(res.accountId);
    if (typeof saveWallets === 'function') saveWallets();
    if (typeof renderAll === 'function') renderAll();
    if (typeof toast === 'function') toast(buildNearRegisterToast({ accountId: res.accountId, sweptMode: res.sweptMode, t: tr }));
    if (typeof refreshIfOpen === 'function') await refreshIfOpen();
    if (typeof refreshBalances === 'function') refreshBalances();
    return { ok: true, accountId: res.accountId };
  });
}

/** 绑定已有 .near / .tg 账户流程（未授权时由 Chains 端口使用外部授权凭据追加当前公钥）。 */
export async function runBindNearDomainFlow(opts: {
  domain?: string;
  hasAuthSecret?: boolean;
  verifyAuth?: ((domain?: string) => Promise<boolean> | boolean) | null;
  ensureSigningKeys?: (() => Promise<unknown>) | null;
  checkKeyAuthorized?: (domain: string) => Promise<{ authorized?: boolean } | null | undefined>;
  authorizeWithSecret?: (domain: string) => Promise<unknown>;
  applyNamedAccount?: ((accountId: string) => Promise<unknown> | unknown) | null;
  clearAuthUi?: (() => void) | null;
  saveWallets?: (() => unknown) | null;
  renderAll?: (() => void) | null;
  refreshIfOpen?: (() => Promise<unknown> | unknown) | null;
  refreshBalances?: (() => void) | null;
  setBusy?: ((busy: boolean) => void) | null;
  toast?: ToastFn | null;
  friendlyError?: FriendlyErrorFn | null;
  t?: TranslateFn;
} = {}): Promise<FlowResult> {
  const { domain = '', hasAuthSecret = false, verifyAuth, ensureSigningKeys, checkKeyAuthorized, authorizeWithSecret, applyNamedAccount, clearAuthUi, saveWallets, renderAll, refreshIfOpen, refreshBalances, setBusy, toast, friendlyError, t = defaultT } = opts;
  const tr = typeof t === 'function' ? t : defaultT;
  const cleanDomain = String(domain || '').trim().toLowerCase();
  if (!isValidNearBindDomain(cleanDomain)) {
    if (typeof toast === 'function') toast(tr('请输入有效的 .near / .tg 账号', 'Enter a valid .near / .tg account'));
    if (typeof setBusy === 'function') setBusy(false);
    return { ok: false, code: NEAR_KEYS_FLOW_CODES.INVALID_DOMAIN };
  }
  return runGuardedFlow({ setBusy, toast, friendlyError, fallbackZh: '绑定失败', fallbackEn: 'Bind failed' }, async () => {
    if (typeof verifyAuth === 'function' && !(await verifyAuth(cleanDomain))) return { ok: false, code: NEAR_KEYS_FLOW_CODES.CANCELLED };
    if (typeof ensureSigningKeys === 'function') await ensureSigningKeys();
    if (typeof checkKeyAuthorized !== 'function') throw new Error('checkKeyAuthorized unavailable');
    const authStatus = await checkKeyAuthorized(cleanDomain);
    if (!authStatus || !authStatus.authorized) {
      if (!hasAuthSecret) {
        throw new Error(tr('该 .near 账号尚未授权当前钱包公钥；请在下方填入该 .near 的原助记词或私钥以自动授权绑定', 'Current wallet key is not authorized on this .near account. Paste its original mnemonic or private key below to auto-authorize.'));
      }
      if (typeof toast === 'function') toast(tr('正在授权当前钱包绑定该 .near 账号...', 'Authorizing current wallet on .near account...'));
      if (typeof authorizeWithSecret !== 'function') throw new Error('authorizeWithSecret unavailable');
      await authorizeWithSecret(cleanDomain);
    }
    if (typeof applyNamedAccount === 'function') await applyNamedAccount(cleanDomain);
    if (typeof clearAuthUi === 'function') clearAuthUi();
    if (typeof saveWallets === 'function') saveWallets();
    if (typeof renderAll === 'function') renderAll();
    if (typeof toast === 'function') toast(`✅ ${tr('已绑定主账户', 'Bound master account')}: ${cleanDomain}`);
    if (typeof refreshIfOpen === 'function') await refreshIfOpen();
    if (typeof refreshBalances === 'function') refreshBalances();
    return { ok: true, accountId: cleanDomain };
  });
}
