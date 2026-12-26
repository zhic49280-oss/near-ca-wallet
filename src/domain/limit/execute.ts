import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · NEAR 限价/DCL 交换执行编排（dclv2.ref-labs.near + v2.ref-finance.near）。
// 依赖规则：不得依赖 UI / Chains / Infra；私钥只在调用方（Chains/旧层）掌握，本层只调用注入端口：
// validateBalance / ensureSigningKeys / getSender / quoteDcl / quoteRef / readWrapBalance /
// prepareFunding / nearCall / unwrap / t / explorerBase。缺能力即抛稳定 code，绝不假执行。
import { baseUnitsToNumber } from '../amounts/base-units.ts';
import type { DecimalsInput } from '../amounts/base-units.ts';
import {
  DCL_CONTRACT_ID,
  REF_FINANCE_CONTRACT,
  WRAP_NEAR_CONTRACT,
  LimitExecuteError,
  normalizeNearTokenId
} from './dcl.ts';
import type { LimitTranslate } from './price.ts';

export const DCL_SWAP_GAS = '180000000000000';
export const DEFAULT_NEAR_GAS_BUFFER = 0.01;

/** DCL 交换的 ft_transfer_call 调用参数。 */
export interface DclSwapCall {
  receiverId: string | undefined;
  methodName: string;
  argsJson: string;
  gas: string;
  depositYocto: string;
}

/** Ref V2 路由里的单个池子动作（保持链上顺序）。 */
export interface RefSwapAction {
  pool_id: number;
  token_in: string;
  token_out: string;
  min_amount_out: string;
  amount_in?: string;
}

/** Ref V2 交换的 ft_transfer_call 调用参数。 */
export interface RefSwapCall {
  receiverId: string | undefined;
  methodName: string;
  argsJson: string;
  gas: string;
  depositYocto: string;
}

/** 交换前需要注入的余额校验口径（交给调用方的 validateBalance 端口）。 */
export interface NearSwapBalancePlan {
  tokenSymbol: string;
  amount: number;
  isNative: boolean;
  gasBuffer: number | null;
  tokenBalance: number | null;
  useChainBalance: boolean;
}

/** 交换计划：请求校验 + 余额口径 + 是否需要行情补全。 */
export interface NearSwapPlan {
  inId: string;
  outId: string;
  amountRaw: string;
  slippageBps: number;
  poolIds: string[] | null;
  minOutput: string;
  gasBuffer: number;
  humanAmount: number;
  tokenSymbol: string;
  balance: NearSwapBalancePlan;
  needsQuote: boolean;
}

/** DCL 报价结果（只读取路由补全需要的字段）。 */
export interface DclQuoteLike {
  ok?: unknown;
  poolIds?: unknown;
  minAmountOut?: unknown;
  amountOut?: unknown;
  error?: unknown;
  [field: string]: unknown;
}

/** Ref V2 路由数据。 */
export interface RefRouteData {
  isDcl?: unknown;
  routes?: unknown;
  poolIds?: unknown;
  min_amount_out?: unknown;
  amount_out?: unknown;
  [field: string]: unknown;
}

/** Ref 报价结果（DCL 转交或扁平 actions）。 */
export interface RefQuoteLike {
  ok?: unknown;
  isDcl?: unknown;
  actions?: unknown;
  poolIds?: unknown;
  minAmountOut?: unknown;
  amountOut?: unknown;
  error?: unknown;
  [field: string]: unknown;
}

/** 交换执行端口（链适配层注入）。 */
export interface NearExecutePorts {
  validateBalance?: (balance: NearSwapBalancePlan) => unknown;
  ensureSigningKeys?: () => unknown;
  getSender?: () => string;
  nearCall?: (call: DclSwapCall | RefSwapCall) => unknown;
  readWrapBalance?: (sender: string) => unknown;
  prepareFunding?: (args: { sender: string; inId: string; outId: string; amountRaw: string }) => unknown;
  unwrap?: (args: { sender: string; amountYocto: string }) => unknown;
  quoteDcl?: (args: { tokenIn: string; tokenOut: string; amountRaw: string; slippageBps: number }) => unknown;
  quoteRef?: (args: { tokenIn: string; tokenOut: string; amountRaw: string; slippageBps: number }) => unknown;
  t?: LimitTranslate;
  explorerBase?: string;
  [field: string]: unknown;
}

/** 交换请求（DCL / Ref 共用）。 */
export interface NearSwapRequest {
  tokenIn?: unknown;
  tokenOut?: unknown;
  amountRaw?: unknown;
  minAmountOut?: unknown;
  slippageBps?: unknown;
  poolIds?: unknown;
  inputDecimals?: unknown;
  tokenSymbol?: string;
  tokenBalance?: unknown;
  gasBuffer?: unknown;
  routeData?: RefRouteData | null;
  actions?: unknown;
}

