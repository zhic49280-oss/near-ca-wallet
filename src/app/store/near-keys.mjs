// UI 层 · NEAR 账户 / 访问密钥面板编排（迁移自 legacy/modules/near-keys.mjs）。
// 视图：src/app/components/NearKeysPanel.jsx；编排：src/domain/wallet/near-keys-flow.mjs；衍生：src/chains/near/keys-ops.mjs。
// 本模块只做 Domain/Chains 调用编排、视图模型整形与 DOM 端口调用，不持有私钥逻辑（派生全部经 getCrypto / chains）。
// Domain 侧静态 import（UI → Domain 合法）；Chains 的 keys-ops 经宿主端口注入（UI 不得直连 Chains）。
// 宿主依赖（getCrypto / getState / getContracts / getIntents / $ / t / 安全验证 / 面板挂载端口）由
// src/app/store/hub-wiring.mjs 注入；模块不再向 globalThis 发布桥。Node 单测可直接 import。

import * as nearKeysViewModule from '../../domain/wallet/near-keys.mjs';
import * as nearKeysFlowModule from '../../domain/wallet/near-keys-flow.mjs';
import { mountPanel } from './mount-panel.mjs';
import { NearKeysPanel } from '../components/HubToolsPanels.jsx';
import { WalletAddressesPanel } from '../components/WalletManagerPanels.jsx';
import { legacyHostPort } from './host-ports.mjs';

let _host = null;
let _nearKeysOpsModule = null;
let _nearKeysWarned = false;
let _nearKeysPanelWarned = false;
let _nearKeyActionBusy = false;
let _deletingNearAccessKey = '';
let _lastNearKeysNormalized = [];
const _nearKeysPanelState = { keys: [], loading: false, unactivated: null, busyKey: '', errorMsg: '', summary: null, namedAccount: '', domainAvailability: null };

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindNearKeysHost(host) {
  const next = host && typeof host === 'object' ? host : null;
  if (next === _host) return;
  _host = next;
}

function host() {
  if (!_host) throw new Error('NEAR_KEYS_HOST_MISSING');
  return _host;
}

const getCrypto = () => host().getCrypto();
const getState = () => host().getState();
const getContracts = () => host().getContracts();
const getIntents = () => (typeof host().getIntents === 'function' ? host().getIntents() : null);
const $ = (id) => host().$(id);
const t = (zh, en) => host().t(zh, en);
const showToast = (...args) => host().showToast(...args);
const showConfirmDialogAsync = (msg, opts) => host().showConfirmDialogAsync(msg, opts);
const verifySecurityAuthAsync = (wallet, reason) => host().verifySecurityAuthAsync(wallet, reason);
const toUserFriendlyError = (err, zh, en) => host().toUserFriendlyError(err, zh, en);
const openSheet = (id) => host().openSheet(id);
const escapeHtml = (value) => host().escapeHtml(value);
const shortenAddr = (...args) => host().shortenAddr(...args);
const formatBal = (...args) => host().formatBal(...args);
const refreshAllBalancesAsync = (force) => host().refreshAllBalancesAsync(force);
const hostRenderHubView = () => host().renderHubView();
const detectDeviceBiometricProfileAsync = () => host().detectDeviceBiometricProfileAsync();
const requestBiometricAuth = (reason, wallet) => host().requestBiometricAuth(reason, wallet);
const getNativeSecurityPlugin = () => (typeof host().getNativeSecurityPlugin === 'function' ? host().getNativeSecurityPlugin() : null);
const getCachedBioProfile = () => (typeof host().getCachedBioProfile === 'function' ? host().getCachedBioProfile() : null);
const resolveWalletEvmAddress = (wallet) => host().resolveWalletEvmAddress(wallet);
const requireBalanceSyncDomain = (feature) => host().requireBalanceSyncDomain(feature);
const openBackupKeysSheet = () => (typeof host().openBackupKeysSheet === 'function' ? host().openBackupKeysSheet() : undefined);

