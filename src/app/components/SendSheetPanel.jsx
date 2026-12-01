import { h, Fragment } from 'preact';
import { useLang } from '../store/useWalletStore.js';

/**
 * 发送 sheet 的纯展示层（Preact 单一 owner）。
 *
 * 旧分片（src/parts/ui-controller/080/081/082）只负责算视图模型并通过
 * `NearCAFramework.setPanelProps(slotId, props)` 推送，不再直写这些节点的
 * innerHTML / textContent，避免双 owner 互相覆盖（历史行为：pills 与回执被
 * 两组代码轮流重建）。
 *
 * 约束：class 名、文案、DOM 顺序与迁移前逐字节一致；本文件不新增任何 i18n key，
 * 动态文案统一走 `useLang().t(zh, en)`（与旧分片 t() 同一份字典）。
 */

/** 目标 EVM 网络 pill 列表（旧 080 renderSendEvmChainPills 的等价渲染）。 */
export function SendEvmChainPillsPanel({ choices = [], activeKey = '' }) {
  if (!Array.isArray(choices) || choices.length === 0) return null;
  return choices.map((choice) => (
    <button
      type="button"
      class={`filter-pill ${activeKey === choice.key ? 'active' : ''}`}
      data-action="set-send-evm-chain"
      data-chain={choice.key}
    >
      {choice.label}
    </button>
  ));
}

/** 收款地址自动识别结果：`已识别目标网络: X` / 地址格式错误。 */
export function SendDetectedNetPanel({ text = '', tone = '' }) {
  if (!text) return null;
  return <span style={{ color: tone }}>{text}</span>;
}

/** 可用余额（`formatBal(bal, 6) SYMBOL`），未就绪时保持 `--`。 */
export function SendAvailableBalPanel({ text = '' }) {
  if (!text) return null;
  return text;
}

/** Gas 预留提示条正文（容器 #send-gas-fix-banner 的 hidden 仍由旧分片切换）。 */
export function SendGasFixTextPanel({ text = '' }) {
  if (!text) return null;
  return text;
}

/**
 * 发送回执：状态/数量/收款地址/交易哈希 + 查看详情 / 区块浏览器 / 完成。
 * rows 由 Domain `buildSendReceiptModel` 计算，这里只做结构与 i18n。
 */
export function SendReceiptPanel({
  visible = false,
  rows = [],
  labels = {},
  explorerUrl = '',
  onDetail = null,
  onDone = null
}) {
  const { t } = useLang();
  if (!visible) return null;
  const list = Array.isArray(rows) ? rows : [];
  return (
    <Fragment>
      {list.map((row) => (
        <div class="meta-row">
          <span class="meta-key">{labels[row.key] || row.key}</span>
          <span class={`meta-val${row.mono ? ' mono' : ''}${row.tone ? ` text-${row.tone}` : ''}`}>{String(row.value)}</span>
        </div>
      ))}
      <div class="flex items-center gap-2" style={{ marginTop: '6px', flexWrap: 'wrap' }}>
        <button
          type="button"
          id="btn-send-receipt-detail"
          class="btn-ghost-sm"
          style={{ flex: 1 }}
          onClick={() => { if (typeof onDetail === 'function') onDetail(); }}
        >
          {t('查看详情', 'View Details')}
        </button>
        {explorerUrl ? (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="btn-ghost-sm"
            style={{ flex: 1, textAlign: 'center', textDecoration: 'none', color: 'var(--cyan-glow)' }}
          >
            {t('区块浏览器 ↗', 'Explorer ↗')}
          </a>
        ) : null}
        <button
          type="button"
          id="btn-send-receipt-done"
          class="btn-primary"
          style={{ flex: 1, padding: '6px 12px', fontSize: '12px' }}
          onClick={() => { if (typeof onDone === 'function') onDone(); }}
        >
          {t('完成', 'Done')}
        </button>
      </div>
    </Fragment>
  );
}
