// Domain 层 · Send 确认弹窗与步骤摘要（纯函数；文案通过注入的 t 与格式化端口生成）。
// 依赖规则：不 import UI / Chains / Infra；链名、金额格式化、地址缩略由调用方注入。
//
// 类型口径：asset / gasPlan / crossQuote 都是上游编排传入的数据，只声明本函数读取的字段；
// 步骤与 previewConfig 的键、顺序、文案完全不变。

import type { SendAssetLike } from './preflight.ts';
import type { Translate } from './errors.ts';

/** 预览用资产（资产注册表条目带可选价格）。 */
export interface SendPreviewAsset extends SendAssetLike {
  price?: number | string | null;
}

/** 步骤条一步（链 + 标题）。 */
export interface SendPreviewStep {
  title: string;
  chain: string;
}

/** 确认弹窗配置（UI 直接套模板）。 */
export interface SendPreviewConfig {
  title: string;
  subtitle: string;
  payLabel: string;
  payAmountText: string;
  payUsdText: string;
  receiveLabel: string;
  receiveAmountText: string;
  recipientText: string;
  networkPath: string;
  feeText: string;
  confirmLabel: string;
  steps: SendPreviewStep[];
}

/** 确认弹窗计划。 */
export interface SendPreviewPlan {
  steps: SendPreviewStep[];
  networkPath: string;
  previewConfig: SendPreviewConfig;
}

/** 确认弹窗格式化端口。 */
export interface SendPreviewPorts {
  t?: Translate;
  chainName?: (chain: string) => string;
  formatNum?: (num: string | number, decimals?: number) => string;
  formatUsd?: (usd: number) => string;
  shortenAddress?: (address: string) => string;
  symbolPrice?: (symbol: string) => number;
  [field: string]: unknown;
}

/** 实时 Gas 计划里本函数读取的部分（feeDisplay 为展示文案）。 */
export interface SendPreviewGasPlan {
  liveGas?: { feeDisplay?: string | null } | null;
}

/** 跨链报价里本函数读取的部分。 */
export interface SendPreviewCrossQuote {
  amountOutFormatted?: string | null;
}

/** buildSendPreviewPlan 入参。 */
export interface BuildSendPreviewPlanArgs {
  asset?: SendPreviewAsset | null;
  exactAmountText?: string;
  amountNum?: number | string;
  recipient?: string;
  isSameChain?: boolean;
  detectedNet?: string;
  targetEvmChain?: string;
  destAsset?: SendAssetLike | null;
  crossQuote?: SendPreviewCrossQuote | null;
  gasPlan?: SendPreviewGasPlan | null;
}

/**
 * 生成确认弹窗配置与步骤摘要。
 * ports: { t(zh,en), chainName(chain), formatNum(n,dec), formatUsd(usd), shortenAddress(addr), symbolPrice(symbol) }
 */
export function buildSendPreviewPlan({
  asset = null,
  exactAmountText = '',
  amountNum = 0,
  recipient = '',
  isSameChain = true,
  detectedNet = '',
  targetEvmChain = '',
  destAsset = null,
  crossQuote = null,
  gasPlan = null
}: BuildSendPreviewPlanArgs = {}, ports: SendPreviewPorts = {}): SendPreviewPlan | null {
  if (!asset) return null;
  const tr: Translate = typeof ports.t === 'function' ? ports.t : (zh) => zh;
  const chainName = typeof ports.chainName === 'function' ? ports.chainName : (c: string) => String(c || '').toUpperCase();
  const formatNum = typeof ports.formatNum === 'function' ? ports.formatNum : (n: string | number) => String(n);
  const formatUsd = typeof ports.formatUsd === 'function' ? ports.formatUsd : () => '';
  const shortenAddress = typeof ports.shortenAddress === 'function' ? ports.shortenAddress : (a: string) => String(a || '');
  const symbolPrice = typeof ports.symbolPrice === 'function' ? ports.symbolPrice : () => 0;

  const fromChain = String(asset.blockchain || '').toLowerCase();
  const toChain = isSameChain ? fromChain : String(targetEvmChain || detectedNet || fromChain).toLowerCase();
  const fromName = chainName(fromChain);
  const toName = chainName(toChain);
  const networkPath = isSameChain ? fromName : `${fromName} → ${toName}`;

  const price = asset.price && Number(asset.price) > 0 ? Number(asset.price) : symbolPrice(asset.symbol as string);
  const usdVal = price > 0 ? Number(amountNum) * price : 0;

  const feeText = gasPlan && gasPlan.liveGas && gasPlan.liveGas.feeDisplay
    ? gasPlan.liveGas.feeDisplay
    : tr('由网络自动扣除', 'Network auto-calculated');

  const steps: SendPreviewStep[] = isSameChain
    ? [{ title: tr(`从 ${fromName} 转出`, `Send on ${fromName}`), chain: fromChain }]
    : [
      { title: tr(`从 ${fromName} 发送 ${asset.symbol}`, `Send ${asset.symbol} from ${fromName}`), chain: fromChain },
      { title: tr(`跨链结算至 ${toName}`, `Cross-chain settle to ${toName}`), chain: toChain }
    ];

  const outSymbol = (destAsset && destAsset.symbol) || asset.symbol;
  const outAmountText = isSameChain
    ? `${exactAmountText} ${asset.symbol}`
    : `${formatNum((crossQuote && crossQuote.amountOutFormatted) || amountNum, 6)} ${outSymbol}`;

  return {
    steps,
    networkPath,
    previewConfig: {
      title: isSameChain ? tr('确认转账', 'Confirm Transfer') : tr('确认跨链转账', 'Confirm Cross-Chain Transfer'),
      subtitle: `${exactAmountText} ${asset.symbol}`,
      payLabel: tr('发送数量', 'Send Amount'),
      payAmountText: `${exactAmountText} ${asset.symbol}`,
      payUsdText: formatUsd(usdVal),
      receiveLabel: isSameChain ? tr('预计到账', 'Est. Arrival') : tr('预计跨链到账', 'Est. Cross-Chain Arrival'),
      receiveAmountText: outAmountText,
      recipientText: shortenAddress(recipient),
      networkPath,
      feeText,
      confirmLabel: tr('确认发送', 'Confirm Send'),
      steps
    }
  };
}