// Domain 侧：唯一实现在 src/domain/wallet/{near-keys,near-keys-flow}.mjs，静态 import（不再经 execution 桥）。
const requireNearKeysView = () => nearKeysViewModule;
const requireNearKeysFlow = () => nearKeysFlowModule;
// Chains 侧：keys-ops 仍由 UI 组合根注入（私钥派生只在 chains 内），缺失时 fail-closed 并只告警一次。
const requireNearKeysOps = (feature) => {
  if (_nearKeysOpsModule) return _nearKeysOpsModule;
  const execution = typeof host().getExecution === 'function' ? host().getExecution() : null;
  const mod = (execution && execution.nearKeysOps) || null;
  if (mod) return (_nearKeysOpsModule = mod);
  if (!_nearKeysWarned) { _nearKeysWarned = true; console.warn(`[legacy] NEAR keys bridge unavailable (nearKeysOps); feature=${feature}`); }
  const err = new Error(t('NEAR 密钥模块不可用，请更新应用后重试', 'NEAR key module unavailable; please update the app'));
  err.code = 'NEAR_KEYS_OPS_PORT_REQUIRED';
  throw err;
};
const derivePearlFn = () => { const c = getCrypto(); return (p, path, tap) => c.derivePearlFromSeedAsync(p, path, tap); };
// 助记词属于宿主秘密：本模块只转交用户输入的新助记词，当前助记词/私钥字段一律由分片宿主侧读取。
const checkSameNearKey = (wallet, newMnemonic) => host().checkNearRotationSameKey(newMnemonic);

export function setBtnBusy(el, busy, busyLabel, prevLabel) {
  if (!el) return '';
  if (busy) { const prev = el.textContent; el.disabled = true; el.textContent = busyLabel; return prev; }
  el.disabled = false; if (prevLabel) el.textContent = prevLabel; return '';
}
function makeFlowPorts(btn, busyLabel, extra = {}) {
  const st = getState(); let prevTxt = '';
  return {
    saveWallets: () => st.saveWallets(), renderAll: () => host().renderAll(), refreshBalances: () => refreshAllBalancesAsync(true),
    refreshIfOpen: () => ($('sheet-near-account')?.classList?.contains('open') ? refreshNearAccessKeysSheet() : Promise.resolve()),
    setBusy: (busy) => { _nearKeyActionBusy = busy; prevTxt = setBtnBusy(btn, busy, busyLabel, prevTxt); },
    formatBal, shortenAddr, toast: showToast, friendlyError: toUserFriendlyError, t, ...extra
  };
}
export function pushNearKeysPanel(patch = {}) {
  const listEl = $('near-keys-list');
  Object.assign(_nearKeysPanelState, patch);
  const view = { ..._nearKeysPanelState, isEn: getState().lang === 'en', shortenAddr };
  const customMount = typeof host().mountNearKeysPanel === 'function'
    ? host().mountNearKeysPanel
    : (legacyHostPort('testHooks.framework')?.mountNearKeysPanel || null);
  if (listEl && (customMount ? customMount(listEl, view) : mountPanel(listEl, NearKeysPanel, view))) return true;
  if (!_nearKeysPanelWarned) { _nearKeysPanelWarned = true; console.warn('[legacy] Preact NEAR keys panel unavailable; legacy fallback render in use'); }
  const summary = view.summary || null;
  const status = typeof view.unactivated === 'boolean' ? requireNearKeysView('renderNearAccessKeys').nearAccountKeyStatusBadge({ namedAccount: view.namedAccount, unactivated: view.unactivated, t }) : null;
  const setTxt = (id, val) => { if (val !== null && val !== undefined && $(id)) $(id).textContent = val; };
  const toggle = (id, show) => { if (show !== null && show !== undefined) $(id)?.classList.toggle('hidden', !show); };
  setTxt('near-keys-account-id', summary ? summary.accountLabel : null); setTxt('near-acct-balance-val', summary ? summary.balanceText : null);
  setTxt('near-acct-status-badge', status ? status.text : null);
  if (status && $('near-acct-status-badge')) $('near-acct-status-badge').className = status.className;
  toggle('near-acct-unactivated-guide', status ? status.showGuide : (summary ? summary.showGuide : null));
  toggle('hub-near-domain-card', status ? status.showRegisterCard : (summary ? summary.showRegisterCard : null));
  toggle('near-keys-rotate-card', Boolean(status && status.showRotateCard));
  const availEl = view.domainAvailability ? $('near-domain-avail-status') : null;
  if (availEl) { availEl.classList.toggle('hidden', view.domainAvailability.visible === false); if (view.domainAvailability.visible !== false) { availEl.style.color = view.domainAvailability.color; availEl.textContent = view.domainAvailability.text; } }
  if (!listEl || view.loading || view.errorMsg || view.unactivated === true) return false;
  listEl.innerHTML = view.keys.map((k) => `<div class="ios-glass-card flex items-center justify-between gap-2" style="padding:10px 12px;"><div class="min-w-0 flex-1"><div class="flex items-center gap-1" style="flex-wrap:wrap;"><span class="badge ${k.isFull ? 'badge-emerald' : 'badge-cyan'}">${escapeHtml(k.permissionLabel)}</span>${k.isCurrent ? `<span class="ca-badge">${t('当前使用', 'In Use')}</span>` : ''}</div><div class="mono" style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;margin-top:4px;">${escapeHtml(shortenAddr(k.publicKey, 14, 8))}</div></div>${k.canDelete ? `<button type="button" class="btn-danger" data-action="delete-near-key" data-pk="${escapeHtml(k.publicKey)}">${t('删除', 'Delete')}</button>` : ''}</div>`).join('');
  return false;
}
export function generateRotateMnemonicInSheet() {
  const crypto = getCrypto();
  if (!crypto || typeof crypto.generateMnemonic !== 'function') return;
  const words = crypto.generateMnemonic(12);
  if ($('near-keys-rotate-mnemonic')) $('near-keys-rotate-mnemonic').value = Array.isArray(words) ? words.join(' ') : String(words || '').trim();
}
export function renderNearAccountSummary(wallet) { if (wallet) pushNearKeysPanel({ summary: requireNearKeysView('renderNearAccountSummary').nearAccountSummaryDisplay({ wallet, formatBal, shortenAddr, t }) }); }
export async function openNearAccountSheet() {
  const wallet = getState().getActiveWallet();
  if (!wallet) return;
  pushNearKeysPanel({ unactivated: null, namedAccount: wallet.nearNamedAccount || '', domainAvailability: { visible: false, text: '', color: '' } });
  renderNearAccountSummary(wallet);
  ['hub-near-domain-input', 'near-keys-rotate-mnemonic', 'hub-near-bind-auth-input'].forEach((id) => { if ($(id)) $(id).value = ''; });
  $('near-bind-drawer')?.classList.add('hidden');
  openSheet('sheet-near-account');
  await refreshNearAccessKeysSheet();
}
export async function openNearAccessKeysSheet() { return openNearAccountSheet(); }

