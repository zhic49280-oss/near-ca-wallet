// Domain 层 · 代币详情区块浏览器 URL、本地活动记录与时间/动作显示格式化（零 DOM / 零 Infra）。

const EXPLORER_ADDRESS_BASES = Object.freeze({
  near: 'https://nearblocks.io/address/',
  prl: 'https://prlscan.com/address/',
  sol: 'https://solscan.io/account/',
  eth: 'https://etherscan.io/address/',
  base: 'https://basescan.org/address/',
  arb: 'https://arbiscan.io/address/',
  op: 'https://optimistic.etherscan.io/address/',
  pol: 'https://polygonscan.com/address/',
  avax: 'https://snowtrace.io/address/',
  bsc: 'https://bscscan.com/address/',
  arc: 'https://explorer.arc.io/address/',
  hood: 'https://robinhoodchain.blockscout.com/address/',
  hype: 'https://purrsec.com/address/',
  btc: 'https://mempool.space/address/'
});

const EXPLORER_TX_BASES = Object.freeze({
  near: 'https://nearblocks.io/txns/',
  prl: 'https://prlscan.com/tx/',
  sol: 'https://solscan.io/tx/',
  eth: 'https://etherscan.io/tx/',
  base: 'https://basescan.org/tx/',
  arb: 'https://arbiscan.io/tx/',
  op: 'https://optimistic.etherscan.io/tx/',
  pol: 'https://polygonscan.com/tx/',
  avax: 'https://snowtrace.io/tx/',
  bsc: 'https://bscscan.io/tx/',
  arc: 'https://explorer.arc.io/tx/',
  hood: 'https://robinhoodchain.blockscout.com/tx/',
  hype: 'https://purrsec.com/tx/',
  btc: 'https://mempool.space/tx/'
});

export function defaultT(zh) {
  return zh;
}

export function defaultFormatBal(val, dp = 6) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

