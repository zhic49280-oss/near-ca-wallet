// Chains 层 · Gas 读取端口：只做链上读取（gasPrice / 优先级费 / 账户存储 / UTXO / 费率），
// 不做业务策略（缓冲、分位、缓存、暴涨判定都在 Domain 的 gas-plan / gas-estimation-service）。
//
// 依赖规则：可以依赖 Infra（rpc-pool 的并发阀）；不依赖 UI / Domain；不读钱包、不碰私钥。
// 所有读取失败一律返回 null（旧层据此标记 isLive:false 并回退默认 buffer，绝不返回 0 冒充实时值）。
import { mapWithConcurrency } from '../../infra/rpc-pool.ts';
import { bytesToBase64 } from '../utils/bytes.ts';

const DEFAULT_TIMEOUT_MS = 3500;
const DEFAULT_STORAGE_DEPOSIT_YOCTO = 1250000000000000000000n; // 0.00125 NEAR
const MAX_STORAGE_DEPOSIT_YOCTO = 50000000000000000000000n; // 0.05 NEAR 安全上限

/** JSON-RPC 信封（EVM eth_* / NEAR query 的 response 形状；字段一律按 unknown 收口）。 */
export interface NearRpcEnvelope {
  result?: { result?: unknown; storage_usage?: unknown; amount?: unknown } | null;
  error?: unknown;
}

/** Solana JSON-RPC 结果（getTokenAccountsByOwner 取 .value；其余方法返回数组）。 */
export interface SolanaCallResult {
  value?: unknown[];
  [key: string]: unknown;
}

/** 注入的链读取端口（全部由旧层提供；缺失的端口对应能力一律返回 null）。 */
export interface GasEstimatorRpcPort {
  solanaCall?: (method: string, params: unknown[], timeoutMs: number) => Promise<SolanaCallResult>;
  evmCall?: (chainKey: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<NearRpcEnvelope | null>;
  nearPost?: (payload: Record<string, unknown>, timeoutMs: number) => Promise<NearRpcEnvelope | null>;
  viewNear?: (contractId: string, method: string, args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
}

/** 注入的 UTXO 链 HTTP 端口。 */
export interface GasEstimatorUtxoPort {
  btcUtxos?: (address: string) => Promise<unknown>;
  btcFeeRate?: (timeoutMs: number) => Promise<number>;
  pearlUtxos?: (address: string) => Promise<unknown>;
  pearlFeeRate?: () => Promise<{ result?: unknown } | null>;
}

function toResultString(envelope: { result?: unknown } | null | undefined): string | null {
  if (!envelope || envelope.result === undefined || envelope.result === null) return null;
  return String(envelope.result);
}

function toBigIntOrNull(value: unknown): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    const big = BigInt(value as string | number | bigint);
    return big < 0n ? null : big;
  } catch (_) {
    return null;
  }
}

