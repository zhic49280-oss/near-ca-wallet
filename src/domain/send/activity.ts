// Domain 层 · Send 成功后的活动记录 / 授权文案 / 跨链订单载荷（纯函数）。
// 依赖规则：不 import UI / Chains / Infra；i18n、地址缩略与金额格式化由调用方注入。
// 这里只整形数据，不写状态、不落盘、不广播。
//
// 类型口径：金额沿用迁移前形状（人类可读单位 number / 十进制字符串），
// 只做编译期收窄，返回值键、null/undefined 取舍与文案顺序完全不变。

import type { SendAssetLike } from './preflight.ts';
import type { Translate } from './errors.ts';

/** 地址缩略端口（缺省原样返回）。 */
export type ShortenAddress = (address: string, head?: number, tail?: number) => string;

/** 发送后写入 state.activity 的记录（UTXO 链记录净额与手续费）。 */
export interface SendActivityItem {
  type: 'send';
  symbol: string;
  chain: string;
  amount: number;
  fee: number | null;
  netAmount: number | null;
  counterparty?: string;
  txHash: string;
  title: string;
}

/** 跨链发送成功后写入的 activeOrder（状态机读取，不含私钥/签名）。 */
export interface CrossChainSendOrder {
  walletId?: string | null;
  depositAddress?: string | null;
  memo: string | null;
  status: string;
  fromSymbol: string;
  toSymbol: string;
  originTxHash: string;
  autoBroadcasted: boolean;
  createdAt: number;
}

const defaultTranslate: Translate = (zh) => zh;
const defaultShorten: ShortenAddress = (address) => String(address || '');

function chainIsUtxo(chain: string | null | undefined): boolean {
  const key = String(chain || '').toLowerCase();
  return key === 'prl' || key === 'btc';
}

function finiteOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** buildSendActivityItem 入参。 */
export interface BuildSendActivityItemArgs {
  asset?: SendAssetLike | null;
  recipient?: string;
  txHash?: string;
  amount?: number | string;
  fee?: number | string | null;
  netSent?: number | string | null;
  t?: Translate;
  shortenAddress?: ShortenAddress;
}

/**
 * 同链转账成功后的活动记录（UTXO 链记录净额与手续费，EVM/NEAR/SOL 记录发送额）。
 */
export function buildSendActivityItem({
  asset = null,
  recipient = '',
  txHash = '',
  amount = 0,
  fee = null,
  netSent = null,
  t = defaultTranslate,
  shortenAddress = defaultShorten
}: BuildSendActivityItemArgs = {}): SendActivityItem {
  const tr: Translate = typeof t === 'function' ? t : defaultTranslate;
  const shorten: ShortenAddress = typeof shortenAddress === 'function' ? shortenAddress : defaultShorten;
  const isUtxo = chainIsUtxo(asset && asset.blockchain);
  const utxoFee = Number(fee) || 0;
  const feeVal = isUtxo ? utxoFee : null;
  const netAmountValue = isUtxo ? (netSent === null || netSent === undefined ? Number(amount) || 0 : Number(netSent)) : Number(amount) || 0;
  return {
    type: 'send',
    symbol: String((asset && asset.symbol) || ''),
    chain: String((asset && asset.blockchain) || ''),
    amount: netAmountValue,
    fee: feeVal && feeVal > 0 ? feeVal : null,
    netAmount: isUtxo ? -(netAmountValue + utxoFee) : null,
    counterparty: isUtxo ? recipient : undefined,
    txHash,
    title: `${tr('转账至', 'Sent to')} ${shorten(recipient)}`
  };
}

/** buildCrossChainSendActivityItem 入参。 */
export interface BuildCrossChainSendActivityItemArgs {
  asset?: SendAssetLike | null;
  recipient?: string;
  txHash?: string;
  amount?: number | string;
  fee?: number | string | null;
  t?: Translate;
  shortenAddress?: ShortenAddress;
}

