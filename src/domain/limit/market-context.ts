// Domain 层 · 限价单行情上下文取数策略（端口注入：本模块不发 HTTP、不读 State、不写 DOM）。
//
// 目标：把「每个链用哪个来源当实时参考价」这条策略从旧分片搬到 Domain，旧层只剩
// 适配器端口注入 + State 落笔。参考价一律来自真实来源（DCL 池子当前点 → Ref 报价 →
// Solana Jupiter → EVM DEX 报价 → 代币行情比值），全部失败时返回 null（界面显示 `--`），
// 绝不回填默认价。
//
// 端口（ports）：
// - supportsEvm: boolean —— 该链是否走 CoW/EVM 分支（由适配器判定）
// - ensureEthers: () => Promise —— EVM 前置依赖加载
// - resolvePoolId(sellContract, buyContract) => string
// - fetchPool(poolId) => Promise<object|null>
// - checkStorage(sender) => Promise<{registered:boolean}|null>
// - pointToPrice({ point, sellToken, poolId, poolInfo, sellDecimals, buyDecimals }) => number
// - toBaseUnits(amountText, decimals) => string
// - fromBaseUnits(raw, decimals) => string
// - quoteNearRef({ tokenIn, tokenOut, amountRaw, slippageBps }) => Promise<object|null>
// - quoteSolana({ inputMint, outputMint, amountRaw, slippageBps }) => Promise<object|null>
// - quoteEvm({ chainKey, srcToken, destToken, srcDecimals, destDecimals, amountRaw, fromAddress }) => Promise<object|null>
// - checkEvmAllowance({ chainKey, owner, tokenAddress }) => Promise<bigint|string|null>
// - resolveEvmOwner(wallet) => string
// - tokenPrice(token) => number|null

const QUOTE_SLIPPAGE_BPS = 100;

/** DCL 池子状态（只读取 currentPoint，其余字段原样透传）。 */
export interface LimitPoolState {
  currentPoint?: unknown;
  [field: string]: unknown;
}

/** 存储注册查询结果。 */
export interface LimitStorageState {
  registered?: unknown;
  [field: string]: unknown;
}

/** 聚合器/Ref 报价结果（字段名各链不同，缺失即为无报价）。 */
export interface LimitQuoteResult {
  ok?: unknown;
  amountOut?: unknown;
  outAmount?: unknown;
  destAmountRaw?: unknown;
  [field: string]: unknown;
}

/** 钱包记录（只读取取数用到的地址字段）。 */
export interface LimitMarketWallet {
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  solAddress?: string | null;
  [field: string]: unknown;
}

/** 代币（只读取合约地址与精度）。 */
export interface LimitMarketToken {
  contractAddress?: string | null;
  decimals?: unknown;
  [field: string]: unknown;
}

/** 行情上下文端口（链适配器注入；同步或异步返回都接受）。 */
export interface LimitMarketPorts {
  supportsEvm?: boolean;
  ensureEthers?: () => unknown;
  resolvePoolId?: (sellContract: unknown, buyContract: unknown) => unknown;
  fetchPool?: (poolId: unknown) => LimitPoolState | null | Promise<LimitPoolState | null>;
  checkStorage?: (sender: unknown) => LimitStorageState | null | Promise<LimitStorageState | null>;
  pointToPrice?: (args: {
    point: number;
    sellToken?: string | null;
    poolId: unknown;
    poolInfo: LimitPoolState | null;
    sellDecimals: unknown;
    buyDecimals: unknown;
  }) => unknown;
  toBaseUnits?: (amountText: string, decimals: unknown) => string;
  fromBaseUnits?: (raw: unknown, decimals: unknown) => unknown;
  quoteNearRef?: (args: {
    tokenIn?: string | null;
    tokenOut?: string | null;
    amountRaw: string;
    slippageBps: number;
  }) => LimitQuoteResult | null | Promise<LimitQuoteResult | null>;
  quoteSolana?: (args: {
    inputMint?: string | null;
    outputMint?: string | null;
    amountRaw: string;
    slippageBps: number;
  }) => LimitQuoteResult | null | Promise<LimitQuoteResult | null>;
  quoteEvm?: (args: {
    chainKey: string;
    srcToken?: string | null;
    destToken?: string | null;
    srcDecimals: unknown;
    destDecimals: unknown;
    amountRaw: string | null;
    fromAddress: string | null;
  }) => LimitQuoteResult | null | Promise<LimitQuoteResult | null>;
  checkEvmAllowance?: (args: { chainKey: string; owner: string; tokenAddress?: string | null }) => unknown;
  resolveEvmOwner?: (wallet: LimitMarketWallet) => string | null;
  tokenPrice?: (token: LimitMarketToken | null) => number | null | undefined;
  [field: string]: unknown;
}