/** 交换执行结果（explorerUrl 由调用方拼接的 explorerBase + txHash）。 */
export interface NearSwapResult {
  txHash: string;
  explorerUrl: string;
  isDcl?: boolean;
  routeSource: string;
  label: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  amountOut: unknown;
}

function requireExecutePorts(ports: NearExecutePorts | null | undefined): NearExecutePorts {
  if (!ports || typeof ports !== 'object') {
    throw new LimitExecuteError('LIMIT_PORTS_REQUIRED', 'Limit execution ports are required');
  }
  const required = ['validateBalance', 'ensureSigningKeys', 'getSender', 'nearCall'];
  for (const name of required) {
    if (typeof ports[name] !== 'function') {
      throw new LimitExecuteError('LIMIT_PORTS_REQUIRED', `Limit execution port missing: ${name}`, { port: name });
    }
  }
  return ports;
}

function tr(ports: NearExecutePorts | null | undefined, zh: string, en: string): string {
  return ports && typeof ports.t === 'function' ? ports.t(zh, en) : en;
}

/** Gas 预留：显式非负值优先，否则默认 0.01 NEAR。 */
export function resolveNearSwapGasBuffer(gasBuffer: unknown): number {
  if (gasBuffer !== null && gasBuffer !== undefined && Number.isFinite(Number(gasBuffer)) && Number(gasBuffer) >= 0) {
    return Number(gasBuffer);
  }
  return DEFAULT_NEAR_GAS_BUFFER;
}

function assertPositiveAmountRaw(amountRaw: unknown): string {
  const amtStr = String(amountRaw === undefined || amountRaw === null ? '0' : amountRaw).trim();
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    throw new LimitExecuteError('LIMIT_SWAP_AMOUNT_INVALID', 'Swap amount must be positive', { amountRaw });
  }
  return amtStr;
}

/** planNearDclSwap 的入参。 */
export interface PlanNearDclSwapParams {
  tokenIn?: unknown;
  tokenOut?: unknown;
  amountRaw?: unknown;
  minAmountOut?: unknown;
  slippageBps?: unknown;
  poolIds?: unknown;
  inputDecimals?: unknown;
  tokenSymbol?: string;
  tokenBalance?: unknown;
  gasBuffer?: unknown;
}

/**
 * DCL/Ref 交换请求校验 + 余额校验口径（纯计算，不触网）。
 * needsQuote=true 时执行期必须先用行情补 poolIds / minAmountOut。
 */
export function planNearDclSwap({
  tokenIn,
  tokenOut,
  amountRaw,
  minAmountOut = '0',
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  poolIds = null,
  inputDecimals = 6,
  tokenSymbol = 'TOKEN',
  tokenBalance = null,
  gasBuffer = null
}: PlanNearDclSwapParams = {}): NearSwapPlan {
  const inId = normalizeNearTokenId(tokenIn);
  const outId = normalizeNearTokenId(tokenOut);
  if (!inId || !outId) {
    throw new LimitExecuteError('LIMIT_SWAP_TOKEN_INVALID', 'Swap tokens are required', { tokenIn, tokenOut });
  }
  const amtStr = assertPositiveAmountRaw(amountRaw);
  const resolvedGasBuf = resolveNearSwapGasBuffer(gasBuffer);
  const humanAmount = baseUnitsToNumber(amtStr, inputDecimals as DecimalsInput);
  const targetPoolIds = Array.isArray(poolIds) && poolIds.length > 0 ? (poolIds as unknown[]).map(String) : null;
  const minOutput = minAmountOut && String(minAmountOut) !== '0' ? String(minAmountOut) : '';
  const isWrapIn = inId === WRAP_NEAR_CONTRACT;
  const balance: NearSwapBalancePlan = (tokenBalance !== null && tokenBalance !== undefined)
    ? {
      tokenSymbol,
      amount: humanAmount,
      isNative: isWrapIn,
      gasBuffer: resolvedGasBuf,
      tokenBalance: Number(tokenBalance),
      useChainBalance: false
    }
    : {
      tokenSymbol: 'NEAR',
      amount: isWrapIn ? humanAmount + resolvedGasBuf : resolvedGasBuf,
      isNative: false,
      gasBuffer: null,
      tokenBalance: null,
      useChainBalance: true
    };
  return {
    inId,
    outId,
    amountRaw: amtStr,
    slippageBps: Number(slippageBps),
    poolIds: targetPoolIds,
    minOutput,
    gasBuffer: resolvedGasBuf,
    humanAmount,
    tokenSymbol,
    balance,
    needsQuote: !targetPoolIds || !minOutput
  };
}

