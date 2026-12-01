// Domain 层 · NEAR 同链兑换的 Ref Finance SmartRouter 路由（原 030-ref-dex.part.js 内联实现的唯一份）。
// 为什么在 Domain 而不是 Chains：Chains（src/chains/near/ref-dex.mjs）的多路竞速报价是链上事实，
// 这里只是“先查 SmartRouter，没有路由再退到已配置的 DCL 池”这一业务回退顺序，属于兑换用例。
// 端口全部注入：`fetchJson(url, opts, timeoutMs)` 发请求、`quoteDcl(req)` 拿 DCL 报价、`translate(zh, en)` 出文案。

/** SmartRouter 报价 URL：`?amountIn=&tokenIn=&tokenOut=&pathDeep=3&slippage=`（滑点用 4 位小数比例，最小 1bps）。 */
export function buildNearSmartRouterUrl({ baseUrl, amountRaw, tokenIn, tokenOut, slippageBps = 100 } = {}) {
  const slippageDec = (Math.max(1, Number(slippageBps) || 100) / 10000).toFixed(4);
  return `${baseUrl}?amountIn=${encodeURIComponent(String(amountRaw))}`
    + `&tokenIn=${encodeURIComponent(tokenIn)}`
    + `&tokenOut=${encodeURIComponent(tokenOut)}`
    + `&pathDeep=3&slippage=${slippageDec}`;
}

/** 把 SmartRouter 的 routes[].pools[] 摊平成 v2.ref-finance.near 可提交的 actions。 */
export function collectNearSmartRouterActions(routes) {
  const actions = [];
  for (const route of Array.isArray(routes) ? routes : []) {
    const pools = route && Array.isArray(route.pools) ? route.pools : [];
    for (const p of pools) {
      if (!p || p.pool_id === undefined || !p.token_in || !p.token_out) continue;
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
  return actions;
}

/**
 * SmartRouter 响应解析：`result_code !== 0`、无路由、输出金额非正整数一律返回 null（调用方走 DCL 回退）。
 * 解析成功返回 `{ amountOut, minAmountOut, actions, routeData }`，actions 可能为空（由调用方决定是否仍采用）。
 */
export function parseNearSmartRouterData(data) {
  if (!data || Number(data.result_code) !== 0 || !data.result_data) return null;
  const routeData = data.result_data;
  const routes = Array.isArray(routeData.routes) ? routeData.routes : [];
  const amountOut = routeData.amount_out ? String(routeData.amount_out) : '0';
  if (routes.length === 0 || !/^\d+$/.test(amountOut) || BigInt(amountOut) <= 0n) return null;
  const actions = collectNearSmartRouterActions(routes);
  return {
    amountOut,
    minAmountOut: String((routes[0] && routes[0].min_amount_out) || '0'),
    actions,
    routeData
  };
}

/**
 * 只查 SmartRouter 的兑换报价，失败时退到 DCL 池；返回字段与旧分片一致
 * （ok / amountOut / minAmountOut / serviceFeeBps / actions / routeData / error）。
 */
export async function quoteNearSmartRouterPath({
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = 100,
  signal = null,
  smartRouterUrl,
  fetchJson,
  quoteDcl,
  translate
} = {}) {
  const say = typeof translate === 'function' ? translate : (zh, en) => String(en || zh || '');
  const callDcl = async () => {
    if (typeof quoteDcl !== 'function') return null;
    return quoteDcl({ tokenIn, tokenOut, amountRaw, slippageBps, signal }).catch(() => null);
  };

  const url = buildNearSmartRouterUrl({ baseUrl: smartRouterUrl, amountRaw, tokenIn, tokenOut, slippageBps });
  const resp = typeof fetchJson === 'function'
    ? await fetchJson(url, signal ? { signal } : {}, 5500).catch(() => null)
    : null;
  const data = resp && resp.ok ? resp.data : null;
  const parsed = parseNearSmartRouterData(data);

  if (!parsed) {
    const dclQuote = await callDcl();
    if (dclQuote && dclQuote.ok) return dclQuote;
    return {
      ok: false,
      amountOut: null,
      actions: [],
      routeData: null,
      error: (data && data.result_message) || say('Ref 流动性路由不可用', 'Ref Finance route unavailable')
    };
  }

  if (parsed.actions.length === 0) {
    const dclQuote = await callDcl();
    if (dclQuote && dclQuote.ok) return dclQuote;
  }

  return {
    ok: parsed.actions.length > 0,
    amountOut: parsed.amountOut,
    minAmountOut: parsed.minAmountOut,
    serviceFeeBps: 0,
    actions: parsed.actions,
    routeData: parsed.routeData,
    error: null
  };
}
