// Domain 层 · Send 成功后的活动记录 / 授权文案 / 跨链订单载荷（纯函数）。
// 依赖规则：不 import UI / Chains / Infra；i18n、地址缩略与金额格式化由调用方注入。
// 这里只整形数据，不写状态、不落盘、不广播。

const defaultTranslate = (zh) => zh;
const defaultShorten = (address) => String(address || '');

function chainIsUtxo(chain) {
  const key = String(chain || '').toLowerCase();
  return key === 'prl' || key === 'btc';
}

function finiteOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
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
} = {}) {
  const tr = typeof t === 'function' ? t : defaultTranslate;
  const shorten = typeof shortenAddress === 'function' ? shortenAddress : defaultShorten;
  const isUtxo = chainIsUtxo(asset && asset.blockchain);
  const feeVal = isUtxo ? (Number(fee) || 0) : null;
  const netAmountValue = isUtxo ? (netSent === null || netSent === undefined ? Number(amount) || 0 : Number(netSent)) : Number(amount) || 0;
  return {
    type: 'send',
    symbol: String((asset && asset.symbol) || ''),
    chain: String((asset && asset.blockchain) || ''),
    amount: netAmountValue,
    fee: feeVal && feeVal > 0 ? feeVal : null,
    netAmount: isUtxo ? -(netAmountValue + feeVal) : null,
    counterparty: isUtxo ? recipient : undefined,
    txHash,
    title: `${tr('转账至', 'Sent to')} ${shorten(recipient)}`
  };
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
} = {}) {
  const tr = typeof t === 'function' ? t : defaultTranslate;
  const shorten = typeof shortenAddress === 'function' ? shortenAddress : defaultShorten;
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

/** 生物识别/系统锁屏确认前的操作说明；跨链会带上预估到账数量。 */
export function buildSendAuthReason({
  isCrossChain = false,
  amountText = '',
  asset = null,
  destAsset = null,
  outHuman = null,
  t = defaultTranslate,
  formatAmount = (v) => String(v)
} = {}) {
  const tr = typeof t === 'function' ? t : defaultTranslate;
  const symbol = String((asset && asset.symbol) || '');
  if (!isCrossChain) return `${tr('确认发送', 'Confirm send')} ${amountText} ${symbol}`;
  const destSymbol = String((destAsset && destAsset.symbol) || symbol);
  const out = Number(outHuman);
  const outText = Number.isFinite(out) ? formatAmount(out, 6) : '--';
  return `${tr('确认跨链发送', 'Confirm cross-chain send')} ${amountText} ${symbol} → ~${outText} ${destSymbol}`;
}

/** 跨链发送成功后写入的 activeOrder（状态机读取，不含私钥/签名）。 */
export function buildCrossChainSendOrder({
  wallet = null,
  asset = null,
  destAsset = null,
  quote = null,
  depositTxHash = '',
  now = Date.now()
} = {}) {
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
