// Chains 层 · Ref Finance / Rhea DCL：池子解析、报价（SmartRouter / 直连 v2 / 2-hop / 3-hop / DCL）与交换参数构造。
// 设计要点：
// - 只做链上事实：池 ID、报价金额、滑点后的最小输出、可提交的 actions；不做 UI、不做文案字典、不持私钥；
// - 网络能力全部注入：`deps.rpcPost`（NEAR RPC）、`deps.fetchJson`（SmartRouter / list-pools API），
//   并发竞速与报价缓存的实现由调用方注入（`deps.raceWithGraceWindow` / `deps.withQuoteCacheAndDedup`），
//   本模块不重复实现 infra 能力；
// - 池表/合约常量是唯一一份（旧分片只引用，不再自带副本）；
// - 用户文案由 `deps.translate(zh, en)` 注入，错误回退由 `deps.toUserFriendlyError` 注入。

import { viewNearContractCall } from './account.mjs';

export class NearRefDexError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'NearRefDexError';
    this.code = code;
  }
}

export const REF_FINANCE_CONTRACT = 'v2.ref-finance.near';
export const REF_SMART_ROUTER_URL = 'https://smartrouter.ref.finance/findPath';
export const REF_POOL_API_URL = 'https://api.ref.finance/list-pools-by-tokens';
export const DCL_CONTRACT_ID = 'dclv2.ref-labs.near';
export const WRAP_NEAR_CONTRACT = 'wrap.near';
export const NEAR_USDC_CONTRACT = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
export const REF_HUB_TOKENS = Object.freeze(['token.rhealab.near', WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT]);

/** 已知 Ref v2 池（按 token 对排序后的 key）。命中则省掉一次 list-pools API 请求。 */
export const KNOWN_REF_V2_POOLS = Object.freeze({
  'otoken.rhealab.near|token.rhealab.near': 6573,
  'token.rhealab.near|xtoken.rhealab.near': 6472,
  'lst.rhealab.near|wrap.near': 6494,
  'otoken.rhealab.near|wrap.near': 6574,
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near': 6484,
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|prl.omft.near': 9010,
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near': 4512,
  'meta-pool.near|wrap.near': 3514,
  'linear-protocol.near|wrap.near': 3515
});

/** 已配置的 Rhea CLMM 池（`tokenIn|tokenOut` → pool_id 列表；pool_id 自带费率档位后缀）。 */
export const NEAR_DCL_POOLS = Object.freeze({
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near|2000'
  ],
  'qtc.omft.near|wrap.near': ['qtc.omft.near|wrap.near|10000'],
  'otoken.rhealab.near|token.rhealab.near': ['otoken.rhealab.near|token.rhealab.near|10000'],
  'token.rhealab.near|xtoken.rhealab.near': ['token.rhealab.near|xtoken.rhealab.near|400'],
  'lst.rhealab.near|token.rhealab.near': ['lst.rhealab.near|token.rhealab.near|2000'],
  'token.rhealab.near|wrap.near': [
    'token.rhealab.near|wrap.near|2000',
    'token.rhealab.near|wrap.near|100',
    'token.rhealab.near|wrap.near|10000'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near|100'
  ],
  'qtc.omft.near|token.rhealab.near': ['qtc.omft.near|token.rhealab.near|2000'],
  'otoken.rhealab.near|wrap.near': ['otoken.rhealab.near|wrap.near|100'],
  'lst.rhealab.near|wrap.near': ['lst.rhealab.near|wrap.near|100']
});

const defaultTranslate = (zh, en) => String(en || zh || '');
const say = (translate, zh, en) => (typeof translate === 'function' ? translate : defaultTranslate)(zh, en);

/** 报价缓存（按 token 对），5 分钟有效；命中即免掉 list-pools 请求。 */
const _refV2PoolIdCache = new Map();
const REF_POOL_CACHE_TTL_MS = 300_000;

/** 只读调用：统一从 deps 取 rpcPost，避免每个报价函数各写一遍 RPC 组装。 */
function callView(deps, contractId, methodName, args, signal) {
  return viewNearContractCall({
    rpcPost: deps && deps.rpcPost,
    contractId,
    methodName,
    args,
    timeoutMs: 5000,
    signal
  });
}

