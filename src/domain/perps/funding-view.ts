// Domain 层 · Perps 资金 sheet 视图模型（判定码 → 文案 → 面板视图）。
//
// 跨链充值 / Arbitrum 直充 / 提现三种流程的按钮态、错误文案、报价展示、手续费提示与
// 整张 sheet 的字段全部在这里产出；调用方只做「DOM 取值 + 推送视图 + toast」。
//
// 文案一律经注入的 `tr(zh, en)` 产出（本模块不做国际化、不读 localStorage）：
// - 生产：注入 `t()`，得到当前语言的字符串；
// - legacy 测试：注入 `(zh, en) => ({ zh, en })`，得到成对对象，面板按 `useLang()` 选语言。
// 依赖规则：只用 Domain 内纯函数；金额格式化 / 地址缩写 / 文案都由调用方注入。
//
// 类型口径：判定码来自 transfer.mjs 的真实返回（disabled/code/params/netReceive），
// 文案里的金额一律沿用注入的 formatBal 口径，本模块不做任何数值换算。

import { resolvePerpFundingSheetView as resolvePerpFundingSheetViewRaw } from './funding.ts';
import {
  computePerpDepositFeeWarning as computePerpDepositFeeWarningRaw,
  evaluatePerpArbDeposit as evaluatePerpArbDepositRaw,
  evaluatePerpOneClickDeposit as evaluatePerpOneClickDepositRaw,
  evaluatePerpWithdraw as evaluatePerpWithdrawRaw
} from './transfer.ts';

/** 中英双语翻译端口。 */
export type PerpTranslate = (zh: string, en: string) => string;

/** 金额格式化端口（旧层 formatBal 兼容签名）。 */
export type PerpFormatBal = (value: unknown, digits?: number) => string;

/** 1Click 入金资产条目（只列本模块消费的字段，其余原样透传）。 */
export interface PerpFundingEntry {
  symbol?: string;
  balance?: number | string | null;
  [field: string]: unknown;
}

/** 1Click 报价（端口返回，字段原样透传）。 */
export interface PerpFundingQuote {
  ok?: boolean;
  amountOutFormatted?: string;
  amountInUsd?: number | string | null;
  amountOutUsd?: number | string | null;
  [field: string]: unknown;
}

/** 判定参数（transfer.mjs 返回的 params）。 */
export interface PerpFundingGateParams {
  symbol?: string;
  available?: number | string | null;
  quoteError?: string;
  amountOutFormatted?: string;
  minUsdc?: number | string | null;
  minWithdraw?: number | string | null;
  minEth?: number | string | null;
  fee?: number | string | null;
  [field: string]: unknown;
}

/** 资金判定结果（transfer.mjs#evaluate* 的真实返回）。 */
export interface PerpFundingGateResult {
  disabled?: boolean;
  code: string;
  params?: PerpFundingGateParams;
  netReceive?: number | null;
}

/** 小额充值手续费告警（transfer.mjs#computePerpDepositFeeWarning 的真实返回）。 */
export interface PerpDepositFeeWarning {
  warn: boolean;
  lossPct: number | null;
  outNum?: number | null;
}

/** 资金 sheet 显隐模型（funding.mjs#resolvePerpFundingSheetView 的 hidden）。 */
export interface PerpFundingSheetHidden {
  modeDeposit: boolean;
  modeWithdraw: boolean;
  oneclickPanel: boolean;
  arbitrumPanel: boolean;
  oneclickEmpty: boolean;
  oneclickForm: boolean;
  spotBanner: boolean;
}

/** 资金 sheet 视图（mode + tab + 7 个 hidden 判定）。 */
export interface PerpFundingSheetFrame {
  mode: string;
  tab: string;
  hidden: PerpFundingSheetHidden;
}

/** 充值 / 提现面板按钮态。 */
export interface PerpFundingButtonView {
  disabled: boolean;
  code: string;
  text: string;
  error: string | null;
  netReceive: number | null;
}

/** 1Click 充值面板（额外带报价与手续费提示）。 */
export interface PerpOneClickFundingView extends PerpFundingButtonView {
  quoteOutText: string;
  quoteOutClassName: string;
  feeWarnText: string | null;
}

/** Arbitrum 直充面板。 */
export type PerpArbFundingView = PerpFundingButtonView;

/** 提现面板（netText 为展示文案）。 */
export interface PerpWithdrawFundingView extends PerpFundingButtonView {
  netText: string;
}

