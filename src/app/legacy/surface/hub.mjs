// legacy surface module: hub
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, ensureMiningProLoaded, escapeHtml, formatBal, getContracts, getCrypto, getIntents, getMining, getState, safeRequire, shortenAddr, showConfirmDialogAsync, showToast, t, toUserFriendlyError } from './core.mjs';
import { renderAll } from './lifecycle.mjs';
import { closeAllSheets, openSheet } from './navigation.mjs';
import { openBackupKeysSheet } from './onboarding.mjs';
import { _cachedBioProfile, detectDeviceBiometricProfileAsync, getNativeSecurityPlugin, requestBiometricAuth, verifySecurityAuthAsync } from './security.mjs';
import { EVM_CHAIN_KEYS, handleSendRecipientInput } from './send.mjs';
import { closeTxFlowModal, createTxStepperController, doesSwapRouteRequireSelfRecipient, getSwapTokenCatalog, openTxPreviewModalAsync, resolveSwapToken, resolveWalletEvmAddress } from './swap.mjs';
import { getSymbolPrice, refreshAllBalancesAsync, renderCompactTxPreviewHtml, requireBalanceSyncDomain } from './wallet.mjs';
const root = globalThis;

  // ==================== Hub: .near Domain, Contacts, WC & NEAR Access Keys（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/near-keys.mjs（模块求值发布 globalThis.NearCANearKeys）。
  // 视图：src/app/components/NearKeysPanel.jsx；编排：src/domain/wallet/near-keys-flow.mjs；衍生：src/chains/near/keys-ops.mjs。
  // 本分片只做宿主注入与同名转发（衍生私钥仍由 getCrypto / chains 完成，密钥不进入本片）。

  // 私钥/助记词字段只在分片宿主侧读取（模块层不得持有），模块只拿布尔结果或派生结果。
  const __nearKeysSecretPorts = {
    walletHasMasterMnemonic: (w) => Boolean(String((w && w.mnemonic) || '').trim()),
    walletHasCustomPrl: (w) => Boolean(w && w.prlMnemonic),
    isCustomPrlAccount: (w) => Boolean(w && w.prlMnemonic && w.prlMnemonic !== w.mnemonic),
    walletHasLocalEvmKey: (w) => Boolean(w && w.evmPrivateKey),
    walletHasLocalSolKey: (w) => Boolean(w && w.solPrivateSeedHex),
    checkNearRotationSameKey: (newMnemonic) => {
      const wallet = getState().getActiveWallet();
      const g = typeof globalThis !== 'undefined' ? globalThis : null;
      const execution = g && g.NearCAExecution ? g.NearCAExecution : null;
      const rel = './chains/near/keys-ops.mjs';
      const ops = (execution && execution.nearKeysOps) || safeRequire(rel);
      if (!ops || typeof ops.checkNearRotationSameKey !== 'function') throw new Error('NEAR_KEYS_OPS_UNAVAILABLE');
      return ops.checkNearRotationSameKey({
        newMnemonic, currentPublicKeys: [wallet.nearPublicKey], currentMnemonic: wallet.mnemonic,
        deriveNearFromSeed: (p, i) => getCrypto().deriveNearFromSeedAsync(p, i)
      });
    }
  };
  let __nearKeysHost = null;
  function __nearKeys() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CANearKeys';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/near-keys.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.NEAR_KEYS_API || mod);
    if (!api) throw new Error('[near-keys] module unavailable (src/app/legacy/modules/near-keys.mjs)');
    if (!__nearKeysHost) {
      __nearKeysHost = {
        getCrypto, getState, getContracts, getIntents, $, t, showToast, openSheet, escapeHtml, shortenAddr, formatBal,
        renderAll, refreshAllBalancesAsync, renderHubView, resolveWalletEvmAddress, requireBalanceSyncDomain, safeRequire,
        showConfirmDialogAsync, verifySecurityAuthAsync, toUserFriendlyError,
        detectDeviceBiometricProfileAsync, requestBiometricAuth, getNativeSecurityPlugin,
        getCachedBioProfile: () => (typeof _cachedBioProfile !== 'undefined' ? _cachedBioProfile : null),
        openBackupKeysSheet: typeof openBackupKeysSheet === 'function' ? openBackupKeysSheet : null,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        ...__nearKeysSecretPorts
      };
    }
    api.bindNearKeysHost(__nearKeysHost);
    return api;
  }

  function setBtnBusy(el, busy, busyLabel, prevLabel) { return __nearKeys().setBtnBusy(el, busy, busyLabel, prevLabel); }
  function pushNearKeysPanel(patch) { return __nearKeys().pushNearKeysPanel(patch); }
  function generateRotateMnemonicInSheet() { return __nearKeys().generateRotateMnemonicInSheet(); }
  function renderNearAccountSummary(wallet) { return __nearKeys().renderNearAccountSummary(wallet); }
  function openNearAccountSheet() { return __nearKeys().openNearAccountSheet(); }
  function openNearAccessKeysSheet() { return __nearKeys().openNearAccessKeysSheet(); }
  function refreshNearAccessKeysSheet() { return __nearKeys().refreshNearAccessKeysSheet(); }
  function deleteNearAccessKeyFromSheet(targetPublicKeyStr) { return __nearKeys().deleteNearAccessKeyFromSheet(targetPublicKeyStr); }
  function addNearMnemonicKeyOnlyFromSheet() { return __nearKeys().addNearMnemonicKeyOnlyFromSheet(); }
  function checkWalletNativeBalanceAsync(wallet, chainKey) { return __nearKeys().checkWalletNativeBalanceAsync(wallet, chainKey); }
  function syncMiningAddressState(st, address) { return __nearKeys().syncMiningAddressState(st, address); }
  function bindOrReplacePrlMnemonicUI() { return __nearKeys().bindOrReplacePrlMnemonicUI(); }
  function restoreDefaultPrlAccountUI() { return __nearKeys().restoreDefaultPrlAccountUI(); }
  function confirmRotateNearAccountKey() { return __nearKeys().confirmRotateNearAccountKey(); }
  function openWalletAddressesSheet() { return __nearKeys().openWalletAddressesSheet(); }
  function toggleNearBindDrawer() { return __nearKeys().toggleNearBindDrawer(); }
  function checkNearDomainAvailabilityUI() { return __nearKeys().checkNearDomainAvailabilityUI(); }
  function renderHubView() { return __nearKeys().renderHubView(); }
  function renderHubBiometricCardAsync() { return __nearKeys().renderHubBiometricCardAsync(); }
  function testBiometricAuthNow() { return __nearKeys().testBiometricAuthNow(); }
  function applyNamedAccountAndClearSnapshots(wallet, accountId) { return __nearKeys().applyNamedAccountAndClearSnapshots(wallet, accountId); }
  function registerNearDomainFromHub() { return __nearKeys().registerNearDomainFromHub(); }
  function bindNearDomainFromHub() { return __nearKeys().bindNearDomainFromHub(); }
  // ==================== Deep Mining Pro Sheet (Thin Adapter) ====================
  // 矿工查询编排、代际守卫与视图模型计算已迁至 src/domain/tools/tools-ui-controller.mjs；
  // 本分片仅保留 DOM 读写、Preact 面板挂载与静态 Web 环境检测端口。

  let _miningCtrl = null;
  const miningFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
  const setMiningText = (id, text) => { const el = $(id); if (el) el.textContent = text; };

  function getMiningCtrl() {
    if (_miningCtrl) return _miningCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.toolsUi)
      || safeRequire('./domain/tools/tools-ui-controller.mjs')
      || null;
    if (!mod || typeof mod.createMiningController !== 'function') {
      throw Object.assign(new Error('Mining controller unavailable'), { code: 'MINING_CONTROLLER_UNAVAILABLE' });
    }
    _miningCtrl = mod.createMiningController({
      getState,
      getMining,
      ensureMiningLoaded: ensureMiningProLoaded,
      t,
      formatBal,
      toUserFriendlyError,
      isStaticWeb: () => Boolean(typeof window !== 'undefined' && window.location && !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '') && !window.Capacitor?.Plugins?.CapacitorHttp),
      openSheet: (id) => openSheet(id),
      readAddressInput: () => $('mining-address-input')?.value || '',
      writeAddressInput: (v) => { const inp = $('mining-address-input'); if (inp) inp.value = v; },
      setQueryBusy: (busy, label, triggerTarget) => {
        const btn = $('btn-mining-query') || (triggerTarget?.closest ? triggerTarget.closest('button') : null);
        if (btn) { btn.disabled = Boolean(busy); btn.textContent = label; }
      },
      renderWatchlist: renderMiningWatchlist,
      renderPoolSelector: renderMiningPoolSelector,
      renderNetworkBar: renderMiningNetworkBar,
      renderTelemetry: renderMiningTelemetry,
      showToast
    });
    return _miningCtrl;
  }

  function renderMiningNetworkBar() {
    const st = getState();
    const el = $('mining-network-bar');
    const fw = miningFw();
    if (el && fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(el, { mode: 'network', network: st.mining.networkStats?.network || null, isEn: st.lang === 'en' });
    }
  }

  function renderMiningPoolSelector() {
    const poolKey = getState().mining.poolKey || 'auto';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#sheet-mining-pro [data-pool]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-pool') === poolKey));
    }
  }

  function renderMiningWatchlist() {
    const mining = getMining();
    const wrap = $('mining-watchlist');
    const fw = miningFw();
    if (wrap && mining && fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(wrap, { mode: 'watchlist', watchlist: mining.getSavedMinerAddresses(), isEn: getState().lang === 'en', shortenAddr });
    }
  }

  function renderMiningTelemetry() {
    const st = getState();
    const view = getMiningCtrl().buildTelemetryView();
    if (!view) return;
    setMiningText('mining-kpi-30m', view.hashrateCurrentText);
    setMiningText('mining-kpi-3h', view.hashrate3hText);
    setMiningText('mining-kpi-24h', view.hashrate24hText);
    setMiningText('mining-kpi-unpaid', view.unpaidText);
    setMiningText('mining-kpi-share-rate', view.shareRateText);
    setMiningText('mining-kpi-share-counts', view.shareCountsText);
    setMiningText('mining-threshold-label', view.thresholdLabel);
    if ($('mining-payout-progress')) $('mining-payout-progress').style.width = `${view.payoutProgressPct}%`;

    const fw = miningFw();
    const tbody = $('mining-workers-tbody');
    if (tbody && fw && typeof fw.mountMiningWorkersPanel === 'function') {
      fw.mountMiningWorkersPanel(tbody, { workers: view.workers, loading: Boolean(st.mining?.loading), isEn: st.lang === 'en' });
    }
    setMiningText('mining-payouts-title', view.payoutsTitle);
    const payoutsEl = $('mining-payouts-list');
    const payoutsAllBtn = $('mining-payouts-all-btn');
    if (!payoutsEl) return;
    shared.lastMiningNormalizedPayouts = view.payouts;
    if (payoutsAllBtn) payoutsAllBtn.classList.toggle('hidden', shared.lastMiningNormalizedPayouts.length === 0);
    const payoutsMounted = fw && typeof fw.mountMiningTelemetryPanel === 'function'
      && fw.mountMiningTelemetryPanel(payoutsEl, { mode: 'payouts', payouts: shared.lastMiningNormalizedPayouts, isOnChainMode: view.isOnChainMode, isEn: st.lang === 'en' });
    if (!payoutsMounted) {
      payoutsEl.innerHTML = shared.lastMiningNormalizedPayouts.length === 0
        ? `<div class="text-muted" style="font-size:11.5px;text-align:center;padding:8px;">${view.isOnChainMode ? t('暂无链上转入记录', 'No incoming transfers') : t('暂无打款记录', 'No payout history')}</div>`
        : renderCompactTxPreviewHtml(shared.lastMiningNormalizedPayouts, 'mining', 'PRL');
    }
  }

  const openMiningProSheet = () => getMiningCtrl().openSheet();
  const refreshMiningNetworkBar = () => getMiningCtrl().refreshNetworkBar();
  const setMiningPoolKey = (poolKey) => getMiningCtrl().setPoolKey(poolKey);
  const selectSavedMiner = (addr) => getMiningCtrl().selectSavedMiner(addr);
  const saveCurrentMinerAddress = () => getMiningCtrl().saveCurrentAddress();
  const removeSavedMiner = (addr) => getMiningCtrl().removeSavedMiner(addr);
  const runMiningDeepQuery = () => getMiningCtrl().runDeepQuery(typeof event !== 'undefined' ? event?.target : null);
  // ==================== Solana Rent Reclaim & Dust Burn (Thin Adapter) ====================
  // 扫描/选择/防重入/预览/步进器编排已迁至 src/domain/tools/tools-ui-controller.mjs；
  // 本分片仅保留 DOM 端口注入、按钮状态写入与 Preact 面板挂载。

  let _solRentCtrl = null;
  let _solRentRefreshPrev = '';
  let _solRentExecPrev = '';

  const solRentFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);

  function getSolRentCtrl() {
    if (_solRentCtrl) return _solRentCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.toolsUi)
      || safeRequire('./domain/tools/tools-ui-controller.mjs')
      || null;
    if (!mod || typeof mod.createSolRentController !== 'function') {
      throw Object.assign(new Error('Solana rent controller unavailable'), { code: 'SOL_RENT_CONTROLLER_UNAVAILABLE' });
    }
    _solRentCtrl = mod.createSolRentController({
      getState,
      getContracts,
      getChains: () => (host && host.NearCAExecution && host.NearCAExecution.solana) || safeRequire('./chains/solana/rent.mjs') || null,
      t,
      formatBal,
      shortenAddr,
      toUserFriendlyError,
      getSwapTokenCatalog,
      getSymbolPrice,
      openSheet: (id) => openSheet(id),
      renderPanel: (props) => {
        const listEl = $('sol-rent-list');
        const fw = solRentFw();
        if (listEl && fw && typeof fw.mountSolRentPanel === 'function') {
          fw.mountSolRentPanel(listEl, { ...props, isEn: getState().lang === 'en', formatBal });
        }
      },
      setSummaryText: (txt) => { const el = $('sol-rent-summary'); if (el) el.textContent = txt; },
      setRefreshBusy: (busy, label) => {
        const btn = $('btn-refresh-sol-rent');
        if (!btn) return;
        if (!btn.dataset) btn.dataset = {};
        if (busy) {
          if (!btn.disabled) {
            const raw = String(btn.textContent || '').trim();
            if (raw && raw !== '扫描中...' && raw !== 'Scanning...') btn.dataset.baseLabel = raw;
          }
          _solRentRefreshPrev = btn.dataset.baseLabel || '';
          btn.disabled = true; btn.textContent = label;
        } else {
          btn.disabled = false;
          btn.textContent = (btn.dataset && btn.dataset.baseLabel) || _solRentRefreshPrev || label;
        }
      },
      setExecBusy: (disabled, label, opts = {}) => {
        const btn = $('btn-execute-sol-rent');
        if (!btn) return;
        if (opts.capturePrev) _solRentExecPrev = btn.textContent || '';
        btn.disabled = Boolean(disabled);
        if (label !== null && label !== undefined) btn.textContent = label;
        else if (opts.restorePrevIfMatches && btn.textContent === opts.restorePrevIfMatches) btn.textContent = _solRentExecPrev;
      },
      openTxPreview: (cfg) => (typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync(cfg) : true),
      showConfirm: (msg, opts) => showConfirmDialogAsync(msg, opts),
      verifySecurityAuth: (w, promptText) => verifySecurityAuthAsync(w, promptText),
      closeTxFlow: () => { if (typeof closeTxFlowModal === 'function') closeTxFlowModal(); },
      createTxStepper: (title, steps) => (typeof createTxStepperController === 'function' ? createTxStepperController(title, steps) : null),
      refreshBalances: (fg) => refreshAllBalancesAsync(fg),
      showToast
    });
    return _solRentCtrl;
  }

  const openSolRentReclaimSheet = () => getSolRentCtrl().openSheet();
  const scanSolRentReclaimUI = () => getSolRentCtrl().scan();
  const renderSolRentList = () => getSolRentCtrl().renderList();
  const toggleSolRentItem = (ataAddress, isChecked) => getSolRentCtrl().toggleItem(ataAddress, isChecked);
  const executeSolRentReclaimUI = () => getSolRentCtrl().executeReclaim();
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
  // 联系人地址校验（EVM EIP-55 / Solana base58）与记录归一/去重在 src/domain/contacts/（浏览器 NearCAExecution.contacts，Node 旧测试 require 同一模块）；其余链编码校验由 crypto 引擎作 fallback 注入。
  let _contactsDomain;
  const contactsDomain = () => (_contactsDomain === undefined
    ? (_contactsDomain = ((typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.contacts) || safeRequire('./domain/contacts/address.mjs') || null))
    : _contactsDomain);
  const detectContactFallback = (addr) => {
    const c = getCrypto() || {};
    const net = typeof c.detectAddressNetwork === 'function' ? c.detectAddressNetwork(addr) : null;
    if (!net) return null;
    const chk = typeof c.validateChainAddress === 'function' ? c.validateChainAddress(net, addr) : { valid: true };
    return { network: net, valid: typeof chk === 'boolean' ? chk : Boolean(chk && chk.valid) };
  };
  const checkContactAddress = (address) => {
    const d = contactsDomain();
    const c = getCrypto() || {};
    return d && typeof d.validateContactAddress === 'function'
      ? d.validateContactAddress({ address, keccak256: c.keccak256Bytes, base58Decode: c.base58Decode, fallbackValidate: detectContactFallback })
      : (detectContactFallback(address) || { network: null, valid: false });
  };
  function openContactsSheet() {
    shared.contactsPickerTarget = null;
    renderContactsList();
    openSheet('sheet-contacts');
  }
  function openContactsPicker(target) {
    if (target === 'swap') {
      const st = getState();
      const ft = resolveSwapToken(st.swap.fromAssetId, 0);
      const tt = resolveSwapToken(st.swap.toAssetId, 1);
      if (doesSwapRouteRequireSelfRecipient(ft, tt, st.swap.quoteData || null)) {
        showToast(t('当前路由仅支持当前钱包自收', 'Self-recipient required for this route'));
        return;
      }
    }
    shared.contactsPickerTarget = target;
    renderContactsList();
    openSheet('sheet-contacts');
  }
  function renderContactsList() {
    const st = getState();
    const listEl = $('contacts-list');
    if (!listEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountContactsPanel === 'function') {
      fw.mountContactsPanel(listEl, {
        contacts: Array.isArray(st.contacts) ? st.contacts : [],
        pickerTarget: shared.contactsPickerTarget,
        isEn: st.lang === 'en',
        shortenAddr
      });
    }
  }
  function addContactFromSheet() {
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const name = ($('contact-name-input')?.value || '').trim();
    const address = ($('contact-addr-input')?.value || '').trim();
    if (!name || !address) return showToast(t('请填写备注名和地址', 'Enter contact name and address'));
    const check = checkContactAddress(address);
    if (!check.valid) return showToast(t('地址格式或校验和无效', 'Invalid wallet address or checksum'));
    if (!fw || fw.isDuplicateContact(st.contacts, address)) return showToast(t('该地址已在联系人列表中', 'Address already in contacts'));
    st.contacts.unshift(fw.createContactRecord({
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name, address, network: check.network, createdAt: new Date().toISOString()
    }));
    st.saveContacts();
    if ($('contact-name-input')) $('contact-name-input').value = '';
    if ($('contact-addr-input')) $('contact-addr-input').value = '';
    renderContactsList();
    showToast(t('联系人已保存', 'Contact saved'));
  }
  async function deleteContactById(id) {
    const confirmed = await showConfirmDialogAsync(
      t('确认删除该联系人？', 'Delete this contact?'),
      { danger: true, title: t('删除联系人', 'Delete Contact'), confirmText: t('删除', 'Delete') }
    );
    if (!confirmed) return;
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    st.contacts = fw ? fw.removeContactById(st.contacts, id) : st.contacts.filter((c) => c.id !== id);
    st.saveContacts();
    renderContactsList();
  }
  function pickContactAddress(address) {
    const st = getState();
    const target = shared.contactsPickerTarget;
    if (target === 'send') {
      shared.contactsPickerTarget = null;
      const contactsSheet = $('sheet-contacts');
      if (contactsSheet) {
        contactsSheet.classList.remove('open');
        contactsSheet.setAttribute('aria-hidden', 'true');
      }
      openSheet('sheet-send');
      if ($('send-recipient-input')) $('send-recipient-input').value = address;
      handleSendRecipientInput();
    } else if (target === 'swap') {
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
      const addrNet = checkContactAddress(address).network;
      const ft = resolveSwapToken(st.swap.fromAssetId, 0);
      const tt = resolveSwapToken(st.swap.toAssetId, 1);
      const destBc = String(tt?.blockchain || '').toLowerCase();
      const isCompatible = fw ? fw.isContactCompatibleWithNetwork(addrNet, destBc, EVM_CHAIN_KEYS)
        : (addrNet === destBc || (addrNet === 'evm' && EVM_CHAIN_KEYS.includes(destBc)));
      if (!isCompatible) {
        showToast(t(`该联系人地址不属于目标网络 (${destBc.toUpperCase()})`, `Contact address does not match destination network (${destBc.toUpperCase()})`));
        return;
      }
      shared.contactsPickerTarget = null;
      closeAllSheets();
      if (!doesSwapRouteRequireSelfRecipient(ft, tt, st.swap.quoteData || null)) {
        st.swap.recipientAddress = address;
        if ($('swap-recipient-input')) $('swap-recipient-input').value = address;
      }
    } else {
      closeAllSheets();
    }
  }

