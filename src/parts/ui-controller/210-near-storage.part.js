  // ==================== NEAR NEP-145 Storage Deposit Reclaim ====================
  // 视图 100% 由 Preact NearStoragePanel 独占渲染：列表行、空态、错误态、扫描汇总、主/刷新按钮文案与禁用态
  // 都在 src/app/components/NearStoragePanel.jsx（汇总计数与可回收 NEAR 来自 src/domain/tools/near-storage.mjs）。
  // 本分片只留：扫描编排（RPC 仍在链层）、选择态、执行编排（预览/鉴权/步进器/toast）。不再直写任何节点文案。

  let _nearStorageScanAccounts = [];
  let _nearStorageSelectedContracts = new Set();
  let _nearStorageScanSeq = 0;
  let _nearStorageReclaimInFlight = false;
  // 扫描失败文案在下次扫描前保持不变（与旧分片一致：错误态不会被执行流程的收尾重绘冲掉）。
  let _nearStorageErrorMsg = '';

  function getNearStorageFw() {
    return (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
  }

  // 单次推送：面板需要的只有 Domain 扫描结果 + 选择态 + 阶段标志，文案/计数由组件（含 Domain 汇总）自行派生。
  function pushNearStoragePanelProps(extra) {
    const listEl = $('near-storage-list');
    const fw = getNearStorageFw();
    if (!listEl || !fw || typeof fw.mountNearStoragePanel !== 'function') return false;
    const st = getState();
    fw.mountNearStoragePanel(listEl, {
      accounts: _nearStorageScanAccounts,
      selectedContracts: Array.from(_nearStorageSelectedContracts),
      errorMsg: _nearStorageErrorMsg,
      isEn: st.lang === 'en',
      formatBal,
      ...(extra || {})
    });
    return true;
  }

  function openNearStorageReclaimSheet() {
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

  async function scanNearStorageReclaimUI() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const contracts = getContracts();
    const nearAcct = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
    if (!wallet || !nearAcct || !contracts || typeof contracts.scanNearReclaimableStorageAsync !== 'function') return;

    _nearStorageErrorMsg = '';
    pushNearStoragePanelProps({ accounts: [], selectedContracts: [], loading: true });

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
      pushNearStoragePanelProps({ accounts: [], selectedContracts: [] });
    }
  }

  // 视图委托：壳内节点（summary / 刷新 / 执行按钮）由 Preact 面板写入，本函数只重推视图模型。
  function renderNearStorageList() {
    pushNearStoragePanelProps();
  }

  function toggleNearStorageItem(contractId, isChecked) {
    if (isChecked) _nearStorageSelectedContracts.add(contractId);
    else _nearStorageSelectedContracts.delete(contractId);
    renderNearStorageList();
  }

  async function executeNearStorageReclaimUI() {
    if (_nearStorageReclaimInFlight) return;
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

    _nearStorageReclaimInFlight = true;
    pushNearStoragePanelProps({ busy: true });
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
      _nearStorageReclaimInFlight = false;
      renderNearStorageList();
    }
  }