/** 整张资金 sheet 的展示字段。 */
export interface PerpFundingSheetView {
  tab: string;
  hidden: PerpFundingSheetHidden;
  shortAddr: string;
  arbUsdcText: string;
  wdAvailText: string;
  wdSpotText: string;
  originAvailText?: string;
}

/** Arbitrum 余额读取端口（state 侧 ERC20 余额）。 */
export interface PerpArbBalanceStatePort {
  getWalletErc20Balance: (wallet: unknown, chainKey: string, contract: string) => unknown;
}

/** Arbitrum 余额读取端口（链适配器侧原生 Gas 余额）。 */
export interface PerpContractsBalancePort {
  resolveWalletChainBalance: (wallet: unknown, chainKey: string) => unknown;
}

/** 链适配器常量（最低额 / 提现费 / USDC 合约）。 */
export interface PerpHlFundingConstants {
  HL_ARB_BRIDGE_MIN_USDC?: number | string;
  HL_ARB_MIN_ETH_GAS?: number | string;
  HL_ARB_USDC_ADDRESS?: string;
  HL_WITHDRAW_MIN_USDC?: number | string;
  HL_WITHDRAW_FEE_USDC?: number | string;
  [field: string]: unknown;
}

/** 资金账号切片（现货可用 / 可提现）。 */
export interface PerpFundingAccount {
  spotUsdc?: number | string | null;
  withdrawable?: number | string | null;
  [field: string]: unknown;
}

const resolvePerpFundingSheetView = resolvePerpFundingSheetViewRaw as unknown as (args: {
  mode?: string;
  tab?: string;
  entriesCount?: number;
  spotUsd?: number;
}) => PerpFundingSheetFrame;

const computePerpDepositFeeWarning = computePerpDepositFeeWarningRaw as unknown as (args: {
  quote?: PerpFundingQuote | null;
  amount?: number | string;
  entrySymbol?: string | null;
}) => PerpDepositFeeWarning;

const evaluatePerpOneClickDeposit = evaluatePerpOneClickDepositRaw as unknown as (args: {
  entry?: PerpFundingEntry | null;
  amount?: number | string;
  quote?: PerpFundingQuote | null;
  quoteError?: string;
  quoting?: boolean;
}) => PerpFundingGateResult;

const evaluatePerpArbDeposit = evaluatePerpArbDepositRaw as unknown as (args: {
  amount?: number | string;
  arbUsdc?: number | string | null;
  arbEth?: number | string | null;
  minUsdc?: number | string | null;
  minEth?: number | string | null;
}) => PerpFundingGateResult;

const evaluatePerpWithdraw = evaluatePerpWithdrawRaw as unknown as (args: {
  amount?: number | string;
  withdrawable?: number | string | null;
  minWithdraw?: number | string | null;
  fee?: number | string | null;
}) => PerpFundingGateResult;

/** 缺省文案端口：只回中文，绝不返回空串冒充「可用」。 */
const pickTr = (fn: PerpTranslate | null | undefined): PerpTranslate =>
  (typeof fn === 'function' ? fn : (zh) => String(zh === undefined ? '' : zh));

/** 缺省金额格式化：与旧层 `formatBal(v, dp)` 同口径（数值 → 定点字符串）。 */
const pickFormatBal = (fn: PerpFormatBal | null | undefined): PerpFormatBal =>
  typeof fn === 'function' ? fn : (value, digits) => (Number.isFinite(Number(value)) ? Number(value).toFixed(Number(digits) || 0) : '--');

const num = (v: unknown): number => Number(v) || 0;

/** 小额跨链充值手续费占比提示（费用占比 > 3% 或到账 < 5 USDC）。 */
export function resolvePerpDepositFeeWarn({
  quote = null,
  amount = 0,
  entrySymbol = '',
  tr
}: {
  quote?: PerpFundingQuote | null;
  amount?: number | string;
  entrySymbol?: string | null;
  tr?: PerpTranslate;
} = {}): string | null {
  const T = pickTr(tr);
  const info = computePerpDepositFeeWarning({ quote, amount, entrySymbol });
  if (!info || !info.warn) return null;
  const lossPct = info.lossPct;
  const pct = lossPct !== null && Number.isFinite(lossPct) && lossPct > 0 ? ` (~${lossPct.toFixed(1)}%)` : '';
  return T(
    `小额跨链充值固定网络/跨链费用占比较高${pct}，建议单笔 >= $10–$20 或使用 Arbitrum 直接充值。`,
    `Small cross-chain deposits incur a fixed network/bridge fee${pct}. Consider >= $10–$20 or Arbitrum direct deposit.`
  );
}

