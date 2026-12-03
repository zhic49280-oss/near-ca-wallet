// Chains 层 · NEAR NEP-145 存储押金链上原语（读押金 / 最低押金 / storage_deposit / storage_unregister 调用形状）。
// 设计要点：
// - 只放「链上口径」：Gas 预算、NEP-145 方法名与参数、storage_balance_bounds 的 min 语义；
// - 不负责候选合约清单、排序汇总、回收金额门槛与用户文案（Domain tools/near-storage.mjs）；
// - 读路径失败一律返回 fetched:false / null（不伪造「未注册」），写路径只构造参数并由调用方注入的
//   `signCall` 广播，本模块自己绝不发写请求；
// - 错误带稳定 code，用户文案由调用方注入 `translate(zh, en)`。

import { NearAccountError, say } from './errors.ts';

/** 通用视图调用端口（contractId + method + args）。 */
type NearStorageViewCall = (contractId: unknown, methodName: string, args: Record<string, unknown>) => Promise<unknown>;

/** 签名广播端口（只负责把构造好的调用发出去）。 */
type NearStorageSignCall = (call: Record<string, unknown>) => Promise<unknown>;

/** NEP-145 相关调用 Gas（yoctoGas，与协议既有常量逐值一致）。 */
export const NEAR_STORAGE_GAS = Object.freeze({
  DEPOSIT: '30000000000000',
  UNREGISTER: '30000000000000'
});

/** storage_deposit 单次押金安全上限（0.2 NEAR）：链上 min 异常时不用离谱金额扣押金。 */
export const NEAR_STORAGE_DEPOSIT_MAX_YOCTO = '200000000000000000000000';

function positiveYocto(depositYocto: unknown, translate: unknown): string {
  const text = String(depositYocto === undefined || depositYocto === null ? '' : depositYocto).trim();
  if (!/^\d+$/.test(text)) {
    throw new NearAccountError(
      'NEAR_STORAGE_DEPOSIT_INVALID',
      say(translate, '存储押金必须是整数 yoctoNEAR', 'Storage deposit must be an integer yocto amount')
    );
  }
  return text;
}

function requireViewPort(viewContractCall: unknown): NearStorageViewCall {
  if (typeof viewContractCall !== 'function') {
    throw new NearAccountError('NEAR_STORAGE_VIEW_REQUIRED', 'viewContractCall is required');
  }
  return viewContractCall as NearStorageViewCall;
}

/** `storage_balance_of` 整形：查询失败 fetched:false（区别于「已确认未注册」）。 */
export async function readStorageDeposit({ viewContractCall, contractId, accountId }: { viewContractCall?: unknown; contractId?: unknown; accountId?: unknown } = {}): Promise<{ fetched: boolean; registered: boolean; total: string | null; available: string | null }> {
  const view = requireViewPort(viewContractCall);
  const account = String(accountId || '').trim();
  let raw = null;
  let fetched = true;
  try {
    raw = await view(contractId, 'storage_balance_of', { account_id: account });
  } catch (_) {
    fetched = false;
  }
  if (!fetched) return { fetched: false, registered: false, total: null, available: null };
  if (raw === null || typeof raw !== 'object') return { fetched: true, registered: false, total: null, available: null };
  const text = String((raw as Record<string, unknown>).total === undefined || (raw as Record<string, unknown>).total === null ? '0' : (raw as Record<string, unknown>).total);
  const registered = /^\d+$/.test(text) && BigInt(text) > 0n;
  return {
    fetched: true,
    registered,
    total: (raw as Record<string, unknown>).total === undefined || (raw as Record<string, unknown>).total === null ? null : String((raw as Record<string, unknown>).total),
    available: (raw as Record<string, unknown>).available === undefined || (raw as Record<string, unknown>).available === null ? null : String((raw as Record<string, unknown>).available)
  };
}

