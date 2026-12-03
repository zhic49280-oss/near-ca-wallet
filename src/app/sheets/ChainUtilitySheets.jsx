import { h, Fragment } from 'preact';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { useI18n } from '../store/useWalletStore.js';
import { NearKeysPanel, SolRentPanel, NearStoragePanel } from '../components/HubToolsPanels.jsx';
import { callWin } from './sheet-utils.js';

/** On-chain maintenance sheets: NEAR account & access keys, Solana rent reclaim, NEAR storage deposit reclaim. */
export function ChainUtilitySheets() {
  const { tr } = useI18n();
  return (
    <Fragment>
      {/* ==================== Sheet: Merged NEAR Account (.near Domain) & On-Chain Access Keys ==================== */}
      <div id="sheet-near-account" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.nearAcctTitle">{tr('sheet.nearAcctTitle', 'NEAR 账户与密钥')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body flex flex-col gap-3" style={{ maxHeight: '78vh', overflowY: 'auto' }}>
          {/* Current Account & Balance Summary */}
          <div class="ios-glass-card flex flex-col gap-2" style={{ padding: '12px' }}>
            <div class="meta-row" style={{ fontSize: '12px' }}>
              <span class="meta-key" data-i18n="hub.nearDomainCurrent">{tr('hub.nearDomainCurrent', '当前主账户')}</span>
              <div class="flex items-center gap-2">
                <span id="near-keys-account-id" class="mono text-emerald">--</span>
                <button type="button" class="btn-ghost-sm hub-addr-copy-btn" onClick={() => callWin('copyActiveNearId')} data-i18n="common.copy">{tr('common.copy', '复制')}</button>
              </div>
            </div>
            <div class="meta-row" style={{ fontSize: '12px' }}>
              <span class="meta-key" data-i18n="near.balanceLabel">{tr('near.balanceLabel', '当前余额')}</span>
              <div class="flex items-center gap-2">
                <span id="near-acct-balance-val" class="mono">--</span>
                <span id="near-acct-status-badge" class="badge badge-cyan">--</span>
              </div>
            </div>
            <div id="near-acct-unactivated-guide" class="hidden" style={{ fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.45, paddingTop: '4px', borderTop: '1px solid rgba(255,255,255,0.06)' }} data-i18n="near.unactivatedGuide">{tr('near.unactivatedGuide', '向当前 NEAR 地址转入 ≥ 0.055 NEAR 后即可一键注册 .near，系统将自动清理旧账户并将 100% 余额与存储押金无损归集至新域名。')}</div>
          </div>

          {/* .near Registration & Collapsible Binding */}
          <div id="hub-near-domain-card" class="ios-glass-card flex flex-col gap-2" style={{ padding: '12px' }}>
            <div style={{ fontSize: '13px', fontWeight: 700 }} data-i18n="hub.nearDomainTitle">{tr('hub.nearDomainTitle', 'NEAR .near 账户注册与绑定')}</div>
            <div class="flex gap-2">
              <input id="hub-near-domain-input" type="text" class="input-field mono flex-1" data-i18n-placeholder="hub.nearDomainPlaceholder" placeholder={tr('hub.nearDomainPlaceholder', '输入期望域名，如 alice.near')} />
              <button type="button" id="btn-check-near-domain" class="btn-secondary" style={{ width: 'auto', padding: '0 12px', whiteSpace: 'nowrap' }} onClick={() => callWin('checkNearDomainAvailabilityUI')} data-i18n="near.checkAvailBtn">{tr('near.checkAvailBtn', '检测')}</button>
            </div>
            <div id="near-domain-avail-status" class="hidden" style={{ fontSize: '11.5px' }} />
            <button type="button" id="btn-register-near-domain" class="btn-primary" onClick={() => callWin('registerNearDomainFromHub')} data-i18n="hub.nearDomainRegisterBtn">{tr('hub.nearDomainRegisterBtn', '无损注册 .near (0.05 NEAR)')}</button>
            <button type="button" class="btn-ghost-sm" style={{ alignSelf: 'flex-start' }} onClick={() => callWin('toggleNearBindDrawer')} data-i18n="near.bindToggleBtn">{tr('near.bindToggleBtn', '绑定已有 .near 账号 ▾')}</button>
            <div id="near-bind-drawer" class="hidden flex flex-col gap-2" style={{ paddingTop: '4px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
              <input id="hub-near-bind-auth-input" type="password" class="input-field mono" data-i18n-placeholder="hub.nearDomainAuthPlaceholder" placeholder={tr('hub.nearDomainAuthPlaceholder', '绑定其他钱包的 .near 时，可填原助记词/私钥自动授权（可选）')} />
              <button type="button" id="btn-bind-near-domain" class="btn-secondary" onClick={() => callWin('bindNearDomainFromHub')} data-i18n="hub.nearDomainBindBtn">{tr('hub.nearDomainBindBtn', '确认绑定')}</button>
            </div>
          </div>

          {/* On-Chain Access Keys List */}
          <div class="ios-glass-card flex flex-col gap-2" style={{ padding: '12px' }}>
            <div class="flex items-center justify-between">
              <span style={{ fontSize: '12.5px', fontWeight: 700 }} data-i18n="sheet.keysListTitle">{tr('sheet.keysListTitle', '链上访问密钥')}</span>
              <button type="button" id="btn-refresh-near-keys" class="btn-ghost-sm" onClick={() => callWin('refreshNearAccessKeysSheet')} data-i18n="common.refresh">{tr('common.refresh', '刷新')}</button>
            </div>
            <div id="near-keys-list" class="flex flex-col gap-2"><PanelSlot slotId="near-keys-list" component={NearKeysPanel} /></div>
          </div>

          {/* Rotate Seed / Upgrade Key (Strictly hidden when account is unactivated) */}
          <div id="near-keys-rotate-card" className="ios-glass-card hidden flex flex-col gap-2" style={{ padding: '12px' }}>
            <div style={{ fontSize: '13px', fontWeight: 700 }} data-i18n="sheet.keysRotateTitle">{tr('sheet.keysRotateTitle', '更换助记词 / 升级密钥')}</div>
            <textarea id="near-keys-rotate-mnemonic" class="input-field mono" style={{ minHeight: '64px' }} data-i18n-placeholder="sheet.keysRotatePlaceholder" placeholder={tr('sheet.keysRotatePlaceholder', '点击下方生成新助记词，或粘贴已有助记词')} />
            <div class="flex gap-2">
              <button type="button" class="btn-secondary flex-1" onClick={() => callWin('generateRotateMnemonicInSheet')} data-i18n="sheet.keysGenSeedBtn">{tr('sheet.keysGenSeedBtn', '生成新助记词')}</button>
              <button type="button" id="btn-near-keys-add-only" class="btn-secondary flex-1" onClick={() => callWin('addNearMnemonicKeyOnlyFromSheet')} data-i18n="sheet.keysAddOnlyBtn">{tr('sheet.keysAddOnlyBtn', '仅添加密钥 (保留旧密钥)')}</button>
            </div>
            <button type="button" id="btn-near-keys-rotate-confirm" class="btn-primary" onClick={() => callWin('confirmRotateNearAccountKey')} data-i18n="sheet.keysRotateConfirmBtn">{tr('sheet.keysRotateConfirmBtn', '确认更换并删除旧密钥')}</button>
          </div>
        </div>
      </div>

      {/* Sheet: Solana Rent Reclaim & Dust Burn */}
      <div id="sheet-sol-rent" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.solRentTitle">{tr('sheet.solRentTitle', 'Solana 租金回收与粉碎')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <div class="meta-row" style={{ fontSize: '12px' }}>
            <span class="meta-key" data-i18n="sheet.solRentSummaryLabel">{tr('sheet.solRentSummaryLabel', '扫描结果')}</span>
            <div class="flex items-center gap-2">
              <span id="sol-rent-summary" class="meta-val">--</span>
              <button type="button" id="btn-refresh-sol-rent" class="btn-ghost-sm" onClick={() => callWin('scanSolRentReclaimUI')} data-i18n="common.refresh">{tr('common.refresh', '刷新')}</button>
            </div>
          </div>
          <div id="sol-rent-list" class="flex flex-col gap-2" style={{ maxHeight: '290px', overflowY: 'auto' }}><PanelSlot slotId="sol-rent-list" component={SolRentPanel} /></div>
          <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }} data-i18n="sheet.solRentNote">{tr('sheet.solRentNote', '仅关闭空账户或销毁勾选的微额粉尘代币以退回 SOL 租金，销毁后代币不可恢复。')}</div>
          <button type="button" id="btn-execute-sol-rent" class="btn-primary" onClick={() => callWin('executeSolRentReclaimUI')} data-i18n="sheet.solRentExecuteBtn">{tr('sheet.solRentExecuteBtn', '一键回收并领取')}</button>
        </div>
      </div>

      {/* Sheet: NEAR Storage Deposit Reclaim */}
      <div id="sheet-near-storage" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.nearStorageTitle">{tr('sheet.nearStorageTitle', 'NEAR 存储押金回收')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <div class="meta-row" style={{ fontSize: '12px' }}>
            <span class="meta-key" data-i18n="sheet.nearStorageSummaryLabel">{tr('sheet.nearStorageSummaryLabel', '扫描结果')}</span>
            <div class="flex items-center gap-2">
              <span id="near-storage-summary" class="meta-val">--</span>
              <button type="button" id="btn-refresh-near-storage" class="btn-ghost-sm" onClick={() => callWin('scanNearStorageReclaimUI')} data-i18n="common.refresh">{tr('common.refresh', '刷新')}</button>
            </div>
          </div>
          <div id="near-storage-list" class="flex flex-col gap-2" style={{ maxHeight: '290px', overflowY: 'auto' }}><PanelSlot slotId="near-storage-list" component={NearStoragePanel} /></div>
          <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }} data-i18n="sheet.nearStorageNote">{tr('sheet.nearStorageNote', '仅对当前代币余额为 0 的合约注销空账本并退回 NEAR 存储押金（每笔约消耗 0.00018 NEAR 手续费）。')}</div>
          <button type="button" id="btn-execute-near-storage" class="btn-primary" onClick={() => callWin('executeNearStorageReclaimUI')} data-i18n="sheet.nearStorageExecuteBtn">{tr('sheet.nearStorageExecuteBtn', '一键回收存储押金')}</button>
        </div>
      </div>
    </Fragment>
  );
}