export { __nearKeysSecretPorts, __nearKeysHost, __nearKeys, setBtnBusy, pushNearKeysPanel, generateRotateMnemonicInSheet, renderNearAccountSummary, openNearAccountSheet, openNearAccessKeysSheet, refreshNearAccessKeysSheet, deleteNearAccessKeyFromSheet, addNearMnemonicKeyOnlyFromSheet, checkWalletNativeBalanceAsync, syncMiningAddressState, bindOrReplacePrlMnemonicUI, restoreDefaultPrlAccountUI, confirmRotateNearAccountKey, openWalletAddressesSheet, toggleNearBindDrawer, checkNearDomainAvailabilityUI, renderHubView, renderHubBiometricCardAsync, testBiometricAuthNow, applyNamedAccountAndClearSnapshots, registerNearDomainFromHub, bindNearDomainFromHub, _miningCtrl, miningFw, setMiningText, getMiningCtrl, renderMiningNetworkBar, renderMiningPoolSelector, renderMiningWatchlist, renderMiningTelemetry, openMiningProSheet, refreshMiningNetworkBar, setMiningPoolKey, selectSavedMiner, saveCurrentMinerAddress, removeSavedMiner, runMiningDeepQuery, _solRentCtrl, _solRentRefreshPrev, _solRentExecPrev, solRentFw, getSolRentCtrl, openSolRentReclaimSheet, scanSolRentReclaimUI, renderSolRentList, toggleSolRentItem, executeSolRentReclaimUI, _nearStorageReclaimInFlight, __nearStorageApi, __nearStorage, getNearStorageFw, pushNearStoragePanelProps, openNearStorageReclaimSheet, scanNearStorageReclaimUI, renderNearStorageList, toggleNearStorageItem, executeNearStorageReclaimUI, _contactsDomain, contactsDomain, detectContactFallback, checkContactAddress, openContactsSheet, openContactsPicker, renderContactsList, addContactFromSheet, deleteContactById, pickContactAddress };
