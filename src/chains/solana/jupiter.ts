import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
import { RAYDIUM_API_URL } from '../../shared/endpoints.ts';
// Chains 层 · Solana DEX 报价与交易构建（Jupiter V1 / Raydium V1）。
// 归属：报价竞速、双源比价的数值裁定、Raydium/Jupiter 交易构建请求体、ATA 目标账户解析属链语义。
// 不负责：缓存/去重（调用方通用设施）、双语文案（返回 source/comparedPools 由旧层拼 label）、
// 余额前置校验（上层）、签名与广播（transfer.ts / 旧层signer capability）。
// 依赖规则：只依赖 Chains 自身（pda/transfer/utils）与 Infra（竞速工具），不依赖 UI / Domain。

import { raceWithGraceWindow } from '../../infra/rpc-pool.ts';
import { base58Decode, sha256BytesAsync } from '../utils/bytes.ts';
import { findProgramDerivedAddress } from './pda.ts';
import {
  SOLANA_ATA_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  SOLANA_WSOL_MINT
} from './transfer.ts';

/** Jupiter / Raydium 公共 API 默认入口（可在调用方用 `jupiterBases` / `raydiumApi` 覆盖）。 */
export const SOLANA_JUPITER_QUOTE_URLS = Object.freeze(['https://lite-api.jup.ag/swap/v1']);
export const SOLANA_RAYDIUM_API_URL = RAYDIUM_API_URL;

/** 双源竞速参数（与旧层 040 一致：1s 宽限窗口 / 5s 总等待 / 4.5s 单请求超时）。 */
export const SOLANA_DEX_RACE = Object.freeze({ graceMs: 1000, maxWaitMs: 5000, requestTimeoutMs: 4500 });

/** Jupiter 报价响应（只声明本模块读取的字段，其余原样透传）。 */
export interface SolanaDexQuote {
  outAmount?: unknown;
  error?: unknown;
  inputMint?: string;
  outputMint?: string;
  [field: string]: unknown;
}

/** Raydium compute 响应（只声明本模块读取的字段）。 */
export interface SolanaRaydiumRawResponse {
  success?: unknown;
  data?: { outputAmount?: unknown; [field: string]: unknown } | null;
  [field: string]: unknown;
}

/** 注入的 JSON 请求端口。 */
export type SolanaDexFetchJson = (
  url: string,
  init: Record<string, unknown>,
  timeoutMs?: number
) => Promise<unknown>;

/** 注入的竞速聚合器（默认 Infra raceWithGraceWindow）。 */
export type SolanaDexRace = typeof raceWithGraceWindow;

/** 注入的只读 RPC 端口。 */
export type SolanaDexRunRpc = (method: string, params: unknown[], timeoutMs?: number) => Promise<unknown>;

/** 竞速返回的 settled 项（与 Infra RaceSettled 兼容）。 */
type SolanaRaceItem = { status: 'fulfilled'; value: unknown } | { status: 'rejected'; reason: unknown } | null;

export class SolanaDexError extends Error {
  code: string;
  details: Record<string, unknown>;
  [field: string]: unknown;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'SolanaDexError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

function requireFetchJson(fetchJson: SolanaDexFetchJson | null | undefined): SolanaDexFetchJson {
  if (typeof fetchJson !== 'function') {
    throw new SolanaDexError('SOLANA_FETCH_REQUIRED', 'fetchJson is required for Solana DEX requests');
  }
  return fetchJson;
}

function positiveIntString(value: unknown): string | null {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (!/^\d+$/.test(text)) return null;
  return BigInt(text) > 0n ? text : null;
}

/** 合并后的 signal 句柄。 */
export interface SolanaMergedSignal {
  signal: AbortSignal | null;
  controller: AbortController | null;
  dispose: () => void;
}

/**
 * 合并调用方 signal 与本地竞速 signal（AbortSignal.any 不可用时手动转发）。
 * 返回 `{ signal, dispose }`，dispose 必须移除监听，避免长期持有外层 signal。
 */
function mergeAbortSignals(signal: AbortSignal | null): SolanaMergedSignal {
  if (typeof AbortController === 'undefined') return { signal: signal || null, controller: null, dispose: () => {} };
  const local = new AbortController();
  if (!signal || typeof AbortSignal === 'undefined' || typeof AbortSignal.any === 'function') {
    const merged = signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, local.signal])
      : local.signal;
    return { signal: merged, controller: local, dispose: () => {} };
  }
  if (signal.aborted) {
    local.abort();
    return { signal: local.signal, controller: local, dispose: () => {} };
  }
  const onAbort = () => local.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  return {
    signal: local.signal,
    controller: local,
    dispose: () => { try { signal.removeEventListener('abort', onAbort); } catch (_) {} }
  };
}