export async function refreshNearAccessKeysSheet() {
  const contracts = getContracts(), wallet = getState().getActiveWallet();
  if (!wallet || !contracts) return;
  const creds = contracts.getWalletNearSignerCredentials(wallet);
  renderNearAccountSummary(wallet);
  const refreshBtn = $('btn-refresh-near-keys'); let prevTxt = '';
  const res = await requireNearKeysFlow('refresh').runRefreshNearKeysFlow({
    accountId: creds.accountId, currentPublicKeys: [creds.publicKeyStr, creds.publicKeyHandleStr],
    namedAccount: wallet.nearNamedAccount || '', busyKey: _deletingNearAccessKey,
    fetchAccessKeys: (id) => contracts.fetchNearAccessKeysAsync(id), pushPanel: pushNearKeysPanel,
    setRefreshing: (busy) => { prevTxt = setBtnBusy(refreshBtn, busy, t('刷新中...', 'Refreshing...'), prevTxt); },
    friendlyError: toUserFriendlyError, t
  });
  if (res && res.ok) _lastNearKeysNormalized = res.items || [];
}

export async function deleteNearAccessKeyFromSheet(targetPublicKeyStr) {
  if (_nearKeyActionBusy) return;
  const contracts = getContracts(), wallet = getState().getActiveWallet();
  if (!wallet || !contracts) return;
  const flow = requireNearKeysFlow('deleteKey');
  const blocked = flow.resolveNearKeyDeleteBlockage({ targetPublicKeyStr, keys: _lastNearKeysNormalized, t });
  if (blocked) { showToast(blocked); return; }
  _nearKeyActionBusy = true;
  await flow.runDeleteNearKeyFlow(makeFlowPorts(null, '', {
    targetPublicKeyStr, keys: _lastNearKeysNormalized,
    confirmDelete: (msg) => showConfirmDialogAsync(msg, { danger: true, title: t('高危操作：删除访问密钥', 'Danger: Delete Access Key'), confirmText: t('确认删除', 'Delete Key') }),
    verifyAuth: () => verifySecurityAuthAsync(wallet, t('删除 NEAR 访问密钥', 'Delete NEAR Access Key')),
    executeDelete: (pk) => contracts.deleteNearAccessKeyAsync({ wallet, targetPublicKeyStr: pk }),
    refreshKeys: refreshNearAccessKeysSheet,
    setBusyKey: (pk) => { _deletingNearAccessKey = pk; if (_lastNearKeysNormalized.length > 0) pushNearKeysPanel({ keys: _lastNearKeysNormalized, loading: false, unactivated: false, busyKey: pk }); }
  }));
}

