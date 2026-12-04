// Domain 层 · Perps 跨链资金通道（1Click 报价 / 到账轮询 / Max 取值）。
//
// 报价与轮询的所有「状态机」都在这里，网络与定时器由调用方注入：
// - `quoteDeposit`：Hyperliquid 1Click 报价端口（`hl.quoteOneClickDepositToHlSpot`）；
// - `fetchStatus`：跨链订单状态端口（`intents.fetchSwapOrderStatus`）；
// - `setTimer` / `clearTimer`：定时器端口（旧层注入 setTimeout/clearTimeout，测试注入手动推进）；
// - `isPaused` / `getWalletKey` / 状态回写回调：暂停、切换钱包失效、state 写入。
//
// 本模块不发网络请求、不读写 DOM、不读全局定时器，也不做国际化（`tr` 注入）。
// 依赖规则：只用 Domain 内纯函数与 domain/amounts 的金额工具。
//
// 类型口径：报价/轮询的返回形状就是调用方实际消费的形状；金额一律走 amounts 的精确路径，
// 类型只做编译期收窄，不改任何数值换算。

import { computeExactMaxSpendable, formatMaxDecimalString } from '../amounts/index.ts';
import type { AmountsContractsPort } from '../amounts/index.ts';
import {
  classifyPerpDepositStatus as classifyPerpDepositStatusRaw,
  parsePerpAmountInput as parsePerpAmountInputRaw
} from './funding.ts';

const classifyPerpDepositStatus = classifyPerpDepositStatusRaw as unknown as (status: unknown) => PerpDepositClass;
const parsePerpAmountInput = parsePerpAmountInputRaw as unknown as (raw: unknown) => PerpAmountInputParsed;

/** 中英双语翻译端口。 */
export type PerpTranslate = (zh: string, en: string) => string;

/** 错误文案格式化端口（旧层 toUserFriendlyError 兼容签名）。 */
export type PerpFormatError = (err: unknown, zh: string, en: string) => string;

/** 金额输入解析结果（funding.mjs#parsePerpAmountInput 的真实返回）。 */
export interface PerpAmountInputParsed {
  text: string;
  amount: number;
  exact: string | number;
}

/** 到账状态分类（funding.mjs#classifyPerpDepositStatus 的真实返回）。 */
export interface PerpDepositClass {
  kind: string;
  terminal: boolean;
  refreshBalances: boolean;
  notify: boolean;
}

/** 1Click 入金资产条目（旧层 entries 的真实形状，其余字段原样透传）。 */
export interface PerpOneClickEntry {
  key?: string;
  balance?: number | string | null;
  blockchain?: string;
  decimals?: number | string;
  [field: string]: unknown;
}

/** 原生币实时 Gas 查询结果（旧层 liveGas 的真实形状）。 */
export interface PerpLiveGas {
  gasReserve?: number | string | null;
  liveBalanceBaseUnits?: string | number | bigint | null;
  exactFeeBaseUnits?: string | number | bigint | null;
  [field: string]: unknown;
}

/** 1Click 报价结果（端口返回，字段原样透传）。 */
export interface PerpOneClickQuote {
  ok?: boolean;
  error?: unknown;
  [field: string]: unknown;
}

/** Max 取值计划：text 为空串表示「没有可用余额」，绝不填 0 冒充。 */
export interface TransferPlan {
  text: string;
  gasReserve: number;
}

/** 报价跳过的稳定原因码。 */
export interface PerpQuoteSkippedResult {
  status: 'skipped';
  reason: string;
}

/** 报价成功。 */
export interface PerpQuoteQuotedResult {
  status: 'quoted';
  quote: PerpOneClickQuote;
}

/** 报价失败（code + 已本地化的错误文案）。 */
export interface PerpQuoteFailedResult {
  status: 'failed';
  code: string;
  error: string;
}

/** 一次 1Click 报价的结果联合。 */
export type PerpQuoteResult = PerpQuoteSkippedResult | PerpQuoteQuotedResult | PerpQuoteFailedResult;