/** `ft_balance_of`：只返回严格十进制串；查询失败返回 null（调用方不得当成 0）。 */
export async function readFtBalanceRaw({ viewContractCall, contractId, accountId }: { viewContractCall?: unknown; contractId?: unknown; accountId?: unknown } = {}): Promise<string | null> {
  const view = requireViewPort(viewContractCall);
  let raw = null;
  try {
    raw = await view(contractId, 'ft_balance_of', { account_id: String(accountId || '').trim() });
  } catch (_) {
    return null;
  }
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  return /^\d+$/.test(text) ? text : null;
}

/** `storage_deposit(account_id, registration_only: true)`：押金由调用方按 NEP-145 口径给出。 */
export function buildStorageDepositCall({ contractId, accountId, depositYocto, translate }: { contractId?: unknown; accountId?: unknown; depositYocto?: unknown; translate?: unknown } = {}): Record<string, unknown> {
  if (!contractId) {
    throw new NearAccountError('NEAR_STORAGE_CONTRACT_REQUIRED', say(translate, '缺少代币合约地址', 'Missing token contract'));
  }
  return {
    receiverId: contractId,
    methodName: 'storage_deposit',
    argsJson: JSON.stringify({ account_id: String(accountId || '').trim(), registration_only: true }),
    gas: NEAR_STORAGE_GAS.DEPOSIT,
    depositYocto: positiveYocto(depositYocto, translate)
  };
}

/** `storage_unregister(force: false)`：只注销空账本回收押金，绝不强制清账。 */
export function buildStorageUnregisterCall({ contractId }: { contractId?: unknown } = {}): Record<string, unknown> {
  return {
    receiverId: contractId,
    methodName: 'storage_unregister',
    argsJson: JSON.stringify({ force: false }),
    gas: NEAR_STORAGE_GAS.UNREGISTER,
    depositYocto: '1'
  };
}

/**
 * 实际押金 = max(调用方给定押金, 合约 `storage_balance_bounds.min`)；链上 min 异常或超过安全上限时
 * 退回调用方给定值（不因为读失败抬高押金）。
 */
export async function resolveStorageDepositYocto({
  viewContractCall,
  contractId,
  depositYocto,
  maxYocto = NEAR_STORAGE_DEPOSIT_MAX_YOCTO,
  translate
}: {
  viewContractCall?: unknown;
  contractId?: unknown;
  depositYocto?: unknown;
  maxYocto?: unknown;
  translate?: unknown;
} = {}): Promise<string> {
  const fallback = positiveYocto(depositYocto, translate);
  if (typeof viewContractCall !== 'function') return fallback;
  let raw = null;
  try {
    raw = await viewContractCall(contractId, 'storage_balance_bounds', {});
  } catch (_) {
    return fallback;
  }
  const min = raw && typeof raw === 'object' ? (raw as { min?: unknown }).min : raw;
  if (min === null || min === undefined || !/^\d+$/.test(String(min))) return fallback;
  const minBig = BigInt(String(min));
  const maxBig = BigInt(String(maxYocto || NEAR_STORAGE_DEPOSIT_MAX_YOCTO));
  if (minBig <= 0n || minBig > maxBig) return fallback;
  const fallbackBig = BigInt(fallback);
  return (minBig > fallbackBig ? minBig : fallbackBig).toString();
}

/**
 * 只在链上明确返回「未注册」时补押金：
 * `readStorageState()` 必须返回 `{fetched, registered}` 形状（由调用方注入 account.mjs 的
 * `queryNearStorageBalance`，区分「确认未注册」与「查询失败」）；读失败或已注册一律不动，
 * 绝不因为网络抖动扣押金。
 */
