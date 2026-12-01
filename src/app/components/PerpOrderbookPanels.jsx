import { h, Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useI18n } from '../store/useWalletStore.js';
import { buildOrderbookHeaderView, buildPerpFundingCountdownView } from '../../domain/perps/index.mjs';

/**
 * 盘口头部/中间价/买卖占比条/资金费率倒计时：旧分片 162 只下发明细数据（原始 orderbook +
 * 市场快照），文案与占比全部来自 Domain `buildOrderbookHeaderView` / `buildPerpFundingCountdownView`。
 *
 * 为什么是这些组件而不是 162 直接写 DOM：盘口是 8 档常驻槽位（Zero CLS 红线），
 * 数据每 tick 刷新时如果由旧层 textContent 乱序写入，会出现「文案已更新但档位未更新」的中间态。
 */

const TONE_COLOR = {
  up: '#34d399',
  down: '#fb7185',
  muted: 'var(--text-muted)'
};

/** 数量列头：`数量 (BTC)` / `Size (BTC)`，基础币随所选合约变化。 */
export function PerpOrderbookSizeLabelPanel({ coin = '', market = null }) {
  const { tr } = useI18n();
  const view = buildOrderbookHeaderView({ orderbook: null, market, coin });
  return (
    <Fragment>
      {`${tr('perp.obSizeHdr', '数量')} (${view.baseSymbol})`}
    </Fragment>
  );
}

/** 中间价徽标 + 24h 涨跌副标（色调由 Domain 给出 up/down/muted）。 */
export function PerpOrderbookMidPanel({ orderbook = null, market = null, coin = '', formatPerpPx } = {}) {
  const view = buildOrderbookHeaderView({ orderbook, market, coin, formatPx: formatPerpPx });
  return (
    <Fragment>
      <div id="perp-ob-mid-badge" className="perp-ob-mid-badge mono">{view.midBadge}</div>
      <div id="perp-ob-mid-sub" className="perp-ob-mid-sub mono" style={{ color: TONE_COLOR[view.midTone] || TONE_COLOR.muted }}>
        {view.midSub}
      </div>
    </Fragment>
  );
}

/** 买卖占比条：B n% / n% S + 双向深度条（无盘口时两侧各 50% 占位，绝不写假比例）。 */
export function PerpOrderbookPowerPanel({ orderbook = null, market = null, coin = '', formatPerpPx } = {}) {
  const view = buildOrderbookHeaderView({ orderbook, market, coin, formatPx: formatPerpPx });
  return (
    <div className="flex items-center gap-1" style={{ fontSize: '9.5px' }}>
      <span id="perp-ob-bid-summary" className="mono text-emerald">{view.bidSummary}</span>
      <div className="perp-ob-power-track flex-1">
        <div id="perp-ob-bid-bar" className="perp-ob-power-bid" style={{ transform: `scaleX(${view.bidFrac.toFixed(3)})` }} />
        <div id="perp-ob-ask-bar" className="perp-ob-power-ask" style={{ transform: `scaleX(${view.askFrac.toFixed(3)})` }} />
      </div>
      <span id="perp-ob-ask-summary" className="mono text-rose">{view.askSummary}</span>
    </div>
  );
}

/**
 * 资金费率(1h) / 结算倒计时：费率来自所选市场，倒计时每秒由 Domain 结算周期重算
 * （文案随 Domain 时间戳走，UI 不自己算剩余秒数）。
 */
export function PerpFundingCountdownPanel({ market = null, intervalMs } = {}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const view = buildPerpFundingCountdownView({ market, now, intervalMs });
  return <Fragment>{view.text}</Fragment>;
}

export default PerpOrderbookMidPanel;