/** 报价失败的稳定码：调用方据此区分「端口缺失 / 空数量 / 真失败」。 */
export const PERP_QUOTE_SKIPPED = Object.freeze({ NO_PORT: 'no-port', NO_CONTEXT: 'no-context', EMPTY_AMOUNT: 'empty-amount' });
export const PERP_QUOTE_FAILED = 'perp_funding_quote_failed';

const pickTr = (fn: PerpTranslate | null | undefined): PerpTranslate =>
  (typeof fn === 'function' ? fn : (zh) => String(zh === undefined ? '' : zh));

/** 带 unref 的定时器句柄（Node Timeout）；浏览器 number 句柄同样兼容。 */
type UnrefableTimer = { unref?: () => void };

/** 定时器句柄能 unref 则 unref（等价旧实现 `timer && typeof timer.unref === 'function'`）。 */
function unrefTimer(handle: unknown): void {
  const timer = handle as UnrefableTimer | null | undefined;
  if (handle && timer && typeof timer.unref === 'function') timer.unref();
}

/** 1Click 常见的上游拒绝原因 → 可读文案（只翻译已知原因；未知原文仍走通用兜底，不向用户抛技术细节）。 */
function describePerpQuoteUpstream(raw: string, T: PerpTranslate): string {
  const msg = String(raw || '').trim();
  if (!msg) return '';
  if (/Quoting for this pair is not available|pair is not supported|No route/i.test(msg)) {
    return T('该币对暂无跨链路由（1Click 暂不支持），请换 USDC / SOL 等主流资产', 'No cross-chain route for this pair right now; try USDC / SOL instead');
  }
  if (/No liquidity available/i.test(msg)) {
    return T('暂无跨链流动性，当前无人接单，请稍后重试', 'No liquidity available right now; please retry later');
  }
  if (/Amount is too low for bridge/i.test(msg)) {
    const min = msg.match(/(\d+)/);
    const human = min ? String(Number(min[1])) : '';
    return T(`充值金额低于跨链最低额${human ? `（至少 ${human} 最小单位）` : ''}`, `Deposit amount is below the cross-chain minimum${human ? ` (at least ${human} base units)` : ''}`);
  }
  if (/recipient is not valid|refundTo is not valid/i.test(msg)) {
    return T('收款/退款地址不被该链支持，请换其他资产或链', 'Recipient/refund address is not supported on this route');
  }
  return '';
}

/**
 * 一次 1Click 报价（dry 模式不落单）。
 * 返回 `{ status: 'quoted' | 'failed' | 'skipped', ... }`，永不向调用方抛错：
 * 端口抛错与 `{ ok: false }` 都归一成可展示文案，旧层只写 state + 推视图。
 */
export async function runPerpOneClickQuote({ quoteDeposit, wallet = null, entry = null, amount = 0, dry = true, tr, formatError }: {
  quoteDeposit?: ((args: { wallet: unknown; originToken: PerpOneClickEntry; amount: number; dry: boolean }) => Promise<PerpOneClickQuote | null | undefined>) | null;
  wallet?: unknown;
  entry?: PerpOneClickEntry | null;
  amount?: number | string;
  dry?: boolean;
  tr?: PerpTranslate;
  formatError?: PerpFormatError | null;
} = {}): Promise<PerpQuoteResult> {
  const T = pickTr(tr);
  if (typeof quoteDeposit !== 'function' || !entry) return { status: 'skipped', reason: entry ? PERP_QUOTE_SKIPPED.NO_PORT : PERP_QUOTE_SKIPPED.NO_CONTEXT };
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) return { status: 'skipped', reason: PERP_QUOTE_SKIPPED.EMPTY_AMOUNT };
  const fallback = T('暂无跨链报价', 'Quote unavailable');
  const fmt: PerpFormatError = typeof formatError === 'function'
    ? formatError
    : (_err, zh, en) => T(zh, en);
  try {
    const quote = await quoteDeposit({ wallet, originToken: entry, amount: amt, dry });
    if (quote && quote.ok) return { status: 'quoted', quote };
    const rawError = quote && quote.error ? describePerpQuoteUpstream(String(quote.error), T) : '';
    // 已知上游原因优先展示（通用错误映射器对它只会回吐原始英文/兜底文案）；未知原因仍走通用兜底。
    const mapped = rawError ? '' : String((quote && quote.error ? fmt(quote.error, '暂无跨链报价', 'Quote unavailable') : '') || '');
    return {
      status: 'failed',
      code: PERP_QUOTE_FAILED,
      error: rawError || mapped || fallback
    };
  } catch (err) {
    return { status: 'failed', code: PERP_QUOTE_FAILED, error: fmt(err, '询价失败，请稍后重试', 'Quote failed. Please try again.') };
  }
}

