/**
 * 永续交易动作接线（Domain 层编排 + UI 端口注入）。
 *
 * 本模块收拢旧分片 163 里的「按钮点击 → 本地校验 → 预览/生物识别 → 链上执行 → 刷新」编排：
 * 下单 / 平仓 / 反手 / 撤单 / 持仓 TP-SL / 批量 / 现货划转。
 *
 * 依赖全部由调用方注入（runtime）：state 读取、Domain 函数桥、渲染信号、toast、弹窗、安全验证、
 * 链上客户端。本模块不 import UI/Infra、不读 DOM、不做国际化（`t` 由外层注入）、不持有全局单例；
 * 忙碌锁与 `actionBusyKey` 仍写回 state，按钮禁用态由 Preact 按 state 渲染。
 */

import type { PerpFlowAccount, PerpFlowCtx, PerpFlowHlClient, PerpFlowMarket, PerpFlowResult, PerpFlowStepper } from './trade-preview.ts';
import type { PerpPreview, PerpPreviewStep, PerpPreviewTranslate } from './trade-previews.ts';
import type { PerpRawPosition } from './positions.ts';

/** 交易页 perp 状态切片（动作编排读写字段）。 */
export interface PerpTradesStateSlice {
  submitting?: unknown;
  errorMsg?: unknown;
  side?: unknown;
  orderType?: unknown;
  limitPriceInput?: unknown;
  marginInput?: unknown;
  actionBusyKey?: string;
  tpslSubmitting?: boolean;
  tpDraft?: unknown;
  slDraft?: unknown;
  editingTpslCoin?: unknown;
  account?: PerpFlowAccount | null;
  markets?: PerpFlowMarket[];
  [field: string]: unknown;
}

/** 应用状态（动作编排只读 perp 切片与活动钱包）。 */
export interface PerpTradesState {
  perp: PerpTradesStateSlice;
  getActiveWallet: () => unknown;
  [field: string]: unknown;
}

/** 下单评估结果（UI 层 evaluatePerpOrderUI 的输出）。 */
export interface PerpOrderEvalView {
  disabled?: unknown;
  sizeNum?: unknown;
  marginNeeded?: unknown;
  error?: unknown;
  [field: string]: unknown;
}

/** 交易动作 runtime 注入。 */
export interface PerpTradeActionsRuntime {
  getState: () => PerpTradesState;
  flowFn: (name: string) => ((ctx: PerpFlowCtx, ...args: unknown[]) => Promise<PerpFlowResult>) | null;
  getMarket: () => PerpFlowMarket | null;
  getHyperliquid: () => PerpFlowHlClient | null;
  t: PerpPreviewTranslate;
  toast?: (message: string) => void;
  renderView?: () => void;
  renderBottom?: () => void;
  notify?: () => void;
  openSheet?: (sheetId: string) => void;
  closeSheets?: () => void;
  resetForm?: () => void;
  openTxPreview?: ((preview: PerpPreview) => Promise<boolean>) | null;
  verifyAuth: (wallet: unknown, label: string) => Promise<boolean>;
  closeTxModal?: () => void;
  createStepper?: ((title: string, steps: PerpPreviewStep[]) => PerpFlowStepper | null) | null;
  ensureEthersLoaded?: () => Promise<unknown>;
  confirm?: ((message: string, options?: Record<string, unknown>) => Promise<boolean>) | null;
  domainFn?: (name: string) => ((...args: unknown[]) => unknown) | null;
  ensureMarket?: (coin: string) => Promise<PerpFlowMarket | null>;
  refresh?: (() => Promise<unknown>) | null;
  friendlyError?: ((err: unknown, zh: string, en: string) => string) | null;
  evaluateOrder?: (force?: boolean) => PerpOrderEvalView;
  setTransferBusy?: (triggerEl: unknown, busy: boolean, label?: string) => void;
  formatPair: (value: unknown) => string;
  formatPx: (value: number) => string;
  baseSymbol?: unknown;
  formatBal: (value: number, dp?: number) => string;
}