export async function addNearMnemonicKeyOnlyFromSheet() {
  if (_nearKeyActionBusy) return;
  const crypto = getCrypto(), contracts = getContracts(), wallet = getState().getActiveWallet();
  if (!wallet || !contracts || !crypto) return;
  const check = crypto.validateMnemonic(($('near-keys-rotate-mnemonic')?.value || '').trim());
  if (!check.valid) { showToast(check.error || t('请先生成或输入有效助记词', 'Generate or enter a valid mnemonic')); return; }
  const newPhrase = check.words.join(' ');
  _nearKeyActionBusy = true;
  await requireNearKeysFlow('addKey').runAddNearKeyOnlyFlow(makeFlowPorts($('btn-near-keys-add-only'), t('添加中...', 'Adding...'), {
    checkSameKey: () => checkSameNearKey(wallet, newPhrase),
    verifyAuth: () => verifySecurityAuthAsync(wallet, t('为 NEAR 账户添加新密钥', 'Add New Key to NEAR Account')),
    executeAddKey: () => contracts.rotateNearAccountKeyAsync({ wallet, newMnemonic: newPhrase, upgradeToMlDsa65: false, deleteOldKey: false }),
    clearInput: () => { if ($('near-keys-rotate-mnemonic')) $('near-keys-rotate-mnemonic').value = ''; },
    refreshKeys: refreshNearAccessKeysSheet
  }));
}

export async function checkWalletNativeBalanceAsync(wallet, chainKey) {
  if (!wallet) return null;
  const contracts = getContracts();
  const cached = wallet.nativeBalances && typeof wallet.nativeBalances[chainKey] === 'number' ? wallet.nativeBalances[chainKey]
    : (chainKey === 'prl' && typeof wallet.balance === 'number' ? wallet.balance : (chainKey === 'btc' && typeof wallet.btcBalance === 'number' ? wallet.btcBalance : null));
  const fetchLive = chainKey === 'prl'
    ? (wallet.address && contracts?.fetchPearlNativeBalance ? () => contracts.fetchPearlNativeBalance(wallet.address) : null)
    : (wallet.btcAddress && contracts?.fetchBitcoinNativeBalance ? () => contracts.fetchBitcoinNativeBalance(wallet.btcAddress) : null);
  return requireBalanceSyncDomain(`${chainKey}BalanceCheck`).resolveCachedOrLiveBalance({ cachedBalance: cached, fetchLive });
}

export function syncMiningAddressState(st, address) {
  if (!address) return;
  if (st.mining) { st.mining.minerAddress = address; st.mining.telemetry = null; st.mining._boundWalletId = st.getActiveWallet()?.id || ''; }
  if ($('mining-address-input')) $('mining-address-input').value = address;
}

export async function bindOrReplacePrlMnemonicUI() {
  if (_nearKeyActionBusy) return;
  const st = getState(), crypto = getCrypto(), wallet = st.getActiveWallet();
  if (!wallet || !crypto) return;
  const btn = typeof document !== 'undefined' ? document.querySelector('#sheet-wallet-addresses button[onclick*="bindOrReplacePrlMnemonicUI"], #sheet-wallet-addresses button.btn-primary') : null;
  _nearKeyActionBusy = true;
  await requireNearKeysFlow('bindPrl').runPrlAccountSwitchFlow(makeFlowPorts(btn, t('处理中...', 'Processing...'), {
    isRestore: false, currentAddress: wallet.address,
    prepareSwitch: () => requireNearKeysOps('bindPrl').preparePrlMnemonicBinding({
      rawPhrase: ($('prl-bind-mnemonic-input')?.value || '').trim(), currentAddress: wallet.address,
      validateMnemonic: (p) => crypto.validateMnemonic(p), derivePearlFromSeed: derivePearlFn(), translate: t
    }),
    checkBalance: () => checkWalletNativeBalanceAsync(wallet, 'prl'),
    confirmSwitch: (msg) => showConfirmDialogAsync(msg, { danger: true, title: t('更换 PRL 账户', 'Switch PRL Account') }),
    verifyAuth: () => verifySecurityAuthAsync(wallet, t('绑定 / 更换 PRL 挖矿账户', 'Bind / Switch PRL Mining Account')),
    applySwitch: (prepared) => {
      const applied = prepared.applyToWallet(wallet);
      syncMiningAddressState(st, applied.address);
      if ($('prl-bind-mnemonic-input')) $('prl-bind-mnemonic-input').value = '';
      return applied;
    }
  }));
}

