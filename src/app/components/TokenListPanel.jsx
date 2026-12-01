import { h } from 'preact';
import { TokenIconBadge } from './TokenIconBadge.jsx';
import { useLang } from '../store/useWalletStore.js';

/**
 * 首页聚合资产列表（`#home-unified-asset-list`）—— 视图唯一实现。
 *
 * 数据链路：旧分片 `050-token-list` 只把 Domain（`src/domain/wallet/token-list.mjs`）算好的
 * `{ mainGroups, dustGroups, dustTotalUsd, portfolioUsd }` 推过来；组件不重算聚合、可见性、
 * 排序与小额资产拆分，金额/价格/USD 一律用旧层注入的格式化函数（未知值 `--`，绝不写 0 冒充）。
 *
 * 外壳：`#home-unified-asset-list` 是 `AppShellViews.jsx` 里注册的 PanelSlot
 * （slotId 与容器 id 同名），因此 `NearCAFramework.mountAssetList` 走 setPanelProps，
 * 本组件是这块 DOM 的唯一写入者；切语言由 `useLang()` 跟随 `applyLanguage()` 的 lang topic。
 */
function AssetGroupCard({ g, formatBal, formatTokenPrice, formatUsd }) {
  const priceText = g.price !== null && g.price !== undefined ? formatTokenPrice(g.price) : '--';
  const totalAmtText = formatBal(g.totalBalance, 5);
  const totalUsdText = g.totalUsd !== null && g.totalUsd !== undefined ? formatUsd(g.totalUsd) : '--';

  return (
    <div className="asset-group-card">
      <button type="button" className="asset-parent-row" data-action="open-token-detail" data-symbol={g.symbolKey}>
        <div className="asset-left">
          <TokenIconBadge
            symbol={g.symbol}
            blockchain={g.primaryToken ? g.primaryToken.blockchain : ''}
            logoURI={g.primaryToken ? g.primaryToken.logoURI : ''}
            size={38}
            showChainBadge={false}
          />
          <div className="asset-title-block">
            <div className="asset-sym-row">
              <span className="asset-symbol">{g.symbol}</span>
              <span className="asset-price">{priceText}</span>
            </div>
          </div>
        </div>
        <div className="asset-right">
          <span className="asset-total-amt">{totalAmtText}</span>
          <span className="asset-total-usd">{totalUsdText}</span>
        </div>
      </button>
    </div>
  );
}

export function TokenListPanel({
  mainGroups = [],
  dustGroups = [],
  dustTotalUsd = 0,
  showDust = false,
  formatBal,
  formatTokenPrice,
  formatUsd,
  isEn: isEnProp
}) {
  // 语言只跟随 state（`applyLanguage()` 的 lang topic）；Node 无 state 时退回 props/中文。
  const { isEn: ctxIsEn } = useLang();
  const isEn = typeof ctxIsEn === 'boolean' ? ctxIsEn : Boolean(isEnProp);
  return (
    <div className="flex flex-col gap-2">
      {mainGroups.map((g, idx) => (
        <AssetGroupCard
          key={g.symbolKey || g.symbol || idx}
          g={g}
          formatBal={formatBal}
          formatTokenPrice={formatTokenPrice}
          formatUsd={formatUsd}
        />
      ))}
      {dustGroups.length > 0 && (
        <div key="dust-drawer" className="dust-drawer-wrap">
          <button
            type="button"
            className="dust-drawer-toggle"
            data-action="toggle-home-dust"
            aria-expanded={showDust ? 'true' : 'false'}
          >
            <span>
              {isEn
                ? `Small Balances (${dustGroups.length} · < $0.05)`
                : `小额资产 (${dustGroups.length} · < $0.05)`}
            </span>
            <span className="flex items-center gap-2 mono">
              <span>{typeof formatUsd === 'function' ? formatUsd(dustTotalUsd) : '--'}</span>
              <span>{showDust ? '▴' : '▾'}</span>
            </span>
          </button>
          {showDust && (
            <div className="dust-drawer-list">
              {dustGroups.map((g, idx) => (
                <AssetGroupCard
                  key={g.symbolKey || g.symbol || idx}
                  g={g}
                  formatBal={formatBal}
                  formatTokenPrice={formatTokenPrice}
                  formatUsd={formatUsd}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default TokenListPanel;
