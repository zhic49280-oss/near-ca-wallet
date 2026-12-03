// Chains 层 · NEAR Ref/Rhea DCL V2 限价单（dclv2.ref-labs.near）。
// 常量与本地换算见 limit-orders-meta.mjs；链上写入动作见 limit-orders-exec.mjs。

import {
  DCL_CONTRACT_ID,
  DCL_GAS_RESERVE_NEAR,
  DCL_STORAGE_DEPOSIT_NEAR,
  DCL_STORAGE_DEPOSIT_YOCTO,
  NEAR_DCL_LIMIT_POOLS,
  NEAR_LIMIT_TOKEN_META,
  localFromBaseUnits,
  localToBaseUnits,
  normalizeNearContract
} from './limit-orders-meta.ts';
import { createNearLimitOrderExecutor } from './limit-orders-exec.ts';

/** 注入的 contracts 出口面（限价单实际调用的方法）。 */
interface NearLimitContractsPort {
  toBaseUnits?: (amountInput: unknown, decimals: unknown) => unknown;
  fromBaseUnits?: (baseStr: unknown, decimals: unknown) => unknown;
  NEAR_DCL_POOLS?: Record<string, unknown>;
  viewNearContractCall?: (contractId: string, methodName: string, args: Record<string, unknown>) => Promise<unknown>;
}

/** 池描述符（Domain dcl 解析结果，本模块只读 tokenX/tokenY/pointDelta）。 */
interface NearDclPoolDescriptor {
  tokenX?: unknown;
  tokenY?: unknown;
  pointDelta?: unknown;
  [field: string]: unknown;
}

/** Domain DCL 数学端口（纯计算，不触网）。 */
interface NearDclMathPort {
  feeToPointDelta: (fee: unknown) => unknown;
  clampDclPoint: (point: unknown, delta: unknown) => unknown;
  parseDclPoolDescriptor: (poolId: unknown, poolInfo?: unknown) => NearDclPoolDescriptor;
  computeDclRawPoint: (params: Record<string, unknown>) => { rawPoint?: unknown; decX?: unknown; decY?: unknown; [field: string]: unknown };
  dclPointToRate: (params: Record<string, unknown>) => unknown;
  splitTwoTickPoints: (params: Record<string, unknown>) => { points?: unknown };
}

/** 报价点价入参。 */
interface NearDclPointOpts {
  rateOutPerIn?: unknown;
  sellToken?: unknown;
  buyToken?: unknown;
  poolId?: unknown;
  poolInfo?: unknown;
  sellDecimals?: number;
  buyDecimals?: number;
  point?: unknown;
}

/** `createNearLimitOrders` 注入端口。 */
interface NearLimitOrdersDeps {
  getContracts?: (() => NearLimitContractsPort | null) | null;
  math?: Partial<NearDclMathPort> | null;
  errors?: { create?: (code: string, params?: unknown) => unknown } | null;
}

export {
  DCL_CONTRACT_ID,
  DCL_STORAGE_DEPOSIT_NEAR,
  DCL_STORAGE_DEPOSIT_YOCTO,
  DCL_GAS_RESERVE_NEAR,
  NEAR_DCL_LIMIT_POOLS,
  NEAR_LIMIT_TOKEN_META
};