/** 代币 ID 归一：`near` / `nep141:wrap.near` 一律视为 wrap.near（原生 NEAR 的 NEP-141 形态）。 */
export function normalizeNearRefTokenContract(tokenId) {
  const s = String(tokenId || '').trim();
  if (!s || s.toLowerCase() === 'near' || s === 'nep141:wrap.near') return WRAP_NEAR_CONTRACT;
  if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
  if (s.startsWith('nep141:')) return s.slice('nep141:'.length);
  return s;
}

/** 交易对 → 已配置的 DCL 池 ID 列表（双向匹配；同币种返回空）。 */
export function resolveNearDclPoolIds(inId, outId, dclPools = NEAR_DCL_POOLS) {
  if (!inId || !outId || inId === outId) return [];
  const pools = dclPools && typeof dclPools === 'object' ? dclPools : {};
  const hit = pools[`${inId}|${outId}`] || pools[`${outId}|${inId}`];
  if (!hit) return [];
  return Array.isArray(hit) ? hit : [hit];
}

/**
 * 滑点后最小输出：`floor(amountOut * (10000 - bps) / 10000)`。
 * bps 夹在 1..5000（0 会被当成 100，超过 50% 视为 50%）。
 */
export function computeSlippageMinAmount(amountOutStr, slippageBps = 100) {
  const out = BigInt(String(amountOutStr || '0'));
  if (out <= 0n) return '0';
  const clampedBps = Math.max(1, Math.min(5000, Number(slippageBps) || 100));
  return ((out * BigInt(10000 - clampedBps)) / 10000n).toString();
}

function quoteFailure(translate, { isDcl = false, dclContract = '', poolIds = [], zh, en, extra = {} }) {
  return {
    ok: false,
    ...(isDcl ? { isDcl: true, dclContract } : {}),
    poolIds,
    amountOut: null,
    minAmountOut: '0',
    error: say(translate, zh, en),
    ...extra
  };
}

/**
 * Rhea / Ref CLMM（`dclv2.ref-labs.near`）报价：对每个已配置池调用只读 `quote`，取输出最高的一档。
 */
export async function quoteNearDclPoolSwap({
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = 100,
  signal = null,
  deps = {}
} = {}) {
  const dclContract = deps.dclContractId || DCL_CONTRACT_ID;
  const translate = deps.translate;
  const inId = normalizeNearRefTokenContract(tokenIn);
  const outId = normalizeNearRefTokenContract(tokenOut);
  const amtStr = String(amountRaw || '0').trim();
  if (!inId || !outId || inId === outId || !/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    return quoteFailure(translate, {
      isDcl: true, dclContract, zh: '报价参数无效', en: 'Invalid quote parameters'
    });
  }
  const poolIdsList = resolveNearDclPoolIds(inId, outId, deps.dclPools);
  if (poolIdsList.length === 0) {
    return quoteFailure(translate, {
      isDcl: true, dclContract, zh: '未配置该交易对 DCL 池', en: 'No DCL pool configured for this pair'
    });
  }

  try {
    const results = await Promise.all(
      poolIdsList.map(async (poolId) => {
        const qRes = await callView(deps, dclContract, 'quote', {
          pool_ids: [poolId],
          input_token: inId,
          output_token: outId,
          input_amount: amtStr
        }, signal).catch(() => null);
        const outAmt = qRes && qRes.amount !== undefined ? String(qRes.amount) : '0';
        if (!/^\d+$/.test(outAmt) || BigInt(outAmt) <= 0n) return null;
        return { poolId, outAmt, outBig: BigInt(outAmt) };
      })
    );
    const valid = results.filter(Boolean).sort((a, b) => (b.outBig > a.outBig ? 1 : b.outBig < a.outBig ? -1 : 0));
    if (valid.length === 0) {
      return quoteFailure(translate, {
        isDcl: true,
        dclContract,
        poolIds: [poolIdsList[0]],
        zh: '流动池暂无可用报价',
        en: 'Liquidity pool returned zero quote'
      });
    }
    const best = valid[0];
    const outAmt = best.outAmt;
    const minAmountOut = computeSlippageMinAmount(outAmt, slippageBps);
    return {
      ok: true,
      isDcl: true,
      dclContract,
      contractId: dclContract,
      label: 'Rhea CLMM (dclv2.ref-labs.near)',
      routeSource: 'Ref DCL',
      poolIds: [best.poolId],
      tokenIn: inId,
      tokenOut: outId,
      amountIn: amtStr,
      amountOut: outAmt,
      minAmountOut,
      serviceFeeBps: 0,
      actions: [],
      routeData: { isDcl: true, poolIds: [best.poolId], amount_out: outAmt, min_amount_out: minAmountOut },
      error: null
    };
  } catch (err) {
    const fallback = say(deps.translate, '获取报价失败，请稍后重试', 'Failed to fetch quote. Please try again.');
    const message = typeof deps.toUserFriendlyError === 'function'
      ? deps.toUserFriendlyError(err, '获取报价失败，请稍后重试', 'Failed to fetch quote. Please try again.')
      : fallback;
    return quoteFailure(deps.translate, {
      isDcl: true, dclContract, poolIds: [poolIdsList[0]], zh: message, en: message
    });
  }
}