/** 行情补全后的路由（poolIds + 最小输出）。 */
export interface DclAppliedRoute {
  poolIds: unknown;
  minOutput: unknown;
  expectedOut: unknown;
}

/** 行情补全：poolIds 优先保留调用方指定，minOutput 缺失时用报价下限。 */
export function applyDclQuote({
  plan,
  quote,
  t = null
}: { plan?: NearSwapPlan | null; quote?: DclQuoteLike | null; t?: LimitTranslate | null } = {}): DclAppliedRoute {
  if (!plan) throw new LimitExecuteError('LIMIT_SWAP_PLAN_REQUIRED', 'Swap plan is required');
  const ok = quote && quote.ok === true && Array.isArray(quote.poolIds) && quote.poolIds.length > 0;
  if (!ok) {
    const fallback = (quote && quote.error) || (typeof t === 'function' ? t('DCL 池路由不可用', 'DCL pool route unavailable') : 'DCL pool route unavailable');
    throw new LimitExecuteError('LIMIT_DCL_ROUTE_UNAVAILABLE', String(fallback), { tokenIn: plan.inId, tokenOut: plan.outId });
  }
  return {
    poolIds: plan.poolIds || quote.poolIds,
    minOutput: plan.minOutput || quote.minAmountOut || '0',
    expectedOut: quote.amountOut === undefined ? null : quote.amountOut
  };
}

/** DCL 交换的 ft_transfer_call 参数（receiver=dclv2.ref-labs.near）。 */
export function buildDclSwapCall({
  inId,
  outId,
  amountRaw,
  poolIds,
  minOutput
}: { inId?: string; outId?: string; amountRaw?: unknown; poolIds?: unknown; minOutput?: unknown } = {}): DclSwapCall {
  return {
    receiverId: inId,
    methodName: 'ft_transfer_call',
    argsJson: JSON.stringify({
      receiver_id: DCL_CONTRACT_ID,
      amount: String(amountRaw),
      msg: JSON.stringify({
        Swap: {
          pool_ids: ((poolIds as unknown[]) || []).map(String),
          output_token: String(outId),
          min_output_amount: String(minOutput || '0')
        }
      })
    }),
    gas: DCL_SWAP_GAS,
    depositYocto: '1'
  };
}

/** Ref 路由 → 扁平 actions 的结果。 */
export interface RefActionsPlan {
  actions: RefSwapAction[];
  expectedOut: string | null;
}

/** Ref V2 路由数据 -> 扁平 actions（保持链上顺序）。 */
export function refActionsFromRoute({ routeData }: { routeData?: RefRouteData | null } = {}): RefActionsPlan {
  const routes = routeData && Array.isArray(routeData.routes) ? routeData.routes : [];
  if (routes.length === 0) {
    throw new LimitExecuteError('LIMIT_REF_ROUTE_UNAVAILABLE', 'Ref Finance route is empty', {});
  }
  const actions: RefSwapAction[] = [];
  for (const route of routes) {
    for (const pool of ((route && (route as RefRouteData).pools) || []) as Record<string, unknown>[]) {
      const act: RefSwapAction = {
        pool_id: Number(pool.pool_id),
        token_in: String(pool.token_in),
        token_out: String(pool.token_out),
        min_amount_out: String(pool.min_amount_out || '0')
      };
      if (pool.amount_in && String(pool.amount_in) !== '0') act.amount_in = String(pool.amount_in);
      actions.push(act);
    }
  }
  if (actions.length === 0) {
    throw new LimitExecuteError('LIMIT_REF_ROUTE_UNAVAILABLE', 'Ref Finance route has no pools', {});
  }
  return { actions, expectedOut: routeData && routeData.amount_out ? String(routeData.amount_out) : null };
}

/** Ref V2 交换的 ft_transfer_call 参数（receiver=v2.ref-finance.near）。 */
export function buildRefSwapCall({
  inId,
  amountRaw,
  actions
}: { inId?: string; amountRaw?: unknown; actions?: RefSwapAction[] | null } = {}): RefSwapCall {
  if (!Array.isArray(actions) || actions.length === 0) {
    throw new LimitExecuteError('LIMIT_REF_ROUTE_UNAVAILABLE', 'Ref Finance actions are required');
  }
  return {
    receiverId: inId,
    methodName: 'ft_transfer_call',
    argsJson: JSON.stringify({
      receiver_id: REF_FINANCE_CONTRACT,
      amount: String(amountRaw),
      msg: JSON.stringify({ force: 0, actions })
    }),
    gas: DCL_SWAP_GAS,
    depositYocto: '1'
  };
}