export function createNearLimitOrders(deps: NearLimitOrdersDeps = {}) {
  const getContracts = () => (typeof deps.getContracts === 'function' ? deps.getContracts() : null) || null;
  const math = deps.math as NearDclMathPort || {};
  const errors = deps.errors || null;

  function fail(code: string, params?: unknown) {
    if (!errors || typeof errors.create !== 'function') throw new Error(`LIMIT_ERRORS_UNAVAILABLE:${code}`);
    return errors.create(code, params);
  }

  function toBaseUnits(amountInput: unknown, decimals: unknown) {
    const contracts = getContracts();
    if (contracts && typeof contracts.toBaseUnits === 'function') return contracts.toBaseUnits(amountInput, decimals);
    return localToBaseUnits(amountInput, decimals);
  }

  function fromBaseUnits(baseStr: unknown, decimals: unknown) {
    const contracts = getContracts();
    if (contracts && typeof contracts.fromBaseUnits === 'function') return contracts.fromBaseUnits(baseStr, decimals);
    return localFromBaseUnits(baseStr, decimals);
  }

  // ==================== 池表 / 币对解析 ====================

  function getMergedNearDclMap(): Record<string, unknown> {
    const contracts = getContracts();
    const base = (contracts && contracts.NEAR_DCL_POOLS) || {};
    return { ...base, ...NEAR_DCL_LIMIT_POOLS };
  }

  function resolveNearLimitPoolIds(tokenA: unknown, tokenB: unknown): unknown[] {
    const a = normalizeNearContract(tokenA);
    const b = normalizeNearContract(tokenB);
    if (!a || !b || a === b) return [];
    const map = getMergedNearDclMap();
    const hit = map[`${a}|${b}`] || map[`${b}|${a}`];
    if (!hit) return [];
    return Array.isArray(hit) ? hit : [hit];
  }

  function resolveNearLimitPoolId(tokenA: unknown, tokenB: unknown) {
    return resolveNearLimitPoolIds(tokenA, tokenB)[0] || null;
  }

  function getNearLimitSellTokens() {
    const map = getMergedNearDclMap();
    const seen = new Set<string>();
    for (const pairKey of Object.keys(map)) {
      const [a, b] = pairKey.split('|');
      if (a) seen.add(a);
      if (b) seen.add(b);
    }
    return Array.from(seen);
  }

  function getNearLimitCounterTokens(sellContract: unknown) {
    const sellId = normalizeNearContract(sellContract);
    if (!sellId) return [];
    const map = getMergedNearDclMap();
    const counters = new Set<string>();
    for (const pairKey of Object.keys(map)) {
      const [a, b] = pairKey.split('|');
      if (a === sellId && b) counters.add(b);
      else if (b === sellId && a) counters.add(a);
    }
    return Array.from(counters);
  }

  // ==================== DCL 点价（数学在 Domain dcl.mjs） ====================

  const feeToPointDelta = (fee: unknown) => math.feeToPointDelta(fee);
  const clampDclPoint = (pt: unknown, delta: unknown) => math.clampDclPoint(pt, delta);
  const parsePoolDescriptor = (poolId: unknown, poolInfo: unknown = null) => math.parseDclPoolDescriptor(poolId, poolInfo);

  function computeRawDclPoint({ rateOutPerIn, sellToken, buyToken, poolId, poolInfo = null, sellDecimals = 18, buyDecimals = 18 }: NearDclPointOpts) {
    const rate = Number(rateOutPerIn);
    if (!Number.isFinite(rate) || rate <= 0) throw fail('INVALID_TARGET_PRICE');
    const desc = parsePoolDescriptor(poolId || (poolInfo && (poolInfo as { poolId?: unknown }).poolId), poolInfo);
    const sellNorm = normalizeNearContract(sellToken);
    const buyNorm = normalizeNearContract(buyToken);
    const sellIsX = sellNorm === desc.tokenX;
    if (!sellIsX && sellNorm !== desc.tokenY) throw fail('TOKEN_POOL_MISMATCH');
    if ((sellIsX && buyNorm !== desc.tokenY) || (!sellIsX && buyNorm !== desc.tokenX)) {
      throw fail('COUNTER_TOKEN_POOL_MISMATCH');
    }
    const info = math.computeDclRawPoint({ rateOutPerIn: rate, sellIsX, sellDecimals, buyDecimals });
    return { rawPoint: info.rawPoint, sellIsX, decX: info.decX, decY: info.decY, pointDelta: desc.pointDelta };
  }

  function priceToDclPoint(opts: NearDclPointOpts) {
    const info = computeRawDclPoint(opts);
    return clampDclPoint(info.rawPoint, info.pointDelta);
  }

  function dclPointToPrice({ point, sellToken, poolId, poolInfo = null, sellDecimals = 18, buyDecimals = 18 }: NearDclPointOpts) {
    const desc = parsePoolDescriptor(poolId || (poolInfo && (poolInfo as { poolId?: unknown }).poolId), poolInfo);
    const sellNorm = normalizeNearContract(sellToken);
    const sellIsX = sellNorm === desc.tokenX;
    return math.dclPointToRate({ point, sellIsX, sellDecimals, buyDecimals });
  }

  function resolveSplitTwoTickPoints(opts: NearDclPointOpts) {
    const info = computeRawDclPoint(opts);
    return math.splitTwoTickPoints({
      rateOutPerIn: opts.rateOutPerIn,
      sellIsX: info.sellIsX,
      sellDecimals: opts.sellDecimals,
      buyDecimals: opts.buyDecimals,
      pointDelta: info.pointDelta
    }).points;
  }

  // ==================== 链上读取 ====================

  async function fetchNearDclPoolInfo(poolId: unknown) {
    const contracts = getContracts();
    if (!contracts || typeof contracts.viewNearContractCall !== 'function') return null;
    const raw = await contracts.viewNearContractCall(DCL_CONTRACT_ID, 'get_pool', { pool_id: poolId }).catch(() => null) as Record<string, unknown> | null;
    if (!raw || !raw.pool_id) return null;
    return {
      poolId: raw.pool_id,
      tokenX: raw.token_x,
      tokenY: raw.token_y,
      fee: Number(raw.fee),
      pointDelta: Number(raw.point_delta),
      currentPoint: Number(raw.current_point),
      state: raw.state || 'Running'
    };
  }

  async function checkNearDclStorage(accountId: unknown) {
    const acct = String(accountId || '').trim();
    if (!acct) return { registered: false, totalYocto: '0', depositNear: DCL_STORAGE_DEPOSIT_NEAR };
    const contracts = getContracts();
    const bal = contracts && typeof contracts.viewNearContractCall === 'function'
      ? await contracts.viewNearContractCall(DCL_CONTRACT_ID, 'storage_balance_of', { account_id: acct }).catch(() => null) as Record<string, unknown> | null
      : null;
    const registered = Boolean(bal && typeof bal === 'object' && BigInt(String(bal.total || '0')) > 0n);
    return {
      registered,
      totalYocto: (bal && bal.total) ? String(bal.total) : '0',
      depositNear: registered ? 0 : DCL_STORAGE_DEPOSIT_NEAR
    };
  }

  async function fetchNearDclOrders(accountId: unknown) {
    const acct = String(accountId || '').trim();
    if (!acct) return { active: [], history: [], userAssets: {} };
    const contracts = getContracts();
    if (!contracts || typeof contracts.viewNearContractCall !== 'function') {
      return { active: [], history: [], userAssets: {} };
    }
    const [activeRaw, historyRaw, assetsRaw] = await Promise.all([
      contracts.viewNearContractCall(DCL_CONTRACT_ID, 'list_active_orders', { account_id: acct }).catch(() => []),
      contracts.viewNearContractCall(DCL_CONTRACT_ID, 'list_history_orders', { account_id: acct }).catch(() => []),
      contracts.viewNearContractCall(DCL_CONTRACT_ID, 'list_user_assets', { account_id: acct }).catch(() => ({}))
    ]);
    return {
      active: Array.isArray(activeRaw) ? activeRaw : [],
      history: Array.isArray(historyRaw) ? historyRaw : [],
      userAssets: (assetsRaw && typeof assetsRaw === 'object') ? assetsRaw : {}
    };
  }

  const executor = createNearLimitOrderExecutor({
    getContracts,
    fail,
    toBaseUnits,
    fromBaseUnits,
    resolveNearLimitPoolId,
    parsePoolDescriptor,
    resolveSplitTwoTickPoints,
    checkNearDclStorage
  } as unknown as Parameters<typeof createNearLimitOrderExecutor>[0]);

  return {
    DCL_CONTRACT_ID,
    DCL_STORAGE_DEPOSIT_NEAR,
    DCL_STORAGE_DEPOSIT_YOCTO,
    DCL_GAS_RESERVE_NEAR,
    NEAR_DCL_LIMIT_POOLS,
    NEAR_LIMIT_TOKEN_META,
    normalizeNearContract,
    resolveNearLimitPoolIds,
    resolveNearLimitPoolId,
    getNearLimitSellTokens,
    getNearLimitCounterTokens,
    fetchNearDclPoolInfo,
    feeToPointDelta,
    clampDclPoint,
    parsePoolDescriptor,
    priceToDclPoint,
    dclPointToPrice,
    resolveSplitTwoTickPoints,
    checkNearDclStorage,
    ...executor,
    fetchNearDclOrders
  };
}