/** 跨链源链转出成功后的活动记录（目标链尚未到账，金额为源链发送额）。 */
export function buildCrossChainSendActivityItem({
  asset = null,
  recipient = '',
  txHash = '',
  amount = 0,
  fee = null,
  t = defaultTranslate,
  shortenAddress = defaultShorten
}: BuildCrossChainSendActivityItemArgs = {}): SendActivityItem {
  const tr: Translate = typeof t === 'function' ? t : defaultTranslate;
  const shorten: ShortenAddress = typeof shortenAddress === 'function' ? shortenAddress : defaultShorten;
  const depositFeeNum = finiteOrNull(fee);
  const amt = Number(amount) || 0;
  return {
    type: 'send',
    symbol: String((asset && asset.symbol) || ''),
    chain: String((asset && asset.blockchain) || ''),
    amount: amt,
    fee: depositFeeNum,
    netAmount: depositFeeNum !== null ? -(amt + depositFeeNum) : null,
    counterparty: recipient,
    txHash,
    title: `${tr('跨链转账至', 'Cross-chain to')} ${shorten(recipient)}`
  };
}

/** buildSendAuthReason 入参。 */
export interface BuildSendAuthReasonArgs {
  isCrossChain?: boolean;
  amountText?: string | number;
  asset?: SendAssetLike | null;
  destAsset?: SendAssetLike | null;
  outHuman?: number | string | null;
  t?: Translate;
  formatAmount?: (value: number, digits?: number) => string;
}

/** 生物识别/系统锁屏确认前的操作说明；跨链会带上预估到账数量。 */
export function buildSendAuthReason({
  isCrossChain = false,
  amountText = '',
  asset = null,
  destAsset = null,
  outHuman = null,
  t = defaultTranslate,
  formatAmount = (v) => String(v)
}: BuildSendAuthReasonArgs = {}): string {
  const tr: Translate = typeof t === 'function' ? t : defaultTranslate;
  const symbol = String((asset && asset.symbol) || '');
  if (!isCrossChain) return `${tr('确认发送', 'Confirm send')} ${amountText} ${symbol}`;
  const destSymbol = String((destAsset && destAsset.symbol) || symbol);
  const out = Number(outHuman);
  const outText = Number.isFinite(out) ? formatAmount(out, 6) : '--';
  return `${tr('确认跨链发送', 'Confirm cross-chain send')} ${amountText} ${symbol} → ~${outText} ${destSymbol}`;
}

/** 跨链报价里订单需要的字段（1Click quote 子集）。 */
export interface CrossChainQuoteLike {
  depositAddress?: string | null;
  memo?: string | null;
  [field: string]: unknown;
}

/** buildCrossChainSendOrder 入参。 */
export interface BuildCrossChainSendOrderArgs {
  wallet?: { id?: string | null } | null;
  asset?: SendAssetLike | null;
  destAsset?: SendAssetLike | null;
  quote?: CrossChainQuoteLike | null;
  depositTxHash?: string;
  now?: number;
}

/** 跨链发送成功后写入的 activeOrder（状态机读取，不含私钥/签名）。 */
export function buildCrossChainSendOrder({
  wallet = null,
  asset = null,
  destAsset = null,
  quote = null,
  depositTxHash = '',
  now = Date.now()
}: BuildCrossChainSendOrderArgs = {}): CrossChainSendOrder {
  return {
    walletId: wallet && wallet.id,
    depositAddress: quote && quote.depositAddress,
    memo: (quote && quote.memo) || null,
    status: 'PENDING_DEPOSIT',
    fromSymbol: String((asset && asset.symbol) || ''),
    toSymbol: String((destAsset && destAsset.symbol) || (asset && asset.symbol) || ''),
    originTxHash: depositTxHash,
    autoBroadcasted: true,
    createdAt: Number(now) || Date.now()
  };
}