/** 交易动作对外面。 */
export interface PerpTradeActions {
  isPerpActionBusy: () => boolean;
  formatPerpError: (err: unknown, fallbackZh?: string, fallbackEn?: string) => string;
  tpslToastText: (code: unknown) => string;
  perpOrderBlockedToast: (evalRes: PerpOrderEvalView | null | undefined) => string;
  beginPerpTxFlow: (wallet: unknown, preview: PerpPreview, authLabel: string, stepperTitle: string, steps: PerpPreviewStep[]) => Promise<{ ok: boolean; stepper: PerpFlowStepper | null }>;
  buildTradeContext: () => PerpFlowCtx;
  executePerpOrderUI: () => Promise<void>;
  submitPerpOrderWithSide: (side: unknown) => Promise<void>;
  closePerpPositionUI: (coin: string) => Promise<void>;
  reversePerpPositionUI: (coin: string) => Promise<void>;
  cancelPerpOrderUI: (coin: string, oid: unknown) => Promise<void>;
  openPerpPositionTpSlSheet: (coin: string) => void;
  submitPerpPositionTpSlUI: (clearOnly?: boolean) => Promise<void>;
  executePerpBatchAction: () => Promise<void>;
  quickTransferSpotToPerpUI: (triggerEl?: unknown) => Promise<void>;
}

const noop = (): void => {};

