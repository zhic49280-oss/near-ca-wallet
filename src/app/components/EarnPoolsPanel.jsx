import { h } from 'preact';
import { useWalletState, useI18n } from '../store/useWalletStore.js';
import { TokenIconBadge } from './TokenIconBadge.jsx';
import { formatPoolApyText, getPoolCategoryMeta } from '../../domain/earn/index.mjs';

function defaultFormatBal(val, dp = 4) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

/**
 * 池列表（#staking-pools-list）唯一渲染者。
 *
 * 数值口径全部来自 Domain（formatPoolApyText / getPoolCategoryMeta），组件内不重算 APY、
 * 不兜底默认值：上游缺值就是 `--`。class / DOM 顺序 / 内联样式与迁移前一致，无新增 class。
 */
export function EarnPoolsPanel({
  pools = [],
  selectedPoolId = '',
  loading = false,
  isEn: isEnProp,
  getPoolData,
  formatBal = defaultFormatBal
}) {
  const st = useWalletState(['earn', 'lang']);
  const { t } = useI18n();
  const isEn = typeof isEnProp === 'boolean' ? isEnProp : Boolean(st && st.lang === 'en');
  const list = Array.isArray(pools) ? pools : [];

  if (loading && list.length === 0) {
    return (
      <div className="ios-glass-card text-center" style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
        {isEn ? 'Loading staking pools...' : '正在加载质押池...'}
      </div>
    );
  }

  if (list.length === 0) {
    return (
      <div className="ios-glass-card text-center" style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
        {isEn ? 'No matching staking pools found' : '未找到匹配的质押池或合约'}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {list.map((p, idx) => {
        const selected = selectedPoolId === p.id;
        const meta = typeof getPoolData === 'function' ? getPoolData(p) : null;
        const apyStr = meta && meta.apyText !== undefined ? meta.apyText : formatPoolApyText(p, t);
        const avail = meta && meta.availBalance !== undefined ? meta.availBalance : null;
        const tvlStr = meta && meta.tvlText !== undefined ? meta.tvlText : (p.tvlText || '--');
        const stakersStr = meta && meta.stakersText !== undefined
          ? meta.stakersText
          : (typeof p.stakersCount === 'number' && Number.isFinite(p.stakersCount) && p.stakersCount > 0
            ? p.stakersCount.toLocaleString('en-US')
            : '--');
        const catMeta = (meta && meta.catMeta) || getPoolCategoryMeta(p, t);
        const iconUrl = (meta && meta.iconUrl) || p.icon || '';
        const lockBadgeText = p.isLockConvert
          ? (isEn ? '🔒 15–181 days' : '🔒 15~181 天')
          : '';

        return (
          <div
            key={p.id || idx}
            className={`staking-pool-card ${selected ? 'selected' : ''}`}
            data-action="select-staking-pool"
            data-pool-id={p.id || ''}
          >
            <div className="flex items-center gap-3" style={{ minWidth: 0, flex: 1 }}>
              <TokenIconBadge
                symbol={p.outSymbol || p.inSymbol || '?'}
                blockchain={p.chain || ''}
                logoURI={iconUrl}
                contractAddress={p.tokenContract || p.contract || ''}
                size={36}
                showChainBadge={true}
              />
              <div className="flex flex-col" style={{ minWidth: 0, flex: 1 }}>
                <div className="flex items-center gap-1" style={{ flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, color: '#fff' }}>{p.name || p.id}</span>
                  {catMeta.label && <span className={`pool-cat-badge ${catMeta.cls}`}>{catMeta.label}</span>}
                  {lockBadgeText && (
                    <span className="pool-cat-badge cat-vault" style={{ whiteSpace: 'nowrap' }}>{lockBadgeText}</span>
                  )}
                </div>
                <span style={{ fontSize: '11.5px', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {p.inSymbol} ➔ {p.outSymbol} · {p.chainLabel || (p.chain ? String(p.chain).toUpperCase() : '')}
                </span>
                <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  🔒 {isEn ? 'TVL' : '总质押'}: {tvlStr} · 👥 {isEn ? 'Stakers' : '人数'}: {stakersStr}
                </span>
              </div>
            </div>
            <div className="flex flex-col" style={{ textAlign: 'right', flexShrink: 0 }}>
              <span className="text-emerald" style={{ fontWeight: 800, fontSize: '14px', whiteSpace: 'nowrap' }}>{apyStr}</span>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {formatBal(avail, 4)} {p.inSymbol}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
