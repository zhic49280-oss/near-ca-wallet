// Domain 层 · Send 成功回执的数据整形（纯函数；DOM 渲染与 i18n 留在 UI）。
// 依赖规则：不 import UI / Chains / Infra；地址缩略、金额格式化、URL 校验由调用方注入。
//
// 类型口径：回执行保持 { key, value, mono, tone } 形状与顺序；行键允许调用方覆盖。

import type { Translate } from './errors.ts';

/** 回执行（UI 套模板渲染）。 */
export interface SendReceiptRow {
  key: string;
  value: string;
  mono: boolean;
  tone: string;
}

/** 回执标签集合（唯一口径，UI 不再写第二份）。 */
export interface SendReceiptLabels {
  status: string;
  amount: string;
  recipient: string;
  txHash: string;
}

/** 回执模型。 */
export interface SendReceiptModel {
  chain: string;
  statusText: string;
  explorerUrl: string;
  txHash: string;
  labels: SendReceiptLabels;
  rows: SendReceiptRow[];
}

/** 回执渲染端口（格式化/缩略/文案与行键覆盖）。 */
export interface SendReceiptPorts {
  t?: Translate;
  formatAmount?: (value: unknown, digits?: number) => string;
  shortenAddress?: (address: unknown, head?: number, tail?: number) => string;
  statusKey?: string;
  amountKey?: string;
  recipientKey?: string;
  txHashKey?: string;
  getExplorerTxUrl?: (chain: string, txHash: string) => string;
  isValidHttpsUrl?: ((url: string) => boolean) | null;
  [field: string]: unknown;
}

/** 回执输入（发送结果里的展示字段）。 */
export interface SendReceiptInput {
  chain?: string | null;
  symbol?: string | null;
  amount?: number | string | null;
  recipient?: string | null;
  txHash?: string | null;
  statusText?: string | null;
}

/**
 * 只放行 https 的区块浏览器链接；其余一律返回空串（不给用户可点击的伪链接）。
 */
export function resolveSendReceiptExplorerUrl({
  rawUrl = '',
  isValidHttpsUrl = null
}: { rawUrl?: string | null; isValidHttpsUrl?: ((url: string) => boolean) | null } = {}): string {
  const url = String(rawUrl || '');
  if (!url) return '';
  if (typeof isValidHttpsUrl !== 'function') return '';
  return isValidHttpsUrl(url) ? url : '';
}

/**
 * 回执行模型：每行一个 { key, value, mono, tone }，由 UI 套模板渲染。
 */
export function buildSendReceiptModel({
  chain = '',
  symbol = '',
  amount = null,
  recipient = '',
  txHash = '',
  statusText = '',
  explorerUrl = ''
}: SendReceiptInput & { explorerUrl?: string | null } = {}, ports: SendReceiptPorts = {}): SendReceiptModel {
  const formatAmount = typeof ports.formatAmount === 'function' ? ports.formatAmount : (n: unknown) => String(n);
  const shortenAddress = typeof ports.shortenAddress === 'function' ? ports.shortenAddress : (a: unknown) => String(a || '');
  const statusKey = ports.statusKey || 'status';
  const amountKey = ports.amountKey || 'amount';
  const recipientKey = ports.recipientKey || 'recipient';
  const txHashKey = ports.txHashKey || 'txHash';
  const t: Translate = typeof ports.t === 'function' ? ports.t : (zh) => zh;
  return {
    chain: String(chain || '').toLowerCase(),
    statusText: String(statusText || ''),
    explorerUrl: String(explorerUrl || ''),
    txHash: String(txHash || ''),
    labels: {
      status: t('状态', 'Status'),
      amount: t('数量', 'Amount'),
      recipient: t('收款地址', 'Recipient'),
      txHash: t('交易哈希', 'Transaction ID')
    },
    rows: [
      { key: statusKey, value: `✅ ${String(statusText || '')}`, mono: false, tone: 'emerald' },
      { key: amountKey, value: `${formatAmount(amount, 6)} ${String(symbol || '')}`, mono: true, tone: '' },
      { key: recipientKey, value: shortenAddress(recipient), mono: true, tone: '' },
      { key: txHashKey, value: shortenAddress(txHash, 10, 8), mono: true, tone: 'emerald' }
    ]
  };
}

/** 回执面板视图模型（唯一组装口径）。 */
export interface SendReceiptViewModel {
  rows: SendReceiptRow[];
  labels: SendReceiptLabels;
  explorerUrl: string;
}

/**
 * 回执面板视图模型（唯一组装口径）：解析浏览器链接（只认 https）→ 生成行/标签。
 * ports: { t, formatAmount, shortenAddress, getExplorerTxUrl(chain, txHash), isValidHttpsUrl }
 */
export function composeSendReceiptViewModel(input: SendReceiptInput = {}, ports: SendReceiptPorts = {}): SendReceiptViewModel {
  const {
    chain = '', symbol = '', amount = null, recipient = '', txHash = '', statusText = ''
  } = input || {};
  const rawUrl = typeof ports.getExplorerTxUrl === 'function' ? ports.getExplorerTxUrl(chain as string, txHash as string) : '';
  const explorerUrl = resolveSendReceiptExplorerUrl({
    rawUrl,
    isValidHttpsUrl: typeof ports.isValidHttpsUrl === 'function' ? ports.isValidHttpsUrl : null
  });
  const model = buildSendReceiptModel(
    { chain, symbol, amount, recipient, txHash, statusText, explorerUrl },
    ports
  );
  return { rows: model.rows, labels: model.labels, explorerUrl: model.explorerUrl };
}

/** 表单提交成功后的清空清单。 */
export interface SendFormResetPlan {
  clearAmount: boolean;
  clearRecipient: boolean;
  clearCrossQuoteCache: boolean;
  clearMaxSweep: boolean;
  stateFields: string[];
}

/** 表单提交成功后的清空清单（跨币种/跨弹窗不残留金额与收款人）。 */
export function buildSendFormResetPlan(): SendFormResetPlan {
  return {
    clearAmount: true,
    clearRecipient: true,
    clearCrossQuoteCache: true,
    clearMaxSweep: true,
    stateFields: ['recipient', 'amount', 'quote']
  };
}
