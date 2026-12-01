// Domain 层 · Send 确认弹窗与步骤摘要（纯函数；文案通过注入的 t 与格式化端口生成）。
// 依赖规则：不 import UI / Chains / Infra；链名、金额格式化、地址缩略由调用方注入。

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
} = {}, ports = {}) {
  if (!asset) return null;
  const tr = typeof ports.t === 'function' ? ports.t : (zh) => zh;
  const chainName = typeof ports.chainName === 'function' ? ports.chainName : (c) => String(c || '').toUpperCase();
  const formatNum = typeof ports.formatNum === 'function' ? ports.formatNum : (n) => String(n);
  const formatUsd = typeof ports.formatUsd === 'function' ? ports.formatUsd : () => '';
  const shortenAddress = typeof ports.shortenAddress === 'function' ? ports.shortenAddress : (a) => String(a || '');
  const symbolPrice = typeof ports.symbolPrice === 'function' ? ports.symbolPrice : () => 0;

  const fromChain = String(asset.blockchain || '').toLowerCase();
  const toChain = isSameChain ? fromChain : String(targetEvmChain || detectedNet || fromChain).toLowerCase();
  const fromName = chainName(fromChain);
  const toName = chainName(toChain);
  const networkPath = isSameChain ? fromName : `${fromName} → ${toName}`;

  const price = asset.price && Number(asset.price) > 0 ? Number(asset.price) : symbolPrice(asset.symbol);
  const usdVal = price > 0 ? Number(amountNum) * price : 0;

  const feeText = gasPlan && gasPlan.liveGas && gasPlan.liveGas.feeDisplay
    ? gasPlan.liveGas.feeDisplay
    : tr('由网络自动扣除', 'Network auto-calculated');

  const steps = isSameChain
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
