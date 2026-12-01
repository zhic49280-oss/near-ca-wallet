import { h } from 'preact';
import { useEffect, useLayoutEffect } from 'preact/hooks';
import { useWalletState } from '../store/useWalletStore.js';
import {
  nearKeyPermissionLabel,
  nearAccountKeyStatusBadge,
  NEAR_KEY_PERMISSION_TAG
} from '../../domain/wallet/near-keys.mjs';

function defaultShortenAddr(addr, head = 14, tail = 8) {
  const s = String(addr || '');
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

/**
 * NEAR 账户与链上访问密钥面板 —— 视图唯一实现（原 180-near-keys 分片里的账户摘要/状态徽标/
 * 引导卡显隐/密钥行/权限标签/删除按钮全部收敛到这里）。
 *
 * 数据链路：旧分片只把 Domain 结果（`src/domain/wallet/near-keys.mjs` 的
 * nearAccountSummaryDisplay / nearAccountKeyStatusBadge / normalizeNearKeysForDisplay 输出）推进来，
 * 组件不重算权限判定、可删除判定、激活状态文案与余额格式化 —— 标签与数值一律来自 Domain。
 *
 * 外壳说明：`#near-keys-account-id`、`#near-acct-balance-val`、`#near-acct-status-badge`、
 * `#near-acct-unactivated-guide`、`#hub-near-domain-card`、`#near-keys-rotate-card`、
 * `#near-domain-avail-status` 由 sheet 外壳（ToolsAndChainSheets.jsx，本轮不在改动白名单）持有，
 * 无法改成 PanelSlot；本组件用一次 effect 把视图模型落到这些固定节点上，保证像素级不变且只有这一个写入者
 * （旧分片已全部移除直写，E2E 断言浏览器内零 innerHTML 写入）。
 */
const CHROME_NODE = Object.freeze({
  accountId: 'near-keys-account-id',
  balance: 'near-acct-balance-val',
  statusBadge: 'near-acct-status-badge',
  guide: 'near-acct-unactivated-guide',
  registerCard: 'hub-near-domain-card',
  rotateCard: 'near-keys-rotate-card',
  domainAvailability: 'near-domain-avail-status'
});

function chromeNode(key) {
  if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return null;
  return document.getElementById(CHROME_NODE[key]);
}

/**
 * 账户区视图模型（纯函数，DOM 无关，便于单测钉住）：
 * - summary 来自 Domain.nearAccountSummaryDisplay（账户名/余额文案/引导与注册卡显隐）；
 * - status 来自 Domain.nearAccountKeyStatusBadge（徽标文案与 class / 换钥卡、引导、注册卡显隐），
 *   未刷新完成前为 null（此时只按 summary 落账户名与余额，徽标与换钥卡保持原样）。
 */
export function resolveNearKeysChrome({ summary = null, status = null } = {}) {
  return {
    accountLabel: summary ? summary.accountLabel : null,
    balanceText: summary ? summary.balanceText : null,
    badgeText: status ? status.text : null,
    badgeClass: status ? status.className : null,
    guideVisible: status ? Boolean(status.showGuide) : (summary ? Boolean(summary.showGuide) : null),
    registerVisible: status ? Boolean(status.showRegisterCard) : (summary ? Boolean(summary.showRegisterCard) : null),
    rotateVisible: status ? Boolean(status.showRotateCard) : false
  };
}

/** 把账户区视图模型落到 sheet 外壳的固定节点（唯一写入者）。 */
export function applyNearKeysSheetChrome({ summary = null, status = null, domainAvailability = null } = {}) {
  const chrome = resolveNearKeysChrome({ summary, status });

  if (chrome.accountLabel !== null) {
    const el = chromeNode('accountId');
    if (el) el.textContent = chrome.accountLabel;
  }
  if (chrome.balanceText !== null) {
    const el = chromeNode('balance');
    if (el) el.textContent = chrome.balanceText;
  }
  if (chrome.badgeText !== null) {
    const el = chromeNode('statusBadge');
    if (el) {
      el.textContent = chrome.badgeText;
      el.className = chrome.badgeClass;
    }
  }
  if (chrome.guideVisible !== null) {
    const el = chromeNode('guide');
    if (el) el.classList.toggle('hidden', !chrome.guideVisible);
  }
  if (chrome.registerVisible !== null) {
    const el = chromeNode('registerCard');
    if (el) el.classList.toggle('hidden', !chrome.registerVisible);
  }
  const rotateEl = chromeNode('rotateCard');
  if (rotateEl) rotateEl.classList.toggle('hidden', !chrome.rotateVisible);

  if (domainAvailability) {
    const el = chromeNode('domainAvailability');
    if (el) {
      if (domainAvailability.visible === false) {
        el.textContent = '';
        el.classList.add('hidden');
      } else {
        el.classList.remove('hidden');
        if (domainAvailability.color) el.style.color = domainAvailability.color;
        el.textContent = domainAvailability.text || '';
      }
    }
  }
}

export function NearKeysPanel({
  keys = [],
  loading = false,
  unactivated = null,
  errorMsg = '',
  busyKey = '',
  isEn: isEnProp,
  shortenAddr,
  summary = null,
  namedAccount = '',
  domainAvailability = null
}) {
  // 语言：浏览器内跟随 state.lang（切语言即时重绘），Node 旧测试无 state 时用 props.isEn。
  const st = useWalletState(['lang']);
  const isEn = st ? st.lang === 'en' : (typeof isEnProp === 'boolean' ? isEnProp : false);
  const t = (zh, en) => (st && typeof st.t === 'function' ? st.t(zh, en) : (isEn ? en : zh));

  // 激活状态未知（undefined/null）时不落徽标与卡片显隐，保持上一次的 DOM（与旧分片刷新前行为一致）。
  const statusKnown = typeof unactivated === 'boolean';
  const status = statusKnown
    ? nearAccountKeyStatusBadge({ namedAccount: namedAccount || '', unactivated, t })
    : null;

  // 每次面板属性推送后同步外壳节点。浏览器用 layout effect（与旧分片的同步写入等价，不留中间帧）；
  // Node 的 JSX 测试壳只 polyfill 了 useEffect，故按可用性回退，组件行为不变。
  const useChromeEffect = typeof useLayoutEffect === 'function' ? useLayoutEffect : useEffect;
  useChromeEffect(() => {
    applyNearKeysSheetChrome({ summary, status, domainAvailability });
  });

  if (loading) {
    return (
      <div className="text-muted" style={{ fontSize: '12px', padding: '8px' }}>
        {isEn ? 'Loading account keys...' : '正在查询账户密钥...'}
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div style={{ fontSize: '12px', color: 'var(--rose-alert)', padding: '8px' }}>
        {errorMsg}
      </div>
    );
  }

  if (unactivated === true || !keys || keys.length === 0) {
    return (
      <div className="text-muted" style={{ fontSize: '12px', padding: '8px' }}>
        {isEn
          ? 'Account not yet activated (keys appear after first deposit or activation)'
          : '账户尚未激活（首次收款或激活后可见密钥）'}
      </div>
    );
  }

  const fmtAddr = typeof shortenAddr === 'function' ? shortenAddr : defaultShortenAddr;

  return (
    <div className="flex flex-col gap-2">
      {keys.map((k, idx) => {
        const pk = String(k.publicKey || k.public_key || '');
        const isFull = Boolean(k.isFull);
        const isCurrent = Boolean(k.isCurrent);
        const canDelete = Boolean(k.canDelete);
        const isBusy = Boolean(busyKey && pk === busyKey);
        const tag = k.permissionTag || (isFull ? NEAR_KEY_PERMISSION_TAG.FULL : NEAR_KEY_PERMISSION_TAG.APP);

        return (
          <div
            key={pk || idx}
            className="ios-glass-card flex items-center justify-between gap-2"
            style={{ padding: '10px 12px' }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1" style={{ flexWrap: 'wrap' }}>
                <span className={`badge ${isFull ? 'badge-emerald' : 'badge-cyan'}`}>
                  {nearKeyPermissionLabel(t, tag)}
                </span>
                {isCurrent && (
                  <span className="ca-badge">
                    {t('当前使用', 'In Use')}
                  </span>
                )}
              </div>
              <div
                className="mono"
                style={{ fontSize: '11px', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: '4px' }}
              >
                {fmtAddr(pk, 14, 8)}
              </div>
            </div>
            {canDelete && (
              <button
                type="button"
                className="btn-danger"
                data-action="delete-near-key"
                data-pk={pk}
                disabled={isBusy}
              >
                {isBusy ? (isEn ? 'Deleting...' : '删除中...') : (isEn ? 'Delete' : '删除')}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default NearKeysPanel;
