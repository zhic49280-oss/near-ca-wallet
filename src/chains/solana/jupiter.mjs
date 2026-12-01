// Chains 层 · Solana DEX 报价与交易构建（Jupiter V1 / Raydium V1）。
// 归属：报价竞速、双源比价的数值裁定、Raydium/Jupiter 交易构建请求体、ATA 目标账户解析属链语义。
// 不负责：缓存/去重（调用方通用设施）、双语文案（返回 source/comparedPools 由旧层拼 label）、
// 余额前置校验（上层）、签名与广播（transfer.mjs / 旧层signer capability）。
// 依赖规则：只依赖 Chains 自身（pda/transfer/utils）与 Infra（竞速工具），不依赖 UI / Domain。

import { raceWithGraceWindow } from '../../infra/rpc-pool.mjs';
import { base58Decode, sha256BytesAsync } from '../utils/bytes.mjs';
import { findProgramDerivedAddress } from './pda.mjs';
import {
  SOLANA_ATA_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  SOLANA_WSOL_MINT
} from './transfer.mjs';

/** Jupiter / Raydium 公共 API 默认入口（可在调用方用 `jupiterBases` / `raydiumApi` 覆盖）。 */
export const SOLANA_JUPITER_QUOTE_URLS = Object.freeze(['https://lite-api.jup.ag/swap/v1']);
export const SOLANA_RAYDIUM_API_URL = 'https://transaction-v1.raydium.io';

/** 双源竞速参数（与旧层 040 一致：1s 宽限窗口 / 5s 总等待 / 4.5s 单请求超时）。 */
export const SOLANA_DEX_RACE = Object.freeze({ graceMs: 1000, maxWaitMs: 5000, requestTimeoutMs: 4500 });

export class SolanaDexError extends Error {
  constructor(code, message, details = {}) {
    super(message || code);
    this.name = 'SolanaDexError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

function requireFetchJson(fetchJson) {
  if (typeof fetchJson !== 'function') {
    throw new SolanaDexError('SOLANA_FETCH_REQUIRED', 'fetchJson is required for Solana DEX requests');
  }
  return fetchJson;
}

function positiveIntString(value) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (!/^\d+$/.test(text)) return null;
  return BigInt(text) > 0n ? text : null;
}

/**
 * 合并调用方 signal 与本地竞速 signal（AbortSignal.any 不可用时手动转发）。
 * 返回 { signal, dispose }，dispose 必须移除监听，避免长期持有外层 signal。
 */
function mergeAbortSignals(signal) {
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

/**
 * 双源报价：Jupiter V1（多入口顺序回退）与 Raydium V1 并发竞速，取 outAmount 更高者。
 * 返回结构与旧层 040 报价对象一致（不含 i18n `routeLabel`，由调用方拼装）；
 * 两个源都没有有效 outAmount 时抛 `SOLANA_DEX_QUOTE_UNAVAILABLE`（绝不返回假报价）。
 */
export async function quoteSolanaSwap({
  inputMint,
  outputMint,
  amountRaw,
  slippageBps = 100,
  platformFeeBps = 0,
  jupiterBases = SOLANA_JUPITER_QUOTE_URLS,
  raydiumApi = SOLANA_RAYDIUM_API_URL,
  fetchJson,
  signal = null,
  race = raceWithGraceWindow,
  raceOptions = SOLANA_DEX_RACE
} = {}) {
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

  const fetchJupiter = async (sig) => {
    let lastErr = null;
    let softError = '';
    for (const base of bases) {
      try {
        const res = await send(`${base}${jupPath}`, { signal: sig }, timeoutMs);
        if (res && res.outAmount) return res;
        if (res && res.error) softError = String(res.error);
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
    const [jRes, rRes] = await race(
      [
        fetchJupiter(merged.signal),
        Promise.resolve()
          .then(() => send(rayUrl, { signal: merged.signal }, timeoutMs))
          .catch(() => null)
      ],
      (v) => Boolean(v && (v.outAmount || (v.success && v.data && v.data.outputAmount))),
      Number(raceOptions.graceMs) || SOLANA_DEX_RACE.graceMs,
      Number(raceOptions.maxWaitMs) || SOLANA_DEX_RACE.maxWaitMs,
      merged.controller
    );

    const jQuote = jRes && jRes.status === 'fulfilled' && jRes.value && jRes.value.outAmount ? jRes.value : null;
    const rResp = rRes && rRes.status === 'fulfilled' && rRes.value && rRes.value.success && rRes.value.data && rRes.value.data.outputAmount
      ? rRes.value
      : null;

    const candidates = [];
    if (jQuote && positiveIntString(jQuote.outAmount)) {
      candidates.push({ source: 'Jupiter V1', outBig: BigInt(jQuote.outAmount), data: jQuote });
    }
    if (rResp && positiveIntString(rResp.data.outputAmount)) {
      candidates.push({ source: 'Raydium V1', outBig: BigInt(rResp.data.outputAmount), data: rResp });
    }

    if (candidates.length === 0) {
      const upstream = jRes && jRes.status === 'rejected'
        ? jRes.reason && jRes.reason.message
        : (jRes && jRes.status === 'fulfilled' && jRes.value && jRes.value.error);
      throw new SolanaDexError('SOLANA_DEX_QUOTE_UNAVAILABLE', upstream || 'Solana DEX quote unavailable', {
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
async function deriveRaydiumAta({ owner, mint, runRpc, timeoutMs }) {
  if (!mint || mint === SOLANA_WSOL_MINT) return undefined;
  const info = await runRpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }], timeoutMs).catch(() => null);
  const programId = info && info.value && info.value.owner === SOLANA_TOKEN_2022_PROGRAM_ID
    ? SOLANA_TOKEN_2022_PROGRAM_ID
    : SOLANA_TOKEN_PROGRAM_ID;
  const pda = await findProgramDerivedAddress({
    seeds: [base58Decode(owner), base58Decode(programId), base58Decode(mint)],
    programId: base58Decode(SOLANA_ATA_PROGRAM_ID),
    sha256: sha256BytesAsync
  });
  return pda.address;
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
} = {}) {
  const raw = quote && quote._raydiumRawResponse ? quote._raydiumRawResponse : null;
  const ownerKey = String(owner || '').trim();
  if (!raw || !ownerKey || typeof runRpc !== 'function') return null;
  const send = requireFetchJson(fetchJson);
  const inputMint = String(quote.inputMint || '').trim();
  const outputMint = String(quote.outputMint || '').trim();
  const [inputAccount, outputAccount] = await Promise.all([
    deriveRaydiumAta({ owner: ownerKey, mint: inputMint, runRpc, timeoutMs: accountInfoTimeoutMs }),
    deriveRaydiumAta({ owner: ownerKey, mint: outputMint, runRpc, timeoutMs: accountInfoTimeoutMs })
  ]);
  const body = {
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
  const tx = built && built.success && Array.isArray(built.data) && built.data[0] ? built.data[0].transaction : null;
  return typeof tx === 'string' && tx.length > 0 ? tx : null;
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
} = {}) {
  const ownerKey = String(owner || '').trim();
  if (!quote || !ownerKey) {
    throw new SolanaDexError('SOLANA_DEX_QUOTE_REQUIRED', 'Valid quote and owner are required to build a Jupiter swap');
  }
  const send = requireFetchJson(fetchJson);
  const body = {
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
export async function resolveOwnedTokenAccountAddress({ owner, mint, tokenProgram = SOLANA_TOKEN_PROGRAM_ID } = {}) {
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