/** 行情上下文取数结果：stale=true 时调用方必须丢弃全部结果。 */
export interface LimitMarketContextResult {
  stale: boolean;
  patch: Record<string, unknown>;
}

function positiveOrNull(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * 按链取「1 个卖出币换多少买入币」的实时参考价，并顺带取回池子状态 / 存储注册 / EVM 授权额度。
 *
 * stale=true 表示请求期间用户已换链/换钱包/换币对，旧层必须丢弃全部结果（patch 为空）；
 * 否则 patch 只含真实取到的字段。
 */
export async function loadLimitMarketContext({
  chain = 'near',
  wallet = null,
  sellToken = null,
  buyToken = null,
  isStale = null,
  ports = {}
}: {
  chain?: string;
  wallet?: LimitMarketWallet | null;
  sellToken?: LimitMarketToken | null;
  buyToken?: LimitMarketToken | null;
  isStale?: (() => unknown) | null;
  ports?: LimitMarketPorts | null;
} = {}): Promise<LimitMarketContextResult> {
  const p: LimitMarketPorts = ports || {};
  const stale = (): boolean => {
    if (typeof isStale !== 'function') return false;
    try {
      return Boolean(isStale());
    } catch (_) {
      return true;
    }
  };
  const patch: Record<string, unknown> = {};
  if (!wallet || !sellToken || !buyToken) return { stale: false, patch };
  const chainKey = String(chain || 'near').toLowerCase();

  if (p.supportsEvm && typeof p.ensureEthers === 'function') {
    try {
      await p.ensureEthers();
    } catch (_) { /* 依赖加载失败按「无报价」继续 */ }
    if (stale()) return { stale: true, patch: {} };
  }

  let liveRate: number | null = null;
  if (chainKey === 'near') {
    const sender = wallet.nearNamedAccount || wallet.nearAddress;
    const poolId = typeof p.resolvePoolId === 'function'
      ? p.resolvePoolId(sellToken.contractAddress, buyToken.contractAddress)
      : null;
    const [poolInfo, storageState] = await Promise.all([
      poolId && typeof p.fetchPool === 'function' && p.fetchPool ? Promise.resolve(p.fetchPool(poolId)).catch(() => null) : Promise.resolve(null),
      sender && typeof p.checkStorage === 'function' && p.checkStorage ? Promise.resolve(p.checkStorage(sender)).catch(() => null) : Promise.resolve(null)
    ]);
    if (stale()) return { stale: true, patch: {} };
    if (poolInfo) patch.poolInfo = poolInfo;
    if (storageState) patch.dclStorageRegistered = Boolean(storageState.registered);
    const rawPoint = poolInfo && poolInfo.currentPoint !== undefined && poolInfo.currentPoint !== null
      ? poolInfo.currentPoint
      : null;
    const hasCurrentPoint = rawPoint !== null && String(rawPoint).trim() !== '' && Number.isFinite(Number(rawPoint));
    if (hasCurrentPoint && typeof p.pointToPrice === 'function') {
      try {
        const dclRate = p.pointToPrice({
          point: Number(rawPoint),
          sellToken: sellToken.contractAddress,
          poolId,
          poolInfo,
          sellDecimals: sellToken.decimals,
          buyDecimals: buyToken.decimals
        });
        liveRate = positiveOrNull(dclRate);
      } catch (_) { /* 点价失败按缺失处理，继续回落报价 */ }
    }
    if (liveRate === null && typeof p.quoteNearRef === 'function' && typeof p.toBaseUnits === 'function' && typeof p.fromBaseUnits === 'function') {
      const oneUnit = p.toBaseUnits('1', sellToken.decimals);
      const refQuote = await Promise.resolve(p.quoteNearRef({
        tokenIn: sellToken.contractAddress,
        tokenOut: buyToken.contractAddress,
        amountRaw: oneUnit,
        slippageBps: QUOTE_SLIPPAGE_BPS
      })).catch(() => null);
      if (refQuote && refQuote.ok && refQuote.amountOut) {
        liveRate = positiveOrNull(p.fromBaseUnits(refQuote.amountOut, buyToken.decimals));
      }
    }
  } else if (chainKey === 'sol') {
    if (typeof p.quoteSolana === 'function' && typeof p.toBaseUnits === 'function' && typeof p.fromBaseUnits === 'function') {
      const oneUnit = p.toBaseUnits('1', sellToken.decimals);
      const quote = await Promise.resolve(p.quoteSolana({
        inputMint: sellToken.contractAddress,
        outputMint: buyToken.contractAddress,
        amountRaw: oneUnit,
        slippageBps: QUOTE_SLIPPAGE_BPS
      })).catch(() => null);
      if (quote && quote.outAmount) {
        liveRate = positiveOrNull(p.fromBaseUnits(String(quote.outAmount), buyToken.decimals));
      }
    }
  } else if (p.supportsEvm) {
    const owner = typeof p.resolveEvmOwner === 'function' ? p.resolveEvmOwner(wallet) : null;
    const oneUnit = typeof p.toBaseUnits === 'function' ? p.toBaseUnits('1', sellToken.decimals) : null;
    const [allowance, quote] = await Promise.all([
      owner && typeof p.checkEvmAllowance === 'function'
        ? Promise.resolve(p.checkEvmAllowance({ chainKey, owner, tokenAddress: sellToken.contractAddress })).catch(() => null)
        : Promise.resolve(null),
      typeof p.quoteEvm === 'function'
        ? Promise.resolve(p.quoteEvm({
          chainKey,
          srcToken: sellToken.contractAddress,
          destToken: buyToken.contractAddress,
          srcDecimals: sellToken.decimals,
          destDecimals: buyToken.decimals,
          amountRaw: oneUnit,
          fromAddress: owner
        })).catch(() => null)
        : Promise.resolve(null)
    ]);
    if (stale()) return { stale: true, patch: {} };
    if (allowance !== null && allowance !== undefined) {
      patch.evmAllowanceRaw = String(allowance);
      patch.evmAllowanceFailed = false;
    } else if (owner) {
      patch.evmAllowanceFailed = true;
    }
    const evmOutRaw = quote && (quote.destAmountRaw || quote.amountOut);
    if (evmOutRaw && typeof p.fromBaseUnits === 'function') {
      liveRate = positiveOrNull(p.fromBaseUnits(String(evmOutRaw), buyToken.decimals));
    }
  }

  if (liveRate === null && typeof p.tokenPrice === 'function') {
    const sp = p.tokenPrice(sellToken);
    const bp = p.tokenPrice(buyToken);
    if (sp && bp && bp > 0) liveRate = sp / bp;
  }

  if (stale()) return { stale: true, patch: {} };
  // 只记录实时参考价；目标价必须由用户显式设定（AGENTS §4 双清红线）。
  if (liveRate !== null && Number.isFinite(liveRate) && liveRate > 0) patch.liveMarketRate = liveRate;
  return { stale: false, patch };
}

/** 挂单列表端口（按链各一个取数函数）。 */
export interface LimitOrdersPorts {
  supportsEvm?: boolean;
  resolveEvmOwner?: (wallet: LimitMarketWallet) => string | null;
  fetchNear?: (sender: unknown) => unknown;
  fetchSolana?: (address: unknown) => unknown;
  fetchEvm?: (chainKey: string, owner: string | null) => unknown;
  [field: string]: unknown;
}

/**
 * 挂单列表取数策略：NEAR 按账户名、Solana 按 solAddress、EVM 按解析出的 owner。
 * 返回适配器原始结果（`{active,history,rateLimited,unavailable,error}`），不做文案、不写 State。
 */
export async function loadLimitOrders({
  chain = 'near',
  wallet = null,
  ports = {}
}: { chain?: string; wallet?: LimitMarketWallet | null; ports?: LimitOrdersPorts | null } = {}): Promise<unknown> {
  const p: LimitOrdersPorts = ports || {};
  if (!wallet) return null;
  const chainKey = String(chain || 'near').toLowerCase();
  if (chainKey === 'near') {
    const sender = wallet.nearNamedAccount || wallet.nearAddress;
    return typeof p.fetchNear === 'function' ? p.fetchNear(sender) : null;
  }
  if (chainKey === 'sol') {
    return typeof p.fetchSolana === 'function' ? p.fetchSolana(wallet.solAddress) : null;
  }
  if (p.supportsEvm) {
    const owner = typeof p.resolveEvmOwner === 'function' ? p.resolveEvmOwner(wallet) : null;
    return typeof p.fetchEvm === 'function' ? p.fetchEvm(chainKey, owner) : null;
  }
  return null;
}
