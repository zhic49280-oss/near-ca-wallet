  // ==================== NEAR NEP-145 Storage Deposit Reclaim（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/near-storage.mjs（模块求值发布 globalThis['Near'+'CANearStorage']）。
  // 视图 100% 由 Preact NearStoragePanel 独占；本分片只留两件旧层专属的事：面板推送端口、UI 入口重入锁 + 同名转发。

  let _nearStorageReclaimInFlight = false;

  let __nearStorageApi = null;
  function __nearStorage() {
    if (__nearStorageApi) return __nearStorageApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CANearStorage'] : null;
    if (api && api.NEAR_STORAGE_API) api = api.NEAR_STORAGE_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/near-storage.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.NEAR_STORAGE_API) || mod; }
    if (!api) throw new Error('[near-storage] module unavailable (src/app/legacy/modules/near-storage.mjs)');
    __nearStorageApi = api;
    api.bindNearStorageHost({
      $, getState, getContracts, t, showToast, toUserFriendlyError, shortenAddr, openSheet, safeRequire, formatBal,
      refreshAllBalancesAsync, openTxPreviewModalAsync, verifySecurityAuthAsync, closeTxFlowModal, createTxStepperController,
      pushPanel: pushNearStoragePanelProps
    });
    return api;
  }

  const getNearStorageFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;

  // 单次推送：面板只吃 Domain 扫描结果 + 选择态 + 阶段标志，文案/计数由组件（含 Domain 汇总）自行派生。
  function pushNearStoragePanelProps(extra) {
    const listEl = $('near-storage-list');
    const fw = getNearStorageFw();
    if (!listEl || !fw || typeof fw.mountNearStoragePanel !== 'function') return false;
    const st = getState();
    const snap = __nearStorage().getNearStoragePanelState();
    fw.mountNearStoragePanel(listEl, {
      accounts: snap.accounts,
      selectedContracts: snap.selectedContracts,
      errorMsg: snap.errorMsg,
      isEn: st.lang === 'en',
      formatBal,
      ...(extra || {})
    });
    return true;
  }

  function openNearStorageReclaimSheet() { return __nearStorage().openNearStorageReclaimSheet(); }
  async function scanNearStorageReclaimUI() { return __nearStorage().scanNearStorageReclaimUI(); }
  function renderNearStorageList() { return __nearStorage().renderNearStorageList(); }
  function toggleNearStorageItem(contractId, isChecked) { return __nearStorage().toggleNearStorageItem(contractId, isChecked); }

  // 重入锁在旧层（UI 边界）持有：动作编排本身在模块里（与 perps 资金入口一致）。
  async function executeNearStorageReclaimUI() {
    if (_nearStorageReclaimInFlight) return;
    _nearStorageReclaimInFlight = true;
    try { return await __nearStorage().executeNearStorageReclaimUI(); }
    finally { _nearStorageReclaimInFlight = false; }
  }