/** `quoteSolanaSwap` 入参。 */
export interface SolanaQuoteSwapArgs {
  inputMint?: unknown;
  outputMint?: unknown;
  amountRaw?: unknown;
  slippageBps?: unknown;
  platformFeeBps?: unknown;
  jupiterBases?: readonly string[];
  raydiumApi?: string;
  fetchJson?: SolanaDexFetchJson | null;
  signal?: AbortSignal | null;
  race?: SolanaDexRace;
  raceOptions?: { graceMs?: unknown; maxWaitMs?: unknown; requestTimeoutMs?: unknown };
}

/**
 * 双源报价：Jupiter V1（多入口顺序回退）与 Raydium V1 并发竞速，取 outAmount 更高者。
 * 返回结构与旧层 040 报价对象一致（不含 i18n `routeLabel`，由调用方拼装）；
 * 两个源都没有有效 outAmount 时抛 `SOLANA_DEX_QUOTE_UNAVAILABLE`（绝不返回假报价）。
 */
export async function quoteSolanaSwap({
  inputMint,
  outputMint,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  platformFeeBps = 0,
  jupiterBases = SOLANA_JUPITER_QUOTE_URLS,
  raydiumApi = SOLANA_RAYDIUM_API_URL,
  fetchJson,
  signal = null,
  race = raceWithGraceWindow,
  raceOptions = SOLANA_DEX_RACE
}: SolanaQuoteSwapArgs = {}) {
  const inMint = String(inputMint || '').trim();
  const outMint = String(outputMint || '').trim();
  if (!inMint || !outMint) {
    throw new SolanaDexError('SOLANA_DEX_MINT_REQUIRED', 'Missing Solana inputMint or outputMint');
  }
  const amtStr = positiveIntString(amountRaw);
  if (!amtStr) {
    throw new SolanaDexError('SOLANA_DEX_AMOUNT_INVALID', 'amountRaw must be a positive integer string');
  }
  const slip = Number(slippageBps) || 100;
  const feeBps = Number.isFinite(Number(platformFeeBps)) ? Math.max(0, Math.round(Number(platformFeeBps))) : 0;
  const send = requireFetchJson(fetchJson);

  const feeParam = feeBps > 0 ? `&platformFeeBps=${feeBps}` : '';
  const jupPath = `/quote?inputMint=${encodeURIComponent(inMint)}&outputMint=${encodeURIComponent(outMint)}&amount=${encodeURIComponent(amtStr)}&slippageBps=${slip}${feeParam}`;
  const bases = Array.isArray(jupiterBases) && jupiterBases.length > 0 ? jupiterBases : SOLANA_JUPITER_QUOTE_URLS;
  const rayUrl = `${raydiumApi}/compute/swap-base-in?inputMint=${encodeURIComponent(inMint)}&outputMint=${encodeURIComponent(outMint)}&amount=${encodeURIComponent(amtStr)}&slippageBps=${slip}&txVersion=V0`;

  const merged = mergeAbortSignals(signal);
  const timeoutMs = Number(raceOptions.requestTimeoutMs) || SOLANA_DEX_RACE.requestTimeoutMs;

  const fetchJupiter = async (sig: AbortSignal | null): Promise<unknown> => {
    let lastErr: unknown = null;
    let softError = '';
    for (const base of bases) {
      try {
        const res = await send(`${base}${jupPath}`, { signal: sig }, timeoutMs);
        const quote = res as SolanaDexQuote | null;
        if (quote && quote.outAmount) return quote;
        if (quote && quote.error) softError = String(quote.error);
      } catch (e) {
        lastErr = e;
        if (sig && sig.aborted) throw e;
      }
    }
    if (lastErr) throw lastErr;
    if (softError) throw new SolanaDexError('SOLANA_DEX_QUOTE_UNAVAILABLE', softError, { detail: softError });
    return null;
  };

  try {
    const settled: SolanaRaceItem[] = await (race as SolanaDexRace)(
      [
        fetchJupiter(merged.signal),
        Promise.resolve()
          .then(() => send(rayUrl, { signal: merged.signal }, timeoutMs))
          .catch(() => null)
      ],
      (v) => {
        const quote = v as SolanaDexQuote | null;
        const ray = v as SolanaRaydiumRawResponse | null;
        return Boolean(quote && quote.outAmount || (ray && ray.success && ray.data && ray.data.outputAmount));
      },
      Number(raceOptions.graceMs) || SOLANA_DEX_RACE.graceMs,
      Number(raceOptions.maxWaitMs) || SOLANA_DEX_RACE.maxWaitMs,
      merged.controller
    );
    const jRes = settled[0];
    const rRes = settled[1];

    const jQuoteRaw = jRes && jRes.status === 'fulfilled' ? (jRes.value as SolanaDexQuote | null) : null;
    const jQuote = jQuoteRaw && jQuoteRaw.outAmount ? jQuoteRaw : null;
    const rRespRaw = rRes && rRes.status === 'fulfilled' ? (rRes.value as SolanaRaydiumRawResponse | null) : null;
    const rResp = rRespRaw && rRespRaw.success && rRespRaw.data && rRespRaw.data.outputAmount
      ? rRespRaw
      : null;

    const candidates: Array<{ source: string; outBig: bigint; data: SolanaDexQuote | SolanaRaydiumRawResponse }> = [];
    if (jQuote && positiveIntString(jQuote.outAmount)) {
      candidates.push({ source: 'Jupiter V1', outBig: BigInt(String(jQuote.outAmount)), data: jQuote });
    }
    if (rResp && positiveIntString(rResp.data && rResp.data.outputAmount)) {
      candidates.push({ source: 'Raydium V1', outBig: BigInt(String(rResp.data && rResp.data.outputAmount)), data: rResp });
    }

    if (candidates.length === 0) {
      const jRejected = jRes && jRes.status === 'rejected' ? jRes.reason : null;
      const upstream = jRes && jRes.status === 'rejected'
        ? jRejected && (jRejected as { message?: unknown }).message
        : (jRes && jRes.status === 'fulfilled' && jRes.value ? (jRes.value as SolanaDexQuote).error : null);
      throw new SolanaDexError('SOLANA_DEX_QUOTE_UNAVAILABLE', (upstream as string) || 'Solana DEX quote unavailable', {
        detail: upstream ? String(upstream) : ''
      });
    }

    candidates.sort((a, b) => (b.outBig > a.outBig ? 1 : b.outBig < a.outBig ? -1 : 0));
    const best = candidates[0];
    const comparedPools = candidates.length;

    if (best.source === 'Jupiter V1') {
      return {
        ...jQuote,
        bestSource: 'Jupiter V1',
        comparedPools,
        serviceFeeBps: feeBps,
        _jupiterQuote: jQuote,
        _raydiumRawResponse: rResp
      };
    }

    return {
      ...(jQuote || {}),
      inputMint: inMint,
      outputMint: outMint,
      inAmount: amtStr,
      outAmount: best.outBig.toString(),
      slippageBps: slip,
      bestSource: 'Raydium V1',
      comparedPools,
      serviceFeeBps: 0,
      _jupiterQuote: jQuote,
      _raydiumRawResponse: rResp
    };
  } finally {
    merged.dispose();
  }
}

