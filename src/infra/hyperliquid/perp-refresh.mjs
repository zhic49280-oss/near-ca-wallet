/**
 * Infra · Hyperliquid 永续数据刷新执行器（网络 + 去重 + 过期判定）。
 *
 * 旧分片 162 的 `refreshPerpDataAsync` 里，除了 UI 的按钮 loading / toast / state 写入，
 * 还有一块纯网络编排：同钱包并发去重、按钱包切换强制新建、序号过期丢弃、行情 30s TTL。
 * 这里把它抽成可注入端口的执行器：Infra 只关心「取数 + 时序」，不知道 state、DOM 或 toast。
 *
 * 端口（必须由调用方注入，Infra 不 import 任何上层）：
 * - fetchMarkets(): Promise<markets | null>
 * - fetchAccount(addr): Promise<account | null>
 * - resolveAddress?(): Promise<string | null>（可选异步解析发送地址，确保同帧调用也能立即命中去重）
 * 返回：{ status, markets, account, address, fetched, fetchedMarkets }；status ∈
 *   'no_ports'（无端口/地址缺失，未发请求）| 'stale'（序号过期，结果丢弃）| 'ok'
 */

export const PERP_MARKET_TTL_MS = 30_000;
/** 单次取数上限：请求挂住时必须让在途去重解锁，否则面板会永久停在「正在加载」。 */
export const PERP_REQUEST_TIMEOUT_MS = 12_000;

/** 给取数 Promise 加硬上限：超时或拒绝一律退化为 null，保证 job 一定 settle。 */
function withDeadline(promise, ms, fallback = null) {
  if (!promise || typeof promise.then !== 'function') return Promise.resolve(fallback);
  if (!(ms > 0)) return promise.catch(() => fallback);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(fallback), ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
    promise.then((value) => finish(value), () => finish(fallback));
  });
}

export function createPerpRefreshRunner({ now = () => Date.now(), marketTtlMs = PERP_MARKET_TTL_MS, requestTimeoutMs = PERP_REQUEST_TIMEOUT_MS } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  const ttl = Number(marketTtlMs) > 0 ? Number(marketTtlMs) : PERP_MARKET_TTL_MS;
  const deadline = Number(requestTimeoutMs) > 0 ? Number(requestTimeoutMs) : PERP_REQUEST_TIMEOUT_MS;
  let inFlight = null;
  let inFlightWalletId = null;
  let seq = 0;

  function isStale(token) {
    return !token || token.seq !== seq;
  }

  /**
   * 执行一次刷新。force=true 重新取行情并跳过在途去重（用户点刷新必须真的打网络）。
   * ctx: { walletId, address, resolveAddress, force, hasMarkets, lastMarketSyncTs, fetchMarkets, fetchAccount }
   */
  function run(ctx = {}) {
    const walletId = ctx.walletId || null;
    const address = ctx.address || null;
    const hasResolver = typeof ctx.resolveAddress === 'function';
    const force = Boolean(ctx.force);
    const differentWallet = Boolean(walletId && inFlightWalletId && inFlightWalletId !== walletId);
    if (!force && inFlight && !differentWallet) return inFlight;

    const token = { seq: ++seq };
    if (!walletId) return Promise.resolve({ status: 'no_ports', markets: null, account: null, address: null, fetched: false });

    const startedAt = clock();
    const hasMarkets = Boolean(ctx.hasMarkets);
    const lastSync = Number(ctx.lastMarketSyncTs) || 0;
    const needMarkets = force || !hasMarkets || (startedAt - lastSync > ttl);
    const wantAccount = Boolean(address || hasResolver);
    if (!needMarkets && !wantAccount) {
      return Promise.resolve({ status: 'no_ports', markets: null, account: null, address: null, fetched: false });
    }

    const job = (async () => {
      const marketsPromise = needMarkets && typeof ctx.fetchMarkets === 'function'
        ? withDeadline(ctx.fetchMarkets(), deadline)
        : Promise.resolve(null);
      let resolvedAddr = address;
      if (hasResolver) {
        resolvedAddr = await withDeadline(ctx.resolveAddress(), deadline, address);
      }
      const accountPromise = resolvedAddr && typeof ctx.fetchAccount === 'function'
        ? withDeadline(ctx.fetchAccount(resolvedAddr), deadline)
        : Promise.resolve(null);
      const [markets, account] = await Promise.all([marketsPromise, accountPromise]);
      if (isStale(token)) return { status: 'stale', markets: null, account: null, address: resolvedAddr || null, fetched: false };
      return {
        status: 'ok',
        markets: Array.isArray(markets) && markets.length > 0 ? markets : null,
        account: account || null,
        address: resolvedAddr || null,
        fetched: Boolean(markets || account),
        fetchedMarkets: Boolean(needMarkets && markets)
      };
    })();

    if (!force) {
      inFlightWalletId = walletId;
      let wrapped = null;
      wrapped = job.finally(() => {
        if (inFlight === wrapped) {
          inFlight = null;
          inFlightWalletId = null;
        }
      });
      inFlight = wrapped;
      return wrapped;
    }
    return job;
  }

  /** 钱包切换 / 登出时丢弃在途结果：旧请求晚到不会写回新钱包。 */
  function reset() {
    seq += 1;
    inFlight = null;
    inFlightWalletId = null;
  }

  return { run, reset, isStale, get inFlight() { return inFlight; }, get seq() { return seq; } };
}
