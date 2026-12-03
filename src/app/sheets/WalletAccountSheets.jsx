import { h, Fragment } from 'preact';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { useI18n } from '../store/useWalletStore.js';
import { TxHistorySheetPanel, TxDetailPanel } from '../components/TokenDetailPanels.jsx';
import { ContactsPanel } from '../components/ContactsPanel.jsx';
import { WalletListPanel, BackupSecretsPanel, WalletAddressesPanel } from '../components/WalletManagerPanels.jsx';
import { callWin } from './sheet-utils.js';

/** Wallet account, transaction history/detail, contacts, backup, receive addresses & QR scanner sheets. */
export function WalletAccountSheets() {
  const { tr } = useI18n();
  return (
    <Fragment>
      {/* ==================== Sheet: Expandable Full Transaction History ==================== */}
      <div id="sheet-tx-history" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <div class="flex items-center gap-2">
            <button type="button" class="btn-ghost-sm" onClick={() => callWin('navigateBackFromTxHistory')} data-i18n="common.back">{tr('common.back', '‹ 返回')}</button>
            <h3 id="tx-history-sheet-title" class="sheet-title" data-i18n="sheet.txHistoryTitle">{tr('sheet.txHistoryTitle', '交易记录')}</h3>
          </div>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body" style={{ maxHeight: '76vh', overflowY: 'auto' }}>
          <div id="tx-history-full-list" class="flex flex-col gap-2"><PanelSlot slotId="tx-history-full-list" component={TxHistorySheetPanel} /></div>
        </div>
      </div>

      {/* ==================== Sheet: In-App Transaction Details ==================== */}
      <div id="sheet-tx-detail" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <div class="flex items-center gap-2">
            <button type="button" class="btn-ghost-sm" onClick={() => callWin('navigateBackFromTxDetail')} data-i18n="common.back">{tr('common.back', '‹ 返回')}</button>
            <h3 class="sheet-title" data-i18n="sheet.txDetailTitle">{tr('sheet.txDetailTitle', '交易详情')}</h3>
          </div>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div id="tx-detail-body" class="sheet-body flex flex-col gap-3" style={{ maxHeight: '76vh', overflowY: 'auto' }}><PanelSlot slotId="tx-detail-body" component={TxDetailPanel} /></div>
      </div>

      {/* ==================== Sheet: Address Book (Contacts) ==================== */}
      <div id="sheet-contacts" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.contactsTitle">{tr('sheet.contactsTitle', '地址簿管理')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <input id="contact-name-input" type="text" class="input-field" data-i18n-placeholder="sheet.contactsNamePlaceholder" placeholder={tr('sheet.contactsNamePlaceholder', '备注名称')} />
          <input id="contact-addr-input" type="text" class="input-field mono" data-i18n-placeholder="sheet.contactsAddrPlaceholder" placeholder={tr('sheet.contactsAddrPlaceholder', '钱包地址 (.near / 0x / Solana / prl1p)')} />
          <button type="button" class="btn-primary" onClick={() => callWin('addContactFromSheet')} data-i18n="sheet.contactsAddBtn">{tr('sheet.contactsAddBtn', '添加联系人')}</button>
          <div id="contacts-list" class="flex flex-col gap-2"><PanelSlot slotId="contacts-list" component={ContactsPanel} /></div>
        </div>
      </div>

      {/* ==================== Sheet: Multi-Wallet Switcher ==================== */}
      <div id="sheet-wallets" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.walletsTitle">{tr('sheet.walletsTitle', '多钱包管理')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <div id="wallets-switcher-list" class="flex flex-col gap-2"><PanelSlot slotId="wallets-switcher-list" component={WalletListPanel} /></div>
          <div class="flex gap-2">
            <button type="button" class="btn-primary flex-1" onClick={() => callWin('startAdditionalWalletCreate')} data-i18n="sheet.walletsCreateBtn">{tr('sheet.walletsCreateBtn', '新建钱包')}</button>
            <button type="button" class="btn-secondary flex-1" onClick={() => callWin('startAdditionalWalletImport')} data-i18n="sheet.walletsImportBtn">{tr('sheet.walletsImportBtn', '导入助记词')}</button>
          </div>
        </div>
      </div>

      {/* ==================== Sheet: Backup Seed & NEAR Master Key ==================== */}
      <div id="sheet-backup" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.backupTitle">{tr('sheet.backupTitle', '助记词与 NEAR 主密钥备份')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body">
          <div id="backup-keys-content" class="flex flex-col gap-2"><PanelSlot slotId="backup-keys-content" component={BackupSecretsPanel} /></div>
        </div>
      </div>

      {/* ==================== Sheet: Multi-Chain Receive Addresses ==================== */}
      <div id="sheet-wallet-addresses" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.addressesTitle">{tr('sheet.addressesTitle', '多链收款地址')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body" style={{ maxHeight: '76vh', overflowY: 'auto' }}>
          <div id="hub-addresses-list" class="flex flex-col gap-2"><PanelSlot slotId="hub-addresses-list" component={WalletAddressesPanel} /></div>
          <div class="ios-glass-card flex flex-col gap-2" style={{ padding: '12px', marginTop: '4px' }}>
            <div class="flex items-center justify-between gap-2">
              <span style={{ fontSize: '12.5px', fontWeight: 700 }} data-i18n="sheet.prlBindTitle">{tr('sheet.prlBindTitle', 'PRL 专用助记词绑定 / 更换')}</span>
              <span id="prl-bind-mode-badge" class="badge badge-cyan">--</span>
            </div>
            <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.45 }} data-i18n="sheet.prlBindNote">{tr('sheet.prlBindNote', '可单独绑定或随时更换您的 PRL 挖矿助记词以替换默认推演的 PRL 账户，不影响当前 .near 主账户与 EVM / Solana 资产。')}</div>
            <textarea id="prl-bind-mnemonic-input" class="input-field mono" style={{ minHeight: '58px' }} data-i18n-placeholder="sheet.prlBindPlaceholder" placeholder={tr('sheet.prlBindPlaceholder', '输入 PRL 挖矿账户的 12 或 24 词助记词')} />
            <div class="flex gap-2">
              <button type="button" class="btn-primary flex-1" onClick={() => callWin('bindOrReplacePrlMnemonicUI')} data-i18n="sheet.prlBindConfirmBtn">{tr('sheet.prlBindConfirmBtn', '绑定 / 更换 PRL 账户')}</button>
              <button type="button" id="btn-prl-restore-default" class="btn-secondary hidden" onClick={() => callWin('restoreDefaultPrlAccountUI')} data-i18n="sheet.prlRestoreDefaultBtn">{tr('sheet.prlRestoreDefaultBtn', '恢复默认派生')}</button>
            </div>
          </div>
        </div>
      </div>

      {/* ==================== Sheet: QR Code Scanner ==================== */}
      <div id="sheet-qr-scanner" class="bottom-sheet" aria-hidden="true">
        <div class="sheet-handle" />
        <div class="sheet-header">
          <h3 class="sheet-title" data-i18n="sheet.qrScanTitle">{tr('sheet.qrScanTitle', '扫描二维码')}</h3>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeQrScannerSheet')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
        </div>
        <div class="sheet-body flex flex-col gap-3" style={{ textAlign: 'center' }}>
          <div class="ios-glass-card" style={{ position: 'relative', width: '100%', maxWidth: '320px', aspectRatio: '1 / 1', margin: '0 auto', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.65)', borderColor: 'rgba(0,236,151,0.4)' }}>
            <video id="qr-scanner-video" playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            <div style={{ position: 'absolute', inset: '18%', border: '2px solid rgba(0,236,151,0.75)', borderRadius: '16px', pointerEvents: 'none', boxShadow: '0 0 0 9999px rgba(0,0,0,0.32)' }} />
          </div>
          <div id="qr-scanner-status" style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="sheet.qrScanHint">{tr('sheet.qrScanHint', '将二维码对准取景框，或从相册选择二维码截图')}</div>
          <input id="qr-scanner-file-input" type="file" accept="image/*" class="hidden" onChange={(e) => callWin('handleQrScannerFileSelect', e)} />
          <div class="flex gap-2">
            <button type="button" class="btn-secondary flex-1" onClick={() => callWin('triggerQrScannerFileInput')} data-i18n="sheet.qrScanAlbumBtn">{tr('sheet.qrScanAlbumBtn', '从相册选图')}</button>
            <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeQrScannerSheet')} data-i18n="common.cancel">{tr('common.cancel', '取消')}</button>
          </div>
        </div>
      </div>
    </Fragment>
  );
}
