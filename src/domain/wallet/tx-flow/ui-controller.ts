// Domain 层 · 交易预览与步骤条 UI 编排控制器（从 domain/tools/tools-ui-controller.mjs 移入本目录）。
// 零 DOM、零私钥、零 Infra 直接依赖；DOM/挂载/格式化端口通过 runtime 注入。
// 状态机与步骤更新唯一实现在 ../tx-flow.ts / ../tx-flow-plan.ts。

import * as defaultTxFlow from '../tx-flow.ts';
import * as defaultTxFlowPlan from '../tx-flow-plan.ts';
import type { TxFlowStepperState } from '../tx-flow.ts';

/** 控制器读取的宿主状态形状（只声明本模块读写的字段）。 */
export interface TxFlowUiState {
  mode?: string;
  swap: { amountOut?: unknown; slippageBps?: unknown };
  [key: string]: unknown;
}

/** UI 编排运行时依赖（DOM/挂载/格式化全部由外壳注入）。 */
export interface TxFlowUiRuntime {
  getState: () => TxFlowUiState;
  t?: (zh: string, en?: string) => string;
  shortenAddr?: (addr: unknown) => string;
  resolveRecipient?: (wallet: unknown, chain: string) => string;
  isDirectOneClickQuote?: (quote: unknown) => boolean;
  getExplorerUrl?: (chain: unknown, hash: string) => string;
  toUserFriendlyError?: (err: unknown, zh: string, en?: string) => string;
  getTxFlowDomain?: () => Record<string, unknown>;
  hasMountTarget?: () => boolean;
  setSheetOpen?: (open: boolean) => void;
  mountModal?: (config: Record<string, unknown>) => void;
  bindBackdropOnce?: (fn: () => void) => void;
  onWarn?: (code: unknown) => void;
}

/** 步骤条控制器。 */
export interface TxFlowStepperController {
  setStep(index: unknown, status: unknown, opts?: Record<string, unknown>): void;
  finish(ok: unknown, summaryOrOpts?: string | Record<string, unknown>): void;
  close(): void;
}

/** 交易预览与步骤条 UI 编排控制器。 */
export interface TxFlowUiController {
  isBusy(): boolean;
  getChainName(k: unknown): unknown;
  formatUsd(v: unknown): unknown;
  formatNum(v: unknown, d?: number): unknown;
  closeModal(): void;
  buildSwapPlan(input: Record<string, unknown>): unknown;
  openPreviewModal(previewConfig: Record<string, unknown> | null): Promise<boolean>;
  createStepper(titleOrConfig: unknown, initialSteps?: readonly unknown[]): TxFlowStepperController | { setStep(): void; finish(): void; close(): void };
}