/**
 * 一键充值 Max 取值计划。
 *
 * - 非原生资产：按余额精确截断（`rawBaseUnits` 由调用方提供，可为 null）；
 * - 原生资产：扣掉实时 Gas 预留（`liveGas.gasReserve` 缺失时用链缓冲，Solana 有固定下限）。
 *
 * `isNative` / `rawBaseUnits` 由调用方从链规则注入（send 层 `isNativeSendAsset`、
 * `getWalletTokenRawBaseUnits`），本函数不猜链；`contracts` 只用于精确进制换算。
 * 返回 `{ text, gasReserve }`，`text` 为空串表示「没有可用余额」，绝不填 0 冒充。
 */
export function planPerpOneClickMaxAmount({
  entry = null,
  isNative = false,
  rawBaseUnits = null,
  liveGas = null,
  defaultBuffers = {},
  contracts = null,
  solGasReserve = 0.000005,
  solExactFeeBaseUnits = '5000'
}: {
  entry?: PerpOneClickEntry | null;
  isNative?: boolean;
  rawBaseUnits?: string | number | bigint | null;
  liveGas?: PerpLiveGas | null;
  defaultBuffers?: Record<string, number> | null;
  contracts?: AmountsContractsPort | null;
  solGasReserve?: number;
  solExactFeeBaseUnits?: string | number | bigint | null;
} = {}): TransferPlan {
  if (!entry || !(Number(entry.balance) > 0)) return { text: '', gasReserve: 0 };
  const bc = String(entry.blockchain || '').toLowerCase();
  const decimals = entry.decimals || 6;
  if (!isNative) {
    return { text: formatMaxDecimalString(Number(entry.balance) || 0, decimals, rawBaseUnits, contracts), gasReserve: 0 };
  }
  const buffers = defaultBuffers && typeof defaultBuffers === 'object' ? defaultBuffers : {};
  const gasReserve = liveGas && Number.isFinite(Number(liveGas.gasReserve)) && Number(liveGas.gasReserve) >= 0
    ? Number(liveGas.gasReserve)
    : (bc === 'sol' ? solGasReserve : Number(buffers[bc] || 0));
  let effectiveBal = Number(entry.balance || 0);
  let effectiveRawUnits: string | number | bigint | null = null;
  if (liveGas && liveGas.liveBalanceBaseUnits && contracts && typeof contracts.fromBaseUnits === 'function') {
    const liveNum = Number(contracts.fromBaseUnits(liveGas.liveBalanceBaseUnits as string, (entry.decimals || 18) as number));
    if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= effectiveBal + 1e-12) {
      effectiveBal = liveNum;
      effectiveRawUnits = liveGas.liveBalanceBaseUnits;
    }
  }
  const maxInfo = computeExactMaxSpendable({
    balance: effectiveBal,
    rawBaseUnits: effectiveRawUnits,
    decimals,
    isNative: true,
    gasReserve,
    exactFeeBaseUnits: (liveGas && liveGas.exactFeeBaseUnits) || (bc === 'sol' ? solExactFeeBaseUnits : null),
    contracts: contracts || null
  });
  return { text: maxInfo.maxAmountStr || '0', gasReserve };
}

/** 轮询终态/提示元信息（announce 的真实入参）。 */
export interface PerpDepositMeta {
  status: string;
  depositAddress: string;
  kind: string;
  terminal: boolean;
  refreshBalances: boolean;
  notify: boolean;
  attempts: number;
}

/** 单个轮询任务的状态。 */
interface PerpDepositTask {
  seq: number;
  depositAddress: string;
  walletKey: string;
  intervalMs: number;
  maxAttempts: number;
  attempts: number;
  paused: boolean;
  inFlight: boolean;
  tick: () => Promise<unknown>;
}