/** wNEAR 快照 -> 资金/存储准备 -> 发送 -> 失败回滚 wrap -> 成功解包收益。 */
async function runNearMailboxSwap({
  ports,
  sender,
  inId,
  outId,
  amountRaw,
  call
}: {
  ports: NearExecutePorts;
  sender: string;
  inId: string;
  outId: string;
  amountRaw: string;
  call: DclSwapCall | RefSwapCall;
}): Promise<{ txHash: string }> {
  const preWrapBal = outId === WRAP_NEAR_CONTRACT && ports.readWrapBalance
    ? await ports.readWrapBalance(sender) as bigint | null
    : null;
  const prep = typeof ports.prepareFunding === 'function'
    ? await ports.prepareFunding({ sender, inId, outId, amountRaw: String(amountRaw) }) as { wrappedShortfallYocto?: unknown } | null
    : null;
  let txHash: unknown;
  try {
    txHash = await (ports.nearCall as (call: DclSwapCall | RefSwapCall) => unknown)(call);
  } catch (err) {
    const shortfall = prep && prep.wrappedShortfallYocto ? BigInt(String(prep.wrappedShortfallYocto)) : 0n;
    if (shortfall > 0n) {
      const current = await (ports.readWrapBalance as (sender: string) => unknown)(sender);
      const currentBig = current === null || current === undefined ? 0n : BigInt(String(current));
      const rollback = currentBig >= shortfall ? shortfall : currentBig;
      if (rollback > 0n && ports.unwrap) await ports.unwrap({ sender, amountYocto: rollback.toString() });
    }
    throw err;
  }
  if (typeof txHash !== 'string' || !txHash.trim()) {
    throw new LimitExecuteError('LIMIT_SWAP_NO_TX_HASH', 'NEAR swap returned no transaction hash', { methodName: call.methodName });
  }
  if (outId === WRAP_NEAR_CONTRACT && preWrapBal !== null) {
    const post = await (ports.readWrapBalance as (sender: string) => unknown)(sender);
    if (post !== null && post !== undefined) {
      const postBig = BigInt(String(post));
      const gained = postBig > preWrapBal ? postBig - preWrapBal : 0n;
      if (gained > 0n && ports.unwrap) await ports.unwrap({ sender, amountYocto: gained.toString() });
    }
  }
  return { txHash };
}

/** DCL 池交换（限价单后续成交 / 直连池下单共用）。 */
export async function executeNearDclSwap({
  request = {},
  ports
}: { request?: NearSwapRequest; ports?: NearExecutePorts | null } = {}): Promise<NearSwapResult> {
  const p = requireExecutePorts(ports);
  const {
    tokenIn, tokenOut, amountRaw, minAmountOut = '0', slippageBps = DEFAULT_SLIPPAGE_BPS,
    poolIds = null, inputDecimals = 6, tokenSymbol = 'TOKEN', tokenBalance = null, gasBuffer = null
  } = request || {};
  const plan = planNearDclSwap({
    tokenIn, tokenOut, amountRaw, minAmountOut, slippageBps, poolIds,
    inputDecimals, tokenSymbol, tokenBalance, gasBuffer
  });
  (p.validateBalance as (balance: NearSwapBalancePlan) => unknown)(plan.balance);
  await (p.ensureSigningKeys as () => unknown)();
  const sender = (p.getSender as () => string)();
  let route: DclAppliedRoute = { poolIds: plan.poolIds, minOutput: plan.minOutput, expectedOut: null };
  if (plan.needsQuote) {
    if (typeof p.quoteDcl !== 'function') {
      throw new LimitExecuteError('LIMIT_PORTS_REQUIRED', 'Limit execution port missing: quoteDcl', { port: 'quoteDcl' });
    }
    route = applyDclQuote({
      plan,
      quote: await p.quoteDcl({ tokenIn: plan.inId, tokenOut: plan.outId, amountRaw: plan.amountRaw, slippageBps: plan.slippageBps }) as DclQuoteLike | null,
      t: p.t
    });
  }
  const call = buildDclSwapCall({
    inId: plan.inId, outId: plan.outId, amountRaw: plan.amountRaw, poolIds: route.poolIds, minOutput: route.minOutput
  });
  const { txHash } = await runNearMailboxSwap({
    ports: p, sender, inId: plan.inId, outId: plan.outId, amountRaw: plan.amountRaw, call
  });
  return {
    txHash,
    explorerUrl: `${String(p.explorerBase || '')}${txHash}`,
    isDcl: true,
    routeSource: 'Ref DCL',
    label: 'Rhea CLMM (dclv2.ref-labs.near)',
    tokenIn: plan.inId,
    tokenOut: plan.outId,
    amountIn: plan.amountRaw,
    amountOut: route.expectedOut
  };
}