/** Raydium 需要显式目标账户：mint 归属 Token-2022 时用 2022 program，WSOL 不传（由 wrap 处理）。 */
async function deriveRaydiumAta({
  owner,
  mint,
  runRpc,
  timeoutMs
}: { owner: string; mint: string; runRpc: SolanaDexRunRpc; timeoutMs: number }): Promise<string | undefined> {
  if (!mint || mint === SOLANA_WSOL_MINT) return undefined;
  const info = await runRpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }], timeoutMs).catch(() => null);
  const infoValue = info ? (info as { value?: { owner?: unknown } | null }).value : null;
  const programId = infoValue && infoValue.owner === SOLANA_TOKEN_2022_PROGRAM_ID
    ? SOLANA_TOKEN_2022_PROGRAM_ID
    : SOLANA_TOKEN_PROGRAM_ID;
  const pda = await findProgramDerivedAddress({
    seeds: [base58Decode(owner), base58Decode(programId), base58Decode(mint)],
    programId: base58Decode(SOLANA_ATA_PROGRAM_ID),
    sha256: sha256BytesAsync
  });
  return pda.address;
}

/** `buildRaydiumSwapTransaction` 入参。 */
export interface SolanaRaydiumBuildArgs {
  quote?: SolanaDexQuote | null;
  owner?: unknown;
  runRpc?: SolanaDexRunRpc | null;
  apiBase?: string;
  fetchJson?: SolanaDexFetchJson | null;
  signal?: AbortSignal | null;
  timeoutMs?: number;
  accountInfoTimeoutMs?: number;
}

/**
 * Raydium 交易构建：POST /transaction/swap-base-in，返回 base64 交易字符串。
 * 任何一步失败都返回 null（由调用方回退 Jupiter 报价），绝不返回占位交易。
 */