/** createPerpDepositPoller 的 runtime ports。 */
export interface PerpDepositPollerCtx {
  fetchStatus?: ((depositAddress: string) => Promise<{ ok?: boolean; status?: string } | null | undefined>) | null;
  classify?: (status: unknown) => PerpDepositClass;
  isPaused?: () => boolean;
  getWalletKey?: () => string;
  onState?: (status: string, depositAddress: string) => void;
  toast?: (message: string) => void;
  refreshPerp?: (() => unknown) | null;
  refreshBalances?: (() => unknown) | null;
  onError?: (err: unknown) => void;
  intervalMs?: number;
  maxAttempts?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  tr?: PerpTranslate;
}

/** 轮询器快照。 */
export interface PerpDepositPollerSnapshot {
  active: boolean;
  paused: boolean;
  attempts: number;
  intervalMs: number;
  maxAttempts: number;
  depositAddress: string;
}

/** start() 的返回。 */
export interface PerpDepositStartResult {
  ok: boolean;
  started?: boolean;
  reason?: string;
}

/**
 * 1Click 到账轮询状态机（单实例，可 start/stop/pause/resume）。
 *
 * 语义与旧实现逐条对齐：
 * - `start` 先停旧任务、写 PENDING_DEPOSIT、首个 tick 用 `min(intervalMs, 150)` 立即探测；
 * - 每次 tick 前判失效（seq / 换钱包）与暂停；`inFlight` 去重；
 * - 状态分类走 `classifyPerpDepositStatus`：success / failure 立刻终止，processing 只提示一次；
 * - 到达 `maxAttempts` 自动失活，不写第二份 state。
 */