/** 创建交易预览与步骤条 UI 编排控制器（单态机守护防顶替 + 承诺结算）。 */
export function createTxFlowUiController(runtime: TxFlowUiRuntime = {} as TxFlowUiRuntime): TxFlowUiController {
  const {
    getState,
    t = (zh: string) => zh, shortenAddr = (a: unknown) => String(a || ''),
    resolveRecipient = () => '', isDirectOneClickQuote = () => false,
    getExplorerUrl = () => '', toUserFriendlyError = (err: unknown, zh: string) => String(err || zh),
    getTxFlowDomain = () => ({ ...defaultTxFlow, ...defaultTxFlowPlan }),
    hasMountTarget = () => false, setSheetOpen = () => {}, mountModal = () => {},
    bindBackdropOnce = () => {}, onWarn = () => {}
  } = runtime;

  let _resolve: ((confirmed: boolean) => void) | null = null;
  let _backdropBound = false;
  let _state: TxFlowUiState | null = null;

  const txFn = (name: string) => {
    const dom = getTxFlowDomain() as Record<string, unknown>;
    const fn = dom && dom[name];
    if (typeof fn !== 'function') throw Object.assign(new Error(`Tx-flow domain unavailable: ${name}`), { code: 'TX_FLOW_DOMAIN_UNAVAILABLE' });
    return fn as (...args: unknown[]) => unknown;
  };
  const flowState = (): TxFlowUiState => (_state || (_state = txFn('createTxFlowState')() as TxFlowUiState));
  const transitionMode = (action: string) => {
    try { _state = txFn('transitionTxFlow')(flowState(), action) as TxFlowUiState; return true; }
    catch (e) { onWarn((e && (e as { code?: unknown }).code) || action); return false; }
  };

  function closeModal() {
    transitionMode('close');
    if (_resolve) { const pending = _resolve; _resolve = null; try { pending(false); } catch (_) {} }
    setSheetOpen(false);
    mountModal({ open: false });
  }

  function buildSwapPlan(input: Record<string, unknown>) {
    const st = getState();
    return txFn('buildSwapTxFlowPlan')(Object.assign({}, input, {
      amountOut: st.swap.amountOut, slippageBps: input.slippageBps || st.swap.slippageBps
    }), { t, shortenAddr, resolveRecipient, isDirectOneClickQuote });
  }

  function openPreviewModal(previewConfig: Record<string, unknown> | null): Promise<boolean> {
    if (!hasMountTarget()) return Promise.resolve(true);
    if (_resolve) { const prev = _resolve; _resolve = null; prev(false); }
    if (!transitionMode('open_preview')) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (confirmed: boolean) => {
        if (settled) { if (!confirmed && flowState().mode === 'preview') closeModal(); return; }
        settled = true;
        _resolve = null;
        if (!confirmed) closeModal();
        resolve(Boolean(confirmed));
      };
      _resolve = finish;
      if (!_backdropBound) {
        _backdropBound = true;
        bindBackdropOnce(() => { if (_resolve) _resolve(false); else if (flowState().mode === 'preview') closeModal(); });
      }
      setSheetOpen(true);
      mountModal({ open: true, mode: 'preview', preview: previewConfig || {}, onCancel: () => finish(false), onConfirm: () => finish(true) });
    });
  }

  function createStepper(titleOrConfig: unknown, initialSteps: readonly unknown[] = []): TxFlowStepperController {
    const cfg = (titleOrConfig && typeof titleOrConfig === 'object' && !Array.isArray(titleOrConfig))
      ? titleOrConfig as { title?: string; steps?: readonly unknown[] } : { title: titleOrConfig, steps: initialSteps };
    const stepsInput = Array.isArray(cfg.steps) ? cfg.steps : initialSteps;
    if (!hasMountTarget()) return { setStep() {}, finish() {}, close() {} };
    let stepper = txFn('createTxFlowStepperState')({ title: cfg.title || t('正在执行交易', 'Executing Transaction'), steps: stepsInput }) as TxFlowStepperState;
    const renderStepper = () => {
      if (!transitionMode(stepper.finished ? 'finish_stepper' : 'start_stepper')) return;
      setSheetOpen(true);
      mountModal({ open: true, mode: 'stepper', stepper: txFn('buildTxFlowStepperView')(stepper), onClose: () => closeModal() });
    };
    renderStepper();
    return {
      setStep(index, status, opts = {}) {
        try {
          stepper = txFn('applyTxFlowStepUpdate')(stepper, index, status, {
            desc: opts.desc, txHash: opts.txHash, chain: opts.chain, explorerUrl: opts.explorerUrl,
            error: opts.error ? toUserFriendlyError(opts.error, '该步骤执行失败，请稍后重试', 'Step failed. Please try again.') : ''
          }, { getExplorerUrl }) as TxFlowStepperState;
        } catch (e) { onWarn((e && (e as { code?: unknown }).code) || `setStep:${index}`); return; }
        renderStepper();
      },
      finish(ok, summaryOrOpts = '') { stepper = txFn('applyTxFlowFinish')(stepper, ok, summaryOrOpts) as TxFlowStepperState; renderStepper(); },
      close() { closeModal(); }
    };
  }

  return {
    isBusy: () => txFn('isTxFlowBusy')(flowState()) as boolean,
    getChainName: (k) => txFn('resolveTxFlowChainName')(k),
    formatUsd: (v) => txFn('formatTxFlowUsd')(v),
    formatNum: (v, d = 6) => txFn('formatTxFlowNum')(v, d),
    closeModal, buildSwapPlan, openPreviewModal, createStepper
  };
}