export async function ensureStorageDeposit({
  readStorageState,
  viewContractCall,
  signCall,
  contractId,
  accountId,
  depositYocto,
  maxYocto = NEAR_STORAGE_DEPOSIT_MAX_YOCTO,
  translate
}: {
  readStorageState?: (() => Promise<{ fetched?: unknown; registered?: unknown } | null>) | null;
  viewContractCall?: unknown;
  signCall?: NearStorageSignCall | null;
  contractId?: unknown;
  accountId?: unknown;
  depositYocto?: unknown;
  maxYocto?: unknown;
  translate?: unknown;
} = {}): Promise<{ sent: boolean; registered: boolean; depositYocto: string | null; txHash?: string }> {
  if (typeof readStorageState !== 'function') {
    throw new NearAccountError('NEAR_STORAGE_STATE_REQUIRED', 'readStorageState is required');
  }
  const state = (await readStorageState()) || {};
  if (!state.fetched || state.registered) return { sent: false, registered: Boolean(state.registered), depositYocto: null };
  const finalDeposit = await resolveStorageDepositYocto({ viewContractCall, contractId, depositYocto, maxYocto, translate });
  if (typeof signCall !== 'function') {
    throw new NearAccountError('NEAR_STORAGE_SIGN_REQUIRED', 'signCall is required');
  }
  const call = buildStorageDepositCall({ contractId, accountId, depositYocto: finalDeposit, translate });
  const txHash = await signCall(call);
  return { sent: true, registered: false, depositYocto: finalDeposit, txHash: (txHash as string | undefined) || '' };
}

/** 注销一个零余额合约的存储账本并回收押金；调用形状（方法名/Gas/deposit）由本模块唯一决定。 */
export async function sendStorageUnregister({ signCall, accountId, contractId }: { signCall?: NearStorageSignCall | null; accountId?: unknown; contractId?: unknown } = {}): Promise<unknown> {
  if (typeof signCall !== 'function') {
    throw new NearAccountError('NEAR_STORAGE_SIGN_REQUIRED', 'signCall is required');
  }
  if (!contractId) {
    throw new NearAccountError('NEAR_STORAGE_CONTRACT_REQUIRED', 'Missing token contract');
  }
  return signCall(buildStorageUnregisterCall({ contractId }));
}

/**
 * NEAR NEP-145 存储押金「扫描 → 选择 → 回收」编排控制器（原 legacy/modules/near-storage.mjs 的最终落点）。
 *
 * 分层归属：
 * - 链上读写（候选扫描、逐合约 storage_balance_of / storage_unregister）由调用方注入的 `contracts` 端口执行，
 *   私钥与签名始终留在 Chains/链适配层，本控制器不接触任何密钥；
 * - 汇总计数与可回收 NEAR 由 Domain tools/near-storage.mjs 计算，经 `pushPanel` 交给 Preact NearStoragePanel；
 * - 本控制器只做状态机：扫描序号防过期、选择态、8s 超时、预览 → 原生鉴权 → 步进器 → toast + 重扫。
 *
 * @param {object} ports getState/getContracts/t/showToast/toUserFriendlyError/shortenAddr/openSheet/
 *   pushPanel/refreshAllBalancesAsync/openTxPreviewModalAsync/verifySecurityAuthAsync/
 *   closeTxFlowModal/createTxStepperController
 */
/** 存储回收钱包记录（只读取 id / NEAR 账户字段）。 */
interface NearStorageWallet {
  id?: unknown;
  nearNamedAccount?: unknown;
  nearAddress?: unknown;
  [field: string]: unknown;
}

/** 全局状态视图（只读取当前钱包）。 */
interface NearStorageStateView {
  getActiveWallet: () => NearStorageWallet | null;
}

/** 存储回收扫描结果单条。 */
interface NearStorageScanAccount {
  isEmpty?: unknown;
  contractId?: unknown;
  depositNear?: unknown;
  [field: string]: unknown;
}

/** 注入的 contracts 出口面（扫描 / 执行回收）。 */
interface NearStorageContractsPort {
  scanNearReclaimableStorageAsync: (accountId: unknown) => Promise<{ accounts?: unknown }>;
  executeNearStorageReclaim: (params: { wallet: NearStorageWallet; contracts: NearStorageScanAccount[] }) => Promise<{ txHashes?: unknown[]; reclaimedCount?: unknown }>;
  [field: string]: unknown;
}

/** 交易步进器视图（只调用 setStep / finish）。 */
interface NearTxStepper {
  setStep: (index: number, state: string, extra?: Record<string, unknown>) => void;
  finish: (success: boolean, message: string) => void;
}

/** `createNearStorageReclaimController` 注入端口（宿主缺少必需项时按名字抛错）。 */
interface NearStorageHostPorts {
  [field: string]: unknown;
}