/** Ref Finance 交换（DCL 路由自动转交 executeNearDclSwap）。 */
export async function executeNearRefSwap({
  request = {},
  ports
}: { request?: NearSwapRequest; ports?: NearExecutePorts | null } = {}): Promise<NearSwapResult> {
  const p = requireExecutePorts(ports);
  const {
    routeData = null, actions = null, poolIds = null,
    tokenIn, tokenOut, amountRaw, minAmountOut = '0', slippageBps = DEFAULT_SLIPPAGE_BPS,
    inputDecimals = 8, tokenSymbol = 'TOKEN', tokenBalance = null, gasBuffer = null
  } = request || {};
  const explicitPoolIds = Array.isArray(poolIds) && poolIds.length > 0 ? poolIds : null;
  if ((routeData && routeData.isDcl) || explicitPoolIds) {
    const inheritedMinOut = (minAmountOut && String(minAmountOut) !== '0' ? minAmountOut : (routeData && routeData.min_amount_out)) || '0';
    return executeNearDclSwap({
      request: {
        tokenIn, tokenOut, amountRaw, slippageBps, inputDecimals, tokenSymbol, tokenBalance, gasBuffer,
        poolIds: explicitPoolIds || (routeData && routeData.poolIds) || null,
        minAmountOut: inheritedMinOut
      },
      ports: p
    });
  }

  const plan = planNearDclSwap({
    tokenIn, tokenOut, amountRaw, minAmountOut, slippageBps, poolIds: null,
    inputDecimals, tokenSymbol, tokenBalance, gasBuffer
  });
  (p.validateBalance as (balance: NearSwapBalancePlan) => unknown)(plan.balance);
  await (p.ensureSigningKeys as () => unknown)();
  const sender = (p.getSender as () => string)();

  let swapActions: RefSwapAction[] | null = Array.isArray(actions) && actions.length > 0 ? actions as RefSwapAction[] : null;
  let expectedOut: unknown = null;
  if (!swapActions && routeData && Array.isArray(routeData.routes)) {
    const fromRoute = refActionsFromRoute({ routeData });
    swapActions = fromRoute.actions;
    expectedOut = fromRoute.expectedOut;
  }
  if (!swapActions) {
    if (typeof p.quoteRef !== 'function') {
      throw new LimitExecuteError('LIMIT_PORTS_REQUIRED', 'Limit execution port missing: quoteRef', { port: 'quoteRef' });
    }
    const quote = await p.quoteRef({ tokenIn: plan.inId, tokenOut: plan.outId, amountRaw: plan.amountRaw, slippageBps: plan.slippageBps }) as RefQuoteLike | null;
    if (quote && quote.ok === true && quote.isDcl) {
      return executeNearDclSwap({
        request: {
          tokenIn: plan.inId, tokenOut: plan.outId, amountRaw: plan.amountRaw, slippageBps: plan.slippageBps,
          inputDecimals, tokenSymbol, tokenBalance, gasBuffer,
          poolIds: quote.poolIds, minAmountOut: quote.minAmountOut
        },
        ports: p
      });
    }
    if (!quote || quote.ok !== true || !Array.isArray(quote.actions) || quote.actions.length === 0) {
      throw new LimitExecuteError(
        'LIMIT_REF_ROUTE_UNAVAILABLE',
        String((quote && quote.error) || tr(p, 'Ref Finance 路由不可用', 'Ref Finance route unavailable')),
        { tokenIn: plan.inId, tokenOut: plan.outId }
      );
    }
    swapActions = quote.actions as RefSwapAction[];
    expectedOut = quote.amountOut === undefined ? null : quote.amountOut;
  }

  const call = buildRefSwapCall({ inId: plan.inId, amountRaw: plan.amountRaw, actions: swapActions });
  const { txHash } = await runNearMailboxSwap({
    ports: p, sender, inId: plan.inId, outId: plan.outId, amountRaw: plan.amountRaw, call
  });
  return {
    txHash,
    explorerUrl: `${String(p.explorerBase || '')}${txHash}`,
    routeSource: 'Ref Finance',
    label: 'Ref Finance (v2.ref-finance.near)',
    tokenIn: plan.inId,
    tokenOut: plan.outId,
    amountIn: plan.amountRaw,
    amountOut: expectedOut
  };
}