export async function restoreDefaultPrlAccountUI() {
  if (_nearKeyActionBusy) return;
  const st = getState(), crypto = getCrypto(), wallet = st.getActiveWallet();
  if (!wallet || !crypto) return;
  if (!host().walletHasMasterMnemonic(wallet)) { showToast(t('当前钱包缺少主助记词，无法恢复默认派生', 'Master phrase unavailable to restore default PRL account')); return; }
  if (!host().walletHasCustomPrl(wallet)) { showToast(t('当前已是默认派生 PRL 账户', 'Already using default derived PRL account')); return; }
  _nearKeyActionBusy = true;
  await requireNearKeysFlow('restorePrl').runPrlAccountSwitchFlow(makeFlowPorts($('btn-prl-restore-default'), t('处理中...', 'Processing...'), {
    isRestore: true, currentAddress: wallet.address,
    checkBalance: () => checkWalletNativeBalanceAsync(wallet, 'prl'),
    confirmSwitch: (msg) => showConfirmDialogAsync(msg, { danger: true, title: t('更换 PRL 账户', 'Switch PRL Account') }),
    verifyAuth: () => verifySecurityAuthAsync(wallet, t('恢复默认派生 PRL 账户', 'Restore Default PRL Account')),
    applySwitch: async () => {
      const applied = await requireNearKeysOps('restorePrl').restoreDefaultPrlOnWallet({ wallet, derivePearlFromSeed: derivePearlFn(), translate: t });
      syncMiningAddressState(st, applied.address);
      return applied;
    }
  }));
}

export async function confirmRotateNearAccountKey() {
  if (_nearKeyActionBusy) return;
  const st = getState(), crypto = getCrypto(), contracts = getContracts(), wallet = st.getActiveWallet();
  if (!wallet || !contracts || !crypto) return;
  const check = crypto.validateMnemonic(($('near-keys-rotate-mnemonic')?.value || '').trim());
  if (!check.valid) { showToast(check.error || t('请先生成或输入有效助记词', 'Generate or enter a valid mnemonic')); return; }
  const newPhrase = check.words.join(' '), rotBtn = $('btn-near-keys-rotate-confirm');
  _nearKeyActionBusy = true;
  await requireNearKeysFlow('rotateKey').runRotateNearKeyFlow(makeFlowPorts(rotBtn, t('检查中...', 'Checking...'), {
    checkSameKey: () => checkSameNearKey(wallet, newPhrase),
    loadBackupRisk: async () => {
      const flags = requireNearKeysOps('riskFlags').getWalletRotationRiskFlags(wallet);
      const [prlBal, btcBal] = await Promise.all([
        flags.hasCustomPrl ? Promise.resolve(0) : checkWalletNativeBalanceAsync(wallet, 'prl'),
        flags.hasCustomBtc ? Promise.resolve(0) : checkWalletNativeBalanceAsync(wallet, 'btc')
      ]);
      return { ...flags, prlBal, btcBal, nativeBalances: wallet.nativeBalances, erc20Balances: wallet.erc20Balances, splBalances: wallet.splBalances };
    },
    confirmBackup: (msg) => showConfirmDialogAsync(msg, { danger: true, title: t('更换 NEAR 助记词', 'Rotate NEAR Phrase') }),
    verifyAuth: () => verifySecurityAuthAsync(wallet, t('更换 NEAR 控制助记词', 'Rotate NEAR Control Mnemonic')),
    precheckStorage: () => (typeof st.saveWallets === 'function' ? st.saveWallets() : true),
    ensureSigningKeys: () => (typeof contracts.ensureWalletSigningKeysAsync === 'function' ? contracts.ensureWalletSigningKeysAsync(wallet) : Promise.resolve()),
    executeRotation: () => contracts.rotateNearAccountKeyAsync({ wallet, newMnemonic: newPhrase, upgradeToMlDsa65: false, deleteOldKey: true }),
    applyRotatedWallet: async (res, ctx) => {
      // chains/near/keys-ops.mjs 在本机已有派生私钥时保留 legacyEvmMnemonic / legacySolMnemonic。
      const applied = await requireNearKeysOps('applyRotate').applyRotatedNearKeysToWallet({
        wallet, newPhrase, newDerived: res.newDerived, ...ctx,
        derivePearlFromSeed: derivePearlFn(), deriveBitcoinFromSeed: (p, path, tap) => crypto.deriveBitcoinFromSeedAsync(p, path, tap)
      });
      syncMiningAddressState(st, applied.minerAddress);
    },
    onSaveFailed: (savedOk) => {
      if (savedOk === false) {
        showToast(t('密钥已更换，但本地写入失败！请立即在备份弹窗复制保存新助记词', 'Key rotated, but local save failed! Copy your new phrase immediately'));
        if (typeof host().openBackupKeysSheet === 'function') openBackupKeysSheet();
      }
    },
    clearInput: () => { if ($('near-keys-rotate-mnemonic')) $('near-keys-rotate-mnemonic').value = ''; },
    refreshKeys: refreshNearAccessKeysSheet,
    setStageText: (txt) => { if (rotBtn) rotBtn.textContent = txt; }
  }));
}