export async function buildRaydiumSwapTransaction({
  quote,
  owner,
  runRpc,
  apiBase = SOLANA_RAYDIUM_API_URL,
  fetchJson,
  signal = null,
  timeoutMs = 12000,
  accountInfoTimeoutMs = 4000
}: SolanaRaydiumBuildArgs = {}): Promise<string | null> {
  const raw = quote && quote._raydiumRawResponse ? quote._raydiumRawResponse : null;
  const ownerKey = String(owner || '').trim();
  if (!raw || !ownerKey || typeof runRpc !== 'function') return null;
  const callRpc: SolanaDexRunRpc = runRpc;
  const send = requireFetchJson(fetchJson);
  const inputMint = String(quote?.inputMint || '').trim();
  const outputMint = String(quote?.outputMint || '').trim();
  const [inputAccount, outputAccount] = await Promise.all([
    deriveRaydiumAta({ owner: ownerKey, mint: inputMint, runRpc: callRpc, timeoutMs: accountInfoTimeoutMs }),
    deriveRaydiumAta({ owner: ownerKey, mint: outputMint, runRpc: callRpc, timeoutMs: accountInfoTimeoutMs })
  ]);
  const body: Record<string, unknown> = {
    computeUnitPriceMicroLamports: '100000',
    swapResponse: raw,
    txVersion: 'V0',
    wallet: ownerKey,
    wrapSol: inputMint === SOLANA_WSOL_MINT,
    unwrapSol: outputMint === SOLANA_WSOL_MINT
  };
  if (inputAccount) body.inputAccount = inputAccount;
  if (outputAccount) body.outputAccount = outputAccount;
  const built = await send(
    `${apiBase}/transaction/swap-base-in`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal
    },
    timeoutMs
  );
  const builtRes = built as { success?: unknown; data?: Array<{ transaction?: unknown }> | null } | null;
  const tx = builtRes && builtRes.success && Array.isArray(builtRes.data) && builtRes.data[0] ? builtRes.data[0].transaction : null;
  return typeof tx === 'string' && tx.length > 0 ? tx : null;
}

/** `buildJupiterSwapTransaction` 入参。 */
export interface SolanaJupiterBuildArgs {
  quote?: SolanaDexQuote | null;
  owner?: unknown;
  wrapAndUnwrapSol?: unknown;
  feeAccount?: unknown;
  apiBase?: string;
  fetchJson?: SolanaDexFetchJson | null;
  signal?: AbortSignal | null;
  timeoutMs?: number;
}

/**
 * Jupiter 交易构建：POST /swap，返回原始响应（含 swapTransaction / error）。
 * 响应原样返回给调用方做错误文案映射，本层不伪造交易。
 */
export async function buildJupiterSwapTransaction({
  quote,
  owner,
  wrapAndUnwrapSol = true,
  feeAccount = null,
  apiBase = SOLANA_JUPITER_QUOTE_URLS[0],
  fetchJson,
  signal = null,
  timeoutMs = 12000
}: SolanaJupiterBuildArgs = {}): Promise<unknown> {
  const ownerKey = String(owner || '').trim();
  if (!quote || !ownerKey) {
    throw new SolanaDexError('SOLANA_DEX_QUOTE_REQUIRED', 'Valid quote and owner are required to build a Jupiter swap');
  }
  const send = requireFetchJson(fetchJson);
  const body: Record<string, unknown> = {
    quoteResponse: quote,
    userPublicKey: ownerKey,
    wrapAndUnwrapSol: Boolean(wrapAndUnwrapSol)
  };
  if (feeAccount) body.feeAccount = feeAccount;
  return send(
    `${apiBase}/swap`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal
    },
    timeoutMs
  );
}

/** ATA 地址（同链 ATA 派生）：供上层在过去无 ATA 时显式判定，不在这里构造交易。 */
export async function resolveOwnedTokenAccountAddress({
  owner,
  mint,
  tokenProgram = SOLANA_TOKEN_PROGRAM_ID
}: { owner?: unknown; mint?: unknown; tokenProgram?: string } = {}): Promise<string | null> {
  const ownerKey = String(owner || '').trim();
  const mintKey = String(mint || '').trim();
  if (!ownerKey || !mintKey) return null;
  const pda = await findProgramDerivedAddress({
    seeds: [base58Decode(ownerKey), base58Decode(tokenProgram), base58Decode(mintKey)],
    programId: base58Decode(SOLANA_ATA_PROGRAM_ID),
    sha256: sha256BytesAsync
  });
  return pda.address;
}
