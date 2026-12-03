import { h } from 'preact';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { useI18n } from '../store/useWalletStore.js';
import { MiningTelemetryPanel, MiningWorkersPanel } from '../components/MiningProPanel.jsx';
import { callWin } from './sheet-utils.js';

/** Bottom sheet for Deep Mining Pro telemetry and payout status. */
export function MiningProSheet() {
  const { tr } = useI18n();
  return (
    <div id="sheet-mining-pro" class="bottom-sheet" aria-hidden="true">
      <div class="sheet-handle" />
      <div class="sheet-header">
        <h3 class="sheet-title" data-i18n="sheet.miningTitle">{tr('sheet.miningTitle', 'Pearl 矿机状态')}</h3>
        <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
      </div>
      <div class="sheet-body">
        {/* Address Input & Watchlist */}
        <div class="flex gap-2">
          <input id="mining-address-input" type="text" class="input-field mono flex-1" data-i18n-placeholder="sheet.miningAddrPlaceholder" placeholder={tr('sheet.miningAddrPlaceholder', '输入 prl1p... 矿工地址')} />
          <button type="button" id="btn-mining-query" class="btn-secondary" onClick={() => callWin('runMiningDeepQuery')} data-i18n="sheet.miningQueryBtn">{tr('sheet.miningQueryBtn', '查询')}</button>
          <button type="button" class="btn-ghost-sm" onClick={() => callWin('saveCurrentMinerAddress')} data-i18n="sheet.miningSaveBtn">{tr('sheet.miningSaveBtn', '收藏')}</button>
        </div>
        <div id="mining-watchlist" class="pill-scroll"><PanelSlot slotId="mining-watchlist" component={MiningTelemetryPanel} /></div>

        {/* Pool Selector */}
        <div class="segmented-control">
          <button type="button" class="segmented-btn active" data-pool="auto" onClick={() => callWin('setMiningPoolKey', 'auto')} data-i18n="sheet.miningPoolAuto">{tr('sheet.miningPoolAuto', '自动')}</button>
          <button type="button" class="segmented-btn" data-pool="kryptex" onClick={() => callWin('setMiningPoolKey', 'kryptex')}>Kryptex</button>
          <button type="button" class="segmented-btn" data-pool="herominers" onClick={() => callWin('setMiningPoolKey', 'herominers')}>HeroMiners</button>
          <button type="button" class="segmented-btn" data-pool="onchain" onClick={() => callWin('setMiningPoolKey', 'onchain')} data-i18n="sheet.miningPoolOnchain">{tr('sheet.miningPoolOnchain', '链上')}</button>
        </div>

        {/* Network Telemetry Bar */}
        <div id="mining-network-bar" class="meta-list"><PanelSlot slotId="mining-network-bar" component={MiningTelemetryPanel} /></div>

        {/* 30m / 3h / 24h Hashrate KPIs */}
        <div class="kpi-grid-3">
          <div class="kpi-box">
            <span class="kpi-label" data-i18n="sheet.miningHash30m">{tr('sheet.miningHash30m', '30m 算力')}</span>
            <span id="mining-kpi-30m" class="kpi-value">--</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label" data-i18n="sheet.miningHash3h">{tr('sheet.miningHash3h', '3h 均值')}</span>
            <span id="mining-kpi-3h" class="kpi-value">--</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label" data-i18n="sheet.miningHash24h">{tr('sheet.miningHash24h', '24h 均值')}</span>
            <span id="mining-kpi-24h" class="kpi-value">--</span>
          </div>
        </div>

        {/* Unpaid Balance & Payout Progress + Share Rate */}
        <div class="kpi-grid-2">
          <div class="kpi-box">
            <span class="kpi-label" data-i18n="sheet.miningUnpaid">{tr('sheet.miningUnpaid', '待结算 PRL')}</span>
            <span id="mining-kpi-unpaid" class="kpi-value text-emerald">--</span>
            <div class="progress-track" style={{ marginTop: '4px' }}>
              <div id="mining-payout-progress" class="progress-fill" style={{ width: '0%' }} />
            </div>
            <span id="mining-threshold-label" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>--</span>
          </div>
          <div class="kpi-box">
            <span class="kpi-label" data-i18n="sheet.miningShareRate">{tr('sheet.miningShareRate', '份额接受率')}</span>
            <span id="mining-kpi-share-rate" class="kpi-value text-cyan">--</span>
            <span id="mining-kpi-share-counts" style={{ fontSize: '10px', color: 'var(--text-muted)' }}>--</span>
          </div>
        </div>

        {/* Per-Worker Rig Status Table */}
        <div class="flex flex-col gap-1">
          <span style={{ fontSize: '12px', fontWeight: 700 }} data-i18n="sheet.miningWorkersTitle">{tr('sheet.miningWorkersTitle', '矿机在线状态')}</span>
          <div class="rig-table-wrap">
            <table class="rig-table">
              <thead>
                <tr>
                  <th data-i18n="sheet.miningColRig">{tr('sheet.miningColRig', '矿机')}</th>
                  <th data-i18n="sheet.miningColStatus">{tr('sheet.miningColStatus', '状态')}</th>
                  <th>30m</th>
                  <th>24h</th>
                  <th data-i18n="sheet.miningColShares">{tr('sheet.miningColShares', '份额')}</th>
                </tr>
              </thead>
              <tbody id="mining-workers-tbody"><PanelSlot slotId="mining-workers-tbody" component={MiningWorkersPanel} /></tbody>
            </table>
          </div>
        </div>

        {/* Payout History List */}
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between gap-2">
            <span id="mining-payouts-title" style={{ fontSize: '12px', fontWeight: 700 }} data-i18n="sheet.miningPayoutsTitle">{tr('sheet.miningPayoutsTitle', '近期打款记录')}</span>
            <button type="button" id="mining-payouts-all-btn" class="btn-ghost-sm hidden" onClick={() => callWin('openAllMiningPayoutHistorySheet')} data-i18n="detail.allBtn">{tr('detail.allBtn', '全部 ›')}</button>
          </div>
          <div id="mining-payouts-list" class="flex flex-col gap-1"><PanelSlot slotId="mining-payouts-list" component={MiningTelemetryPanel} /></div>
        </div>
      </div>
    </div>
  );
}