export function defaultShortenAddr(addr, head = 6, tail = 4) {
  const s = String(addr || '').trim();
  if (!s) return '';
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

function finiteOrNull(val) {
  return val !== undefined && val !== null && Number.isFinite(Number(val)) ? Number(val) : null;
}

/** 生成指定链地址的区块浏览器 URL；未知链或空地址返回空串。 */
export function getExplorerAddressUrl(chainKey, addr) {
  const a = String(addr || '').trim();
  if (!a) return '';
  const base = EXPLORER_ADDRESS_BASES[String(chainKey || '').toLowerCase()];
  return base ? `${base}${encodeURIComponent(a)}` : '';
}

/** 生成指定链交易哈希的区块浏览器 URL；未知链或空哈希返回空串。 */
export function getExplorerTxUrl(chainKey, txHash) {
  const h = String(txHash || '').trim();
  if (!h) return '';
  const base = EXPLORER_TX_BASES[String(chainKey || '').toLowerCase()];
  return base ? `${base}${encodeURIComponent(h)}` : '';
}

/** 记录本地钱包活动：去重同 hash 同类型、上限 100 条，并经端口落盘与通知框架。 */
export function recordWalletActivity(wallet, activity = {}, ports = {}) {
  if (!wallet || typeof wallet !== 'object') return null;
  if (!Array.isArray(wallet.activityHistory)) wallet.activityHistory = [];
  const nowMs = typeof ports.now === 'function' ? ports.now() : Date.now();
  const entry = {
    id: `act_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    type: String(activity.type || 'tx').toLowerCase(),
    symbol: String(activity.symbol || '').toUpperCase(),
    toSymbol: activity.toSymbol ? String(activity.toSymbol).toUpperCase() : '',
    chain: String(activity.chain || '').toLowerCase(),
    amount: finiteOrNull(activity.amount),
    fee: finiteOrNull(activity.fee),
    netAmount: finiteOrNull(activity.netAmount),
    txHash: String(activity.txHash || '').trim(),
    counterparty: activity.counterparty ? String(activity.counterparty).trim() : '',
    title: String(activity.title || '').trim(),
    timestamp: Number.isFinite(Number(activity.timestamp)) ? Number(activity.timestamp) : Math.floor(nowMs / 1000)
  };
  if (entry.txHash) {
    wallet.activityHistory = wallet.activityHistory.filter(
      (x) => !(x && x.txHash === entry.txHash && x.type === entry.type)
    );
  }
  wallet.activityHistory.unshift(entry);
  if (wallet.activityHistory.length > 100) wallet.activityHistory = wallet.activityHistory.slice(0, 100);
  if (typeof ports.saveWallets === 'function') ports.saveWallets();
  if (typeof ports.onRecorded === 'function') ports.onRecorded('swap', entry);
  return entry;
}

/** 格式化短时间（MM/DD HH:mm）。 */
export function formatActivityTime(tsSec) {
  if (!tsSec || !Number.isFinite(Number(tsSec))) return '';
  try {
    const d = new Date(Number(tsSec) * 1000);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    return '';
  }
}

/** 格式化完整时间（YYYY/MM/DD HH:mm:ss）。 */
export function formatFullActivityTime(tsSec) {
  if (!tsSec || !Number.isFinite(Number(tsSec))) return '--';
  try {
    const d = new Date(Number(tsSec) * 1000);
    if (Number.isNaN(d.getTime())) return '--';
    return d.toLocaleString([], {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
  } catch (_) {
    return '--';
  }
}

/** 格式化相对时间（刚刚 / X分钟前 / X小时前，超 24 小时回落短时间）。 */
export function formatRelativeActivityTime(tsSec, { t = defaultT, nowSec } = {}) {
  if (!tsSec || !Number.isFinite(Number(tsSec))) return '';
  const curSec = Number.isFinite(Number(nowSec)) ? Number(nowSec) : Math.floor(Date.now() / 1000);
  const diffSec = curSec - Number(tsSec);
  if (diffSec < 0 || diffSec >= 86400) return formatActivityTime(tsSec);
  if (diffSec < 60) return t('刚刚', 'Just now');
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}${t('分钟前', 'm ago')}`;
  return `${Math.floor(diffSec / 3600)}${t('小时前', 'h ago')}`;
}

/** 格式化交易确认状态徽章文案。 */
export function formatTxConfirmBadgeText(it, { t = defaultT } = {}) {
  if (!it) return '';
  const statusLow = String(it.status || '').toLowerCase();
  if (statusLow === 'pending' || statusLow === 'unconfirmed') return t('确认中', 'Pending');
  if (statusLow === 'failed' || it.type === 'failed') return t('失败', 'Failed');
  return t('已确认', 'Confirmed');
}

/** 计算单条活动在列表/详情中的标题、方向图标、色值与带符号金额文案。 */
export function resolveTxDisplayParts(it, fallbackSym = '', { t = defaultT, formatBal = defaultFormatBal } = {}) {
  const symKey = String(fallbackSym || (it && it.symbol) || '').toUpperCase();
  const fromSymUpper = String((it && it.symbol) || symKey).toUpperCase();
  const toSymUpper = String((it && it.toSymbol) || '').toUpperCase();
  const type = (it && it.type) || 'tx';
  const isSwapIn = type === 'swap' && symKey && toSymUpper === symKey && fromSymUpper !== symKey;
  const isSwapOut = type === 'swap' && !isSwapIn;
  const sign = (type === 'send' || type === 'stake' || isSwapOut)
    ? '-'
    : ((type === 'receive' || type === 'mine' || type === 'unstake' || isSwapIn) ? '+' : '');
  const amtColor = sign === '+' ? 'var(--near-emerald)' : (sign === '-' ? '#f8fafc' : 'var(--text-secondary)');
  const dirClass = type === 'failed' ? 'failed' : (sign === '-' ? (type === 'swap' ? 'swap' : 'send') : (sign === '+' ? 'receive' : 'swap'));
  const dirGlyph = type === 'failed' ? '✕' : (type === 'swap' ? '⇄' : (sign === '-' ? '↑' : (sign === '+' ? '↓' : '⇄')));
  const labelMap = {
    receive: t('接收', 'Receive'),
    send: t('发送', 'Send'),
    swap: t('闪兑', 'Swap'),
    stake: t('质押', 'Stake'),
    unstake: t('解质押', 'Unstake'),
    mine: t('挖矿收款', 'Mining Payout'),
    tx: t('合约交互', 'Contract Interaction'),
    failed: t('交易失败', 'Failed')
  };
  const label = labelMap[type] || labelMap.tx;
  const pairLabel = type === 'swap' && toSymUpper ? `${fromSymUpper} ➔ ${toSymUpper}` : '';
  const actionTitle = pairLabel ? `${label} ${pairLabel}` : (symKey ? `${label} ${symKey}` : label);
  const hasToAmt = typeof (it && it.toAmount) === 'number' && Number.isFinite(it.toAmount);
  const displayAmt = isSwapIn && hasToAmt ? it.toAmount : (it ? it.amount : null);
  const displaySym = isSwapIn && !hasToAmt ? fromSymUpper : (symKey || fromSymUpper);
  const amtText = (typeof displayAmt === 'number' && Number.isFinite(displayAmt) && displayAmt > 0)
    ? (isSwapIn && displaySym !== symKey && symKey
        ? `${formatBal(displayAmt, 6)} ${displaySym} ➔ ${symKey}`
        : `${sign}${formatBal(displayAmt, 6)} ${displaySym}`)
    : '--';
  return { label, actionTitle, sign, amtColor, dirClass, dirGlyph, amtText, pairLabel };
}
