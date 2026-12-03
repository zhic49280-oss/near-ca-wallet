import { h, Fragment } from 'preact';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { useI18n } from '../store/useWalletStore.js';
import { WcProposalPanel, WcSessionsPanel } from '../components/WalletConnectPanel.jsx';
import { DAppBookmarksPanel, DAppApprovePanel } from '../components/DAppBrowserPanels.jsx';
import { callWin } from './sheet-utils.js';

/** WalletConnect v2 pairing/approval and in-app DApp browser & approval sheets. */
export function DAppAndWcSheets() {
  const { tr } = useI18n();
  return (
    <Fragment>
      {/* ==================== Sheet: WalletConnect v2 ==================== */}
      <div id="sheet-walletconnect" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <div class="flex items-center gap-2">
            <h3 class="sheet-title" data-i18n="sheet.wcTitle">{tr('sheet.wcTitle', 'WalletConnect v2')}</h3>
            <span id="wc-status-pill" class="filter-pill">--</span>
          </div>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <div class="flex flex-col gap-2">
            <div class="flex gap-2 items-center">
              <input id="wc-uri-input" type="text" class="input-field mono flex-1" style={{ minWidth: 0 }} data-i18n-placeholder="sheet.wcUriPlaceholder" placeholder={tr('sheet.wcUriPlaceholder', '粘贴 wc: 配对链接')} />
              <button type="button" class="btn-ghost-sm" style={{ flexShrink: 0, whiteSpace: 'nowrap' }} onClick={() => callWin('openQrScannerSheet', 'wc')} data-i18n="common.scan">{tr('common.scan', '扫码')}</button>
              <button type="button" class="btn-ghost-sm" style={{ flexShrink: 0, whiteSpace: 'nowrap' }} onClick={() => callWin('pasteToWcUri')} data-i18n="common.paste">{tr('common.paste', '粘贴')}</button>
            </div>
            <button type="button" id="btn-wc-pair" class="btn-primary" style={{ width: '100%', padding: '10px 14px' }} onClick={() => callWin('pairWalletConnectUri')} data-i18n="sheet.wcPairBtn">{tr('sheet.wcPairBtn', '配对连接')}</button>
            <div id="wc-pair-hint" class="hidden" style={{ fontSize: '11.5px', lineHeight: 1.4, color: 'var(--text-secondary)' }} />
          </div>

          <button type="button" id="wc-advanced-toggle-btn" class="btn-ghost-sm" style={{ alignSelf: 'flex-start' }} onClick={() => callWin('toggleWcAdvancedSettings')} data-i18n="wc.advancedToggle">{tr('wc.advancedToggle', '高级配置: Project ID ▾')}</button>
          <div id="wc-advanced-drawer" class="hidden flex gap-2">
            <input id="wc-project-id-input" type="text" class="input-field mono flex-1" data-i18n-placeholder="sheet.wcProjectIdPlaceholder" placeholder={tr('sheet.wcProjectIdPlaceholder', '输入 Reown / WalletConnect Project ID')} />
            <button type="button" class="btn-secondary" onClick={() => callWin('saveWalletConnectProjectId')} data-i18n="sheet.wcSaveIdBtn">{tr('sheet.wcSaveIdBtn', '保存 ID')}</button>
          </div>

          {/* Pending Proposal */}
          <div id="wc-proposal-card" class="hidden ios-glass-card flex flex-col gap-2" style={{ padding: '12px', borderColor: 'rgba(56,189,248,0.4)' }}><PanelSlot slotId="wc-proposal-card" component={WcProposalPanel} /></div>

          {/* Pending Request */}
          <div id="wc-request-card" class="hidden ios-glass-card flex flex-col gap-2" style={{ padding: '12px', borderColor: 'rgba(0,236,151,0.4)' }}>
            <div id="wc-request-method" class="mono text-emerald" style={{ fontWeight: 700 }}>--</div>
            <div id="wc-request-dapp" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>--</div>
            <pre id="wc-request-payload" class="mono" style={{ margin: 0, fontSize: '10.5px', maxHeight: '120px', overflow: 'auto', background: 'rgba(0,0,0,0.35)', padding: '8px', borderRadius: '8px' }} />
            <div class="flex gap-2">
              <button type="button" id="btn-wc-request-reject" class="btn-secondary flex-1" onClick={() => callWin('rejectWcRequest')} data-i18n="sheet.wcRejectBtn">{tr('sheet.wcRejectBtn', '拒绝')}</button>
              <button type="button" id="btn-wc-request-approve" class="btn-primary flex-1" onClick={() => callWin('approveWcRequest')} data-i18n="sheet.wcApproveBtn">{tr('sheet.wcApproveBtn', '批准')}</button>
            </div>
          </div>

          <div style={{ fontSize: '12px', fontWeight: 700 }} data-i18n="sheet.wcSessionsTitle">{tr('sheet.wcSessionsTitle', '已连接应用')}</div>
          <div id="wc-sessions-list" class="flex flex-col gap-2"><PanelSlot slotId="wc-sessions-list" component={WcSessionsPanel} /></div>
        </div>
      </div>

      {/* ==================== Sheet: In-App DApp Browser ==================== */}
      <div id="sheet-dapp-browser" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.dappBrowserTitle">{tr('sheet.dappBrowserTitle', 'DApp 浏览器')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <div class="flex gap-2">
            <input id="dapp-url-input" type="url" class="input-field flex-1" data-i18n-placeholder="dapp.urlPlaceholder" placeholder={tr('dapp.urlPlaceholder', '输入 DApp 网址 (https://...)')} />
            <button type="button" id="btn-dapp-open" class="mini-action-btn primary" onClick={() => callWin('openDAppFromInput')} data-i18n="dapp.openBtn">{tr('dapp.openBtn', '访问')}</button>
          </div>
          <div id="dapp-connected-section" class="dapp-connected-section hidden"><PanelSlot slotId="dapp-connected-section" component={DAppBookmarksPanel} /></div>
          <div id="dapp-filter-bar" class="pill-scroll"><PanelSlot slotId="dapp-filter-bar" component={DAppBookmarksPanel} /></div>
          <div id="dapp-catalog-list" class="dapp-catalog-grid"><PanelSlot slotId="dapp-catalog-list" component={DAppBookmarksPanel} /></div>
        </div>
      </div>

      {/* ==================== Sheet: DApp Sign / Connect Approval ==================== */}
      <div id="sheet-dapp-approve" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="dapp.approveTitle">{tr('dapp.approveTitle', 'DApp 请求授权')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('rejectDAppApproval')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div id="dapp-approve-body" class="sheet-body"><PanelSlot slotId="dapp-approve-body" component={DAppApprovePanel} /></div>
      </div>
    </Fragment>
  );
}
