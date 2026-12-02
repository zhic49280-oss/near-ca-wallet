import { h, render } from 'preact';
import { useWalletState, setPanelProps, isPanelSlotRegistered } from '../store/useWalletStore.js';
import { StatusBadge } from './ui/StatusBadge.jsx';
import { hasRealDocument } from './realDom.js';

export function SendFeeSummaryPanel({
  visible = false,
  errorText = '',
  fromChain = '',
  toChain = '',
  feePctText = '',
  estOutText = '',
  warnText = '',
  isEn: isEnProp
}) {
  const st = useWalletState(['lang']);
  const isEn = typeof isEnProp === 'boolean'
    ? isEnProp
    : Boolean(st && st.lang === 'en');

  if (!visible) return null;

  if (errorText) {
    return (
      <div style={{ fontSize: '11.5px', color: 'var(--rose-alert)' }}>
        {errorText}
      </div>
    );
  }

  const routeLabel = [fromChain, toChain].filter(Boolean).join(' ➔ ');
  const feeLabel = isEn ? 'Cross-Chain Fee' : '跨链服务费';

  return (
    <div className="flex flex-col gap-1" style={{ fontSize: '11.5px' }}>
      <div className="flex items-center justify-between gap-2">
        <span className="mono" style={{ fontWeight: 700, color: '#fff' }}>
          {routeLabel}
        </span>
        {feePctText && (
          <StatusBadge tone="neutral">
            {`${feeLabel}: ${feePctText}`}
          </StatusBadge>
        )}
      </div>
      {estOutText ? (
        <div className="mono" style={{ color: 'var(--near-emerald)' }}>
          {estOutText}
        </div>
      ) : warnText ? (
        <div style={{ color: 'var(--amber-400, #fbbf24)' }}>
          {warnText}
        </div>
      ) : null}
    </div>
  );
}

