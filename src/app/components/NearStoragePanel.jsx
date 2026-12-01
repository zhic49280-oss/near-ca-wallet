import { h } from 'preact';
import { useEffect } from 'preact/hooks';
import { useLang } from '../store/useWalletStore.js';
import * as nearStorageDomain from '../../domain/tools/near-storage.mjs';

const { summarizeStorageAccounts } = nearStorageDomain;

/**
 * 旧分片 135-near-storage-misc 需要 Domain 工具命名空间才能扫描/回收（它先在框架对象上找 `nearStorageTools` 桥）。
 * bundle 的顶层 IIFE（vite lib name: NearCAFramework）会把窗口上的框架对象覆盖成导出命名空间，
 * main.jsx 里挂的 `nearStorageTools` 属性因此丢失（扫描会直接报「工具模块暂不可用」）。
 * main.jsx 不在本轮改动白名单，故由本模块在加载时把 Domain 工具挂到独立的全局键上（与 __NEARCA_PREACT_PERP_TICKET__ 同风格）。
 */
if (typeof globalThis !== 'undefined' && !globalThis.__NEARCA_NEAR_STORAGE_TOOLS__) {
  globalThis.__NEARCA_NEAR_STORAGE_TOOLS__ = nearStorageDomain;
}

/**
 * NEAR NEP-145 存储押金回收面板 —— 视图唯一实现（原 210-near-storage 分片里的列表/空态/错误态/汇总/按钮文案全部在此）。
 *
 * 数据链路：旧分片只把 Domain 扫描结果（`domain/tools/near-storage.mjs` 的 summarize 输出）与选择态推进来，
 * 组件不再重算押金/空账本分类 —— 计数与可回收 NEAR 一律由 `summarizeStorageAccounts` 给出，金额已是 NEAR 单位（Domain 换算）。
 *
 * 外壳说明：`#near-storage-summary`、`#btn-execute-near-storage`、`#btn-refresh-near-storage` 由 sheet 外壳
 * （ToolsAndChainSheets.jsx，本轮不在改动白名单）持有，无法改成 PanelSlot；本组件用一次 effect 把视图模型落到这三个
 * 固定节点上，保证像素级不变且只有这一个写入者（旧分片已全部移除直写）。
 */
const SHEET_NODE = Object.freeze({
  summary: 'near-storage-summary',
  exec: 'btn-execute-near-storage',
  refresh: 'btn-refresh-near-storage'
});

function defaultFormatBal(val, dp = 6) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

/**
 * 视图模型：所有文案/计数/汇总都在这里一次算完，组件渲染与外壳节点写入共用同一份结果。
 * phase: loading（扫描中）/ error（扫描失败）/ busy（回收中）/ ready。
 */
export function buildNearStorageView({
  accounts = [],
  selectedContracts = [],
  loading = false,
  errorMsg = '',
  busy = false,
  isEn = false
} = {}) {
  const summary = summarizeStorageAccounts(accounts);
  const selectedSet = selectedContracts instanceof Set ? selectedContracts : new Set(selectedContracts || []);
  const selectedRows = summary.accounts.filter((acc) => acc.isEmpty && selectedSet.has(acc.contractId));
  const selected = summarizeStorageAccounts(selectedRows);
  const scanning = isEn ? 'Scanning...' : '扫描中...';
  const phase = loading ? 'loading' : errorMsg ? 'error' : busy ? 'busy' : 'ready';

  const summaryText = phase === 'loading'
    ? scanning
    : phase === 'error'
      ? '--'
      : `${isEn ? 'Reclaimable' : '可回收'}: ${summary.emptyCount} · ${isEn ? 'In Use' : '持仓占用'}: ${summary.lockedCount}`;

  const execLabel = phase === 'busy'
    ? (isEn ? 'Reclaiming...' : '回收中...')
    : selected.emptyCount > 0
      ? `${isEn ? 'Reclaim Storage Deposits' : '一键回收存储押金'} (+${selected.totalReclaimableNear.toFixed(5)} NEAR)`
      : (isEn ? 'Nothing Selected' : '无可回收合约');

  return {
    phase,
    accounts: summary.accounts,
    summaryText,
    execLabel,
    execDisabled: phase === 'busy' || selected.emptyCount === 0,
    refreshLabel: phase === 'loading' ? scanning : (isEn ? 'Refresh' : '刷新'),
    refreshDisabled: phase === 'loading'
  };
}

