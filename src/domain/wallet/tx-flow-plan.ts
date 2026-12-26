import { ZERO_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · 兑换确认弹窗的「预览配置 + 步骤计划」构建（唯一实现）。
//
// 旧分片 115 曾把 120 行的组合路由分支（同链 / SOL DEX / Arc / PRL / 通用跨链）写成一个函数，
// 与 120-swap-execute 的调用面耦合。这里只做纯计算：不读 state 全局、不碰 DOM、不发请求；
// i18n（t）、短地址（shortenAddr）、收款地址解析与 1Click 直换判定全部由调用方注入。

import { computeSwapPriceImpact } from '../swap/price-impact.ts';
import { isPrlSwapToken } from '../swap/catalog.ts';
import type { TokenMeta } from '../swap/catalog.ts';
import { formatTxFlowNum, formatTxFlowUsd, resolveTxFlowChainName } from './tx-flow.ts';

/** 兑换预览计划的入参（wallet/代币/报价由调用方注入，本模块只做整形）。 */
export interface SwapTxFlowPlanInput {
  wallet?: Record<string, unknown> | null;
  fromToken?: Record<string, unknown>;
  toToken?: Record<string, unknown>;
  amtStr?: unknown;
  quoteData?: Record<string, unknown> | null;
  amountOut?: unknown;
  usdInVal?: unknown;
  usdOutVal?: unknown;
  isThirdParty?: boolean;
  recipient?: string;
  slippageBps?: number;
}

/** 兑换预览计划的注入依赖（i18n / 短地址 / 收款地址 / 1Click 判定）。 */
export interface SwapTxFlowPlanDeps {
  t?: unknown;
  shortenAddr?: unknown;
  resolveRecipient?: unknown;
  isDirectOneClickQuote?: unknown;
}

/** 预览计划里的步骤条目。 */
export interface SwapTxFlowPlanStep {
  title: string;
  desc?: string;
  chain: string;
  status: string;
  txHash: string;
  explorerUrl: string;
  error: string;
}

/** 预览计划结果（previewConfig 直接喂给弹窗，steps 喂给步骤条）。 */
export interface SwapTxFlowPlan {
  previewConfig: Record<string, unknown>;
  steps: SwapTxFlowPlanStep[];
}

/**
 * @param {object} input
 *   wallet, fromToken, toToken, amtStr, quoteData, amountOut, usdInVal, usdOutVal,
 *   isThirdParty, recipient, slippageBps
 * @param {object} deps
 *   t(zh, en) 双语取值；shortenAddr(addr)；resolveRecipient(wallet, chainKey)；
 *   isDirectOneClickQuote(quoteData)
 */
export function buildSwapTxFlowPlan(input: SwapTxFlowPlanInput = {}, deps: SwapTxFlowPlanDeps = {}): SwapTxFlowPlan {
  const {
    wallet = null,
    fromToken = {},
    toToken = {},
    amtStr = '',
    quoteData = null,
    amountOut = '',
    usdInVal = null,
    usdOutVal = null,
    isThirdParty = false,
    recipient = '',
    slippageBps = ZERO_SLIPPAGE_BPS
  } = input || {};
  const t: (zh: string, en: string) => string = typeof deps.t === 'function' ? deps.t as (zh: string, en: string) => string : (zh) => zh;
  const shortenAddr: (addr: unknown) => string = typeof deps.shortenAddr === 'function' ? deps.shortenAddr as (addr: unknown) => string : String;
  const resolveRecipient: (wallet: unknown, chain: string) => string = typeof deps.resolveRecipient === 'function' ? deps.resolveRecipient as (wallet: unknown, chain: string) => string : () => '';
  const isDirectOneClickQuote: (quote: unknown) => boolean = typeof deps.isDirectOneClickQuote === 'function' ? deps.isDirectOneClickQuote as (quote: unknown) => boolean : () => false;

  const fromChain = String(fromToken.blockchain || '').toLowerCase();
  const toChain = String(toToken.blockchain || '').toLowerCase();
  const fromChainName = resolveTxFlowChainName(fromChain);
  const toChainName = resolveTxFlowChainName(toChain);
  const isSameChain = fromChain === toChain;
  const networkPath = isSameChain ? fromChainName : `${fromChainName} → ${toChainName}`;

  const amtNum = Number(amtStr || 0);
  const outNum = Number(amountOut || (quoteData && quoteData.amountOutFormatted) || 0);
  const bps = Number(slippageBps || 100);
  const slipPct = bps / 10000;
  const minOutNum = outNum > 0 ? outNum * Math.max(0, 1 - slipPct) : 0;

  let rateText = '';
  if (amtNum > 0 && outNum > 0) {
    const rate = outNum / amtNum;
    rateText = `1 ${fromToken.symbol} ≈ ${formatTxFlowNum(rate, 6)} ${toToken.symbol}`;
  }

  const accountName = wallet ? ((wallet.name as string) || t('主钱包', 'Main Wallet')) : '';
  const rawAddr = wallet
    ? (resolveRecipient(wallet, fromChain) || (wallet.nearNamedAccount as string) || (wallet.nearAddress as string) || '')
    : '';
  const accountText = rawAddr ? `${accountName} (${shortenAddr(rawAddr)})` : accountName;

  const impact = quoteData ? computeSwapPriceImpact(usdInVal, usdOutVal) as { pct: number | null; level: string } : null;
  const impactText = impact && (impact.level === 'high' || impact.level === 'critical')
    ? `-${impact.pct!.toFixed(1)}%`
    : '';

  let feeText = t('由网络自动扣除', 'Network auto-calculated');
  if (quoteData && Number(quoteData.gasCostUsd) > 0) {
    feeText = `≈ $${Number(quoteData.gasCostUsd).toFixed(3)}`;
  } else if (fromChain === 'near') {
    feeText = '< 0.01 NEAR';
  } else if (fromChain === 'sol') {
    feeText = '≈ 0.0005 SOL';
  }

  const compType = String((quoteData && quoteData.compositeType) || '');
  const originIsPrl = isPrlSwapToken(fromToken as unknown as TokenMeta | null);
  const destIsPrl = isPrlSwapToken(toToken as unknown as TokenMeta | null);
  const isDirectPrl = Boolean((originIsPrl !== destIsPrl) && quoteData && isDirectOneClickQuote(quoteData));
  const steps: { title: string; chain: string; desc?: string }[] = [];

  if (isSameChain && (!compType || compType === 'PRL_TO_NEAR_DCL')) {
    if (compType === 'PRL_TO_NEAR_DCL') {
      steps.push({ title: t(`${fromToken.symbol} 兑换为 USDC`, `Swap ${fromToken.symbol} to USDC`), chain: fromChain });
      steps.push({ title: t(`USDC 兑换为 ${toToken.symbol}`, `Swap USDC to ${toToken.symbol}`), chain: toChain });
    } else {
      steps.push({ title: t(`兑换 ${fromToken.symbol} → ${toToken.symbol}`, `Swap ${fromToken.symbol} → ${toToken.symbol}`), chain: fromChain });
    }
  } else if (compType === 'SOL_DEX_TO_CROSS_CHAIN') {
    steps.push({ title: t(`在 Solana 将 ${fromToken.symbol} 兑换为 SOL`, `Swap ${fromToken.symbol} to SOL on Solana`), chain: 'sol' });
    steps.push({ title: t(`跨链汇出至 ${toChainName}`, `Cross-chain transfer to ${toChainName}`), chain: 'sol' });
    steps.push({ title: t(`目标链 ${toToken.symbol} 到账`, `Receive ${toToken.symbol} on ${toChainName}`), chain: toChain });
  } else if (compType === 'CROSS_CHAIN_TO_SOL_DEX' || compType === 'CROSS_CHAIN_TO_EVM_DEX') {
    steps.push({ title: t(`从 ${fromChainName} 发起跨链汇出`, `Send cross-chain transfer from ${fromChainName}`), chain: fromChain });
    steps.push({ title: t(`在 ${toChainName} 自动兑换为 ${toToken.symbol}`, `Auto-swap to ${toToken.symbol} on ${toChainName}`), chain: toChain });
  } else if (compType === 'EVM_TO_ARC_MAINNET') {
    steps.push({ title: t(`从 ${fromChainName} 跨链至 Arc`, `Bridge from ${fromChainName} to Arc`), chain: fromChain });
    steps.push({ title: t(`在 Arc 完成 ${toToken.symbol} 到账`, `Settle ${toToken.symbol} on Arc`), chain: 'arc' });
  } else if (compType === 'CROSS_CHAIN_TO_ARC_MAINNET') {
    steps.push({ title: t(`从 ${fromChainName} 跨链转入中转网络`, `Bridge from ${fromChainName} to transit network`), chain: fromChain });
    steps.push({ title: t(`跨链至 Arc 并结算 ${toToken.symbol}`, `Bridge to Arc and settle ${toToken.symbol}`), chain: 'arc' });
  } else if (compType === 'ARC_MAINNET_TO_CROSS_CHAIN') {
    if (quoteData && quoteData.stage1DexQuote) {
      steps.push({ title: t(`在 Arc 将 ${fromToken.symbol} 兑换为 USDC`, `Swap ${fromToken.symbol} to USDC on Arc`), chain: 'arc' });
    }
    steps.push({ title: t('从 Arc 跨链转出', 'Bridge out from Arc'), chain: 'arc' });
    steps.push({ title: t(`目标链 ${toToken.symbol} 到账`, `Receive ${toToken.symbol} on ${toChainName}`), chain: toChain });
  } else if (!isDirectPrl && originIsPrl !== destIsPrl) {
    if (!originIsPrl && destIsPrl && toChain === 'prl' && fromChain === 'near') {
      steps.push({ title: t(`在 NEAR 将 ${fromToken.symbol} 兑换为 PRL`, `Swap ${fromToken.symbol} to PRL on NEAR`), chain: 'near' });
      steps.push({ title: t('跨链汇出至 Pearl 网络', 'Bridge PRL to Pearl network'), chain: 'near' });
    } else if (originIsPrl && !destIsPrl && fromChain === 'near') {
      steps.push({ title: t('在 NEAR 将 PRL 兑换为 USDC', 'Swap PRL to USDC on NEAR'), chain: 'near' });
      steps.push({ title: t(`跨链汇出至 ${toChainName}`, `Cross-chain transfer to ${toChainName}`), chain: 'near' });
    } else {
      steps.push({ title: t(`从 ${fromChainName} 发起跨链汇出`, `Send cross-chain transfer from ${fromChainName}`), chain: fromChain });
      steps.push({ title: t(`自动完成 ${toToken.symbol} 兑换与到账`, `Complete ${toToken.symbol} swap and delivery`), chain: toChain });
    }
  } else {
    steps.push({ title: t(`从 ${fromChainName} 发送 ${fromToken.symbol}`, `Send ${fromToken.symbol} from ${fromChainName}`), chain: fromChain });
    steps.push({ title: t(`跨链结算并在 ${toChainName} 到账 ${toToken.symbol}`, `Cross-chain settle ${toToken.symbol} on ${toChainName}`), chain: toChain });
  }

  const previewConfig = {
    title: t('确认兑换', 'Confirm Swap'),
    subtitle: `${fromToken.symbol} → ${toToken.symbol}`,
    rateText,
    payAmountText: `${amtStr} ${fromToken.symbol}`,
    payUsdText: formatTxFlowUsd(usdInVal),
    receiveAmountText: minOutNum > 0
      ? `${formatTxFlowNum(minOutNum, 6)} ${toToken.symbol}`
      : `${outNum > 0 ? formatTxFlowNum(outNum, 6) : '--'} ${toToken.symbol}`,
    receiveUsdText: formatTxFlowUsd(usdOutVal),
    accountText,
    networkPath,
    feeText,
    slippageText: `${(bps / 100).toFixed(2)}%`,
    recipientText: isThirdParty && recipient ? recipient : '',
    impactText,
    confirmLabel: t('确认兑换', 'Confirm Swap'),
    steps: steps.map((s) => ({ title: s.title, desc: s.desc || '' }))
  };

  return {
    previewConfig,
    steps: steps.map((s) => ({
      title: s.title,
      desc: s.desc || '',
      chain: s.chain || fromChain,
      status: 'pending',
      txHash: '',
      explorerUrl: '',
      error: ''
    }))
  };
}
