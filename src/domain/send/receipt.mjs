// Domain 层 · Send 成功回执的数据整形（纯函数；DOM 渲染与 i18n 留在 UI）。
// 依赖规则：不 import UI / Chains / Infra；地址缩略、金额格式化、URL 校验由调用方注入。

/**
 * 只放行 https 的区块浏览器链接；其余一律返回空串（不给用户可点击的伪链接）。
 */
export function resolveSendReceiptExplorerUrl({ rawUrl = '', isValidHttpsUrl = null } = {}) {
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
} = {}, ports = {}) {
  const formatAmount = typeof ports.formatAmount === 'function' ? ports.formatAmount : (n) => String(n);
  const shortenAddress = typeof ports.shortenAddress === 'function' ? ports.shortenAddress : (a) => String(a || '');
  const statusKey = ports.statusKey || 'status';
  const amountKey = ports.amountKey || 'amount';
  const recipientKey = ports.recipientKey || 'recipient';
  const txHashKey = ports.txHashKey || 'txHash';
  const t = typeof ports.t === 'function' ? ports.t : (zh) => zh;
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

/**
 * 回执面板视图模型（唯一组装口径）：解析浏览器链接（只认 https）→ 生成行/标签。
 * ports: { t, formatAmount, shortenAddress, getExplorerTxUrl(chain, txHash), isValidHttpsUrl }
 */
export function composeSendReceiptViewModel(input = {}, ports = {}) {
  const {
    chain = '', symbol = '', amount = null, recipient = '', txHash = '', statusText = ''
  } = input || {};
  const rawUrl = typeof ports.getExplorerTxUrl === 'function' ? ports.getExplorerTxUrl(chain, txHash) : '';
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

/** 表单提交成功后的清空清单（跨币种/跨弹窗不残留金额与收款人）。 */
export function buildSendFormResetPlan() {
  return {
    clearAmount: true,
    clearRecipient: true,
    clearCrossQuoteCache: true,
    clearMaxSweep: true,
    stateFields: ['recipient', 'amount', 'quote']
  };
}
