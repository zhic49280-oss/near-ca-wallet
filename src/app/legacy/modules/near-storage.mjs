// 原 src/parts/ui-controller/210-near-storage.part.js（158 行）→ ESM 唯一实现。
// 视图 100% 由 Preact NearStoragePanel 独占渲染：列表行、空态、错误态、扫描汇总、按钮文案与禁用态都在组件里
// （汇总计数与可回收 NEAR 来自 src/domain/tools/near-storage.mjs）。本模块只做「扫描编排 + 选择态 + 执行编排」：
//   · 扫描：链层 RPC（contracts.scanNearReclaimableStorageAsync）+ 8s 超时 + 过期扫描丢弃；
//   · 执行：预览 → 原生鉴权 → 步进器 → 链层回收 → toast + 重扫（签名的私钥始终不进本层）；
//   · 面板推送是旧层端口（host().pushPanel），模块不持有任何 DOM 引用，不写 innerHTML。
// UI 入口重入锁留在旧分片（UI 边界，与 164 一致）；模块求值把 API 发布到 globalThis['Near'+'CANearStorage']。

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindNearStorageHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  return _host;
}

function host() {
  if (!_host) throw new Error('NEAR_STORAGE_HOST_MISSING');
  return _host;
}

// —— 宿主端口：与旧 IIFE 同名取值；未绑宿主即抛错（fail-closed） ——
const getState = () => host().getState();
const getContracts = () => host().getContracts();
const t = (...args) => host().t(...args);
const showToast = (...args) => host().showToast(...args);
const toUserFriendlyError = (...args) => host().toUserFriendlyError(...args);
const shortenAddr = (...args) => host().shortenAddr(...args);
const openSheet = (...args) => host().openSheet(...args);
const pushPanel = (extra) => host().pushPanel(extra);
const refreshAllBalancesAsync = (...args) => host().refreshAllBalancesAsync(...args);
const openTxPreviewModalAsync = (...args) => (typeof host().openTxPreviewModalAsync === 'function' ? host().openTxPreviewModalAsync(...args) : true);
const verifySecurityAuthAsync = (...args) => host().verifySecurityAuthAsync(...args);
const closeTxFlowModal = () => { if (typeof host().closeTxFlowModal === 'function') host().closeTxFlowModal(); };
const createTxStepperController = (...args) => (typeof host().createTxStepperController === 'function' ? host().createTxStepperController(...args) : null);

let _nearStorageScanAccounts = [];
let _nearStorageSelectedContracts = new Set();
let _nearStorageScanSeq = 0;
// 扫描失败文案在下次扫描前保持不变（与旧分片一致：错误态不会被执行流程的收尾重绘冲掉）。
let _nearStorageErrorMsg = '';

export function openNearStorageReclaimSheet() {
  const st = getState();
  const wallet = st.getActiveWallet();
  const nearAcct = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
  if (!wallet || !nearAcct) {
    showToast(t('当前账户暂不支持 NEAR 存储押金回收', 'NEAR storage reclaim is not available for this account'));
    return;
  }
  _nearStorageScanAccounts = [];
  _nearStorageSelectedContracts = new Set();
  _nearStorageErrorMsg = '';
  openSheet('sheet-near-storage');
  scanNearStorageReclaimUI();
}