/** 把视图模型落到 sheet 外壳的三个固定节点（唯一写入者）。 */
export function applyNearStorageSheetChrome(view) {
  if (!view || typeof document === 'undefined') return;
  const summaryEl = document.getElementById(SHEET_NODE.summary);
  if (summaryEl) summaryEl.textContent = view.summaryText;
  const refreshEl = document.getElementById(SHEET_NODE.refresh);
  if (refreshEl) {
    refreshEl.textContent = view.refreshLabel;
    refreshEl.disabled = view.refreshDisabled;
  }
  // 与旧分片一致：扫描中/扫描失败时不动执行按钮（保持上一次的文案与禁用态）。
  if (view.phase === 'ready' || view.phase === 'busy') {
    const execEl = document.getElementById(SHEET_NODE.exec);
    if (execEl) {
      execEl.textContent = view.execLabel;
      execEl.disabled = view.execDisabled;
    }
  }
}

export function NearStoragePanel({
  accounts = [],
  selectedContracts = [],
  loading = false,
  errorMsg = '',
  busy = false,
  disabled = false,
  isEn: isEnProp,
  formatBal
}) {
  const { isEn: ctxIsEn } = useLang();
  const isEn = ctxIsEn || isEnProp === true;
  const view = buildNearStorageView({ accounts, selectedContracts, loading, errorMsg, busy, isEn });

  // 每次面板属性推送后同步外壳节点（Deps 省略：PanelSlot 每次 setPanelProps 都会重渲染本组件）。
  useEffect(() => {
    applyNearStorageSheetChrome(view);
  });

  if (loading) {
    return (
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', padding: '12px', textAlign: 'center' }}>
        {isEn ? 'Scanning NEAR token storage deposits...' : '正在扫描 NEAR 代币合约存储押金...'}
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

  if (!view.accounts || view.accounts.length === 0) {
    return (
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', padding: '16px', textAlign: 'center' }}>
        {isEn ? 'No NEAR token storage deposits found' : '当前 NEAR 账户暂无检测到存储押金记录'}
      </div>
    );
  }

  const selectedSet = selectedContracts instanceof Set ? selectedContracts : new Set(selectedContracts || []);
  const fmtBal = typeof formatBal === 'function' ? formatBal : defaultFormatBal;

  return (
    <div className="flex flex-col gap-2">
      {view.accounts.map((acc, idx) => {
        const checked = Boolean(acc.isEmpty && selectedSet.has(acc.contractId));
        const itemDisabled = !acc.isEmpty || disabled;
        const balInfo = acc.isEmpty
          ? `${isEn ? 'Bal: 0' : '余额: 0'} · ${acc.contractId}`
          : `${isEn ? 'Bal' : '余额'}: ${fmtBal(acc.uiAmount, 5)} · ${acc.contractId}`;

        return (
          <label
            key={acc.contractId || idx}
            className="ios-glass-card flex items-center justify-between gap-2"
            style={{
              padding: '10px 12px',
              cursor: itemDisabled ? 'default' : 'pointer',
              opacity: acc.isEmpty ? (disabled ? 0.7 : 1) : 0.75
            }}
          >
            <div className="flex items-center gap-2" style={{ minWidth: 0, flex: 1 }}>
              <input
                type="checkbox"
                checked={checked}
                disabled={itemDisabled}
                data-action="toggle-near-storage"
                data-contract={acc.contractId || ''}
              />
              <div className="flex flex-col" style={{ minWidth: 0, flex: 1 }}>
                <div className="flex items-center gap-1">
                  <span style={{ fontWeight: 700, fontSize: '12.5px' }}>{acc.symbol || ''}</span>
                  {acc.isEmpty ? (
                    <span className="ca-badge" style={{ fontSize: '10px' }}>
                      {isEn ? 'Empty · Reclaimable' : '空账本可回收'}
                    </span>
                  ) : (
                    <span className="ca-badge" style={{ fontSize: '10px', borderColor: 'rgba(251,191,36,0.4)', color: '#fbbf24' }}>
                      {isEn ? 'In Use' : '持仓中'}
                    </span>
                  )}
                </div>
                <span className="mono" style={{ fontSize: '10.5px', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {balInfo}
                </span>
              </div>
            </div>
            <span
              className="mono"
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: acc.isEmpty ? 'var(--mint-accent)' : 'var(--text-secondary)',
                whiteSpace: 'nowrap'
              }}
            >
              +{Number(acc.depositNear || 0).toFixed(5)} NEAR
            </span>
          </label>
        );
      })}
    </div>
  );
}

export default NearStoragePanel;