export function openWalletAddressesSheet() { hostRenderHubView(); openSheet('sheet-wallet-addresses'); }
export function toggleNearBindDrawer() { $('near-bind-drawer')?.classList.toggle('hidden'); }

export async function checkNearDomainAvailabilityUI() {
  const contracts = getContracts(), domain = ($('hub-near-domain-input')?.value || '').trim().toLowerCase();
  if (!contracts || typeof contracts.checkNearAccountAvailability !== 'function') return;
  const chkBtn = $('btn-check-near-domain'), prev = setBtnBusy(chkBtn, true, t('检测中...', 'Checking...'));
  pushNearKeysPanel({ domainAvailability: { visible: true, text: t('正在检测域名...', 'Checking availability...'), color: 'var(--text-secondary)' } });
  try {
    const avail = requireNearKeysView('domainAvailabilityStatus').nearDomainAvailabilityStatus({ result: await contracts.checkNearAccountAvailability(domain), t });
    pushNearKeysPanel({ domainAvailability: { visible: true, text: avail.text, color: avail.color } });
  } catch (e) {
    pushNearKeysPanel({ domainAvailability: { visible: true, text: toUserFriendlyError(e, '检测失败', 'Check failed'), color: 'var(--rose-alert)' } });
  } finally { setBtnBusy(chkBtn, false, '', prev); }
}
export function renderHubView() {
  const st = getState(), wallet = st.getActiveWallet();
  if (!wallet) return;
  if (typeof st.recomputeWalletMpcAddresses === 'function') st.recomputeWalletMpcAddresses(wallet);
  const vm = requireNearKeysFlow('hubVm').buildHubSummaryViewModel({
    wallet, evmAddress: resolveWalletEvmAddress(wallet),
    wcCount: st.wc.client ? Object.keys(st.wc.client.getActiveSessions() || {}).length : 0,
    isCustomPrl: host().isCustomPrlAccount(wallet), shortenAddr, t
  });
  const setIf = (id, text, cls) => { const el = $(id); if (!el) return; if (text !== undefined && el.textContent !== text) el.textContent = text; if (cls !== undefined && el.className !== cls) el.className = cls; };
  setIf('hub-identity-name', vm.identityName); setIf('hub-identity-near-id', vm.nearDisplay);
  setIf('hub-near-status-badge', vm.nearBadgeText, vm.nearBadgeClass); setIf('hub-near-menu-sub', vm.nearMenuSub);
  setIf('hub-wc-count-badge', vm.wcCountText); $('hub-wc-count-badge')?.classList.toggle('hidden', vm.wcHidden);
  const addrList = $('hub-addresses-list');
  if (addrList) {
    const customMount = typeof host().mountWalletAddressesPanel === 'function'
      ? host().mountWalletAddressesPanel
      : (legacyHostPort('testHooks.framework')?.mountWalletAddressesPanel || null);
    const mounted = customMount
      ? customMount(addrList, { items: vm.addressItems, isEn: st.lang === 'en', shortenAddr })
      : mountPanel(addrList, WalletAddressesPanel, { items: vm.addressItems, isEn: st.lang === 'en', shortenAddr });
    if (mounted) {
      // Preact 已接管
    } else addrList.innerHTML = vm.addressItems.map((x) => `<div class="meta-row hub-addr-row"><span class="meta-key">${escapeHtml(x.k)}</span><div class="flex items-center gap-2" style="flex-shrink:0;"><span class="mono" style="font-size:11px;">${escapeHtml(shortenAddr(x.v, 8, 6))}</span><button type="button" class="btn-ghost-sm hub-addr-copy-btn" data-action="copy-text" data-val="${escapeHtml(x.v || '')}" data-label="${escapeHtml(x.k)}">${t('复制', 'Copy')}</button></div></div>`).join('');
  }
  setIf('prl-bind-mode-badge', vm.prlBadgeText, vm.prlBadgeClass); $('btn-prl-restore-default')?.classList.toggle('hidden', !vm.showRestorePrl);
  renderHubBiometricCardAsync();
}
export async function renderHubBiometricCardAsync() {
  const wallet = getState().getActiveWallet();
  if (!wallet || !$('hub-security-bio-card')) return;
  const profile = getCachedBioProfile() || await detectDeviceBiometricProfileAsync();
  const badge = requireNearKeysFlow('bioBadge').buildBioStatusBadge({ profile, hasNativeSecurity: Boolean(getNativeSecurityPlugin()), t });
  if ($('hub-bio-status-badge')) { $('hub-bio-status-badge').textContent = badge.text; $('hub-bio-status-badge').className = badge.className; }
}
export async function testBiometricAuthNow() {
  const wallet = getState().getActiveWallet();
  if (!wallet) return;
  const profile = await detectDeviceBiometricProfileAsync();
  const res = await requestBiometricAuth(`${t('验证设备身份', 'Verify device identity')} (${profile.deviceModel})`, wallet);
  if (res.ok) { await renderHubBiometricCardAsync(); showToast(`✅ ${t('生物识别验证通过', 'Biometric check passed')} (${res.biometryType || res.method})`); return; }
  if (res.cancelled) { showToast(t('已取消验证', 'Verification cancelled')); return; }
  showToast(toUserFriendlyError(res && res.error, '当前环境不支持系统生物识别，建议开启系统锁屏保护', 'System biometrics unavailable; enable device screen lock in system settings'));
}