/**
 * 一键跨链充值：按钮文案/禁用 + 错误 + 预计到账 + 手续费提示。
 * disabled 永远取 `evaluatePerpOneClickDeposit` 的结果，文案只负责翻译错误码。
 */
export function describePerpOneClickState({
  entry = null,
  amount = 0,
  quote = null,
  quoteError = '',
  quoting = false,
  tr,
  formatBal
}: {
  entry?: PerpFundingEntry | null;
  amount?: number | string;
  quote?: PerpFundingQuote | null;
  quoteError?: string;
  quoting?: boolean;
  tr?: PerpTranslate;
  formatBal?: PerpFormatBal;
} = {}): PerpOneClickFundingView {
  const T = pickTr(tr);
  const fmt = pickFormatBal(formatBal);
  const res = evaluatePerpOneClickDeposit({ entry, amount, quote, quoteError, quoting });
  const p = res.params || {};
  const symbol = p.symbol || (entry && entry.symbol) || '';
  const text =
    res.code === 'no_asset' ? T('暂无可用跨链资产', 'No eligible asset')
      : res.code === 'amount_required' ? T('请输入充值数量', 'Enter amount')
        : res.code === 'balance_insufficient' ? T(`${symbol} 余额不足`, `Insufficient ${symbol}`)
          : res.code === 'quoting' ? T('正在获取跨链报价...', 'Fetching route...')
            : res.code === 'quote_error' ? T('当前路由暂不可用', 'Route unavailable')
              : res.code === 'quote_pending' ? T('等待跨链报价', 'Waiting for quote')
                : res.code === 'ready' ? T('确认跨链充值', 'Confirm Cross-Chain Deposit') : T('充值暂不可用', 'Deposit unavailable');
  const error =
    res.code === 'balance_insufficient' ? T(`${symbol} 余额不足 (可用: ${fmt(p.available, 4)})`, `Insufficient ${symbol} (avail: ${fmt(p.available, 4)})`)
      : res.code === 'quote_error' && quoteError ? T(String(quoteError), String(quoteError)) : null;
  const quoted = !quoting && quote && quote.ok && quote.amountOutFormatted ? quote : null;
  return {
    disabled: Boolean(res.disabled),
    code: res.code,
    text,
    error,
    netReceive: null,
    quoteOutText: quoting ? T('询价中...', 'Quoting...') : (quoted ? `${quoted.amountOutFormatted} USDC` : '--'),
    quoteOutClassName: quoted ? 'meta-val text-emerald' : 'meta-val',
    feeWarnText: quoting ? null : resolvePerpDepositFeeWarn({ quote, amount, entrySymbol: entry && entry.symbol, tr: T })
  };
}