/** token 对 → Ref v2 池 ID（先查已知表，再落到 list-pools API 并按 TVL 选最高）。 */
export async function resolveKnownOrApiRefV2PoolId(tokenA, tokenB, allowApiLookup = true, signal = null, deps = {}) {
  if (!tokenA || !tokenB || tokenA === tokenB) return null;
  const sortedKey = [tokenA, tokenB].sort().join('|');
  const knownPools = deps.knownPools || KNOWN_REF_V2_POOLS;
  if (knownPools[sortedKey] !== undefined) return knownPools[sortedKey];
  if (!allowApiLookup) return null;
  const cached = _refV2PoolIdCache.get(sortedKey);
  if (cached && Date.now() - cached.ts < REF_POOL_CACHE_TTL_MS) return cached.id;
  try {
    const apiUrl = deps.poolApiUrl || REF_POOL_API_URL;
    const url = `${apiUrl}?token0=${encodeURIComponent(tokenA)}&token1=${encodeURIComponent(tokenB)}`;
    const fetchJson = deps.fetchJson;
    if (typeof fetchJson !== 'function') return null;
    const res = await fetchJson(url, signal ? { signal } : {}, 5000).catch(() => null);
    if (!Array.isArray(res) || res.length === 0) return null;
    const sorted = [...res].sort((a, b) => Number(b.tvl || 0) - Number(a.tvl || 0));
    const topId = Number(sorted[0] && sorted[0].id);
    const validId = Number.isFinite(topId) && topId >= 0 ? topId : null;
    if (validId !== null) _refV2PoolIdCache.set(sortedKey, { id: validId, ts: Date.now() });
    return validId;
  } catch (_) {
    return null;
  }
}

/** 直连 v2.ref-finance.near 单池报价（`get_return`）→ 可提交的 Swap action。 */
export async function quoteDirectRefV2SingleHop({
  poolId,
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = 100,
  signal = null,
  deps = {}
} = {}) {
  if (poolId === null || poolId === undefined) return null;
  const inId = tokenIn;
  const outId = tokenOut;
  const amtStr = String(amountRaw || '0');
  const retStr = await callView(deps, REF_FINANCE_CONTRACT, 'get_return', {
    pool_id: Number(poolId),
    token_in: inId,
    amount_in: amtStr,
    token_out: outId
  }, signal).catch(() => null);
  const outAmt = retStr !== null && retStr !== undefined ? String(retStr).trim() : '';
  if (!/^\d+$/.test(outAmt) || BigInt(outAmt) <= 0n) return null;
  const minOut = computeSlippageMinAmount(outAmt, slippageBps);
  const actions = [{
    pool_id: Number(poolId),
    token_in: inId,
    token_out: outId,
    amount_in: amtStr,
    min_amount_out: minOut
  }];
  return {
    ok: true,
    label: `Ref Finance V2 (#${poolId})`,
    routeSource: 'Ref Finance',
    contractId: REF_FINANCE_CONTRACT,
    tokenIn: inId,
    tokenOut: outId,
    amountIn: amtStr,
    amountOut: outAmt,
    minAmountOut: minOut,
    serviceFeeBps: 0,
    actions,
    routeData: { directPoolId: Number(poolId), actions, amount_out: outAmt },
    error: null
  };
}