export function ReceiveAddressListPanel({
  options = [],
  selectedNetwork = 'near',
  mode = 'pills',
  address = '',
  isEn: isEnProp
}) {
  const st = useWalletState(['receive', 'lang']);
  const isEn = typeof isEnProp === 'boolean'
    ? isEnProp
    : Boolean(st && st.lang === 'en');

  if (mode === 'address') {
    return address || '--';
  }

  if (mode === 'qtc-loading') {
    return (
      <span style={{ color: 'var(--text-secondary)' }}>
        {isEn ? 'Fetching QTC deposit address...' : '正在获取 QTC 收款地址...'}
      </span>
    );
  }

  if (mode === 'qtc-error') {
    return (
      <span>
        <span>{isEn ? 'Failed to fetch QTC deposit address' : '获取 QTC 收款地址失败'}</span>
        {' '}
        <button
          type="button"
          className="mini-action-btn primary"
          style={{ marginLeft: '6px' }}
          data-action="select-receive-network"
          data-net="qtc"
        >
          {isEn ? 'Retry' : '重试'}
        </button>
      </span>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          className={`filter-pill ${selectedNetwork === o.key ? 'active' : ''}`}
          data-action="select-receive-network"
          data-net={o.key}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ==================== 统一收款弹窗（#sheet-receive）视图唯一实现 ==================== */

/**
 * 收款弹窗动态区域 —— Preact 独占写入。
 *
 * 数据链路：旧分片 `090-receive` 只把 Domain（`src/domain/wallet/receive-addresses.mjs`）
 * 算好的网络选项/选中项/地址与 QTC 拉取状态推进来（`applyReceiveSheet`）；
 * 本模块不判断地址是否可复制、不判断 QTC 是否过期、不拼地址文案。
 *
 * 外壳：`#receive-network-pills`、`#receive-addr-value` 是 `CoreSheets.jsx` 注册的 PanelSlot
 * （slotId 与容器 id 同名），按 id 推 props → Preact 单树 diff，不会长出第二份 DOM；
 * `#receive-addr-label` 无 slot，本模块用 Preact 文本渲染成为唯一写入者；
 * `#receive-qr-container` 是共享画布组件（`qrcode.min.js` 懒加载，130 的充值二维码同源），
 * 绘制能力由旧层注入 `drawQr(text, size)`，绘制前先 `render(null, el)` 释放 Preact 子树。
 *
 * 红线：不写 innerHTML；未知地址显示 `--`。
 */
export const RECEIVE_PANEL_KEY = '__NEARCA_RECEIVE_PANEL__';

const RECEIVE_NODE = Object.freeze({
  pills: 'receive-network-pills',
  addrValue: 'receive-addr-value',
  addrLabel: 'receive-addr-label',
  qr: 'receive-qr-container'
});

const RECEIVE_SLOT = Object.freeze({
  pills: 'receive-network-pills',
  addrValue: 'receive-addr-value'
});

function receiveNode(key) {
  if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return null;
  return document.getElementById(RECEIVE_NODE[key]);
}

/** 地址行标题：`NEAR (.near)` 等链名标签（与语言无关，直接作为文本 vnode 渲染）。 */
function receiveAddrLabelText(text) {
  return String(text === undefined || text === null || text === '' ? '--' : text);
}

function pushReceiveSlot(slotId, props, el) {
  if (slotId && isPanelSlotRegistered(slotId)) {
    setPanelProps(slotId, props);
    return true;
  }
  if (el) {
    render(h(ReceiveAddressListPanel, props), el);
    return true;
  }
  return false;
}

/**
 * 把收款视图模型落到弹窗固定节点。
 *
 * @param {object} vm
 * @param {Array}  vm.options         [{ key, label, addr }]（Domain 已整形）
 * @param {string} vm.selectedNetwork 当前选中网络 key
 * @param {string} vm.mode            'address' | 'qtc-loading' | 'qtc-error'
 * @param {string} vm.addrLabel       地址行标题（选中网络的 label）
 * @param {string} vm.addrText        地址文本（未知 `--`）
 * @param {string} vm.qrText          二维码内容（空串 → 不画）
 * @param {number} vm.qrSize          二维码尺寸（默认 172）
 * @param {boolean} vm.isEn           文案语言（无 state 时的兜底）
 * @param {Function} vm.drawQr        (text, size) => void，旧层注入的画布绘制能力
 * @returns {boolean} 是否已落笔（无 DOM 环境返回 false）
 */
export function applyReceiveSheet(vm = {}) {
  if (typeof document === 'undefined' || !document) return false;
  // Node 单测的最小 document 桩没有 DOM 构造能力：只产出视图模型，不驱动 Preact。
  if (!hasRealDocument()) return false;
  const view = vm || {};
  const isEn = Boolean(view.isEn);
  const mode = view.mode || 'address';

  const pillsEl = receiveNode('pills');
  if (Array.isArray(view.options) && view.options.length > 0) {
    pushReceiveSlot(RECEIVE_SLOT.pills, {
      options: view.options,
      selectedNetwork: view.selectedNetwork || 'near',
      mode: 'pills',
      isEn
    }, pillsEl);
  }

  const valEl = receiveNode('addrValue');
  if (valEl) {
    // 与旧行为一致：QTC 获取中/失败时给容器打 data-loading / data-error 标记（样式钩子）。
    if (valEl.dataset) {
      valEl.dataset.loading = mode === 'qtc-loading' ? '1' : '';
      valEl.dataset.error = mode === 'qtc-error' ? '1' : '';
    }
    pushReceiveSlot(RECEIVE_SLOT.addrValue, {
      mode,
      address: mode === 'address' ? String(view.addrText || '--') : '',
      isEn
    }, valEl);
  }

  const labelEl = receiveNode('addrLabel');
  if (labelEl) {
    render(receiveAddrLabelText(view.addrLabel), labelEl);
  }

  const qrEl = receiveNode('qr');
  if (qrEl) {
    render(null, qrEl);
    if (typeof view.drawQr === 'function' && String(view.qrText || '').trim()) {
      view.drawQr(String(view.qrText || ''), Number(view.qrSize) || 172);
    }
  }

  return true;
}

if (typeof globalThis !== 'undefined') {
  globalThis[RECEIVE_PANEL_KEY] = {
    apply: applyReceiveSheet,
    nodes: RECEIVE_NODE,
    slots: RECEIVE_SLOT
  };
}

export default {
  SendFeeSummaryPanel,
  ReceiveAddressListPanel,
  applyReceiveSheet
};