/** Arbitrum 直充：先 USDC 余额、再数量、最后 ETH Gas（顺序与 Domain 判定一致）。 */
export function describePerpArbDepositState({
  amount = 0,
  arbUsdc = 0,
  arbEth = 0,
  minUsdc,
  minEth,
  hl = null,
  tr
}: {
  amount?: number | string;
  arbUsdc?: number | string | null;
  arbEth?: number | string | null;
  minUsdc?: number | string;
  minEth?: number | string;
  hl?: PerpHlFundingConstants | null;
  tr?: PerpTranslate;
} = {}): PerpArbFundingView {
  const T = pickTr(tr);
  // 最低额/ETH 门槛默认取链适配器常量（调用方可覆盖），Domain 不猜链也不读全局。
  const minU = Number(minUsdc !== undefined ? minUsdc : (hl && hl.HL_ARB_BRIDGE_MIN_USDC !== undefined ? hl.HL_ARB_BRIDGE_MIN_USDC : 5));
  const minE = Number(minEth !== undefined ? minEth : (hl && hl.HL_ARB_MIN_ETH_GAS !== undefined ? hl.HL_ARB_MIN_ETH_GAS : 0.0002));
  const res = evaluatePerpArbDeposit({ amount, arbUsdc, arbEth, minUsdc: minU, minEth: minE });
  const p = res.params || {};
  const usdc = Number(p.available !== undefined ? p.available : arbUsdc) || 0;
  const eth = num(arbEth);
  const text =
    res.code === 'usdc_insufficient' || res.code === 'amount_exceeds' ? T('Arbitrum USDC 不足', 'Insufficient Arbitrum USDC')
      : res.code === 'amount_required' ? T(`请输入充值数量 (>= ${minU} USDC)`, `Enter amount (>= ${minU} USDC)`)
        : res.code === 'below_min' ? T(`最低充值 ${minU} USDC`, `Min ${minU} USDC`)
          : res.code === 'eth_insufficient' ? T('Arbitrum ETH 手续费不足', 'Insufficient ETH for Fee')
            : res.code === 'ready' ? T('确认 Arbitrum 充值', 'Confirm Arbitrum Deposit') : T('充值暂不可用', 'Deposit unavailable');
  const error =
    res.code === 'usdc_insufficient' ? T(`Arbitrum USDC 余额不足 (可用 ${usdc.toFixed(2)}，最低需 ${minU} USDC)`, `Insufficient Arbitrum USDC (${usdc.toFixed(2)} avail, need >= ${minU})`)
      : res.code === 'below_min' ? T(`最低充值 ${minU} USDC（低于 ${minU} 将无法上账）`, `Minimum deposit is ${minU} USDC`)
        : res.code === 'amount_exceeds' ? T(`Arbitrum USDC 余额不足 (当前可用: ${usdc.toFixed(2)} USDC)`, `Insufficient Arbitrum USDC (avail: ${usdc.toFixed(2)})`)
          : res.code === 'eth_insufficient' ? T(`Arbitrum 网络需使用 ETH 支付手续费 (需 >= ${minE} ETH，当前 ${eth.toFixed(5)} ETH)`, `Arbitrum requires ETH for network fees (need >= ${minE} ETH, avail ${eth.toFixed(5)} ETH)`) : null;
  return { disabled: Boolean(res.disabled), code: res.code, text, error, netReceive: null };
}

/** 提现：按钮态 + 错误 + 净到账（netReceive 只在数量合法时非 null）。 */
export function describePerpWithdrawState({
  amount = 0,
  withdrawable = null,
  minWithdraw,
  fee,
  hl = null,
  tr
}: {
  amount?: number | string;
  withdrawable?: number | string | null;
  minWithdraw?: number | string;
  fee?: number | string;
  hl?: PerpHlFundingConstants | null;
  tr?: PerpTranslate;
} = {}): PerpWithdrawFundingView {
  const T = pickTr(tr);
  const minW = Number(minWithdraw !== undefined ? minWithdraw : (hl && hl.HL_WITHDRAW_MIN_USDC !== undefined ? hl.HL_WITHDRAW_MIN_USDC : 2));
  const feeUsdc = Number(fee !== undefined ? fee : (hl && hl.HL_WITHDRAW_FEE_USDC !== undefined ? hl.HL_WITHDRAW_FEE_USDC : 1));
  const res = evaluatePerpWithdraw({ amount, withdrawable, minWithdraw: minW, fee: feeUsdc });
  const p = res.params || {};
  const avail = Number(p.available !== undefined ? p.available : withdrawable) || 0;
  const text =
    res.code === 'available_below_min' ? T('可提现余额不足', 'Insufficient Balance')
      : res.code === 'amount_required' ? T('请输入提现数量', 'Enter withdraw amount')
        : res.code === 'below_min' ? T(`最低提现 ${minW} USDC`, `Min ${minW} USDC`)
          : res.code === 'amount_exceeds' ? T('超出可提现余额', 'Exceeds Withdrawable')
            : res.code === 'ready' ? T('安全验证并提现', 'Verify & Withdraw') : T('提现暂不可用', 'Withdraw unavailable');
  const error =
    res.code === 'available_below_min' ? T(`可提现余额不足 (当前 $${avail.toFixed(2)}，最低提现 ${minW} USDC)`, `Insufficient withdrawable ($${avail.toFixed(2)} avail, min ${minW} USDC)`)
      : res.code === 'below_min' ? T(`最低提现 ${minW} USDC（含 ${feeUsdc} USDC 协议手续费）`, `Minimum withdrawal is ${minW} USDC (incl. ${feeUsdc} USDC fee)`)
        : res.code === 'amount_exceeds' ? T(`超出可提现余额 (可用: ${avail.toFixed(2)} USDC)`, `Exceeds withdrawable (${avail.toFixed(2)} USDC)`) : null;
  const netReceive = res.netReceive === undefined ? null : res.netReceive;
  return {
    disabled: Boolean(res.disabled),
    code: res.code,
    text,
    error,
    netReceive,
    netText: netReceive !== null && Number.isFinite(Number(netReceive)) ? `${Number(netReceive).toFixed(2)} USDC` : '--'
  };
}

