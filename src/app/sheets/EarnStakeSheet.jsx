import { h } from 'preact';
import { PanelSlot } from '../components/PanelSlot.jsx';
import { useI18n } from '../store/useWalletStore.js';
import { EarnStakeSheetPanel } from '../components/EarnStakeSheetPanel.jsx';
import { callWin } from './sheet-utils.js';

/** Bottom sheet for Earn liquid staking execution. */
export function EarnStakeSheet() {
  const { tr } = useI18n();
  return (
    <div id="sheet-earn-stake" class="bottom-sheet" aria-hidden="true">
      <div class="sheet-handle" />
      <div class="sheet-header">
        <h3 id="earn-selected-title" class="sheet-title">--</h3>
        <button type="button" class="btn-ghost-sm" onClick={() => callWin('closeAllSheets')} data-i18n="common.close">{tr('common.close', '关闭')}</button>
      </div>
      <div class="sheet-body">
        <div class="flex items-center justify-between">
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }} data-i18n="earn.amountLabel">{tr('earn.amountLabel', '质押数量')}</span>
          <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            <span data-i18n="swap.balanceLabel">{tr('swap.balanceLabel', '可用')}</span>: <span id="earn-avail-balance" class="mono">--</span>
          </span>
        </div>

        <div class="swap-box">
          <div class="swap-box-top">
            <span data-i18n="earn.amountLabel">{tr('earn.amountLabel', '质押数量')}</span>
            <button type="button" class="mini-action-btn primary" onClick={() => callWin('setEarnMaxAmount')} data-i18n="swap.maxBtn">{tr('swap.maxBtn', '全部')}</button>
          </div>
          <div class="swap-box-main">
            <span id="earn-in-symbol" style={{ fontWeight: 700, fontSize: '15px' }}>NEAR</span>
            <input id="earn-amount-in" type="number" step="any" min="0" class="amount-input-lg" placeholder="0.00" onInput={() => callWin('updateEarnEstimatedOut')} />
          </div>
        </div>

        <div id="earn-lock-row" class="hidden flex flex-col gap-2">
          <span class="meta-key" style={{ fontSize: '12px' }} data-i18n="earn.lockLabel">{tr('earn.lockLabel', '锁仓周期')}</span>
          <div id="earn-lock-tiers" class="pill-scroll"><PanelSlot slotId="earn-lock-tiers" component={EarnStakeSheetPanel} /></div>
        </div>

        <div class="meta-list">
          <div class="meta-row">
            <span class="meta-key" data-i18n="earn.apyLabel">{tr('earn.apyLabel', '实时年化')}</span>
            <span id="earn-live-apy" class="meta-val text-emerald">--</span>
          </div>
          <div class="meta-row">
            <span class="meta-key" data-i18n="earn.tvlLabel">{tr('earn.tvlLabel', '总质押量 (TVL)')}</span>
            <span id="earn-tvl-val" class="meta-val">--</span>
          </div>
          <div class="meta-row">
            <span class="meta-key" data-i18n="earn.stakersLabel">{tr('earn.stakersLabel', '质押人数')}</span>
            <span id="earn-stakers-val" class="meta-val">--</span>
          </div>
          <div class="meta-row">
            <span class="meta-key" data-i18n="earn.rateLabel">{tr('earn.rateLabel', '兑换比例')}</span>
            <span id="earn-live-rate" class="meta-val">--</span>
          </div>
          <div class="meta-row">
            <span class="meta-key" data-i18n="earn.estReceive">{tr('earn.estReceive', '预计获得')}</span>
            <span id="earn-est-out" class="meta-val">--</span>
          </div>
        </div>

        <div id="earn-lockup-notice" class="hidden" style={{ fontSize: '11.5px', lineHeight: 1.45, color: '#fbbf24', background: 'rgba(251, 191, 36, 0.1)', border: '1px solid rgba(251, 191, 36, 0.25)', borderRadius: '10px', padding: '8px 10px' }} />

        <button type="button" id="btn-execute-stake" class="btn-primary" onClick={() => callWin('executeSelectedStake')} data-i18n="earn.stakeBtn">{tr('earn.stakeBtn', '确认链上质押')}</button>

        <div id="earn-tx-receipt" class="hidden meta-list" style={{ borderColor: 'rgba(0,236,151,0.3)' }}><PanelSlot slotId="earn-tx-receipt" component={EarnStakeSheetPanel} /></div>
      </div>
    </div>
  );
}
