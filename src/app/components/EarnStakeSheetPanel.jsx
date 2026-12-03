import { h } from 'preact';
import { useWalletState } from '../store/useWalletStore.js';

// 持仓区已独立成 EarnPositionsPanel（DOM 唯一所有者）；这里保留同名导出，主入口与视图无需改动。
export { EarnPositionsPanel as EarnValidatorsPanel } from './EarnPositionsPanel.jsx';

function defaultShortenAddr(addr, head = 10, tail = 8) {
  const s = String(addr || '');
  if (s.length <= head + tail + 3) return s || '--';
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

function defaultIsValidHttpsUrl(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

export function EarnStakeSheetPanel({
  mode = 'lock-tiers',
  tiers = [],
  selectedDays = 181,
  receipt = null,
  isEn: isEnProp,
  formatLockTierLabel,
  shortenAddr = defaultShortenAddr
}) {
  const st = useWalletState(['earn', 'lang']);
  const isEn = typeof isEnProp === 'boolean' ? isEnProp : Boolean(st && st.lang === 'en');

  if (mode === 'receipt') {
    if (!receipt || !receipt.txHash) return null;
    const showExplorer = Boolean(receipt.explorerUrl && defaultIsValidHttpsUrl(receipt.explorerUrl));
    return (
      <div class="flex flex-col gap-1.5">
        <div class="meta-row">
          <span class="meta-key">{isEn ? 'Transaction ID' : '交易哈希'}</span>
          <span class="mono text-emerald">{shortenAddr(receipt.txHash, 10, 8)}</span>
        </div>
        {showExplorer ? (
          <a
            href={receipt.explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="text-cyan"
            style={{ fontSize: '11.5px' }}
          >
            {isEn ? 'View on Explorer ↗' : '在区块浏览器查看 ↗'}
          </a>
        ) : null}
      </div>
    );
  }

  const list = Array.isArray(tiers) ? tiers : [];
  if (list.length === 0) {
    return <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>--</span>;
  }

  const curDays = Number(selectedDays || 181);
  return list.map((tier) => {
    const d = Number(tier.days);
    const label = typeof formatLockTierLabel === 'function'
      ? formatLockTierLabel(tier)
      : `${d}${isEn ? 'd' : '天'}`;
    return (
      <button
        key={d}
        type="button"
        class={`filter-pill ${d === curDays ? 'active' : ''}`}
        data-action="select-earn-lock"
        data-days={d}
      >
        {label}
      </button>
    );
  });
}