/**
 * Arbitrum 直充所需的 USDC / ETH 余额：只读注入的 state 访问器与链适配器，不读 DOM。
 * 任一端口缺失或未查询到余额时回落 0（面板会把 0 显示成「不足」而不是伪造可用额度）。
 */
export function resolvePerpArbBalances({
  st = null,
  wallet = null,
  hl = null,
  contracts = null
}: {
  st?: PerpArbBalanceStatePort | null;
  wallet?: unknown;
  hl?: PerpHlFundingConstants | null;
  contracts?: PerpContractsBalancePort | null;
} = {}): { arbUsdc: number; arbEth: number } {
  const readErc20 = st && typeof st.getWalletErc20Balance === 'function' && wallet && hl && hl.HL_ARB_USDC_ADDRESS
    ? st.getWalletErc20Balance(wallet, 'arb', hl.HL_ARB_USDC_ADDRESS)
    : null;
  const arbEth = wallet && contracts && typeof contracts.resolveWalletChainBalance === 'function'
    ? contracts.resolveWalletChainBalance(wallet, 'arb')
    : null;
  return {
    arbUsdc: Number.isFinite(Number(readErc20)) ? Number(readErc20) : 0,
    arbEth: Number.isFinite(Number(arbEth)) ? Number(arbEth) : 0
  };
}

/**
 * 整张 sheet 的字段模型：标题/地址/三条余额 + 7 个 hidden + tab + 资产下拉选中项。
 * 显隐判定全部来自 `resolvePerpFundingSheetView`，本函数只补充展示字段。
 */
export function buildPerpFundingSheetView({
  mode = 'deposit',
  tab = 'oneclick',
  hidden = null,
  entries = [],
  entry = null,
  hlAddr = '',
  arbUsdcRaw = null,
  account = null,
  shortenAddr,
  formatBal
}: {
  mode?: string;
  tab?: string;
  hidden?: PerpFundingSheetHidden | null;
  entries?: PerpFundingEntry[];
  entry?: PerpFundingEntry | null;
  hlAddr?: string;
  arbUsdcRaw?: number | string | null;
  account?: PerpFundingAccount | null;
  shortenAddr?: (addr: string, head?: number, tail?: number) => string;
  formatBal?: PerpFormatBal;
} = {}): PerpFundingSheetView {
  const fmt = pickFormatBal(formatBal);
  const list = Array.isArray(entries) ? entries : [];
  const acct = account || null;
  const spotUsd = acct ? num(acct.spotUsdc) : 0;
  const wdAvail = acct ? num(acct.withdrawable) : 0;
  // hidden 由调用方用同一个 resolvePerpFundingSheetView 先算好时直接复用（只算一次）。
  const view: PerpFundingSheetFrame = hidden && typeof hidden === 'object'
    ? { mode, tab, hidden }
    : resolvePerpFundingSheetView({ mode, tab, entriesCount: list.length, spotUsd });
  const arbKnown = arbUsdcRaw !== null && arbUsdcRaw !== undefined && Number.isFinite(Number(arbUsdcRaw));
  const chosen = entry || list[0] || null;
  const shortOf = typeof shortenAddr === 'function' ? shortenAddr : () => '--';
  // 可用余额按资产精度显示（上限 6 位，去掉无意义尾零）：固定 4 位会把 2.287094 四舍五入成 2.2871，
  // 让人误以为「全部」还留了零头。Max 填的是精确余额，显示必须能对上。
  const availTextOf = (token: PerpFundingEntry | null): string => {
    if (!token) return '--';
    const dec = Math.max(0, Math.min(6, Math.floor(Number(token.decimals) || 6)));
    const raw = String(fmt(token.balance, dec));
    const trimmed = raw.includes('.') ? raw.replace(/0+$/, '').replace(/\.$/, '') : raw;
    return trimmed || '0';
  };
  return {
    tab: view.tab,
    hidden: view.hidden,
    shortAddr: hlAddr ? shortOf(hlAddr, 8, 6) : '--',
    arbUsdcText: arbKnown ? `${Number(arbUsdcRaw).toFixed(2)} USDC` : '--',
    wdAvailText: acct ? `${wdAvail.toFixed(2)} USDC` : '--',
    wdSpotText: `${spotUsd.toFixed(2)} USDC`,
    originAvailText: chosen ? `${availTextOf(chosen)} ${chosen.symbol}` : undefined
  };
}
