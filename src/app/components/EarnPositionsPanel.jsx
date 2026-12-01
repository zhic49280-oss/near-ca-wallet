import { h } from 'preact';
import { useWalletState } from '../store/useWalletStore.js';
import { TokenIconBadge } from './TokenIconBadge.jsx';
import { ActionButton } from './ui/ActionButton.jsx';

/**
 * 持仓区（#earn-my-positions-list）唯一渲染者。
 *
 * 视图模型（阈值判定 / 金额文案 / 行动类型）由旧分片 170 按 Domain 口径拼装后作为 items 传入，
 * 这里只负责 DOM：class、DOM 顺序、内联样式与迁移前逐字一致，不新增 class / 样式，也不重算金额。
 * 缺值仍显示 `--`，绝不回填 0。
 */
export function EarnPositionsPanel({
  items = [],
  busyTarget = '',
  isEn: isEnProp
}) {
  const st = useWalletState(['earn', 'lang']);
  const isEn = typeof isEnProp === 'boolean' ? isEnProp : Boolean(st && st.lang === 'en');
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return null;

  return (
    <div class="flex flex-col gap-2">
      {list.map((it, idx) => {
        const isBusy = Boolean(busyTarget && it.actionTarget && busyTarget === it.actionTarget);
        return (
          <div
            key={`${it.symbol || ''}-${it.actionTarget || idx}`}
            class="flex items-center justify-between gap-2"
            style={{ padding: '6px 8px', borderRadius: '10px', background: 'rgba(255,255,255,0.03)' }}
          >
            <div class="flex items-center gap-2" style={{ minWidth: 0 }}>
              <TokenIconBadge
                symbol={it.symbol || '?'}
                blockchain={it.chain || ''}
                size={28}
                showChainBadge={true}
              />
              <div class="flex flex-col" style={{ minWidth: 0 }}>
                <span class="mono" style={{ fontWeight: 700, fontSize: '12.5px', color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {it.title || '--'}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {it.subtitle || ''}
                </span>
              </div>
            </div>
            <div class="flex items-center gap-2" style={{ flexShrink: 0 }}>
              <span class="mono text-emerald" style={{ fontWeight: 700, fontSize: '12.5px', whiteSpace: 'nowrap' }}>
                {it.amountText || '--'}
              </span>
              {it.actionType && it.actionTarget ? (
                <ActionButton
                  className="mini-action-btn"
                  style={{ padding: '4px 8px', fontSize: '11px' }}
                  loading={isBusy}
                  loadingText={isEn ? 'Pending...' : '处理中...'}
                  dataAction="earn-pos-action"
                  data-type={it.actionType}
                  data-target={it.actionTarget}
                >
                  {it.actionLabel || (isEn ? 'Manage' : '操作')}
                </ActionButton>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default EarnPositionsPanel;