export function createPerpDepositPoller(ctx: PerpDepositPollerCtx = {}) {
  const {
    fetchStatus,
    classify = classifyPerpDepositStatus,
    isPaused = () => false,
    getWalletKey = () => '',
    onState = () => {},
    toast = () => {},
    refreshPerp = null,
    refreshBalances = null,
    onError = () => {},
    intervalMs = 5000,
    maxAttempts = 24,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    tr
  } = ctx;
  const T = pickTr(tr);

  /** 终态提示文案（到账 / 失败 / 处理中）集中在 Domain，旧层只注入 toast 端口。 */
  function announce(meta: PerpDepositMeta) {
    if (meta.kind === 'success') {
      toast(`✅ ${T('跨链充值已到账，请点击「一键转入合约」', 'Cross-chain deposit arrived; click Move to Trading')}`);
      if (typeof refreshPerp === 'function') Promise.resolve(refreshPerp()).catch(() => {});
      if (meta.refreshBalances && typeof refreshBalances === 'function') refreshBalances();
      return;
    }
    if (meta.kind === 'failure') {
      toast(`⚠️ ${T('跨链充值未完成或已退回，请查看交易记录', 'Cross-chain deposit failed or refunded; check activity')}`);
      return;
    }
    if (meta.notify) toast(`⏳ ${T('跨链充值处理中，正在等待到账...', 'Cross-chain deposit processing...')}`);
  }

  let timer: unknown = null;
  let active: PerpDepositTask | null = null;
  let seq = 0;
  let lastNotifiedStatus = '';

  const isInvalid = () => {
    if (!active) return true;
    if (active.seq !== seq) return true;
    return Boolean(active.walletKey && getWalletKey() !== active.walletKey);
  };

  function clearPending() {
    if (!timer) return;
    clearTimer(timer);
    timer = null;
  }

  function stop() {
    seq += 1;
    active = null;
    lastNotifiedStatus = '';
    clearPending();
  }

  function schedule(cur: PerpDepositTask, ms: number) {
    timer = setTimer(() => cur.tick(), ms);
    unrefTimer(timer);
  }

  function pause() {
    if (!active) return;
    clearPending();
    active.paused = true;
  }

  function resume() {
    const cur = active;
    if (!cur || isPaused()) return;
    if (isInvalid()) return stop();
    if (cur.inFlight || timer) return;
    if (cur.attempts >= cur.maxAttempts) {
      active = null;
      return;
    }
    cur.paused = false;
    schedule(cur, 150);
  }

  async function tick(): Promise<PerpDepositMeta | undefined> {
    const cur = active;
    timer = null;
    if (!cur) return undefined;
    if (isInvalid()) {
      stop();
      return undefined;
    }
    if (isPaused()) {
      cur.paused = true;
      return undefined;
    }
    if (cur.inFlight) return undefined;
    cur.paused = false;
    cur.inFlight = true;
    cur.attempts += 1;
    try {
      if (typeof fetchStatus !== 'function') return undefined;
      const res = await fetchStatus(cur.depositAddress);
      if (isInvalid()) {
        stop();
        return undefined;
      }
      if (res && res.ok && res.status) {
        const status = String(res.status).toUpperCase();
        onState(status, cur.depositAddress);
        const cls = classify(status);
        const meta: PerpDepositMeta = {
          status,
          depositAddress: cur.depositAddress,
          kind: cls.kind,
          terminal: Boolean(cls.terminal),
          refreshBalances: Boolean(cls.refreshBalances),
          notify: Boolean(cls.notify),
          attempts: cur.attempts
        };
        if (cls.kind === 'success' || cls.kind === 'failure') {
          announce(meta);
          stop();
          return meta;
        }
        if (cls.notify && lastNotifiedStatus !== status) {
          lastNotifiedStatus = status;
          announce(meta);
        }
      }
    } catch (err) {
      onError(err);
    } finally {
      cur.inFlight = false;
    }
    if (isInvalid()) return undefined;
    if (cur.attempts < cur.maxAttempts) {
      if (isPaused()) cur.paused = true;
      else schedule(cur, cur.intervalMs);
    } else if (active === cur) {
      active = null;
    }
    return undefined;
  }

  function start(depositAddress: unknown, opts: { walletKey?: string; intervalMs?: number; maxAttempts?: number } = {}): PerpDepositStartResult {
    const addr = String(depositAddress || '').trim();
    if (!addr) return { ok: false, reason: 'empty-address' };
    stop();
    const cur: PerpDepositTask = {
      seq,
      depositAddress: addr,
      walletKey: String(opts.walletKey || ''),
      intervalMs: Number(opts.intervalMs) > 0 ? Number(opts.intervalMs) : intervalMs,
      maxAttempts: Number(opts.maxAttempts) > 0 ? Number(opts.maxAttempts) : maxAttempts,
      attempts: 0,
      paused: false,
      inFlight: false,
      tick: null as unknown as () => Promise<unknown>
    };
    cur.tick = tick;
    active = cur;
    onState('PENDING_DEPOSIT', addr);
    if (isPaused()) {
      cur.paused = true;
      return { ok: true, started: false, reason: 'paused' };
    }
    schedule(cur, Math.min(cur.intervalMs, 150));
    return { ok: true, started: true };
  }

  return {
    start,
    stop,
    pause,
    resume,
    tick: () => tick(),
    isActive: () => Boolean(active),
    snapshot: (): PerpDepositPollerSnapshot => ({
      active: Boolean(active),
      paused: Boolean(active && active.paused),
      attempts: active ? active.attempts : 0,
      intervalMs: active ? active.intervalMs : intervalMs,
      maxAttempts: active ? active.maxAttempts : maxAttempts,
      depositAddress: active ? active.depositAddress : ''
    })
  };
}

/** 报价输入归一化（旧层读 DOM，Domain 只做解析）。 */
export function parsePerpQuoteAmount(raw: unknown): PerpAmountInputParsed {
  const parsed = parsePerpAmountInput(raw);
  return { text: parsed.text, amount: parsed.amount, exact: parsed.exact };
}

/** 打开 sheet / 切 tab 前统一清空报价与在途请求（报价序号由调度器自己维护）。 */
export function buildPerpFundingQuoteResetPatch() {
  return { fundingQuote: null, fundingQuoteError: '', fundingQuoting: false };
}

/** 报价结果 → State 补丁：只有 `quoted` 覆盖报价，`failed` 清空并记错误；`skipped` 只是结束 quoting，绝不动上一次的报价（不伪造成功）。 */
export function buildPerpQuoteResultPatch(res: PerpQuoteResult | null = null) {
  if (res && res.status === 'quoted') return { fundingQuote: res.quote, fundingQuoteError: '', fundingQuoting: false };
  if (res && res.status === 'failed') return { fundingQuote: null, fundingQuoteError: res.error, fundingQuoting: false };
  return { fundingQuoting: false };
}