function hasOwn(obj: unknown, key: string): boolean {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * @param {object} port
 * @param {object} [port.rpc] 链读取端口（全部由旧层注入）
 * @param {(method: string, params: any[], timeoutMs: number) => Promise<any>} [port.rpc.solanaCall]
 * @param {(chainKey: string, payload: object, timeoutMs: number) => Promise<any>} [port.rpc.evmCall]
 * @param {(payload: object, timeoutMs: number) => Promise<any>} [port.rpc.nearPost]
 * @param {(contractId: string, method: string, args: object) => Promise<any>} [port.rpc.viewNear]
 * @param {object} [port.utxo] UTXO 链 HTTP 端口
 * @param {(address: string) => Promise<any>} [port.utxo.btcUtxos]
 * @param {(timeoutMs: number) => Promise<number>} [port.utxo.btcFeeRate]
 * @param {(address: string) => Promise<any>} [port.utxo.pearlUtxos]
 * @param {() => Promise<any>} [port.utxo.pearlFeeRate]
 */
export function createGasEstimator({ rpc = {}, utxo = {} }: { rpc?: GasEstimatorRpcPort; utxo?: GasEstimatorUtxoPort } = {}) {
  const callSolana = typeof rpc.solanaCall === 'function' ? rpc.solanaCall : null;
  const callEvm = typeof rpc.evmCall === 'function' ? rpc.evmCall : null;
  const postNear = typeof rpc.nearPost === 'function' ? rpc.nearPost : null;
  const viewNear = typeof rpc.viewNear === 'function' ? rpc.viewNear : null;

  /** Solana 最近优先级费列表（原始条目）。失败 → null。 */
  async function solanaPriorityFees({ timeoutMs = DEFAULT_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<unknown[] | null> {
    if (!callSolana) return null;
    try {
      const res = await callSolana('getRecentPrioritizationFees', [], timeoutMs);
      return Array.isArray(res) ? res : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * 目标 mint 的 ATA 是否缺失（缺 → 需要 0.00203928 SOL 租金）。
   * 结果未知时按旧层口径落到钱包快照（solAtaMints / splBalances），不伪造「已存在」。
   */
  async function solanaAtaMissing({
    owner = null,
    mint = null,
    isNewSolAta = null,
    knownAtaMints = null,
    splBalances = null,
    wsolMint = 'So11111111111111111111111111111111111111112',
    timeoutMs = 3000
  }: {
    owner?: string | null;
    mint?: string | null;
    isNewSolAta?: boolean | null;
    knownAtaMints?: Record<string, unknown> | null;
    splBalances?: Record<string, unknown> | null;
    wsolMint?: string;
    timeoutMs?: number;
  } = {}): Promise<boolean> {
    if (typeof isNewSolAta === 'boolean') return isNewSolAta;
    const mintAddr = String(mint || '').trim();
    if (!mintAddr || mintAddr === wsolMint) return false;
    if (knownAtaMints && knownAtaMints[mintAddr]) return false;
    if (owner && callSolana) {
      try {
        const res = await callSolana(
          'getTokenAccountsByOwner',
          [String(owner), { mint: mintAddr }, { encoding: 'jsonParsed' }],
          timeoutMs
        );
        if (res && Array.isArray(res.value)) return res.value.length === 0;
      } catch (_) {
        /* 落到钱包快照兜底 */
      }
    }
    if (knownAtaMints && typeof knownAtaMints === 'object') return !knownAtaMints[mintAddr];
    if (splBalances && typeof splBalances === 'object') return !hasOwn(splBalances, mintAddr);
    return false;
  }

  /** EVM gasPrice（十进制 wei 字符串）。失败/非法 → null。 */
  async function evmGasPrice({ chainKey, timeoutMs = DEFAULT_TIMEOUT_MS }: { chainKey?: unknown; timeoutMs?: number } = {}): Promise<bigint | null> {
    if (!callEvm) return null;
    try {
      const res = await callEvm(String(chainKey || ''), { jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }, timeoutMs);
      const raw = toResultString(res);
      const price = toBigIntOrNull(raw);
      return price !== null && price > 0n ? price : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * EVM 转账/DEX 读取：gasPrice 必需；转账模式额外读余额与 estimateGas（失败不影响 gasPrice）。
   * gasPrice 缺失/非法 → null。
   */
  async function evmGas({
    chainKey,
    fromAddress = null,
    mode = 'transfer',
    timeoutMs = DEFAULT_TIMEOUT_MS
  }: {
    chainKey?: unknown;
    fromAddress?: string | null;
    mode?: string;
    timeoutMs?: number;
  } = {}): Promise<{ gasPriceWei: bigint; estimateGas: string | null; balanceWei: string | null } | null> {
    if (!callEvm) return null;
    const key = String(chainKey || '');
    const canQueryAddr = Boolean(fromAddress && /^0x[0-9a-fA-F]{40}$/.test(fromAddress));
    const read = canQueryAddr && mode === 'transfer';
    try {
      const [priceRes, balRes, estRes] = await Promise.all([
        callEvm(key, { jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }, timeoutMs),
        read
          ? callEvm(key, { jsonrpc: '2.0', id: 2, method: 'eth_getBalance', params: [fromAddress, 'latest'] }, timeoutMs).catch(() => null)
          : Promise.resolve(null),
        read
          ? callEvm(key, { jsonrpc: '2.0', id: 3, method: 'eth_estimateGas', params: [{ from: fromAddress, to: fromAddress, value: '0x0' }] }, timeoutMs).catch(() => null)
          : Promise.resolve(null)
      ]);
      const price = toBigIntOrNull(toResultString(priceRes));
      if (price === null || price <= 0n) return null;
      return {
        gasPriceWei: price,
        estimateGas: estRes ? toResultString(estRes) : null,
        balanceWei: balRes ? toResultString(balRes) : null
      };
    } catch (_) {
      return null;
    }
  }

  /** BTC：费率（sat/vB）+ 可花费 UTXO。费率不可用 → null（UTXO 失败仍按空集合计算最低费）。 */
  async function btcUtxoFee({
    address,
    timeoutMs = 5000,
    feeTimeoutMs = 4500
  }: { address?: string | null; timeoutMs?: number; feeTimeoutMs?: number } = {}): Promise<{ satPerVbyte: number; utxos: unknown[] } | null> {
    if (!address || typeof utxo.btcUtxos !== 'function' || typeof utxo.btcFeeRate !== 'function') return null;
    try {
      const [utxos, feeRate] = await Promise.all([
        utxo.btcUtxos(String(address)).catch(() => null),
        utxo.btcFeeRate(feeTimeoutMs).catch(() => 0)
      ]);
      const rate = Number(feeRate);
      if (!Number.isFinite(rate) || rate <= 0) return null;
      return { satPerVbyte: rate, utxos: Array.isArray(utxos) ? utxos : [] };
    } catch (_) {
      return null;
    }
  }

  /** Pearl：费率（PRL/kB）+ UTXO。UTXO 与费率都拿不到 → null；费率缺失按旧层 0.0066 兜底。 */
  async function pearlUtxoFee({ address }: { address?: string | null } = {}): Promise<{ feePerKbPrl: number; utxos: unknown[] } | null> {
    if (!address || typeof utxo.pearlUtxos !== 'function' || typeof utxo.pearlFeeRate !== 'function') return null;
    try {
      const [utxos, feeEst] = await Promise.all([
        utxo.pearlUtxos(String(address)).catch(() => null),
        utxo.pearlFeeRate().catch(() => null)
      ]);
      const hasUtxoResp = Array.isArray(utxos);
      const feeValue = feeEst && feeEst.result !== undefined ? Number(feeEst.result) : NaN;
      const hasFeeResp = Number.isFinite(feeValue) && feeValue > 0;
      if (!hasUtxoResp && !hasFeeResp) return null;
      return {
        feePerKbPrl: hasFeeResp ? feeValue : 0.0066,
        utxos: hasUtxoResp ? utxos : []
      };
    } catch (_) {
      return null;
    }
  }

  /**
   * 单个 NEP-141 合约的存储押金：已注册 → 0；未注册 → storage_balance_bounds/minimum_balance 的 min
   * （夹在 0.05 NEAR 上限内）；查询失败按钱包缓存判断，仍未知时给 0.00125 NEAR 默认值（与旧实现一致）。
   */
  async function nearStorageDeposit({
    contractId,
    accountId,
    cached,
    timeoutMs = DEFAULT_TIMEOUT_MS
  }: {
    contractId?: string | null;
    accountId?: string | null;
    cached?: { raw?: unknown; formatted?: unknown } | null;
    timeoutMs?: number;
  } = {}): Promise<{ known: boolean; registered: boolean; minYocto: bigint }> {
    const cid = String(contractId || '').trim();
    const acct = String(accountId || '').trim();
    if (!cid || !acct || cid.toLowerCase() === 'near') {
      return { known: true, registered: true, minYocto: 0n };
    }
    const hasCachedHolding = () => {
      if (!cached) return false;
      try {
        return /^\d+$/.test(String(cached.raw || '')) && BigInt(String(cached.raw)) > 0n;
      } catch (_) {
        return Number(cached.formatted || 0) > 0;
      }
    };
    const unknown = () => (hasCachedHolding()
      ? { known: false, registered: true, minYocto: 0n }
      : { known: false, registered: false, minYocto: DEFAULT_STORAGE_DEPOSIT_YOCTO });
    if (!postNear) return unknown();

    const argsBase64 = bytesToBase64(new TextEncoder().encode(JSON.stringify({ account_id: acct })));
    try {
      const sbRes = await postNear({
        jsonrpc: '2.0',
        id: `${cid}-storage_balance_of`,
        method: 'query',
        params: {
          request_type: 'call_function',
          finality: 'final',
          account_id: cid,
          method_name: 'storage_balance_of',
          args_base64: argsBase64
        }
      }, timeoutMs);
      if (sbRes && sbRes.error) {
        if (/MethodNotFound|AccountDoesNotExist/i.test(JSON.stringify(sbRes.error))) {
          return { known: true, registered: true, minYocto: 0n };
        }
        return unknown();
      }
      const bytes = sbRes && sbRes.result && sbRes.result.result;
      if (!Array.isArray(bytes)) return unknown();
      const decoded = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
      if (decoded && typeof decoded === 'object' && BigInt(String(decoded.total || '0')) > 0n) {
        return { known: true, registered: true, minYocto: 0n };
      }
      if (decoded === null) {
        let minYocto = DEFAULT_STORAGE_DEPOSIT_YOCTO;
        if (viewNear) {
          const bounds = await viewNear(cid, 'storage_balance_bounds', {}).catch(() => null);
          const minStr = bounds && typeof bounds === 'object' ? (bounds.min ?? bounds.minimum ?? null) : null;
          if (minStr !== null && minStr !== undefined && /^\d+$/.test(String(minStr)) && BigInt(String(minStr)) > 0n) {
            const parsedMin = BigInt(String(minStr));
            minYocto = parsedMin <= MAX_STORAGE_DEPOSIT_YOCTO ? parsedMin : MAX_STORAGE_DEPOSIT_YOCTO;
          } else {
            const legacyMin = await viewNear(cid, 'storage_minimum_balance', {}).catch(() => null);
            const legStr = legacyMin && typeof legacyMin === 'object' ? (legacyMin.min ?? legacyMin.minimum ?? null) : legacyMin;
            if (legStr !== null && legStr !== undefined && /^\d+$/.test(String(legStr)) && BigInt(String(legStr)) > 0n) {
              const parsedLeg = BigInt(String(legStr));
              minYocto = parsedLeg <= MAX_STORAGE_DEPOSIT_YOCTO ? parsedLeg : MAX_STORAGE_DEPOSIT_YOCTO;
            }
          }
        }
        return { known: true, registered: false, minYocto };
      }
      return { known: true, registered: true, minYocto: 0n };
    } catch (_) {
      return unknown();
    }
  }

  /** NEAR：账户 storage_usage/balance + 待检查合约的存储押金（并发上限 4）。view_account 失败 → null。 */
  async function nearAccountGas({
    accountId,
    contractIds = [],
    cachedHoldings = null,
    timeoutMs = DEFAULT_TIMEOUT_MS
  }: {
    accountId?: string | null;
    contractIds?: ReadonlyArray<string>;
    cachedHoldings?: Record<string, unknown> | null;
    timeoutMs?: number;
  } = {}): Promise<{ storageUsage: string; balanceYocto: string | null; checks: unknown[] } | null> {
    const acct = String(accountId || '').trim();
    if (!acct || !postNear) return null;
    try {
      const [acctRes, checks] = await Promise.all([
        postNear({
          jsonrpc: '2.0',
          id: 'gas',
          method: 'query',
          params: { request_type: 'view_account', finality: 'final', account_id: acct }
        }, timeoutMs).catch(() => null),
        mapWithConcurrency(
          (Array.isArray(contractIds) ? contractIds : []).slice(0, 12),
          4,
          (cid) => nearStorageDeposit({
            contractId: cid,
            accountId: acct,
            cached: cachedHoldings && typeof cachedHoldings === 'object' ? (cachedHoldings[cid] as { raw?: unknown; formatted?: unknown } | null) : null,
            timeoutMs
          })
        )
      ]);
      if (!acctRes || !acctRes.result || acctRes.result.storage_usage === undefined) return null;
      return {
        storageUsage: String(acctRes.result.storage_usage),
        balanceYocto: acctRes.result.amount ? String(acctRes.result.amount) : null,
        checks
      };
    } catch (_) {
      return null;
    }
  }

  return {
    solanaPriorityFees,
    solanaAtaMissing,
    evmGasPrice,
    evmGas,
    btcUtxoFee,
    pearlUtxoFee,
    nearStorageDeposit,
    nearAccountGas
  };
}