export function createPerpTradeActions(runtime: PerpTradeActionsRuntime = {} as PerpTradeActionsRuntime): PerpTradeActions {
  const {
    getState,
    flowFn,
    getMarket,
    getHyperliquid,
    t,
    toast = noop,
    renderView = noop,
    renderBottom = noop,
    notify = noop,
    openSheet = noop,
    closeSheets = noop,
    resetForm = noop,
    openTxPreview = null,
    verifyAuth,
    closeTxModal = noop,
    createStepper = null,
    ensureEthersLoaded = async () => {},
    confirm = null,
    domainFn = () => null,
    ensureMarket = async () => null,
    refresh = null,
    friendlyError = null,
    evaluateOrder = () => ({} as PerpOrderEvalView),
    setTransferBusy = noop
  } = runtime;

  let tradeActionBusy = false;
  let batchBusy = false;

  function isPerpActionBusy(): boolean {
    const st = getState();
    return Boolean((st && st.perp && st.perp.submitting) || tradeActionBusy || batchBusy);
  }

  function formatPerpError(err: unknown, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.'): string {
    const raw = typeof friendlyError === 'function'
      ? friendlyError(err, fallbackZh, fallbackEn)
      : t(fallbackZh, fallbackEn);
    const msg = String(raw || '').replace(/\bHyperliquid\s*(?:info\s*)?API\b/gi, '').replace(/\s{2,}/g, ' ').trim();
    return msg || t(fallbackZh, fallbackEn);
  }

  // TP/SL 错误码 → 中英文案（Domain 只返回错误码，文案留在 UI 层）。
  function tpslToastText(code: unknown): string {
    const resolve = domainFn('resolvePerpTpSlErrorText') as ((code: unknown, tr: PerpPreviewTranslate) => string) | null;
    return resolve ? resolve(code, t) : t('止盈止损校验暂不可用，请刷新页面重试', 'TP/SL validation unavailable; please reload');
  }

  // 被本地校验阻断时的可见原因（AGENTS §4：禁止静默吞错）。
  function perpOrderBlockedToast(evalRes: PerpOrderEvalView | null | undefined): string {
    const st = getState();
    const market = getMarket();
    const resolve = domainFn('resolvePerpOrderBlockedReason') as ((args: Record<string, unknown>) => string) | null;
    const args = {
      error: (evalRes && evalRes.error) || '',
      submitting: Boolean(st.perp.submitting),
      hasMarketPrice: Boolean(market && Number(market.markPx)),
      orderType: st.perp.orderType || 'market',
      limitPriceInput: st.perp.limitPriceInput,
      marginInput: st.perp.marginInput,
      tr: t
    };
    return resolve ? resolve(args) : String(args.error || t('下单数量低于最小精度，请加大保证金', 'Order size is below the minimum step; increase margin'));
  }

  // 合约「预览 → 生物识别 → 步骤条 → 载入签名库」前置流程（下单/平仓/反手/撤单/划转共用）。
  async function beginPerpTxFlow(wallet: unknown, preview: PerpPreview, authLabel: string, stepperTitle: string, steps: PerpPreviewStep[]): Promise<{ ok: boolean; stepper: PerpFlowStepper | null }> {
    if (typeof openTxPreview === 'function' && !(await openTxPreview(preview))) return { ok: false, stepper: null };
    if (!(await verifyAuth(wallet, authLabel))) {
      closeTxModal();
      return { ok: false, stepper: null };
    }
    const stepper = typeof createStepper === 'function' ? createStepper(stepperTitle, steps) : null;
    if (stepper) stepper.setStep(0, 'active');
    await ensureEthersLoaded();
    return { ok: true, stepper };
  }

  /** 交易动作端口：预览弹窗/生物识别/步骤条留在旧层，链上客户端与刷新走既有全局。 */
  function buildTradeContext(): PerpFlowCtx {
    const st = getState();
    const hl = getHyperliquid();
    const wallet = st.getActiveWallet();
    const market = getMarket();
    return {
      state: st as unknown,
      hl,
      wallet,
      market,
      tr: (zh, en) => t(zh, en),
      formatPair: runtime.formatPair,
      formatPx: runtime.formatPx,
      baseSymbol: runtime.baseSymbol,
      formatBal: runtime.formatBal,
      formatError: formatPerpError,
      toast,
      refresh: typeof refresh === 'function' ? refresh : async () => {},
      resetForm,
      beginFlow: beginPerpTxFlow as unknown as PerpFlowCtx['beginFlow'],
      auth: (targetWallet, label) => verifyAuth(targetWallet, label),
      confirm: (message, options) => (typeof confirm === 'function' ? confirm(message, options) : Promise.resolve(true)),
      ensureEthersLoaded,
      planExit: domainFn('planPerpPositionExit') as PerpFlowCtx['planExit'],
      summarizeBatch: domainFn('summarizePerpBatchAction') as PerpFlowCtx['summarizeBatch'],
      validatePositionTpSl: domainFn('validatePerpPositionTpSl') as PerpFlowCtx['validatePositionTpSl'],
      validateTpSlPrices: domainFn('validatePerpTpSlPrices') as PerpFlowCtx['validateTpSlPrices'],
      resolveTpSlRefPx: domainFn('resolvePerpTpSlRefPx') as PerpFlowCtx['resolveTpSlRefPx'],
      resolveLeverageUpdate: domainFn('resolvePerpLeverageUpdate') as PerpFlowCtx['resolveLeverageUpdate'],
      ensureMarket: (coin) => ensureMarket(coin),
      ensureMarkets: async () => {
        const markets = await (getHyperliquid() as PerpFlowHlClient).fetchHlMarkets();
        st.perp.markets = markets;
        return markets;
      }
    };
  }

  /** 统一忙碌态：置 actionBusyKey（按钮禁用来源）→ 跑 Domain 动作 → 复位并重绘持仓列表。 */
  async function runPerpFlowAction(busyKey: string, flowName: string, args: unknown[] = []): Promise<PerpFlowResult> {
    const st = getState();
    st.perp.actionBusyKey = busyKey;
    renderBottom();
    try {
      const flow = flowFn(flowName);
      if (!flow) return { ok: false, reason: 'no-domain' };
      return await flow(buildTradeContext(), ...args);
    } finally {
      if (st.perp.actionBusyKey === busyKey) st.perp.actionBusyKey = '';
      renderBottom();
    }
  }

  async function executePerpOrderUI(): Promise<void> {
    if (isPerpActionBusy()) return;
    const st = getState();
    const ctx = buildTradeContext();
    if (!ctx.hl || !ctx.wallet || !ctx.market) return;
    const evalRes = evaluateOrder();
    if (evalRes.disabled || !evalRes.sizeNum) {
      toast(perpOrderBlockedToast(evalRes));
      return;
    }
    st.perp.submitting = true;
    st.perp.errorMsg = '';
    renderView();
    notify();
    try {
      const runOrder = flowFn('runPerpOrderFlow');
      if (runOrder) await runOrder(Object.assign(ctx, { evalRes }));
    } finally {
      st.perp.submitting = false;
      renderView();
      notify();
    }
  }

  async function submitPerpOrderWithSide(side: unknown): Promise<void> {
    getState().perp.side = side === 'short' ? 'short' : 'long';
    evaluateOrder(true);
    return executePerpOrderUI();
  }

  async function runBusyFlow(busyKey: string, flowName: string, args: unknown[] = []): Promise<void> {
    if (isPerpActionBusy()) return;
    tradeActionBusy = true;
    try { await runPerpFlowAction(busyKey, flowName, args); }
    finally { tradeActionBusy = false; notify(); }
  }

  function closePerpPositionUI(coin: string): Promise<void> { return runBusyFlow(`close:${coin}`, 'runPerpClosePositionFlow', [coin]); }
  function reversePerpPositionUI(coin: string): Promise<void> { return runBusyFlow(`reverse:${coin}`, 'runPerpReversePositionFlow', [coin]); }
  function cancelPerpOrderUI(coin: string, oid: unknown): Promise<void> { return runBusyFlow(`cancel:${coin}:${oid}`, 'runPerpCancelOrderFlow', [coin, oid]); }

  // TP/SL 弹窗内容由 Preact（PerpTpSlSheetPanel）按 state 渲染；这里只写草稿并开/关弹窗。
  function openPerpPositionTpSlSheet(coin: string): void {
    const st = getState();
    const pos = st.perp.account && (st.perp.account.positions || []).find((p: PerpRawPosition) => p.coin === coin);
    if (!pos) return;
    Object.assign(st.perp, {
      editingTpslCoin: pos.coin,
      tpDraft: pos.tpTriggerPx ? String(pos.tpTriggerPx) : '',
      slDraft: pos.slTriggerPx ? String(pos.slTriggerPx) : '',
      tpslSubmitting: false
    });
    notify();
    openSheet('sheet-perp-tpsl');
  }

  async function submitPerpPositionTpSlUI(clearOnly = false): Promise<void> {
    if (isPerpActionBusy()) return;
    const st = getState();
    tradeActionBusy = true;
    st.perp.tpslSubmitting = true;
    notify();
    try {
      const flow = flowFn('runPerpPositionTpSlFlow');
      const res = flow ? await flow(buildTradeContext(), { clearOnly: Boolean(clearOnly) }) : null;
      if (res && res.ok) {
        closeSheets();
        Object.assign(st.perp, { tpDraft: '', slDraft: '', editingTpslCoin: '' });
      }
    } finally {
      tradeActionBusy = false;
      st.perp.tpslSubmitting = false;
      notify();
    }
  }

  async function executePerpBatchAction(): Promise<void> {
    if (isPerpActionBusy()) return;
    batchBusy = true;
    try { await runPerpFlowAction('batch', 'runPerpBatchActionFlow'); }
    finally {
      batchBusy = false;
      getState().perp.actionBusyKey = '';
      renderBottom();
      notify();
    }
  }

  async function quickTransferSpotToPerpUI(triggerEl: unknown = null): Promise<void> {
    if (isPerpActionBusy()) return;
    const st = getState();
    if (!st.perp.account) return;
    const amt = Number(st.perp.account.spotUsdc || 0);
    if (amt <= 0) return;
    setTransferBusy(triggerEl, true, t('划转中...', 'Moving...'));
    tradeActionBusy = true;
    try {
      const flow = flowFn('runPerpSpotToPerpTransferFlow');
      if (flow) await flow(buildTradeContext(), { amount: amt });
    } finally {
      tradeActionBusy = false;
      setTransferBusy(triggerEl, false);
    }
  }

  return {
    isPerpActionBusy,
    formatPerpError,
    tpslToastText,
    perpOrderBlockedToast,
    beginPerpTxFlow,
    buildTradeContext,
    executePerpOrderUI,
    submitPerpOrderWithSide,
    closePerpPositionUI,
    reversePerpPositionUI,
    cancelPerpOrderUI,
    openPerpPositionTpSlSheet,
    submitPerpPositionTpSlUI,
    executePerpBatchAction,
    quickTransferSpotToPerpUI
  };
}