/**
 * 综合报价：SmartRouter + 直连已知池 + Rhea DCL 三路并发竞速，
 * 全部失败后再走 动态池 / 2-hop（经 hub）/ 3-hop（经两个 hub）逐级回退，最后回到 DCL。
 * 返回字段与旧层完全一致（label / routeSource / actions / routeData / minAmountOut …）。
 */
export async function quoteNearRefFinanceSwap({
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = 100,
  signal = null,
  deps = {}
} = {}) {
  const translate = deps.translate;
  const inId = normalizeNearRefTokenContract(tokenIn);
  const outId = normalizeNearRefTokenContract(tokenOut);
  const amtStr = String(amountRaw || '0').trim();
  if (!inId || !outId || inId === outId) {
    return {
      ok: false,
      label: 'Ref Finance',
      amountOut: null,
      actions: [],
      routeData: null,
      error: say(translate, '请选择不同的 NEAR 代币', 'Select distinct NEAR tokens')
    };
  }
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    return {
      ok: false,
      label: 'Ref Finance',
      amountOut: null,
      actions: [],
      routeData: null,
      error: say(translate, '兑换数量必须大于 0', 'Amount must be positive')
    };
  }

  const slipVal = Number(slippageBps) || 100;
  const refCacheKey = `nearRef:${inId}:${outId}:${amtStr}:${slipVal}`;
  const dedupe = typeof deps.withQuoteCacheAndDedup === 'function'
    ? deps.withQuoteCacheAndDedup
    : (key, ttl, fn) => Promise.resolve().then(fn);
  return dedupe(refCacheKey, 10_000, async () => {
    const slippageDec = (Math.max(1, slipVal) / 10000).toFixed(4);
    const smartRouterUrl = deps.smartRouterUrl || REF_SMART_ROUTER_URL;
    const url = `${smartRouterUrl}?amountIn=${encodeURIComponent(amtStr)}&tokenIn=${encodeURIComponent(inId)}&tokenOut=${encodeURIComponent(outId)}&pathDeep=3&slippage=${slippageDec}`;
    const fetchJson = deps.fetchJson;

    const knownPoolId = await resolveKnownOrApiRefV2PoolId(inId, outId, false, signal, deps);
    const hasDclPool = resolveNearDclPoolIds(inId, outId, deps.dclPools).length > 0;
    const stage1Ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const mergedSig = (stage1Ctrl && signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function')
      ? AbortSignal.any([signal, stage1Ctrl.signal])
      : (stage1Ctrl ? stage1Ctrl.signal : signal);
    let onExtAbort = null;
    if (stage1Ctrl && signal && (!mergedSig || mergedSig === stage1Ctrl.signal)) {
      if (signal.aborted) stage1Ctrl.abort();
      else {
        onExtAbort = () => stage1Ctrl.abort();
        signal.addEventListener('abort', onExtAbort, { once: true });
      }
    }

    try {
      const smartRouterPromise = typeof fetchJson === 'function'
        ? fetchJson(url, { signal: mergedSig }, 5000).catch(() => null)
        : Promise.resolve(null);
      const directKnownPromise = knownPoolId !== null
        ? quoteDirectRefV2SingleHop({
          poolId: knownPoolId, tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal: mergedSig, deps
        }).catch(() => null)
        : Promise.resolve(null);
      const dclStage1Promise = hasDclPool
        ? quoteNearDclPoolSwap({
          tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal: mergedSig, deps
        }).catch(() => null)
        : Promise.resolve(null);

      const parseSmartRouter = (data) => {
        if (!data || Number(data.result_code) !== 0 || !data.result_data) return null;
        const rData = data.result_data;
        const routes = Array.isArray(rData.routes) ? rData.routes : [];
        const amountOut = rData.amount_out ? String(rData.amount_out) : '0';
        const actions = [];
        for (const route of routes) {
          const pools = Array.isArray(route.pools) ? route.pools : [];
          for (const p of pools) {
            if (p.pool_id === undefined || !p.token_in || !p.token_out) continue;
            const act = {
              pool_id: Number(p.pool_id),
              token_in: String(p.token_in),
              token_out: String(p.token_out),
              min_amount_out: String(p.min_amount_out || '0')
            };
            if (p.amount_in && String(p.amount_in) !== '0') act.amount_in = String(p.amount_in);
            actions.push(act);
          }
        }
        if (actions.length > 0 && /^\d+$/.test(amountOut) && BigInt(amountOut) > 0n) {
          return {
            ok: true,
            label: 'Ref Finance (v2.ref-finance.near)',
            routeSource: 'Ref Finance',
            contractId: REF_FINANCE_CONTRACT,
            tokenIn: inId,
            tokenOut: outId,
            amountIn: amtStr,
            amountOut,
            minAmountOut: String((routes[0] && routes[0].min_amount_out) || '0'),
            serviceFeeBps: 0,
            actions,
            routeData: rData,
            error: null
          };
        }
        return null;
      };

      const race = typeof deps.raceWithGraceWindow === 'function'
        ? deps.raceWithGraceWindow
        : (promises) => Promise.allSettled(promises);
      const [srRace, dirRace, dclRace] = await race(
        [smartRouterPromise, directKnownPromise, dclStage1Promise],
        (v) => Boolean(v && ((v.ok && v.amountOut) || parseSmartRouter(v))),
        1500,
        5500,
        stage1Ctrl
      );

      const srData = srRace && srRace.status === 'fulfilled' ? srRace.value : null;
      const smartRouterBest = parseSmartRouter(srData);
      const directKnownRes = dirRace && dirRace.status === 'fulfilled' ? dirRace.value : null;
      const dclStage1Res = dclRace && dclRace.status === 'fulfilled' ? dclRace.value : null;

      // Stage 1 fast-path：任一来源给出有效路由就取最高，跳过逐级回退。
      const stage1Candidates = [smartRouterBest, directKnownRes, dclStage1Res].filter((c) => c && c.ok && c.amountOut);
      if (stage1Candidates.length > 0) {
        stage1Candidates.sort((a, b) => {
          const x = BigInt(a.amountOut);
          const y = BigInt(b.amountOut);
          return y > x ? 1 : (y < x ? -1 : 0);
        });
        return { serviceFeeBps: 0, ...stage1Candidates[0] };
      }

      // SmartRouter 失败后的回退：动态池 + 2-hop + 3-hop + DCL。
      const refCandidates = [...stage1Candidates];

      if (knownPoolId === null && !(signal && signal.aborted)) {
        const apiPoolId = await resolveKnownOrApiRefV2PoolId(inId, outId, true, signal, deps);
        if (apiPoolId !== null) {
          const dynRes = await quoteDirectRefV2SingleHop({
            poolId: apiPoolId, tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal, deps
          }).catch(() => null);
          if (dynRes) refCandidates.push(dynRes);
        }
      }

      const hubs = Array.isArray(deps.hubs) && deps.hubs.length > 0 ? deps.hubs : REF_HUB_TOKENS;
      const twoHopResults = (signal && signal.aborted)
        ? []
        : await Promise.all(hubs.map(async (mid) => {
          if (mid === inId || mid === outId) return null;
          try {
            const [pid1, pid2] = await Promise.all([
              resolveKnownOrApiRefV2PoolId(inId, mid, true, signal, deps),
              resolveKnownOrApiRefV2PoolId(mid, outId, true, signal, deps)
            ]);
            if (pid1 === null || pid2 === null) return null;
            const hop1 = await quoteDirectRefV2SingleHop({
              poolId: pid1, tokenIn: inId, tokenOut: mid, amountRaw: amtStr, slippageBps: slipVal, signal, deps
            });
            if (!hop1) return null;
            const hop2 = await quoteDirectRefV2SingleHop({
              poolId: pid2, tokenIn: mid, tokenOut: outId, amountRaw: hop1.amountOut, slippageBps: slipVal, signal, deps
            });
            if (!hop2) return null;
            const actions = [
              { pool_id: Number(pid1), token_in: inId, token_out: mid, amount_in: amtStr, min_amount_out: '0' },
              { pool_id: Number(pid2), token_in: mid, token_out: outId, min_amount_out: hop2.minAmountOut }
            ];
            return {
              ok: true,
              label: `Ref Finance V2 (#${pid1}➔#${pid2})`,
              routeSource: 'Ref Finance',
              contractId: REF_FINANCE_CONTRACT,
              tokenIn: inId,
              tokenOut: outId,
              amountIn: amtStr,
              amountOut: hop2.amountOut,
              minAmountOut: hop2.minAmountOut,
              actions,
              routeData: { direct2Hop: [pid1, pid2], actions, amount_out: hop2.amountOut },
              error: null
            };
          } catch (_) {
            return null;
          }
        }));
      twoHopResults.forEach((r) => { if (r) refCandidates.push(r); });

      // 3-hop 只走已知池（如 PRL -> USDC -> RHEA -> oRHEA），由 Ref 原子执行多条 action。
      const threeHopJobs = [];
      if (!(signal && signal.aborted)) {
        for (const h1 of hubs) {
          for (const h2 of hubs) {
            if (h1 === h2 || h1 === inId || h1 === outId || h2 === inId || h2 === outId) continue;
            threeHopJobs.push((async () => {
              try {
                const [p1, p2, p3] = await Promise.all([
                  resolveKnownOrApiRefV2PoolId(inId, h1, false, signal, deps),
                  resolveKnownOrApiRefV2PoolId(h1, h2, false, signal, deps),
                  resolveKnownOrApiRefV2PoolId(h2, outId, false, signal, deps)
                ]);
                if (p1 === null || p2 === null || p3 === null) return null;
                const q1 = await quoteDirectRefV2SingleHop({
                  poolId: p1, tokenIn: inId, tokenOut: h1, amountRaw: amtStr, slippageBps: slipVal, signal, deps
                });
                if (!q1) return null;
                const q2 = await quoteDirectRefV2SingleHop({
                  poolId: p2, tokenIn: h1, tokenOut: h2, amountRaw: q1.amountOut, slippageBps: slipVal, signal, deps
                });
                if (!q2) return null;
                const q3 = await quoteDirectRefV2SingleHop({
                  poolId: p3, tokenIn: h2, tokenOut: outId, amountRaw: q2.amountOut, slippageBps: slipVal, signal, deps
                });
                if (!q3) return null;
                const actions = [
                  { pool_id: Number(p1), token_in: inId, token_out: h1, amount_in: amtStr, min_amount_out: '0' },
                  { pool_id: Number(p2), token_in: h1, token_out: h2, min_amount_out: '0' },
                  { pool_id: Number(p3), token_in: h2, token_out: outId, min_amount_out: q3.minAmountOut }
                ];
                return {
                  ok: true,
                  label: `Ref Finance V2 (#${p1}➔#${p2}➔#${p3})`,
                  routeSource: 'Ref Finance',
                  contractId: REF_FINANCE_CONTRACT,
                  tokenIn: inId,
                  tokenOut: outId,
                  amountIn: amtStr,
                  amountOut: q3.amountOut,
                  minAmountOut: q3.minAmountOut,
                  actions,
                  routeData: { direct3Hop: [p1, p2, p3], actions, amount_out: q3.amountOut },
                  error: null
                };
              } catch (_) {
                return null;
              }
            })());
          }
        }
      }
      (await Promise.all(threeHopJobs)).forEach((r) => { if (r) refCandidates.push(r); });

      if (refCandidates.length > 0) {
        refCandidates.sort((a, b) => {
          const x = BigInt(a.amountOut);
          const y = BigInt(b.amountOut);
          return y > x ? 1 : (y < x ? -1 : 0);
        });
        return { serviceFeeBps: 0, ...refCandidates[0] };
      }
      if (hasDclPool) {
        const dclFallback = await quoteNearDclPoolSwap({
          tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal, deps
        }).catch(() => null);
        if (dclFallback && dclFallback.ok) return dclFallback;
      }

      const fallbackZh = '暂无可用流动性路径，请稍后重试';
      const fallbackEn = 'No liquidity route found. Please try again.';
      return {
        ok: false,
        label: 'Ref Finance',
        amountOut: null,
        actions: [],
        routeData: null,
        error: typeof deps.toUserFriendlyError === 'function'
          ? deps.toUserFriendlyError(srData && srData.result_message, fallbackZh, fallbackEn)
          : (srData && srData.result_message ? String(srData.result_message) : say(translate, fallbackZh, fallbackEn))
      };
    } finally {
      if (signal && onExtAbort) {
        try { signal.removeEventListener('abort', onExtAbort); } catch (_) {}
      }
    }
  });
}
