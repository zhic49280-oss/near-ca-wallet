import { h } from 'preact';
import { useEffect } from 'preact/hooks';
import { useI18n, useLang, useWalletState } from '../store/useWalletStore.js';
import { buildSwapActiveOrderView } from '../../domain/swap/order-view.mjs';
import { StatusBadge } from './ui/StatusBadge.jsx';

/**
 * 进行中闪兑订单卡（唯一写入者）。
 *
 * 数据来源：`NearCAState.swap.activeOrder` → Domain `buildSwapActiveOrderView`（状态文案、阶段进度、
 * 是否显示继续按钮/手动充值盒/二维码）。旧层 `130-swap-orders` 只负责落盘订单、轮询与链上调用，
 * 每次状态变化只 `emitStateTopic('swap')`，不再触碰任何 DOM（无 innerHTML / textContent / classList）。
 *
 * 布局：与迁移前的 `SwapLimitView` 静态卡片逐节点一致（同 id、同 class、同结构），
 * 因此像素与文案位置不变；无订单时整卡不渲染（等价于原来的 `hidden`）。
 *
 * 二维码：`#swap-order-qr` 节点归 Preact，画布仍由旧层注入——
 * `130` 在模块求值期把 `000-core` 的 `renderQrInto` 挂到 `globalThis.__NEARCA_SWAP_QR__`，
 * 面板在 effect 里调用（与 `090-receive` 注入 `drawQr` 同一套共享画布约定）。
 */

const STAGE2_ACTIVE_STATUSES = ['SUCCESS', 'COMPLETED'];
const STAGE2_FAILED_STATUSES = ['FAILED', 'REFUNDED'];