export function createNearStorageReclaimController(ports: NearStorageHostPorts = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  const host = (name: string) => (typeof p[name] === 'function' ? p[name] as (...args: unknown[]) => unknown : null);
  const requirePort = (name: string) => {
    const fn = host(name);
    if (!fn) throw new Error(`NEAR_STORAGE_HOST_MISSING:${name}`);
    return fn;
  };
  const t = (zh: string, en: string) => requirePort('t')(zh, en) as string;
  const getState = () => requirePort('getState')() as NearStorageStateView;
  const getContracts = () => requirePort('getContracts')() as NearStorageContractsPort | null;
  const showToast = (msg: string) => requirePort('showToast')(msg) as void;
  const toUserFriendlyError = (err: unknown, zh: string, en: string) => requirePort('toUserFriendlyError')(err, zh, en) as string;
  const shortenAddr = (value: string) => requirePort('shortenAddr')(value) as string;
  const openSheet = (id: string) => requirePort('openSheet')(id) as void;
  const pushPanel = (extra?: Record<string, unknown>) => requirePort('pushPanel')(extra) as void;
  const refreshAllBalancesAsync = (fg: boolean) => { const fn = host('refreshAllBalancesAsync'); if (fn) fn(fg); };
  const openTxPreviewModalAsync = (cfg: Record<string, unknown>) => { const fn = host('openTxPreviewModalAsync'); return fn ? fn(cfg) as Promise<boolean> | boolean : true; };
  const verifySecurityAuthAsync = (wallet: unknown, promptText: string) => requirePort('verifySecurityAuthAsync')(wallet, promptText) as Promise<boolean>;
  const closeTxFlowModal = () => { const fn = host('closeTxFlowModal'); if (fn) fn(); };
  const createTxStepperController = (title: string, steps: unknown[]) => { const fn = host('createTxStepperController'); return fn ? fn(title, steps) as NearTxStepper | null : null; };

  let scanAccounts: NearStorageScanAccount[] = [];
  let selectedContracts = new Set<unknown>();
  let scanSeq = 0;
  // 扫描失败文案在下次扫描前保持不变（与迁移前一致：错误态不会被执行流程的收尾重绘冲掉）。
  let errorMsg = '';

  function openNearStorageReclaimSheet() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const nearAcct = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
    if (!wallet || !nearAcct) {
      showToast(t('当前账户暂不支持 NEAR 存储押金回收', 'NEAR storage reclaim is not available for this account'));
      return;
    }
    scanAccounts = [];
    selectedContracts = new Set();
    errorMsg = '';
    openSheet('sheet-near-storage');
    scanNearStorageReclaimUI();
  }

  async function scanNearStorageReclaimUI() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const contracts = getContracts();
    const nearAcct = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
    if (!wallet || !nearAcct || !contracts || typeof contracts.scanNearReclaimableStorageAsync !== 'function') return;

    errorMsg = '';
    pushPanel({ accounts: [], selectedContracts: [], loading: true });

    const currentSeq = ++scanSeq;
    const activeWalletId = wallet.id;
    const isStaleScan = () => {
      const cur = st.getActiveWallet();
      const curAcct = cur ? (cur.nearNamedAccount || cur.nearAddress) : '';
      return currentSeq !== scanSeq || !cur || cur.id !== activeWalletId || curAcct !== nearAcct;
    };

    try {
      const scanPromise = contracts.scanNearReclaimableStorageAsync(nearAcct);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(t('NEAR 网络响应超时，请点击刷新重试', 'NEAR network timed out, please tap Refresh'))), 8000)
      );
      const res = await Promise.race([scanPromise, timeoutPromise]) as { accounts?: unknown } | null;
      if (isStaleScan()) return;
      scanAccounts = Array.isArray(res && res.accounts) ? res!.accounts as NearStorageScanAccount[] : [];
      selectedContracts = new Set(
        scanAccounts
          .filter((acc) => acc.isEmpty)
          .map((acc) => acc.contractId)
      );
      renderNearStorageList();
    } catch (err) {
      if (isStaleScan()) return;
      // 失败时保留上一次扫描结果（与迁移前一致），但列表只显示错误态；执行按钮文案保持不动。
      errorMsg = toUserFriendlyError(err, '扫描失败', 'Scan failed');
      pushPanel({ accounts: [], selectedContracts: [] });
    }
  }

  // 视图委托：壳内节点（summary / 刷新 / 执行按钮）由 Preact 面板写入，本函数只重推视图模型。
  function renderNearStorageList() {
    pushPanel();
  }

  function toggleNearStorageItem(contractId: unknown, isChecked: boolean) {
    if (isChecked) selectedContracts.add(contractId);
    else selectedContracts.delete(contractId);
    renderNearStorageList();
  }

  async function executeNearStorageReclaimUI() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const contracts = getContracts();
    const selected = scanAccounts.filter((a) => a.isEmpty && selectedContracts.has(a.contractId));
    if (!wallet || selected.length === 0 || !contracts || typeof contracts.executeNearStorageReclaim !== 'function') return;

    const totalNear = selected.reduce((s, a) => s + Number(a.depositNear || 0), 0);
    const promptText = `${t('回收 NEAR 存储押金', 'Reclaim NEAR Storage')} (${selected.length} · +${totalNear.toFixed(5)} NEAR)`;
    const nearSteps = [{ title: t('退还 NEAR 存储押金', 'Unregister & reclaim NEAR storage'), chain: 'near' }];
    const nearPreview = {
      title: t('确认回收 NEAR 存储押金', 'Confirm NEAR Storage Reclaim'),
      subtitle: `${selected.length} ${t('个合约', 'contracts')} · +${totalNear.toFixed(5)} NEAR`,
      networkPath: 'NEAR Protocol',
      detailRows: [
        { label: t('选中合约数', 'Selected Contracts'), value: String(selected.length), mono: true },
        { label: t('预计回收', 'Estimated Reclaim'), value: `+${totalNear.toFixed(5)} NEAR`, mono: true, tone: 'emerald' }
      ],
      confirmLabel: t('确认回收', 'Reclaim Storage'),
      steps: nearSteps
    };

    pushPanel({ busy: true });
    let stepper = null;
    try {
      if (!(await openTxPreviewModalAsync(nearPreview))) return;
      if (!(await verifySecurityAuthAsync(wallet, promptText))) {
        closeTxFlowModal();
        return;
      }
      stepper = createTxStepperController(t('正在回收 NEAR 存储押金', 'Reclaiming NEAR Storage'), nearSteps);
      if (stepper) stepper.setStep(0, 'active');
      const res = await contracts.executeNearStorageReclaim({ wallet, contracts: selected });
      const firstHash = res.txHashes && res.txHashes[0] ? res.txHashes[0] as string : '';
      const successMsg = `${t('已回收', 'Reclaimed')} +${totalNear.toFixed(5)} NEAR (${res.reclaimedCount} ${t('个合约', 'contracts')})`;
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: firstHash, chain: 'near' });
        stepper.finish(true, successMsg);
      }
      showToast(`✅ ${successMsg}${firstHash ? `: ${shortenAddr(firstHash)}` : ''}`);
      await scanNearStorageReclaimUI();
      refreshAllBalancesAsync(false);
    } catch (err) {
      const failMsg = toUserFriendlyError(err, '存储押金回收失败', 'Storage reclaim failed');
      if (stepper) {
        stepper.setStep(0, 'error', { error: failMsg });
        stepper.finish(false, failMsg);
      }
      showToast(failMsg);
      await scanNearStorageReclaimUI().catch(() => {});
    } finally {
      renderNearStorageList();
    }
  }

  /** 面板需要的扫描快照（只读）：结果/选择态/错误文案都在控制器侧，由外壳推进 Preact 面板。 */
  function getNearStoragePanelState() {
    return {
      accounts: scanAccounts,
      selectedContracts: Array.from(selectedContracts),
      errorMsg
    };
  }

  return {
    openNearStorageReclaimSheet,
    scanNearStorageReclaimUI,
    renderNearStorageList,
    toggleNearStorageItem,
    executeNearStorageReclaimUI,
    getNearStoragePanelState
  };
}