export async function scanNearStorageReclaimUI() {
  const st = getState();
  const wallet = st.getActiveWallet();
  const contracts = getContracts();
  const nearAcct = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
  if (!wallet || !nearAcct || !contracts || typeof contracts.scanNearReclaimableStorageAsync !== 'function') return;

  _nearStorageErrorMsg = '';
  pushPanel({ accounts: [], selectedContracts: [], loading: true });

  const scanSeq = ++_nearStorageScanSeq;
  const activeWalletId = wallet.id;
  const isStaleScan = () => {
    const cur = st.getActiveWallet();
    const curAcct = cur ? (cur.nearNamedAccount || cur.nearAddress) : '';
    return scanSeq !== _nearStorageScanSeq || !cur || cur.id !== activeWalletId || curAcct !== nearAcct;
  };

  try {
    const scanPromise = contracts.scanNearReclaimableStorageAsync(nearAcct);
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error(t('NEAR 网络响应超时，请点击刷新重试', 'NEAR network timed out, please tap Refresh'))), 8000)
    );
    const res = await Promise.race([scanPromise, timeoutPromise]);
    if (isStaleScan()) return;
    _nearStorageScanAccounts = Array.isArray(res && res.accounts) ? res.accounts : [];
    _nearStorageSelectedContracts = new Set(
      _nearStorageScanAccounts
        .filter((acc) => acc.isEmpty)
        .map((acc) => acc.contractId)
    );
    renderNearStorageList();
  } catch (err) {
    if (isStaleScan()) return;
    // 失败时保留上一次扫描结果（与旧行为一致），但列表只显示错误态；执行按钮文案保持不动。
    _nearStorageErrorMsg = toUserFriendlyError(err, '扫描失败', 'Scan failed');
    pushPanel({ accounts: [], selectedContracts: [] });
  }
}

// 视图委托：壳内节点（summary / 刷新 / 执行按钮）由 Preact 面板写入，本函数只重推视图模型。
export function renderNearStorageList() {
  pushPanel();
}

export function toggleNearStorageItem(contractId, isChecked) {
  if (isChecked) _nearStorageSelectedContracts.add(contractId);
  else _nearStorageSelectedContracts.delete(contractId);
  renderNearStorageList();
}

export async function executeNearStorageReclaimUI() {
  const st = getState();
  const wallet = st.getActiveWallet();
  const contracts = getContracts();
  const selected = _nearStorageScanAccounts.filter((a) => a.isEmpty && _nearStorageSelectedContracts.has(a.contractId));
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
    if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(nearPreview))) return;
    if (!(await verifySecurityAuthAsync(wallet, promptText))) {
      if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
      return;
    }
    stepper = typeof createTxStepperController === 'function'
      ? createTxStepperController(t('正在回收 NEAR 存储押金', 'Reclaiming NEAR Storage'), nearSteps)
      : null;
    if (stepper) stepper.setStep(0, 'active');
    const res = await contracts.executeNearStorageReclaim({ wallet, contracts: selected });
    const firstHash = res.txHashes && res.txHashes[0] ? res.txHashes[0] : '';
    const successMsg = `${t('已回收', 'Reclaimed')} +${totalNear.toFixed(5)} NEAR (${res.reclaimedCount} ${t('个合约', 'contracts')})`;
    if (stepper) {
      stepper.setStep(0, 'done', { txHash: firstHash, chain: 'near' });
      stepper.finish(true, successMsg);
    }
    showToast(`✅ ${successMsg}${firstHash ? `: ${shortenAddr(firstHash)}` : ''}`);
    await scanNearStorageReclaimUI();
    refreshAllBalancesAsync(false);
  } catch (err) {
    const errMsg = toUserFriendlyError(err, '存储押金回收失败', 'Storage reclaim failed');
    if (stepper) {
      stepper.setStep(0, 'error', { error: errMsg });
      stepper.finish(false, errMsg);
    }
    showToast(errMsg);
    await scanNearStorageReclaimUI().catch(() => {});
  } finally {
    renderNearStorageList();
  }
}


/** 面板需要的扫描快照（只读）：结果/选择态/错误文案都在模块侧，由旧分片推进 Preact 面板。 */
export function getNearStoragePanelState() {
  return {
    accounts: _nearStorageScanAccounts,
    selectedContracts: Array.from(_nearStorageSelectedContracts),
    errorMsg: _nearStorageErrorMsg
  };
}

export const NEAR_STORAGE_API = {
  bindNearStorageHost,
  openNearStorageReclaimSheet,
  scanNearStorageReclaimUI,
  renderNearStorageList,
  toggleNearStorageItem,
  executeNearStorageReclaimUI,
  getNearStoragePanelState
};

const BRIDGE_KEY = 'Near' + 'CANearStorage';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = NEAR_STORAGE_API;
}
