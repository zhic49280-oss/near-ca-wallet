import { h } from 'preact';
import { useI18n, useWalletState, notifyFrameworkState } from '../store/useWalletStore.js';
import { formatPerpPx as domainFormatPerpPx } from '../../domain/perps/format.mjs';

/**
 * 持仓卡片 TP/SL 编辑弹窗内容（Preact 单源渲染）。
 *
 * 旧分片 `163-perps-trade` 不再写 `#perp-tpsl-sheet-pair` / `#perp-tpsl-sheet-liq` 的文本，
 * 也不再往 `#perp-pos-tp-input` / `#perp-pos-sl-input` 直接塞 value：它只负责把
 * `editingTpslCoin` 与草稿（`tpDraft`/`slDraft`）写进 state 后打开弹窗；提交时从 state 读草稿。
 * 标记（class / id / 文案 key）与旧内联写法逐字一致，375px 下布局不变。
 */
export function PerpTpSlSheetPanel() {
  const st = useWalletState(['perp', 'lang']);
  const { t, tr } = useI18n();
  const perp = (st && st.perp) || {};
  const coin = String(perp.editingTpslCoin || '');
  const positions = perp.account && Array.isArray(perp.account.positions) ? perp.account.positions : [];
  const position = coin ? positions.find((p) => p && String(p.coin || '') === coin) || null : null;
  const formatPx = typeof domainFormatPerpPx === 'function' ? domainFormatPerpPx : (v) => String(v);

  const pairText = position
    ? `${perpPairLabel(position.coin)} · ${position.isLong ? t('多', 'Long') : t('空', 'Short')} ${position.leverageValue || '--'}x`
    : '--';
  const liqText = position && position.liquidationPx ? `$${formatPx(position.liquidationPx)}` : '--';
  const submitting = Boolean(perp.tpslSubmitting);
  const tpDraft = perp.tpDraft === undefined || perp.tpDraft === null ? '' : String(perp.tpDraft);
  const slDraft = perp.slDraft === undefined || perp.slDraft === null ? '' : String(perp.slDraft);

  // 草稿单向写入 state（永远不在 render 里回落 DOM）→ 通知框架重绘；关闭/提交后由旧层清空。
  const setDraft = (field, value) => {
    if (!st || !st.perp) return;
    st.perp[field] = value;
    notifyFrameworkState('perp');
  };

  return (
    <>
      <div class="meta-list">
        <div class="meta-row">
          <span class="meta-key" data-i18n="perp.tpslPairLabel">{tr('perp.tpslPairLabel', '合约')}</span>
          <span id="perp-tpsl-sheet-pair" class="meta-val mono">{pairText}</span>
        </div>
        <div class="meta-row">
          <span class="meta-key" data-i18n="perp.liqEstLabel">{tr('perp.liqEstLabel', '预估强平价')}</span>
          <span id="perp-tpsl-sheet-liq" class="meta-val text-rose mono">{liqText}</span>
        </div>
      </div>
      <div class="flex flex-col gap-1">
        <span class="meta-key" style={{ fontSize: '11.5px' }} data-i18n="perp.tpPlaceholder">{tr('perp.tpPlaceholder', '止盈触发价')}</span>
        <input
          id="perp-pos-tp-input"
          type="number"
          step="any"
          min="0"
          class="input-field mono"
          value={tpDraft}
          onInput={(e) => setDraft('tpDraft', e.currentTarget.value)}
          data-i18n-placeholder="perp.tpInputPlaceholder"
          placeholder={tr('perp.tpInputPlaceholder', '留空即不设或清除')}
        />
      </div>
      <div class="flex flex-col gap-1">
        <span class="meta-key" style={{ fontSize: '11.5px' }} data-i18n="perp.slPlaceholder">{tr('perp.slPlaceholder', '止损触发价')}</span>
        <input
          id="perp-pos-sl-input"
          type="number"
          step="any"
          min="0"
          class="input-field mono"
          value={slDraft}
          onInput={(e) => setDraft('slDraft', e.currentTarget.value)}
          data-i18n-placeholder="perp.slInputPlaceholder"
          placeholder={tr('perp.slInputPlaceholder', '留空即不设或清除')}
        />
      </div>
      <div class="flex gap-2">
        <button
          type="button"
          class="btn-secondary flex-1"
          disabled={submitting}
          onClick={() => window.submitPerpPositionTpSlUI && window.submitPerpPositionTpSlUI(true)}
          data-i18n="perp.tpslClearBtn"
        >
          {tr('perp.tpslClearBtn', '清除止盈止损')}
        </button>
        <button
          type="button"
          id="btn-perp-tpsl-save"
          class="btn-primary flex-1"
          disabled={submitting}
          onClick={() => window.submitPerpPositionTpSlUI && window.submitPerpPositionTpSlUI(false)}
          data-i18n="perp.tpslSaveBtn"
        >
          {submitting ? t('提交中...', 'Saving...') : tr('perp.tpslSaveBtn', '确认提交止盈止损')}
        </button>
      </div>
    </>
  );
}

/** 合约名 → 展示币对（HIP-3 形如 `dex:BASE` 只取基础币），与旧层 formatPerpDisplayPair 同规则。 */
function perpPairLabel(coin) {
  const s = String(coin || '').trim();
  const base = s.includes(':') ? s.split(':').slice(1).join(':') : s;
  return base ? `${base}-USDC` : '--';
}

export default PerpTpSlSheetPanel;