export async function applyNamedAccountAndClearSnapshots(wallet, accountId) {
  const st = getState(), contracts = getContracts();
  const prev = { nearId: wallet.nearNamedAccount || wallet.nearAddress || '', mpcEvm: wallet.mpcEvmAddress || '', evm: wallet.evmAddress || '', sol: wallet.solAddress || '' };
  wallet.nearNamedAccount = accountId;
  if (typeof st.recomputeWalletMpcAddresses === 'function') st.recomputeWalletMpcAddresses(wallet);
  if (wallet._mpcDerivedForNearId !== String(accountId || '').trim().toLowerCase() && contracts?.deriveMpcEvmAddressAsync) {
    wallet.mpcEvmAddress = await contracts.deriveMpcEvmAddressAsync(accountId, 'ethereum-1');
    wallet.evmAddress = host().walletHasLocalEvmKey(wallet) ? (wallet.evmAddress || wallet.mpcEvmAddress) : wallet.mpcEvmAddress;
  }
  requireNearKeysFlow('mpcClear').reconcileMpcSnapshots(wallet, {
    prev, next: { nearId: wallet.nearNamedAccount || wallet.nearAddress || '', mpcEvm: wallet.mpcEvmAddress || '', evm: wallet.evmAddress || '', sol: wallet.solAddress || '' },
    hasLocalEvmKey: host().walletHasLocalEvmKey(wallet), hasLocalSolKey: host().walletHasLocalSolKey(wallet),
    perpState: st.perp, emptyNativeBalances: st.createEmptyNativeBalances, syncCompat: st.syncCompatBalances
  });
}

