import { h } from 'preact';
import { useLang } from '../store/useWalletStore.js';

function defaultFormatBal(val, dp = 6) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

// NEAR 账户与访问密钥面板已迁到 ./NearKeysPanel.jsx（视图唯一实现 + Domain 整形）；
// 这里保持导出路径不变，main.jsx / sheets 的既有 import 无需改动。
export { NearKeysPanel } from './NearKeysPanel.jsx';

export function SolRentPanel({
  accounts = [],
  selectedAtas = [],
  loading = false,
  errorMsg = '',
  disabled = false,
  isEn: isEnProp,
  formatBal
}) {
  const { isEn: ctxIsEn } = useLang();
  const isEn = (typeof window !== 'undefined' && window.NearCAState)
    ? ctxIsEn
    : (typeof isEnProp === 'boolean' ? isEnProp : ctxIsEn);
  if (loading) {
    return (
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', padding: '12px', textAlign: 'center' }}>
        {isEn ? 'Scanning Solana token accounts...' : '正在扫描 Solana 代币账户...'}
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div style={{ fontSize: '12px', color: 'var(--rose-alert)', padding: '12px', textAlign: 'center' }}>
        {errorMsg}
      </div>
    );
  }

  if (!accounts || accounts.length === 0) {
    return (
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', padding: '16px', textAlign: 'center' }}>
        {isEn ? 'No reclaimable Solana token accounts found' : '当前钱包没有可回收的 Solana 代币账户'}
      </div>
    );
  }

  const selectedSet = selectedAtas instanceof Set ? selectedAtas : new Set(selectedAtas || []);
  const fmtBal = typeof formatBal === 'function' ? formatBal : defaultFormatBal;

  return (
    <div className="flex flex-col gap-2">
      {accounts.map((acc, idx) => {
        const checked = selectedSet.has(acc.ataAddress);
        const balInfo = acc.isEmpty
          ? (isEn ? 'Bal: 0' : '余额: 0')
          : `${isEn ? 'Bal' : '余额'}: ${fmtBal(acc.uiAmount, 6)}${acc.usdValue !== null && acc.usdValue !== undefined ? ` (~$${Number(acc.usdValue).toFixed(4)})` : ''}`;

        return (
          <label
            key={acc.ataAddress || idx}
            className="ios-glass-card flex items-center justify-between gap-2"
            style={{ padding: '10px 12px', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.7 : 1 }}
          >
            <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                data-action="toggle-sol-rent"
                data-ata={acc.ataAddress || ''}
              />
              <div className="flex flex-col" style={{ minWidth: 0 }}>
                <div className="flex items-center gap-1">
                  <span style={{ fontWeight: 700, fontSize: '12.5px' }}>{acc.symbol || ''}</span>
                  {acc.isEmpty ? (
                    <span className="ca-badge" style={{ fontSize: '10px' }}>
                      {isEn ? 'Empty' : '空账户'}
                    </span>
                  ) : acc.isDust ? (
                    <span className="ca-badge" style={{ fontSize: '10px', borderColor: 'rgba(251,113,133,0.4)', color: 'var(--rose-alert)' }}>
                      {isEn ? 'Burn Dust' : '粉尘粉碎'}
                    </span>
                  ) : (
                    <span className="ca-badge" style={{ fontSize: '10px', borderColor: 'rgba(251,191,36,0.4)', color: '#fbbf24' }}>
                      {isEn ? 'Has Balance' : '有余额 (慎选)'}
                    </span>
                  )}
                </div>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{balInfo}</span>
              </div>
            </div>
            <span className="mono" style={{ fontSize: '12px', fontWeight: 700, color: 'var(--mint-accent)', whiteSpace: 'nowrap' }}>
              +{Number(acc.rentSol || 0).toFixed(4)} SOL
            </span>
          </label>
        );
      })}
    </div>
  );
}

// NEAR 存储押金回收面板已迁到 ./NearStoragePanel.jsx（视图唯一实现 + Domain 汇总）；
// 这里保持导出路径不变，main.jsx / sheets 的既有 import 无需改动。
export { NearStoragePanel } from './NearStoragePanel.jsx';
