import { ARBISCAN_TX, ARCSCAN_TX, BASESCAN_TX, ETHERSCAN_TX, NEAR_EXPLORER_TX, OPTIMISM_ETHERSCAN_TX, POLYGONSCAN_TX, PRLSCAN_TX, PURRSEC_TX, ROBINHOOD_BLOCKSCOUT_TX, SNOWTRACE_TX, SOLSCAN_TX } from '../../shared/endpoints.ts';
// Domain 层 · 代币详情区块浏览器 URL、本地活动记录与时间/动作显示格式化（零 DOM / 零 Infra）。

const EXPLORER_ADDRESS_BASES: Record<string, string> = Object.freeze({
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

const EXPLORER_TX_BASES: Record<string, string> = Object.freeze({
  near: NEAR_EXPLORER_TX,
  prl: PRLSCAN_TX,
  sol: SOLSCAN_TX,
  eth: ETHERSCAN_TX,
  base: BASESCAN_TX,
  arb: ARBISCAN_TX,
  op: OPTIMISM_ETHERSCAN_TX,
  pol: POLYGONSCAN_TX,
  avax: SNOWTRACE_TX,
  bsc: 'https://bscscan.io/tx/',
  arc: ARCSCAN_TX,
  hood: ROBINHOOD_BLOCKSCOUT_TX,
  hype: PURRSEC_TX,
  btc: 'https://mempool.space/tx/'
});

/** 本地活动记录条目（金额字段为 null 表示未取到，不兜底）。 */
export interface ActivityEntry {
  id: string;
  type: string;
  symbol: string;
  toSymbol: string;
  chain: string;
  amount: number | null;
  fee: number | null;
  netAmount: number | null;
  txHash: string;
  counterparty: string;
  title: string;
  timestamp: number | null;
  [key: string]: unknown;
}

/** 活动记录写入端口（落盘与通知框架由调用方注入）。 */
export interface ActivityRecordPorts {
  now?: () => number;
  saveWallets?: () => void;
  onRecorded?: (kind: string, entry: ActivityEntry) => void;
  [key: string]: unknown;
}

/** 携带本地活动记录的钱包（其它字段不参与本模块逻辑）。 */
export interface ActivityWalletLike {
  activityHistory?: ActivityEntry[];
  [key: string]: unknown;
}

/** 交易展示片段（标题/方向/色值/带符号金额）。 */
export interface TxDisplayParts {
  label: string;
  actionTitle: string;
  sign: string;
  amtColor: string;
  dirClass: string;
  dirGlyph: string;
  amtText: string;
  pairLabel: string;
}

export function defaultT(zh: string): string {
  return zh;
}

export function defaultFormatBal(val: unknown, dp = 6): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return '--';
  return Number(n.toFixed(dp)).toString();
}

export function defaultShortenAddr(addr: unknown, head = 6, tail = 4): string {
  const s = String(addr || '').trim();
  if (!s) return '';
  if (s.length <= head + tail + 3) return s;
  return `${s.slice(0, head)}...${s.slice(-tail)}`;
}

function finiteOrNull(val: unknown): number | null {
  return val !== undefined && val !== null && Number.isFinite(Number(val)) ? Number(val) : null;
}

/** 生成指定链地址的区块浏览器 URL；未知链或空地址返回空串。 */
export function getExplorerAddressUrl(chainKey: unknown, addr: unknown): string {
  const a = String(addr || '').trim();
  if (!a) return '';
  const base = EXPLORER_ADDRESS_BASES[String(chainKey || '').toLowerCase()];
  return base ? `${base}${encodeURIComponent(a)}` : '';
}

/** 生成指定链交易哈希的区块浏览器 URL；未知链或空哈希返回空串。 */
export function getExplorerTxUrl(chainKey: unknown, txHash: unknown): string {
  const h = String(txHash || '').trim();
  if (!h) return '';
  const base = EXPLORER_TX_BASES[String(chainKey || '').toLowerCase()];
  return base ? `${base}${encodeURIComponent(h)}` : '';
}

/** 记录本地钱包活动：去重同 hash 同类型、上限 100 条，并经端口落盘与通知框架。 */
export function recordWalletActivity(wallet: ActivityWalletLike | null | undefined, activity: Record<string, unknown> = {}, ports: ActivityRecordPorts = {}): ActivityEntry | null {
  if (!wallet || typeof wallet !== 'object') return null;
  if (!Array.isArray(wallet.activityHistory)) wallet.activityHistory = [];
  const nowMs = typeof ports.now === 'function' ? ports.now() : Date.now();
  const entry: ActivityEntry = {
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
export function formatActivityTime(tsSec: unknown): string {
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
export function formatFullActivityTime(tsSec: unknown): string {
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
export function formatRelativeActivityTime(tsSec: unknown, { t = defaultT, nowSec }: {
  t?: (zh: string, en?: string) => string;
  nowSec?: unknown;
} = {}): string {
  if (!tsSec || !Number.isFinite(Number(tsSec))) return '';
  const curSec = Number.isFinite(Number(nowSec)) ? Number(nowSec) : Math.floor(Date.now() / 1000);
  const diffSec = curSec - Number(tsSec);
  if (diffSec < 0 || diffSec >= 86400) return formatActivityTime(tsSec);
  if (diffSec < 60) return t('刚刚', 'Just now');
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}${t('分钟前', 'm ago')}`;
  return `${Math.floor(diffSec / 3600)}${t('小时前', 'h ago')}`;
}

/** 格式化交易确认状态徽章文案。 */
export function formatTxConfirmBadgeText(it: { status?: unknown; type?: unknown } | null | undefined, { t = defaultT }: {
  t?: (zh: string, en?: string) => string;
} = {}): string {
  if (!it) return '';
  const statusLow = String(it.status || '').toLowerCase();
  if (statusLow === 'pending' || statusLow === 'unconfirmed') return t('确认中', 'Pending');
  if (statusLow === 'failed' || it.type === 'failed') return t('失败', 'Failed');
  return t('已确认', 'Confirmed');
}

/** 计算单条活动在列表/详情中的标题、方向图标、色值与带符号金额文案。 */
export function resolveTxDisplayParts(it: unknown, fallbackSym = '', { t = defaultT, formatBal = defaultFormatBal }: {
  t?: (zh: string, en?: string) => string;
  formatBal?: (val: unknown, dp?: number) => string;
} = {}): TxDisplayParts {
  const item = (it || {}) as Record<string, unknown>;
  const symKey = String(fallbackSym || item.symbol || '').toUpperCase();
  const fromSymUpper = String(item.symbol || symKey).toUpperCase();
  const toSymUpper = String(item.toSymbol || '').toUpperCase();
  const type = (item.type as string) || 'tx';
  const isSwapIn = type === 'swap' && symKey && toSymUpper === symKey && fromSymUpper !== symKey;
  const isSwapOut = type === 'swap' && !isSwapIn;
  const sign = (type === 'send' || type === 'stake' || isSwapOut)
    ? '-'
    : ((type === 'receive' || type === 'mine' || type === 'unstake' || isSwapIn) ? '+' : '');
  const amtColor = sign === '+' ? 'var(--near-emerald)' : (sign === '-' ? '#f8fafc' : 'var(--text-secondary)');
  const dirClass = type === 'failed' ? 'failed' : (sign === '-' ? (type === 'swap' ? 'swap' : 'send') : (sign === '+' ? 'receive' : 'swap'));
  const dirGlyph = type === 'failed' ? '✕' : (type === 'swap' ? '⇄' : (sign === '-' ? '↑' : (sign === '+' ? '↓' : '⇄')));
  const labelMap: Record<string, string> = {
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
  const hasToAmt = typeof item.toAmount === 'number' && Number.isFinite(item.toAmount);
  const displayAmt: unknown = isSwapIn && hasToAmt ? item.toAmount : item.amount;
  const displaySym = isSwapIn && !hasToAmt ? fromSymUpper : (symKey || fromSymUpper);
  const amtText = (typeof displayAmt === 'number' && Number.isFinite(displayAmt) && displayAmt > 0)
    ? (isSwapIn && displaySym !== symKey && symKey
        ? `${formatBal(displayAmt, 6)} ${displaySym} ➔ ${symKey}`
        : `${sign}${formatBal(displayAmt, 6)} ${displaySym}`)
    : '--';
  return { label, actionTitle, sign, amtColor, dirClass, dirGlyph, amtText, pairLabel };
}