/** 报价前置校验结果。 */
export interface PerpOneClickQuoteRequest {
  status: 'ready' | 'skip';
  entry: PerpOneClickEntry | null;
  amount: number;
  reason: string;
}

/**
 * 报价前置校验（本地闸门）：没有可用资产 / 金额为空 / 超过余额都直接跳过，零网络请求。
 */
export function resolvePerpOneClickQuoteRequest({ entries = [], selKey = '', amount = 0 }: {
  entries?: Array<PerpOneClickEntry | null | undefined>;
  selKey?: string;
  amount?: number | string;
} = {}): PerpOneClickQuoteRequest {
  const list = Array.isArray(entries) ? entries.filter(Boolean) as PerpOneClickEntry[] : [];
  const entry = list.find((e) => e.key === selKey) || list[0] || null;
  if (!entry) return { status: 'skip', entry: null, amount: 0, reason: 'no-entry' };
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) return { status: 'skip', entry, amount: 0, reason: 'empty-amount' };
  // 余额缺失/非法与「超出余额」同处理（旧层 `amt > Number(balance||0)` 的口径）：宁可取消也不发询价。
  const balance = Number(entry.balance || 0);
  if (!(amt <= balance)) return { status: 'skip', entry, amount: amt, reason: 'amount-exceeds' };
  return { status: 'ready', entry, amount: amt, reason: '' };
}

/** 实时 Gas 缓存条目（键 = 钱包:链:动作）。 */
export interface PerpOneClickGasCacheEntry {
  key: string;
  ts: number;
  data: PerpLiveGas;
}

/**
 * 原生币实时 Gas 查询结果的缓存条目（键 = 钱包:链:动作），用于 Max 取值时避免重复估 Gas。
 * 没有实时结果时返回 null（不缓存占位值）。
 */
export function buildPerpOneClickGasCache({ walletKey = '', chain = '', kind = 'transfer', liveGas = null, now = () => Date.now() }: {
  walletKey?: string;
  chain?: string;
  kind?: string;
  liveGas?: PerpLiveGas | null;
  now?: (() => number) | number;
} = {}): PerpOneClickGasCacheEntry | null {
  if (!liveGas || typeof liveGas !== 'object') return null;
  const key = `${String(walletKey || 'default')}:${String(chain || '').toLowerCase()}:${String(kind || 'transfer')}`;
  const stamp = Number(typeof now === 'function' ? now() : now);
  return { key, ts: Number.isFinite(stamp) ? stamp : Date.now(), data: liveGas };
}

/**
 * 1Click 报价防抖调度器（360ms）：只保留最后一次请求，过期响应直接丢弃。
 * `quote(args)` 由调用方提供（通常是 `runPerpOneClickQuote` 的封装），
 * `onResult` 在「仍是最后一次请求」时才回调；定时器与 seq 都在这里，旧层不再持有。
 */
export function createPerpQuoteScheduler({ quote, onResult = () => {}, delayMs = 360, setTimer, clearTimer }: {
  quote?: ((args: unknown) => Promise<PerpQuoteResult>) | null;
  onResult?: (res: PerpQuoteResult, args: unknown) => void;
  delayMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
} = {}) {
  const timerFn = typeof setTimer === 'function' ? setTimer : (fn: () => void, ms: number) => setTimeout(fn, ms);
  const clearFn = typeof clearTimer === 'function' ? clearTimer : (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>);
  let timer: unknown = null;
  let seq = 0;

  function cancel() {
    seq += 1;
    if (timer) {
      clearFn(timer);
      timer = null;
    }
  }

  function schedule(args: unknown) {
    cancel();
    const mine = seq;
    timer = timerFn(async () => {
      timer = null;
      const res = typeof quote === 'function' ? await quote(args) : { status: 'skipped' };
      if (mine !== seq) return;
      onResult(res as PerpQuoteResult, args);
    }, delayMs);
    unrefTimer(timer);
    return mine;
  }

  return { schedule, cancel, pending: () => Boolean(timer), seq: () => seq };
}