function shortAddr(addr, head = 6, tail = 4) {
  const s = String(addr || '').trim();
  if (!s) return '--';
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

/**
 * 阶段进度：只映射 Domain `buildSwapActiveOrderView` 已给出的布尔量，不另造判定。
 * - stage1：源链成交（`isStage1Done`）
 * - stage2：`none` 无后续 / `pending` 等第一阶段 / `active` 到账后自动执行 / `failed` 需重试
 */
export function resolveSwapOrderStage(view = {}, rawStatus = '') {
  const isStage1Done = Boolean(view.isStage1Done);
  const pendingFollow = Boolean(view.pendingFollow);
  const followUpFailed = Boolean(view.followUpFailed);
  let stage2 = 'none';
  if (followUpFailed) stage2 = 'failed';
  else if (pendingFollow) stage2 = isStage1Done ? 'active' : 'pending';
  const upper = String(rawStatus || '').toUpperCase();
  const tone = (followUpFailed || STAGE2_FAILED_STATUSES.includes(upper)) ? 'rose' : 'amber';
  return { stage1: isStage1Done ? 'done' : 'pending', stage2, tone };
}

export function SwapOrdersPanel() {
  const st = useWalletState(['swap', 'lang']);
  const { t } = useLang();
  const { tr } = useI18n();

  const swap = (st && st.swap) || {};
  const order = swap.activeOrder || null;
  const wallet = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
  const view = buildSwapActiveOrderView({ order, t });
  const walletMismatch = Boolean(order && order.walletId && wallet && order.walletId !== wallet.id);
  const visible = Boolean(view.visible && view.depositAddress && !walletMismatch);
  const showQr = Boolean(visible && view.showQr);
  const depositAddress = visible ? view.depositAddress : '';
  const stage = resolveSwapOrderStage(view, order && order.status);
  const refreshing = Boolean(swap.orderRefreshing);
  const submitting = Boolean(swap.orderTxSubmitPending);
  const dismissHint = visible ? String(swap.orderDismissHint || '') : '';

  useEffect(() => {
    if (!showQr) return;
    const draw = typeof globalThis !== 'undefined' ? globalThis.__NEARCA_SWAP_QR__ : null;
    if (typeof draw === 'function') draw('swap-order-qr', depositAddress, 136);
  }, [showQr, depositAddress]);

  if (!visible) return null;

  return (
    <div id="swap-order-card" className="ios-glass-card flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span style={{ fontWeight: 700, fontSize: '14px' }} data-i18n="swap.orderTitle">{tr('swap.orderTitle', '跨链订单跟踪')}</span>
        <button
          type="button"
          className="btn-ghost-sm"
          onClick={() => window.clearActiveSwapOrder && window.clearActiveSwapOrder()}
          data-i18n="swap.orderDoneBtn"
        >
          {tr('swap.orderDoneBtn', '完成')}
        </button>
      </div>
      {dismissHint ? (
        <div id="swap-order-dismiss-hint" className="swap-error-banner" role="alert">{dismissHint}</div>
      ) : null}
      <div className="meta-list">
        <div className="meta-row">
          <span className="meta-key" data-i18n="swap.orderStatus">{tr('swap.orderStatus', '订单状态')}</span>
          <span
            id="swap-order-status"
            className="meta-val"
            data-stage1={stage.stage1}
            data-stage2={stage.stage2}
          >
            <span className="inline-flex items-center gap-1.5 flex-wrap justify-end">
              <StatusBadge tone={stage.tone}>{view.statusLabel}</StatusBadge>
              {view.statusText !== view.statusLabel
                ? <span id="swap-order-status-detail" className="text-[11px]">{view.statusText}</span>
                : null}
            </span>
          </span>
        </div>
        <div id="swap-order-tx-row" className={`meta-row${view.originTxHash ? '' : ' hidden'}`}>
          <span className="meta-key" data-i18n="swap.orderTxHash">{tr('swap.orderTxHash', '交易哈希')}</span>
          <span id="swap-order-origin-tx" className="meta-val mono" style={{ fontSize: '11px' }}>
            {view.originTxHash ? shortAddr(view.originTxHash) : '--'}
          </span>
        </div>
      </div>
      <div id="swap-order-manual-box" className={`flex flex-col gap-3${view.showManualBox ? '' : ' hidden'}`}>
        <div id="swap-order-qr" className={`qr-frame${showQr ? '' : ' hidden'}`}></div>
        <div className="meta-list">
          <div className="meta-row">
            <span className="meta-key" data-i18n="swap.orderDepositAddr">{tr('swap.orderDepositAddr', '充值地址')}</span>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => window.copySwapOrderDeposit && window.copySwapOrderDeposit()}
              data-i18n="common.copy"
            >
              {tr('common.copy', '复制')}
            </button>
          </div>
          <div id="swap-order-deposit-addr" className="mono" style={{ fontSize: '11px', wordBreak: 'break-all', color: 'var(--near-emerald)' }}>
            {view.depositAddress}
          </div>
        </div>
        <div className="flex gap-2">
          <input
            id="swap-order-txhash-input"
            type="text"
            className="input-field mono flex-1"
            data-i18n-placeholder="swap.orderSubmitHashPlaceholder"
            placeholder={tr('swap.orderSubmitHashPlaceholder', '粘贴外部转账交易哈希加速确认')}
          />
          <button
            type="button"
            id="btn-submit-swap-order-txhash"
            className="btn-secondary"
            disabled={submitting}
            onClick={() => window.submitSwapOrderTxHash && window.submitSwapOrderTxHash()}
            data-i18n="swap.orderSubmitHashBtn"
          >
            {submitting ? t('提交中...', 'Submitting...') : tr('swap.orderSubmitHashBtn', '提交凭证')}
          </button>
        </div>
      </div>
      <button
        type="button"
        id="btn-resume-swap-stage"
        className={`btn-primary${view.showResume ? '' : ' hidden'}`}
        onClick={() => window.resumeActiveSwapFollowUp && window.resumeActiveSwapFollowUp()}
        data-i18n="swap.orderResumeBtn"
      >
        {tr('swap.orderResumeBtn', '继续执行下一步')}
      </button>
      <button
        type="button"
        id="btn-refresh-swap-order"
        className="btn-secondary"
        disabled={refreshing}
        onClick={() => window.refreshActiveSwapOrderStatus && window.refreshActiveSwapOrderStatus(true)}
        data-i18n="swap.orderRefresh"
      >
        {refreshing ? t('刷新中...', 'Refreshing...') : tr('swap.orderRefresh', '刷新状态')}
      </button>
    </div>
  );
}

export default SwapOrdersPanel;