export async function registerNearDomainFromHub() {
  if (_nearKeyActionBusy) return;
  const contracts = getContracts(), wallet = getState().getActiveWallet();
  if (!wallet) return;
  _nearKeyActionBusy = true;
  const res = await requireNearKeysFlow('registerDomain').runRegisterNearDomainFlow(makeFlowPorts($('btn-register-near-domain'), t('注册中...', 'Registering...'), {
    hasNamedAccount: Boolean(wallet.nearNamedAccount), namedAccount: wallet.nearNamedAccount || '',
    domain: ($('hub-near-domain-input')?.value || '').trim().toLowerCase(),
    verifyAuth: (domain) => verifySecurityAuthAsync(wallet, `${t('注册域名', 'Register domain')} ${domain}`),
    registerOnChain: (domain) => contracts.registerNearNamedAccountOnChain({ wallet, newAccountId: domain }),
    applyNamedAccount: (accountId) => applyNamedAccountAndClearSnapshots(wallet, accountId)
  }));
  if (res && res.code === 'NEAR_ALREADY_NAMED') renderNearAccountSummary(wallet);
}

export async function bindNearDomainFromHub() {
  if (_nearKeyActionBusy) return;
  const crypto = getCrypto(), contracts = getContracts(), wallet = getState().getActiveWallet();
  if (!wallet) return;
  const authSecret = ($('hub-near-bind-auth-input')?.value || '').trim();
  _nearKeyActionBusy = true;
  await requireNearKeysFlow('bindDomain').runBindNearDomainFlow(makeFlowPorts($('btn-bind-near-domain'), t('绑定中...', 'Binding...'), {
    domain: ($('hub-near-domain-input')?.value || '').trim().toLowerCase(), hasAuthSecret: Boolean(authSecret),
    verifyAuth: (domain) => verifySecurityAuthAsync(wallet, `${t('绑定 NEAR 命名账号', 'Bind NEAR Named Account')}: ${domain}`),
    ensureSigningKeys: () => contracts.ensureWalletSigningKeysAsync(wallet),
    checkKeyAuthorized: (domain) => { const c = contracts.getWalletNearSignerCredentials(wallet); return requireNearKeysOps('queryAuth').queryAuthorizedNearKey({ rpcPost: contracts.nearRpcPostAsync, accountId: domain, candidateKeys: [c.publicKeyStr, c.publicKeyHandleStr] }); },
    authorizeWithSecret: async (domain) => {
      const c = contracts.getWalletNearSignerCredentials(wallet), intents = getIntents();
      const domainNearBal = intents?.fetchNearNativeBalance ? await intents.fetchNearNativeBalance(domain).catch(() => null) : null;
      await requireNearKeysOps('authBind').authorizeNearDomainWithSecret({
        authSecret, domain, targetPublicKeyStr: c.publicKeyStr, domainNearBal,
        validateMnemonic: (p) => crypto.validateMnemonic(p), base58Decode: (b) => crypto.base58Decode(b),
        base58Encode: (b) => crypto.base58Encode(b), deriveNearFromSeed: (p, i) => crypto.deriveNearFromSeedAsync(p, i),
        addNearAccessKey: (args) => contracts.addNearAccessKeyAsync(args), translate: t
      });
    },
    applyNamedAccount: (domain) => applyNamedAccountAndClearSnapshots(wallet, domain),
    clearAuthUi: () => { if ($('hub-near-bind-auth-input')) $('hub-near-bind-auth-input').value = ''; $('near-bind-drawer')?.classList.add('hidden'); }
  }));
}

export const NEAR_KEYS_API = {
  bindNearKeysHost,
  setBtnBusy,
  pushNearKeysPanel,
  generateRotateMnemonicInSheet,
  renderNearAccountSummary,
  openNearAccountSheet,
  openNearAccessKeysSheet,
  refreshNearAccessKeysSheet,
  deleteNearAccessKeyFromSheet,
  addNearMnemonicKeyOnlyFromSheet,
  checkWalletNativeBalanceAsync,
  syncMiningAddressState,
  bindOrReplacePrlMnemonicUI,
  restoreDefaultPrlAccountUI,
  confirmRotateNearAccountKey,
  openWalletAddressesSheet,
  toggleNearBindDrawer,
  checkNearDomainAvailabilityUI,
  renderHubView,
  renderHubBiometricCardAsync,
  testBiometricAuthNow,
  applyNamedAccountAndClearSnapshots,
  registerNearDomainFromHub,
  bindNearDomainFromHub
};

// 迁移后不再向 globalThis 发布桥：唯一消费者是静态 import 本模块的 src/app/store/hub-wiring.mjs。

